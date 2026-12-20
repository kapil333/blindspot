# Blindspot privacy policy

Last updated: December 20, 2026

Blindspot is a Forge app for Jira and Confluence. It finds problems that fall between teams, such as overlapping work, stalled work reported on track and cross-team blockers. This policy explains what data the app reads, what it stores and where.

## Where your data lives

Blindspot runs entirely on Atlassian's Forge platform. It has no external servers, sends no data outside Atlassian, and uses no third-party services or AI providers. The Rovo agent uses Atlassian's own Rovo service.

## What the app reads

- Jira issues updated within the scan window (90 days by default; a Jira administrator can choose 30 to 365 days), open epics and their child issues: summary, description, status, assignee, parent, links, labels, components and dates.
- Status and label change history of open issues, to tell whether work is moving.
- Jira field definitions, to recognise custom fields that record health (such as "Health" or "RAG status").
- Jira project names and project leads.
- Titles and text of the most recently edited Confluence pages (500 by default; a Jira administrator can choose 250 to 5,000), used only to find mentions of Jira issue keys. Page text is not stored.
- Atlassian Teams and goals, through the Teamwork Graph, read as the signed-in user.

## What the app stores

Blindspot stores the following in Forge storage, inside your Atlassian site's app storage:

- Findings from the latest scan, including Jira issue keys, issue summaries, and the Atlassian account IDs and display names of suggested owners.
- A compact index of open epics (key, project, summary and key terms) used to answer "is anyone already working on this?".
- Team summaries: project names, project leads and counts.
- The acknowledged or dismissed state of each finding, with the account ID of the user who set it.
- Counts of findings per scan, for the trend chart.

Each scan replaces the previous findings. Stored data is deleted when the app is uninstalled, in line with Forge storage behaviour.

## Who can see what

Every finding is checked against the viewing user's own Jira permissions. A user only sees findings whose evidence they can already open. Portfolio views are limited to Jira administrators.

## Your rights

Uninstalling Blindspot removes its stored data. For questions or data requests, contact the app owner using the support contact shown on the app's installation page.
