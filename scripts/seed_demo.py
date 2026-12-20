"""Plants a demo story on the Forge demo site so every Blindspot check has a clear case.

Creates epics and issues in existing projects, a Company Goals project, links and a
Confluence page. Intended ages are stored in the `blindspot.demo` issue property, which
the scan reads only when present (real sites never have it).

Usage: ATL_EMAIL=you@example.com python3 scripts/seed_demo.py
Created keys are written to scripts/seed-created.json for cleanup.
"""
import base64, json, os, sys, time, urllib.request, urllib.error

SITE = os.environ.get('SITE', 'https://one-atlas-k1b8r.atlassian.net')
TOKEN = open(os.path.expanduser('~/.atlassian-token')).read().strip()
AUTH = 'Basic ' + base64.b64encode(f"{os.environ['ATL_EMAIL']}:{TOKEN}".encode()).decode()
CREATED = {'issues': [], 'projects': [], 'pages': []}

P = {  # demo personas already on the site
    'alana': '60ad2d2a06bf0c006a42fa84', 'mitch': '60ad2eb506bf0c006a432a17', 'ada': '60ad31159e21bd0071e67bfa',
    'jennifer': '60ad301a5c7373006939113f', 'cassi': '60ad32ec411c2200684cd355', 'emma': '60ad34a79e21bd0071e6f4db',
    'kevin': '60ad35d906bf0c006a441102', 'max': '60ad3708411c2200684d57fd', 'ryan': '60ad37a4ad76ea0070d7fdf8',
}


def call(method, path, body=None, ok=(200, 201, 204)):
    req = urllib.request.Request(SITE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': AUTH, 'Accept': 'application/json', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        msg = e.read().decode()[:400]
        raise RuntimeError(f'{method} {path} -> {e.code}: {msg}')


def adf(text):
    return {'type': 'doc', 'version': 1, 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': text}]}]}


def issue(project, itype, summary, desc='', assignee=None, parent=None, labels=None, due=None, demo=None, status=None):
    fields = {'project': {'key': project}, 'issuetype': {'name': itype}, 'summary': summary}
    if desc: fields['description'] = adf(desc)
    if assignee: fields['assignee'] = {'accountId': P[assignee]}
    if parent: fields['parent'] = {'key': parent}
    if labels: fields['labels'] = labels
    if due: fields['duedate'] = due
    key = call('POST', '/rest/api/3/issue', {'fields': fields})['key']
    CREATED['issues'].append(key)
    if status: transition(key, status)
    if demo: call('PUT', f'/rest/api/3/issue/{key}/properties/blindspot.demo', demo)
    print(f'  {key}  {summary}')
    return key


def transition(key, category):
    ts = call('GET', f'/rest/api/3/issue/{key}/transitions')['transitions']
    match = [t for t in ts if t['to']['statusCategory']['key'] == category]
    if match:
        call('POST', f'/rest/api/3/issue/{key}/transitions', {'transition': {'id': match[0]['id']}})


def link(blocker, blocked, kind='Blocks'):
    call('POST', '/rest/api/3/issueLink', {'type': {'name': kind}, 'outwardIssue': {'key': blocked}, 'inwardIssue': {'key': blocker}} if kind != 'Blocks'
         else {'type': {'name': 'Blocks'}, 'inwardIssue': {'key': blocker}, 'outwardIssue': {'key': blocked}})


def ensure_goal_project():
    try:
        call('GET', '/rest/api/3/project/GOAL')
        print('GOAL project exists')
        return
    except RuntimeError:
        pass
    me = call('GET', '/rest/api/3/myself')['accountId']
    call('POST', '/rest/api/3/project', {
        'key': 'GOAL', 'name': 'Company Goals', 'projectTypeKey': 'business', 'leadAccountId': me,
        'projectTemplateKey': 'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking',
        'description': 'FY27 company goals. Epics link to the goal they support.',
    })
    CREATED['projects'].append('GOAL')
    print('created GOAL project')


def main():
    ensure_goal_project()
    print('Goals')
    g_engage = issue('GOAL', 'Task', 'Grow weekly mobile engagement by 20%', 'FY27 company goal owned by Product.', 'ada', labels=['on-track'], demo={'updatedDaysAgo': 3})
    g_checkout = issue('GOAL', 'Task', 'Cut checkout drop-off from 32% to 20%', 'FY27 company goal owned by Commerce.', 'jennifer', labels=['on-track'], demo={'updatedDaysAgo': 4})
    issue('GOAL', 'Task', 'Launch the partner marketplace in two regions', 'FY27 company goal owned by Partnerships.', 'alana', demo={'updatedDaysAgo': 6})

    print('Overlap: Mobile Dev and Marketing Software both build a notification preference center')
    e_mob = issue('MOBL', 'Epic', 'Notification preference center for customers',
                  'Let customers choose which push, email and SMS notifications they receive, set quiet hours and unsubscribe per channel. Store preferences centrally so every channel respects them.',
                  'mitch', demo={'updatedDaysAgo': 1})
    for s, who, st, d in [('Design notification preference settings screen', 'emma', 'indeterminate', 2),
                          ('Store per-channel notification preferences (push, email, SMS)', 'mitch', 'indeterminate', 1),
                          ('Quiet hours for push notifications', 'kevin', 'new', 3),
                          ('Unsubscribe from a notification channel in one tap', 'emma', 'new', 5)]:
        issue('MOBL', 'Story', s, assignee=who, parent=e_mob, status=st, demo={'updatedDaysAgo': d, 'movedDaysAgo': d})
    e_msd = issue('MSD', 'Epic', 'Email and SMS notification preferences center',
                  'Build a preference center where customers manage email and SMS notification preferences, quiet hours and channel unsubscribe, so campaign sends respect customer preferences.',
                  'alana', demo={'updatedDaysAgo': 2})
    for s, who, st, d in [('Preference center page for email and SMS notifications', 'cassi', 'indeterminate', 2),
                          ('Persist customer notification preferences per channel', 'max', 'indeterminate', 3),
                          ('Respect quiet hours in SMS campaign sends', 'cassi', 'new', 4),
                          ('One-click unsubscribe per notification channel', 'max', 'new', 6)]:
        issue('MSD', 'Story', s, assignee=who, parent=e_msd, status=st, demo={'updatedDaysAgo': d, 'movedDaysAgo': d})
    link(g_engage, e_mob, 'Relates')

    print('Status vs. reality: checkout epic reported on track, work stalled')
    e_chk = issue('TD', 'Epic', 'Checkout payment retry flow',
                  'Retry failed card payments automatically and offer a fallback payment method so customers do not abandon checkout.',
                  'jennifer', labels=['on-track'], due='2027-01-15', demo={'updatedDaysAgo': 2})
    stalled_child = None
    for s, who, st, moved in [('Retry failed card payments with exponential backoff', 'ryan', 'indeterminate', 17),
                              ('Fallback payment method picker on failure', 'jennifer', 'indeterminate', 15),
                              ('Payment retry analytics events', 'ryan', 'new', 21),
                              ('Error copy for declined payments', 'ada', 'new', 19),
                              ('Load test the retry queue', 'ryan', 'new', 14),
                              ('Feature flag for payment retry rollout', 'jennifer', 'indeterminate', 3)]:
        k = issue('TD', 'Story', s, assignee=who, parent=e_chk, status=st, demo={'updatedDaysAgo': moved, 'movedDaysAgo': moved})
        stalled_child = stalled_child or k
    link(g_checkout, e_chk, 'Relates')

    print('Hidden dependency: checkout blocked by a Platform API nobody is moving')
    plat = issue('PLAT', 'Task', 'Expose payment tokenization API for checkout retries',
                 'Checkout needs a token endpoint to retry cards without re-entering details.', 'mitch', status='new',
                 demo={'updatedDaysAgo': 12, 'movedDaysAgo': 12})
    link(plat, stalled_child)

    print('Spread too thin: Mobile Program split across five epics with two people')
    for name, child in [('Android 15 readiness', 'Update target SDK and test on Android 15'),
                        ('Offline mode for order history', 'Cache last 20 orders for offline viewing'),
                        ('Accessibility audit fixes', 'Fix contrast and screen reader labels on home'),
                        ('In-app review prompt', 'Show review prompt after third successful order'),
                        ('Deep links from marketing emails', 'Route email deep links to product pages')]:
        e = issue('MP', 'Epic', name, f'{name} for the mobile app.', 'alana', demo={'updatedDaysAgo': 2})
        issue('MP', 'Story', child, assignee='kevin' if len(CREATED['issues']) % 2 else 'cassi', parent=e,
              status='indeterminate', demo={'updatedDaysAgo': 3, 'movedDaysAgo': 3})

    print('Confluence page documenting the mobile epic (so it is not flagged as undocumented)')
    space = call('GET', '/wiki/api/v2/spaces?keys=MD')['results'][0]['id']
    page = call('POST', '/wiki/api/v2/pages', {
        'spaceId': space, 'status': 'current', 'title': 'Notification preference center: decisions',
        'body': {'representation': 'storage', 'value': f'<p>Decision record for {e_mob}. Preferences are stored per channel and respected by all senders.</p>'},
    })
    CREATED['pages'].append(page['id'])

    json.dump(CREATED, open(os.path.join(os.path.dirname(__file__), 'seed-created.json'), 'w'), indent=2)
    print(f"done: {len(CREATED['issues'])} issues, projects {CREATED['projects']}, pages {CREATED['pages']}")


if __name__ == '__main__':
    try:
        main()
    finally:
        json.dump(CREATED, open(os.path.join(os.path.dirname(__file__), 'seed-created.json'), 'w'), indent=2)
