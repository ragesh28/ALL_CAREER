"""Refresh the Top Interview 150 snapshot from LeetCode's public study plan."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

from bs4 import BeautifulSoup

SOURCE = 'https://leetcode.com/studyplan/top-interview-150/'


def parse_plan(html):
    script = BeautifulSoup(html, 'html.parser').select_one('script#__NEXT_DATA__')
    if not script:
        raise ValueError('The official study plan did not expose its public page data')
    queries = json.loads(script.string)['props']['pageProps']['dehydratedState']['queries']
    plan = next(q['state']['data']['studyPlanV2Detail'] for q in queries
                if 'studyPlanV2Detail' in (q.get('state', {}).get('data') or {}))
    if plan['slug'] != 'top-interview-150':
        raise ValueError('Unexpected study plan')
    problems = []
    for section in plan['planSubGroups']:
        for item in section['questions']:
            problems.append({'id': int(item['questionFrontendId']), 'title': item['title'],
                'difficulty': item['difficulty'].capitalize(), 'topic': section['name'],
                'topics': [t['name'] for t in item.get('topicTags', [])],
                'url': 'https://leetcode.com/problems/' + item['titleSlug'] + '/'})
    if len(problems) != 150 or len({p['id'] for p in problems}) != 150:
        raise ValueError('Expected exactly 150 unique official problem IDs; snapshot not replaced')
    return {'source_url': SOURCE, 'fetched_at': datetime.now(timezone.utc).isoformat(), 'problems': problems}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--html', help='Previously downloaded official page, for repeatable verification')
    parser.add_argument('--output', default='all-career-app/src/data/topInterview150.json')
    args = parser.parse_args()
    if args.html:
        html = Path(args.html).read_text(encoding='utf-8')
    else:
        from curl_cffi import requests
        response = requests.get(SOURCE, impersonate='chrome', timeout=30)
        response.raise_for_status()
        html = response.text
    result = parse_plan(html)
    Path(args.output).write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print('Saved 150 unique IDs from the official Top Interview 150 study plan')
