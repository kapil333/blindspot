"""Seeds a small, realistic story on a fresh site with real timestamps only (no demo
ages), to test what a judge sees on a new site.

Usage: SITE=https://you.atlassian.net ATL_EMAIL=you@example.com python3 scripts/seed_fresh.py
Created items are recorded in scripts/seed-fresh-created.json for cleanup.
"""
import base64, json, os, urllib.request, urllib.error

SITE = os.environ['SITE']
TOKEN = open(os.path.expanduser('~/.atlassian-token')).read().strip()
AUTH = 'Basic ' + base64.b64encode(f"{os.environ['ATL_EMAIL']}:{TOKEN}".encode()).decode()
OUT = os.path.join(os.path.dirname(__file__), 'seed-fresh-created.json')
CREATED = {'site': SITE, 'issues': [], 'projects': [], 'pages': []}


def call(method, path, body=None):
    req = urllib.request.Request(SITE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': AUTH, 'Accept': 'application/json', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'{method} {path} -> {e.code}: {e.read().decode()[:400]}')


def adf(text):
    return {'type': 'doc', 'version': 1, 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': text}]}]}


ME = None


def project(key, name):
    try:
        call('GET', f'/rest/api/3/project/{key}')
        print(f'{key} exists')
        return
    except RuntimeError:
        pass
    call('POST', '/rest/api/3/project', {
        'key': key, 'name': name, 'projectTypeKey': 'software', 'leadAccountId': ME,
        'projectTemplateKey': 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban',
    })
    CREATED['projects'].append(key)
    print(f'created project {key}')


def issue(project_key, itype, summary, desc='', parent=None, in_progress=False):
    fields = {'project': {'key': project_key}, 'issuetype': {'name': itype}, 'summary': summary, 'assignee': {'accountId': ME}}
    if desc: fields['description'] = adf(desc)
    if parent: fields['parent'] = {'key': parent}
    key = call('POST', '/rest/api/3/issue', {'fields': fields})['key']
    CREATED['issues'].append(key)
    if in_progress:
        ts = call('GET', f'/rest/api/3/issue/{key}/transitions')['transitions']
        t = [t for t in ts if t['to']['statusCategory']['key'] == 'indeterminate']
        if t: call('POST', f'/rest/api/3/issue/{key}/transitions', {'transition': {'id': t[0]['id']}})
    print(f'  {key}  {summary}')
    return key


def link(kind, inward, outward):
    call('POST', '/rest/api/3/issueLink', {'type': {'name': kind}, 'inwardIssue': {'key': inward}, 'outwardIssue': {'key': outward}})


def main():
    global ME
    ME = call('GET', '/rest/api/3/myself')['accountId']
    project('MOB', 'Mobile')
    project('MKT', 'Marketing')
    project('GOAL', 'Company Goals')

    print('Goal')
    goal = issue('GOAL', 'Task', 'Grow repeat purchases by 15%', 'FY27 company goal.')

    print('Overlap: both teams build a notification preference center')
    mob = issue('MOB', 'Epic', 'In-app notification preferences',
                'Let customers choose push, email and SMS notifications, set quiet hours and unsubscribe per channel.')
    for s in ['Notification preferences settings screen', 'Store notification preferences per channel',
              'Quiet hours for push notifications', 'Unsubscribe from a notification channel']:
        issue('MOB', 'Story', s, parent=mob, in_progress=s.startswith('Store'))
    mkt = issue('MKT', 'Epic', 'Email and SMS notification preferences center',
                'Preference center where customers manage email and SMS notifications, quiet hours and channel unsubscribe.')
    for s in ['Preference center page for email and SMS', 'Persist notification preferences per channel',
              'Respect quiet hours in SMS sends', 'One-click unsubscribe per channel']:
        issue('MKT', 'Story', s, parent=mkt, in_progress=s.startswith('Persist'))
    link('Relates', goal, mob)

    print('Cross-team blocker (becomes a finding only after 7 days without movement)')
    api = issue('MOB', 'Task', 'Expose a preferences API for other channels')
    link('Blocks', api, CREATED['issues'][-3])  # MOB API blocks a Marketing story

    print('Large epic with no Confluence page')
    big = issue('MKT', 'Epic', 'Spring campaign launch', 'Plan and launch the spring campaign across channels.')
    for n in range(1, 11):
        issue('MKT', 'Task', f'Spring campaign task {n}', parent=big)

    print('Confluence page documenting the mobile epic')
    space = call('GET', '/wiki/api/v2/spaces?keys=MFS')['results'][0]['id']
    page = call('POST', '/wiki/api/v2/pages', {
        'spaceId': space, 'status': 'current', 'title': 'Notification preferences: decisions',
        'body': {'representation': 'storage', 'value': f'<p>Decisions for {mob}: preferences are stored per channel.</p>'},
    })
    CREATED['pages'].append(page['id'])
    print(f"done: {len(CREATED['issues'])} issues, projects {CREATED['projects']}, pages {CREATED['pages']}")


if __name__ == '__main__':
    try:
        main()
    finally:
        json.dump(CREATED, open(OUT, 'w'), indent=2)
