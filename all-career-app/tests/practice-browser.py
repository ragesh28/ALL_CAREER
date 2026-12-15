from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import gettempdir
from threading import Thread
from urllib.parse import urlparse
import json
import re

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = Path(gettempdir()) / 'all-career-practice-visible-review'
OUTPUT.mkdir(exist_ok=True)
PROBLEMS = [
    {'id': 1, 'title': 'Two Sum', 'difficulty': 'Easy', 'topics': ['Array','Hash Table','Sorting','Matrix'], 'acceptance':'57.96%', 'frequency':100},
    {'id': 156, 'title': 'Binary Tree Upside Down', 'difficulty':'Medium', 'topics':['Tree'], 'acceptance':'65.7%', 'frequency':20},
    {'id': 157, 'title': 'Read N Characters Given Read4', 'difficulty':'Easy', 'topics':['String'], 'acceptance':'42.7%', 'frequency':0},
    {'id': 158, 'title': 'Read N Characters Given read4 II', 'difficulty':'Hard', 'topics':['String']},
    {'id': 1992, 'title': 'Find All Groups of Farmland', 'difficulty':'Medium', 'topics':['Array','Matrix'], 'acceptance':'77%', 'frequency':40},
]
for problem in PROBLEMS:
    problem['url'] = 'https://leetcode.com/problems/fixture-' + str(problem['id']) + '/'


class Server(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Server, directory=str(ROOT / 'dist')))
Thread(target=server.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:' + str(server.server_port)


def route_request(route):
    url = route.request.url
    parsed = urlparse(url)
    if parsed.hostname == 'leetcode-api.lragesh28.workers.dev':
        data = [
            {'name':'Google','count':2,'canonical':True},
            {'name':'Amazon','count':3,'canonical':True},
        ] if parsed.path == '/api/companies' else PROBLEMS[:2] if parsed.path == '/api/company' else PROBLEMS
        route.fulfill(status=200, content_type='application/json', body=json.dumps(data))
    elif url.startswith(base):
        route.continue_()
    elif 'cdn.tailwindcss.com' in url:
        route.fulfill(content_type='application/javascript', body='window.tailwind = {};')
    else:
        route.abort()


try:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width':1536,'height':1000}, reduced_motion='reduce')
        context.route('**/*', route_request)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base + '/#practice', wait_until='domcontentloaded')
        rows = page.locator('tbody tr')
        expect(rows).to_have_count(5)
        expect(page.get_by_label('LeetCode Premium required', exact=True)).to_have_count(3)
        assert not rows.filter(has_text='#1992').locator('.practice-premium-marker').count()
        first = rows.filter(has_text='#1').filter(has=page.get_by_role('link', name='Two Sum', exact=True))
        first.get_by_role('button', name='+1 topics', exact=True).click()
        expect(first.get_by_role('button', name='Less', exact=True)).to_be_visible()
        assert len(context.pages) == 1
        with page.expect_popup() as opened:
            first.locator('td[data-label="Acceptance"]').click()
        opened.value.close()
        with page.expect_popup() as opened:
            first.get_by_role('link', name='Two Sum', exact=True).press('Enter')
        opened.value.close()

        sort = page.get_by_role('button', name='Sorted by Custom', exact=True)
        sort.click()
        page.get_by_role('menuitemradio', name='Question ID · high to low', exact=True).click()
        expect(rows.first.locator('.problem-id')).to_have_text('#1992')
        sort = page.get_by_role('button', name='Sorted by Question ID · high to low', exact=True)
        sort.press('ArrowDown')
        expect(page.get_by_role('menuitemradio', name='Question ID · high to low', exact=True)).to_be_focused()
        page.keyboard.press('Escape')
        expect(sort).to_be_focused()

        def open_filters():
            page.get_by_role('button', name=re.compile(r'^Filter problems')).click()
            dialog = page.get_by_role('dialog', name='Filter problems', exact=True)
            expect(dialog).to_be_visible()
            return dialog

        visible = page.locator('.practice-visible-filters')
        expect(visible.get_by_role('group', name='Problem difficulty', exact=True)).to_be_visible()
        assert page.locator('.practice-topics').bounding_box()['y'] < visible.bounding_box()['y']
        visible.get_by_role('group', name='Problem difficulty', exact=True).get_by_role('button', name='Medium', exact=True).click()
        dialog = open_filters()
        expect(dialog.get_by_role('group', name='Problem difficulty', exact=True)).to_have_count(0)
        expect(dialog.get_by_role('group', name='Topic level', exact=True)).to_have_count(0)
        expect(dialog.get_by_role('button', name='Language', exact=True)).to_have_count(0)
        dialog.get_by_role('button', name='Premium', exact=True).click()
        expect(dialog.get_by_text('1 matching problems', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Done', exact=True).click()
        expect(rows).to_have_count(1)
        expect(rows.first.locator('.problem-id')).to_have_text('#156')
        page.get_by_role('button', name='Remove Medium filter', exact=True).click()
        expect(rows).to_have_count(3)
        dialog = open_filters()
        dialog.get_by_role('spinbutton', name='Acceptance minimum', exact=True).fill('60')
        expect(dialog.get_by_text('1 matching problems', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Done', exact=True).click()
        expect(rows).to_have_count(1)
        page.get_by_role('button', name='Remove Acceptance: 60–Any filter', exact=True).click()
        expect(rows).to_have_count(3)

        visible.get_by_role('group', name='Problem difficulty', exact=True).get_by_role('button', name='Easy', exact=True).click()
        dialog = open_filters()
        dialog.get_by_role('button', name='Match filters', exact=True).click()
        dialog.get_by_role('option', name='Any', exact=True).click()
        expect(dialog.get_by_text('4 matching problems', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Reset', exact=True).click()
        dialog.locator('summary').filter(has_text='Exclude topics').click()
        dialog.get_by_role('group', name='Exclude topics', exact=True).get_by_role('checkbox', name='String', exact=True).check()
        expect(dialog.get_by_text('3 matching problems', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Done', exact=True).click()
        page.get_by_role('button', name='Remove Exclude: String filter', exact=True).click()
        expect(rows).to_have_count(5)

        visible.get_by_role('button', name='Language', exact=True).click()
        page.get_by_role('option', name='Bash', exact=True).click()
        expect(rows).to_have_count(0)
        assert 'language=bash' in page.url
        dialog = open_filters()
        dialog.get_by_role('button', name='Reset', exact=True).click()
        dialog.get_by_role('button', name='Company collection', exact=True).click()
        dialog.get_by_role('option', name='Google', exact=True).click()
        expect(dialog.get_by_text('2 matching problems', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Premium', exact=True).click()
        dialog.get_by_role('button', name='Done', exact=True).click()
        expect(page.get_by_role('heading', name='Google', exact=True)).to_be_visible()
        expect(rows).to_have_count(1)
        expect(page.get_by_label('LeetCode Premium required', exact=True)).to_have_count(1)
        assert 'company=Google' in page.url and 'access=premium' in page.url
        shared_url = page.url
        page.reload()
        expect(page.get_by_role('heading', name='Google', exact=True)).to_be_visible()
        expect(rows).to_have_count(1)
        copied = context.new_page()
        copied.goto(shared_url)
        expect(copied.get_by_role('heading', name='Google', exact=True)).to_be_visible()
        expect(copied.locator('tbody tr')).to_have_count(1)
        expect(copied.get_by_label('LeetCode Premium required', exact=True)).to_have_count(1)
        copied.close()
        visible.get_by_role('group', name='Problem difficulty', exact=True).get_by_role('button', name='Hard', exact=True).click()
        expect(rows).to_have_count(0)
        page.go_back()
        expect(rows).to_have_count(1)
        page.go_forward()
        expect(rows).to_have_count(0)
        page.locator('.practice-reset').click()
        expect(rows).to_have_count(5)

        assert page.url.endswith('#practice'), page.url
        page.screenshot(path=str(OUTPUT / 'desktop.png'))
        for width in [390, 768, 1536]:
            page.set_viewport_size({'width':width,'height':900})
            dialog = open_filters()
            box = dialog.bounding_box()
            done = dialog.get_by_role('button', name='Done', exact=True).bounding_box()
            assert box['x'] >= 0 and box['x']+box['width'] <= width+1
            assert done['y']+done['height'] < 900
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(OUTPUT / ('filters-' + str(width) + '.png')))
            page.keyboard.press('Escape')
            expect(dialog).not_to_be_visible()
            expect(page.get_by_role('button', name='Filter problems', exact=True)).to_be_focused()

        page.get_by_role('button', name=re.compile('Top Interview 150')).click()
        expect(page.get_by_role('heading', name='Top Interview 150', exact=True)).to_be_visible()
        expect(rows).to_have_count(100)
        assert 'mode=top150' in page.url
        page.reload()
        expect(rows).to_have_count(100)
        colors = page.locator('.problem-topic-list .topic-tag').evaluate_all(
            '(tags) => [...new Set(tags.map(tag => getComputedStyle(tag).backgroundColor))]')
        assert len(colors) == 1, colors
        page.get_by_role('button', name='Hide problem topics', exact=True).first.click()
        expect(page.locator('.problem-topic-list')).to_have_count(0)
        page.get_by_role('button', name='Show problem topics', exact=True).first.click()
        assert page.locator('.problem-topic-list').count() > 0
        assert not errors, errors
        print('PASS: premium overlays, filters and sorting, company scope, topic expansion, row links, Top 150 and responsive dialogs')
        print('Screenshots saved in',OUTPUT)
        browser.close()
finally:
    server.shutdown()
