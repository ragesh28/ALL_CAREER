"""Read provider account metadata; never spend a scrape credit to test a key."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
import re
from pathlib import Path

import requests
from scripts.company_ai import atomic_json
from scripts.company_proxy_transport import parse_values, proxy_address, secret_configuration


def provider_status(response, provider):
    code = response.status_code
    message = response.text[:4000].lower()
    quota = bool(re.search(r'(?:insufficient|exhausted|no|not enough|out of).{0,24}(?:credits?|quota)|(?:credits?|quota).{0,24}(?:exhausted|exceeded|depleted)',message))
    result = {'http_status':code,'error_scope':'provider','available':False,'quota_measured':False}
    if quota or code == 402:
        result['status'] = 'quota_exhausted'
    elif code in (401,407):
        result['status'] = 'authentication_failed'
    elif code == 403:
        result['status'] = 'provider_access_denied'
    elif code == 429:
        result['status'] = 'rate_limited'
    elif code != 200:
        result['status'] = 'provider_error'
    else:
        result.update(status='working',available=True)
        try:
            payload = response.json()
        except ValueError:
            payload = {}
        if not isinstance(payload,dict):
            payload = {}
        data = payload.get('data',payload)
        data = data if isinstance(data,dict) else {}
        number = lambda value: value if isinstance(value,(int,float)) and not isinstance(value,bool) and value >= 0 else None
        remaining = total = used = None
        if provider == 'scraperapi':
            total, used = number(data.get('requestLimit')), number(data.get('requestCount'))
            remaining = max(0,total-used) if total is not None and used is not None else None
        elif provider == 'scrapingant':
            total, remaining = number(data.get('plan_total_credits')), number(data.get('remained_credits'))
        elif provider == 'hasdata':
            # Only explicit credit fields; concurrency and generic balances are not quota.
            remaining = next((number(data[k]) for k in ('remainingCredits','availableCredits','creditsRemaining','credits_remaining') if number(data.get(k)) is not None),None)
            total = next((number(data[k]) for k in ('totalCredits','creditsLimit','creditLimit') if number(data.get(k)) is not None),None)
            used = next((number(data[k]) for k in ('usedCredits','creditsUsed') if number(data.get(k)) is not None),None)
            if remaining is None and total is not None and used is not None:
                remaining = max(0,total-used)
        if remaining is not None:
            result.update(remaining=remaining,quota_measured=True,quota_unit='provider credits')
            if total is not None:
                result['limit'] = total
            if remaining == 0:
                result.update(status='quota_exhausted',available=False)
    return result


def check_configuration(configuration=None, session=None):
    configuration = secret_configuration() if configuration is None else configuration
    session = session or requests
    tasks = []
    scraper_keys = []
    scraper_origins = {}
    for name in ('SCRAPERAPI_KEY','SCRAPERAPI_KEY_2','SCRAPERAPI_KEYS_LIST','SCRAPERAPI_KEYS'):
        for key in parse_values(configuration.get(name,'')):
            if isinstance(key,str) and key and key not in scraper_keys:
                scraper_keys.append(key)
                scraper_origins[key] = name
    for index,key in enumerate(scraper_keys):
        tasks.append((f'scraperapi-{index+1}','scraperapi',scraper_origins[key],
                      'https://api.scraperapi.com/account',{'params':{'api_key':key}}))
    for variable,provider,endpoint in [('HASDATA_API_KEYS','hasdata','https://api.hasdata.com/user/me/usage'),
                                       ('SCRAPINGANT_API_KEYS','scrapingant','https://api.scrapingant.com/v2/usage')]:
        keys = list(dict.fromkeys(key for key in parse_values(configuration.get(variable,'')) if isinstance(key,str) and key))
        for index,key in enumerate(keys):
            tasks.append((f'{provider}-{index+1}',provider,variable,endpoint,{'headers':{'x-api-key':key}}))
    addresses = []
    user,password = configuration.get('OXYLABS_USERNAME'),configuration.get('OXYLABS_PASSWORD')
    if user and password:
        from urllib.parse import quote
        host = configuration.get('OXYLABS_ENTRYPOINT') or 'dc.oxylabs.io'
        for port in (8000,8001):
            addresses.append((f'oxylabs-{port}','oxylabs','OXYLABS_USERNAME',f'http://{quote(user,safe="")}:{quote(password,safe="")}@{host}:{port}'))
    for index,value in enumerate(parse_values(configuration.get('WEBSHARE_PROXIES',''))[:3]):
        addresses.append((f'webshare-{index+1}','webshare','WEBSHARE_PROXIES',proxy_address(value)))
    for label,provider,secret,address in addresses:
        tasks.append((label,provider,secret,'https://ip.oxylabs.io/location',{'proxies':{'http':address,'https':address}}))
    def check(task):
        label,provider,secret,endpoint,options = task
        try:
            response = session.get(endpoint,timeout=(5,12),**options)
            row = provider_status(response,provider)
        except requests.RequestException as error:
            row = {'status':'network_error','available':False,'error_scope':'provider','quota_measured':False,'reason':type(error).__name__}
        return {'label':label,'provider':provider,'secret_name':secret,'check_type':'proxy_connection' if provider in ('oxylabs','webshare') else 'account_metadata',**row}
    with ThreadPoolExecutor(max_workers=4) as pool:
        profiles = list(pool.map(check,tasks))
    return {'checked_at':datetime.now(timezone.utc).isoformat(),'profiles':profiles}


def main():
    report = check_configuration()
    atomic_json(Path('data/company_scraper2/proxy_status.json'),report)
    for row in report['profiles']:
        print(json.dumps(row),flush=True)


if __name__ == '__main__':
    main()
