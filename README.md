# Blindspot

**Atlassian shows you what each team is doing. Blindspot tells you what nobody noticed.**

Blindspot is a Forge app for Jira and Confluence. It scans recent work across every project and surfaces the problems that fall between teams: two teams building the same thing, work reported on track that has quietly stalled, cross-team blockers nobody is moving, and effort tied to no company goal. Built for Atlassian Codegeist 2026 (Apps for Business Teams).

## What it finds

| Check | What it catches |
| --- | --- |
| Overlapping work | Epics in different teams that describe the same thing and aren't linked |
| Status vs. reality | Work labelled on track while most of its open issues haven't moved in 10+ days |
| Hidden dependency | A "blocks" link across teams where the blocker hasn't moved for 7+ days |
| Work tied to no goal | Share of a team's recent work in epics linked to no company goal |
| Single point of knowledge | An area where one person has done all the work |
| Spread too thin | A team moving work in many epics with few people |
| Undocumented decision | A large epic no Confluence page mentions |

## Where it shows up

- **Jira global page** (Apps > Blindspot): findings with evidence, filters, acknowledge and dismiss; a Teams tab; and a Leaders tab with goals reported vs. actual, where effort goes, team hotspots and a trend.
- **Rovo agent** "Blindspot": ask "Is anyone already working on X?", "What are the biggest blind spots?" or "What is at risk for my team?". Its four actions are reusable by other agents.

## Privacy and permissions

- Runs entirely on Forge. No external servers, no third-party AI. Eligible for Runs on Atlassian.
- Every finding is checked against the viewer's own Jira permissions: you only see findings whose evidence you can already open.
- No per-person scores or rankings. See [PRIVACY.md](PRIVACY.md).

## How it works

1. A scan (daily, or **Scan now**) runs in a Forge queue consumer as the app. It reads issues updated in the scan window (90 days by default), open epics and their children, goals, cross-team blockers and recent Confluence pages (500 by default). Jira admins can change both, plus the goals project key and on-track label, under **Scan settings**.
2. Seven pure check functions turn that snapshot into findings, stored in Forge storage.
3. The page and the Rovo actions read findings through a permission filter that asks Jira, as the current user, which evidence issues they can see.

Nothing needs configuring. Goals are optional: they come from a Jira project with the key `GOAL` (one issue per goal, epics linked to it), and every other check works without them. Reported health is read from labels such as `on-track`, `green` or `at-risk`, or from a custom field named like "Health" or "RAG"; without any of these, Blindspot falls back to due dates and in-progress status. Workflow stage names don't matter: Blindspot uses Jira's status categories and each issue's full status history.

## Development

```sh
npm install
forge deploy -e development
forge install --site <your-site>.atlassian.net -p Jira
```

`scripts/seed_demo.py` plants a demo story (overlap, stalled on-track epic, cross-team blocker, goals) on a test site. It stores intended ages in a `blindspot.demo` issue property so freshly seeded work looks weeks old; the scan reads that property only when present, and real sites use real timestamps.

`scripts/local-scan.js` runs the scan and checks from a terminal against a site, using an API token, for fast tuning.
