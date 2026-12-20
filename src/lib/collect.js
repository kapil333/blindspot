import api, { route } from '@forge/api';
import { adfToText } from './text';
import { HEALTH_FIELD_NAME, healthOf } from './health';

const DAY = 86400000;
const FIELDS = [
  'summary', 'description', 'issuetype', 'project', 'status', 'assignee', 'parent',
  'created', 'updated', 'statuscategorychangedate', 'duedate', 'labels', 'components',
  'issuelinks', 'resolutiondate',
];
// Demo-site only: an issue property can carry an intended age so a freshly seeded
// site shows realistic history. Real sites never have it and use real timestamps.
const DEMO_PROPERTY = 'blindspot.demo';

const jira = async (path, options) => {
  const res = await api.asApp().requestJira(path, options);
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
};

const searchAll = async (jql, limit, extraFields = []) => {
  const issues = [];
  let nextPageToken;
  do {
    const page = await jira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jql, fields: [...FIELDS, ...extraFields], properties: [DEMO_PROPERTY], maxResults: 100, nextPageToken }),
    });
    issues.push(...(page.issues || []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < limit);
  return issues.slice(0, limit);
};

const fieldValue = (v) => {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  return v.value || v.name || null;
};

const toIssue = (raw, now, healthFieldIds, settings) => {
  const f = raw.fields;
  const healthFields = {};
  for (const id of healthFieldIds) {
    const value = fieldValue(f[id]);
    if (value) healthFields[id] = value;
  }
  const demo = raw.properties?.[DEMO_PROPERTY];
  const updatedAt = demo?.updatedDaysAgo != null ? now - demo.updatedDaysAgo * DAY : Date.parse(f.updated);
  const movedAt = demo?.movedDaysAgo != null
    ? now - demo.movedDaysAgo * DAY
    : Date.parse(f.statuscategorychangedate || f.updated);
  const links = (f.issuelinks || []).map((l) => ({
    type: l.type?.name,
    direction: l.outwardIssue ? 'outward' : 'inward',
    key: (l.outwardIssue || l.inwardIssue)?.key,
  })).filter((l) => l.key);
  return {
    id: raw.id,
    hasDemoAge: demo?.movedDaysAgo != null,
    key: raw.key,
    project: f.project?.key,
    type: f.issuetype?.name,
    isEpic: f.issuetype?.name === 'Epic' || f.issuetype?.hierarchyLevel === 1,
    summary: f.summary || '',
    text: adfToText(f.description).slice(0, 1500),
    status: f.status?.name,
    statusCategory: f.status?.statusCategory?.key, // new | indeterminate | done
    assignee: f.assignee ? { id: f.assignee.accountId, name: (f.assignee.displayName || '').trim() } : null,
    parent: f.parent?.key || null,
    created: demo?.createdDaysAgo != null ? now - demo.createdDaysAgo * DAY : Date.parse(f.created),
    updatedAt,
    movedAt,
    due: f.duedate ? Date.parse(f.duedate) : null,
    labels: f.labels || [],
    healthFields,
    ...(() => {
      const h = healthOf(f.labels || [], Object.values(healthFields), settings);
      return { health: h.state, healthVia: h.via ? `${h.via.kind === 'label' ? 'label' : 'health field'} "${h.via.v}"` : null };
    })(),
    components: (f.components || []).map((c) => c.name),
    links,
  };
};

const fetchProjects = async () => {
  const projects = {};
  let startAt = 0;
  for (;;) {
    const page = await jira(route`/rest/api/3/project/search?expand=lead&maxResults=50&startAt=${startAt}`);
    for (const p of page.values || []) {
      projects[p.key] = {
        key: p.key,
        name: p.name,
        type: p.projectTypeKey,
        lead: p.lead ? { id: p.lead.accountId, name: (p.lead.displayName || '').trim() } : null,
      };
    }
    if (page.isLast || !page.values?.length) break;
    startAt += page.values.length;
  }
  return projects;
};

const fetchPages = async (limit) => {
  const pages = [];
  let cursor;
  try {
    do {
      const path = cursor
        ? route`/wiki/api/v2/pages?limit=100&body-format=storage&sort=-modified-date&cursor=${cursor}`
        : route`/wiki/api/v2/pages?limit=100&body-format=storage&sort=-modified-date`;
      const res = await api.asApp().requestConfluence(path);
      if (!res.ok) return pages.length ? pages : null;
      const data = await res.json();
      for (const p of data.results || []) {
        const body = p.body?.storage?.value || '';
        const keys = [...new Set(`${p.title} ${body}`.match(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/g) || [])];
        pages.push({ id: p.id, title: p.title, keys });
      }
      const next = data._links?.next;
      cursor = next ? new URL(next, 'https://x').searchParams.get('cursor') : null;
    } while (cursor && pages.length < limit);
  } catch (e) {
    console.warn('Confluence pages unavailable', e.message);
    return pages.length ? pages : null;
  }
  return pages;
};

// The last time each open issue's status or labels changed. Jira's own
// "statuscategorychangedate" misses moves within a category (In Progress ->
// Dev Done -> Peer Review are all "in progress"), which would make active work
// look stalled. The changelog sees every status change.
const fetchLastMoves = async (issues) => {
  const lastMove = new Map();
  for (let i = 0; i < issues.length; i += 1000) {
    const ids = issues.slice(i, i + 1000).map((x) => x.id);
    let nextPageToken;
    do {
      const page = await jira(route`/rest/api/3/changelog/bulkfetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ issueIdsOrKeys: ids, fieldIds: ['status', 'labels'], maxResults: 1000, nextPageToken }),
      });
      for (const log of page.issueChangeLogs || []) {
        for (const h of log.changeHistories || []) {
          const at = typeof h.created === 'number' ? h.created : Date.parse(h.created);
          if (at > (lastMove.get(log.issueId) || 0)) lastMove.set(log.issueId, at);
        }
      }
      nextPageToken = page.nextPageToken;
    } while (nextPageToken);
  }
  return lastMove;
};

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, (i + 1) * n));

// Select-style custom fields whose names suggest they record health, e.g. "RAG Status".
const fetchHealthFields = async () => {
  try {
    const fields = await jira(route`/rest/api/3/field`);
    return fields
      .filter((f) => f.custom && HEALTH_FIELD_NAME.test(f.name) && ['option', 'string'].includes(f.schema?.type))
      .slice(0, 5)
      .map((f) => ({ id: f.id, name: f.name }));
  } catch (e) {
    console.warn('Field list unavailable', e.message);
    return [];
  }
};

export const collect = async (settings) => {
  const now = Date.now();
  const [projects, serverInfo, healthFields] = await Promise.all([
    fetchProjects(),
    jira(route`/rest/api/3/serverInfo`),
    fetchHealthFields(),
  ]);
  const healthFieldIds = healthFields.map((f) => f.id);
  const searchAll2 = (jql, limit) => searchAll(jql, limit, healthFieldIds);

  const byKey = new Map();
  const add = (raws) => raws.forEach((r) => { if (!byKey.has(r.key)) byKey.set(r.key, toIssue(r, now, healthFieldIds, settings)); });

  // 1. Recent work, plus every open epic regardless of age.
  add(await searchAll2(
    `updated >= -${settings.windowDays}d OR (issuetype = Epic AND statusCategory != Done) ORDER BY updated DESC`,
    settings.maxIssues,
  ));

  // 2. Children of open epics, including stalled ones that fell out of the window.
  const openEpics = [...byKey.values()].filter((i) => i.isEpic && i.statusCategory !== 'done').map((i) => i.key);
  for (const keys of chunk(openEpics, 40)) {
    add(await searchAll2(`parent in (${keys.join(',')})`, settings.maxIssues));
  }

  // 3. Goals, from the goals project when it exists.
  if (projects[settings.goalProject]) {
    add(await searchAll2(`project = "${settings.goalProject}"`, 500));
  }

  // 4. Issues on the far side of "blocks" links, which are often stalled.
  const missing = new Set();
  for (const i of byKey.values()) {
    for (const l of i.links) if (/block/i.test(l.type || '') && !byKey.has(l.key)) missing.add(l.key);
  }
  for (const keys of chunk([...missing], 50)) {
    try {
      add(await searchAll2(`key in (${keys.join(',')})`, 100));
    } catch (e) {
      console.warn('Could not load linked issues', e.message);
    }
  }

  // 5. Exact last movement for open work, so moves within "in progress" count.
  const open = [...byKey.values()].filter((i) => i.statusCategory !== 'done' && !i.hasDemoAge && i.id);
  try {
    const lastMove = await fetchLastMoves(open.slice(0, 5000));
    for (const i of open) {
      const at = lastMove.get(i.id);
      if (at && at > i.movedAt) i.movedAt = at;
    }
  } catch (e) {
    console.warn('Changelog unavailable, using status category dates', e.message);
  }

  const pages = await fetchPages(settings.maxPages);
  return {
    now,
    baseUrl: serverInfo.baseUrl,
    projects,
    issues: [...byKey.values()],
    healthFields,
    pages,
  };
};
