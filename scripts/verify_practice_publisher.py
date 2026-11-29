"""Verify the configured publisher targets the existing practice Worker.

Never log credentials, account details or response bodies. No Worker is changed.
"""
import os
from pathlib import Path
import re

import requests

EXPECTED_DATABASE = '2de62fd4-7cb4-4d55-a30a-5fb151e8d63e'


def verify():
    token = os.environ.get('CLOUDFLARE_API_TOKEN','').strip()
    if not token:
        return None,'Cloudflare publisher token is not configured'
    session = requests.Session()
    session.headers['Authorization'] = 'Bearer '+token
    candidates = []
    hint = re.search(r'/accounts/([a-f0-9]{32})(?:/|$)',os.environ.get('CLOUDFLARE_D1_URL',''))
    if hint:candidates.append(hint[1])
    response = session.get('https://api.cloudflare.com/client/v4/accounts',timeout=20)
    if response.ok:
        candidates.extend(account['id'] for account in response.json().get('result',[]) if account.get('id'))
    for account in list(dict.fromkeys(candidates))[:10]:
        response = session.get(f'https://api.cloudflare.com/client/v4/accounts/{account}/workers/scripts/leetcode-api/settings',timeout=20)
        if not response.ok:continue
        bindings = response.json().get('result',{}).get('bindings',[])
        if any(binding.get('name')=='DB' and (binding.get('database_id') or binding.get('id'))==EXPECTED_DATABASE for binding in bindings):
            return account,'Existing practice Worker and database binding verified'
    return None,'Configured token cannot verify the existing practice Worker; local Wrangler login or a Workers deployment token is needed'


if __name__=='__main__':
    try:
        account,message=verify()
    except (requests.RequestException,ValueError,KeyError,TypeError):
        account,message=None,'Cloudflare publisher verification was unavailable'
    print(message)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'],'a',encoding='utf-8') as output:
            output.write('ready='+str(bool(account)).lower()+'\n')
    if account:
        print('::add-mask::'+account)
        with open(os.environ['GITHUB_ENV'],'a',encoding='utf-8') as output:
            output.write('CLOUDFLARE_ACCOUNT_ID='+account+'\n')
