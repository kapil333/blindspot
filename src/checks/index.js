import { createHash } from 'crypto';
import { buildVectors, cosine, sharedTerms, topTerms } from '../lib/text';

const DAY = 86400000;
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
// Within a severity, problems between teams come first: they are the ones nobody owns.
const CHECK_RANK = ['overlap', 'statusReality', 'hiddenDependency', 'noGoal', 'spreadThin', 'singlePoint', 'undocumented'];
const pct = (x) => `${Math.round(x * 100)}%`;
const days = (now, t) => Math.floor((now - t) / DAY);
const isDone = (i) => i.statusCategory === 'done';

export const CHECKS = {
  overlap: 'Overlapping work',
  statusReality: 'Status vs. reality',
  hiddenDependency: 'Hidden dependency',
  noGoal: 'Work tied to no goal',
  singlePoint: 'Single point of knowledge',
  spreadThin: 'Spread too thin',
  undocumented: 'Undocumented decision',
};

const buildContext = (snapshot, settings) => {
  const { issues, projects, now } = snapshot;
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const children = new Map();
  for (const i of issues) {
    if (i.parent && byKey.get(i.parent)?.isEpic) {
      if (!children.has(i.parent)) children.set(i.parent, []);
      children.get(i.parent).push(i);
    }
  }
  const teamName = (key) => projects[key]?.name || key;
  const lead = (key) => projects[key]?.lead || null;
  const goals = issues.filter((i) => i.project === settings.goalProject);
  const goalKeys = new Set(goals.map((g) => g.key));
  const workIssues = issues.filter((i) => i.project !== settings.goalProject);
  return { ...snapshot, settings, byKey, children, teamName, lead, goals, goalKeys, workIssues, now };
};

// 1. Spread too thin: a team touching many epics with few people.
const spreadThin = (ctx) => {
  const { settings: s, now } = ctx;
  const since = now - s.thinWindowDays * DAY;
  const byTeam = new Map();
  for (const i of ctx.workIssues) {
    if (i.isEpic || i.updatedAt < since || !i.parent || !ctx.byKey.get(i.parent)?.isEpic) continue;
    if (!byTeam.has(i.project)) byTeam.set(i.project, { epics: new Set(), people: new Set() });
    const t = byTeam.get(i.project);
    t.epics.add(i.parent);
    if (i.assignee) t.people.add(i.assignee.id);
  }
  const out = [];
  for (const [team, t] of byTeam) {
    const ratio = t.epics.size / Math.max(t.people.size, 1);
    if (t.epics.size < s.thinMinEpics || ratio <= s.thinEpicsPerPerson) continue;
    out.push({
      check: 'spreadThin',
      severity: ratio > 1.5 ? 'high' : 'medium',
      title: `${ctx.teamName(team)} is split across ${t.epics.size} epics with ${t.people.size} ${t.people.size === 1 ? 'person' : 'people'}`,
      explanation: `In the last ${s.thinWindowDays} days, ${ctx.teamName(team)} moved work in ${t.epics.size} different epics. With ${ratio.toFixed(1)} epics per person, context switching is likely slowing every one of them.`,
      teams: [team],
      owner: ctx.lead(team),
      evidence: [...t.epics],
      metrics: { epics: t.epics.size, people: t.people.size },
    });
  }
  return out;
};

// 2. Hidden dependency: cross-team "blocks" links where the blocker isn't moving.
const hiddenDependency = (ctx) => {
  const { settings: s, now } = ctx;
  const out = [];
  const seen = new Set();
  for (const a of ctx.workIssues) {
    for (const l of a.links) {
      if (!/block/i.test(l.type || '')) continue;
      const [blocker, blocked] = l.direction === 'outward' ? [a, ctx.byKey.get(l.key)] : [ctx.byKey.get(l.key), a];
      if (!blocker || !blocked || blocker.project === blocked.project) continue;
      const pair = `${blocker.key}>${blocked.key}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      const stalled = days(now, blocker.movedAt);
      if (isDone(blocker) || isDone(blocked) || stalled < s.blockerStallDays) continue;
      // Someone must still care about the blocked work, or this is abandoned, not hidden.
      if (blocked.updatedAt < now - s.windowDays * DAY) continue;
      const active = blocked.statusCategory === 'indeterminate';
      out.push({
        check: 'hiddenDependency',
        severity: active ? 'high' : 'medium',
        title: `${ctx.teamName(blocked.project)} is waiting on ${ctx.teamName(blocker.project)}: ${blocker.key} hasn't moved in ${stalled} days`,
        explanation: `${blocked.key} "${blocked.summary}" is blocked by ${blocker.key} "${blocker.summary}", owned by ${ctx.teamName(blocker.project)}. The blocker has been in "${blocker.status}" for ${stalled} days${active ? ' while the blocked work is already in progress' : ''}.`,
        teams: [blocker.project, blocked.project],
        owner: blocker.assignee || ctx.lead(blocker.project),
        evidence: [blocker.key, blocked.key],
        metrics: { stalledDays: stalled },
      });
    }
  }
  return out;
};

// 3. Single point of knowledge: an area only one person has ever worked on.
const singlePoint = (ctx) => {
  const { settings: s } = ctx;
  const areas = new Map();
  const addTo = (id, label, team, issue) => {
    if (!areas.has(id)) areas.set(id, { label, team, issues: [], people: new Map() });
    const a = areas.get(id);
    a.issues.push(issue);
    a.people.set(issue.assignee.id, issue.assignee);
  };
  const ignore = new Set([s.onTrackLabel]);
  for (const i of ctx.workIssues) {
    if (i.isEpic || !i.assignee) continue;
    for (const c of i.components) addTo(`c:${i.project}:${c}`, `the ${c} component`, i.project, i);
    for (const l of i.labels) if (!ignore.has(l)) addTo(`l:${l}`, `"${l}" work`, i.project, i);
    if (i.parent && ctx.byKey.get(i.parent)?.isEpic) {
      addTo(`e:${i.parent}`, `${i.parent} "${ctx.byKey.get(i.parent).summary}"`, i.project, i);
    }
  }
  const out = [];
  const flagged = new Set();
  for (const [id, a] of areas) {
    if (a.people.size !== 1 || a.issues.length < s.singlePointMinIssues) continue;
    const person = [...a.people.values()][0];
    const keySet = a.issues.map((i) => i.key).sort().join(',');
    if (flagged.has(keySet)) continue;
    flagged.add(keySet);
    const open = a.issues.filter((i) => !isDone(i)).length;
    out.push({
      check: 'singlePoint',
      severity: open >= 3 ? 'high' : 'medium',
      title: `Only ${person.name} has worked on ${a.label}`,
      explanation: `All ${a.issues.length} issues in ${a.label} were handled by one person, and ${open} are still open. If ${person.name} is away, nobody else has context on this area.`,
      teams: [a.team],
      owner: ctx.lead(a.team),
      evidence: [...(id.startsWith('e:') ? [id.slice(2)] : []), ...a.issues.slice(0, 10).map((i) => i.key)],
      metrics: { issues: a.issues.length, open },
    });
  }
  return out;
};

// 4. Work tied to no goal.
const noGoal = (ctx) => {
  if (!ctx.goals.length) return [];
  const { now } = ctx;
  const since = now - 30 * DAY;
  const linkedToGoal = (epic) => ctx.goalKeys.has(epic.parent) || epic.links.some((l) => ctx.goalKeys.has(l.key));
  const byTeam = new Map();
  for (const i of ctx.workIssues) {
    if (i.isEpic || i.updatedAt < since) continue;
    if (!byTeam.has(i.project)) byTeam.set(i.project, { total: 0, unlinked: new Map() });
    const t = byTeam.get(i.project);
    t.total++;
    const epic = i.parent && ctx.byKey.get(i.parent);
    if (epic?.isEpic && !isDone(epic) && !linkedToGoal(epic)) t.unlinked.set(epic.key, (t.unlinked.get(epic.key) || 0) + 1);
  }
  const out = [];
  for (const [team, t] of byTeam) {
    if (!t.unlinked.size) continue;
    const share = [...t.unlinked.values()].reduce((a, b) => a + b, 0) / t.total;
    out.push({
      check: 'noGoal',
      severity: share >= 0.3 ? 'high' : share >= 0.1 ? 'medium' : 'low',
      title: `${pct(share)} of ${ctx.teamName(team)}'s recent work is tied to no goal`,
      explanation: `${t.unlinked.size} active ${t.unlinked.size === 1 ? 'epic is' : 'epics are'} not linked to any company goal. Either the work supports a goal that should be linked, or it is effort spent outside the company's stated priorities.`,
      teams: [team],
      owner: ctx.lead(team),
      evidence: [...t.unlinked.keys()],
      metrics: { share: Math.round(share * 100), epics: t.unlinked.size },
    });
  }
  return out;
};

// 5. Status vs. reality: reported on track, but the work has stopped moving.
const statusReality = (ctx) => {
  const { settings: s, now } = ctx;
  const out = [];
  const candidates = ctx.issues.filter((i) => (i.isEpic || ctx.goalKeys.has(i.key)) && !isDone(i));
  for (const item of candidates) {
    const onTrack = item.labels.includes(s.onTrackLabel);
    let work = ctx.children.get(item.key) || [];
    if (ctx.goalKeys.has(item.key)) {
      const epics = ctx.workIssues.filter((e) => e.isEpic && (e.parent === item.key || e.links.some((l) => l.key === item.key)));
      work = epics.flatMap((e) => ctx.children.get(e.key) || []);
    }
    const open = work.filter((w) => !isDone(w));
    const stalled = open.filter((w) => days(now, w.movedAt) >= s.statusStallDays);
    const share = open.length ? stalled.length / open.length : 0;
    const overdue = item.due && item.due < now;
    const team = item.project;
    // Ignore abandoned work: nothing on it or under it changed within the scan window.
    const lastTouch = Math.max(item.updatedAt, ...work.map((w) => w.updatedAt));
    if (lastTouch < now - s.windowDays * DAY) continue;
    if (onTrack && open.length >= 3 && share >= s.statusStallShare) {
      out.push({
        check: 'statusReality',
        severity: 'high',
        title: `"${item.summary}" is reported on track, but ${pct(share)} of its open work hasn't moved in ${s.statusStallDays}+ days`,
        explanation: `${item.key} is labelled "${s.onTrackLabel}". ${stalled.length} of its ${open.length} open issues have not changed status in ${s.statusStallDays} days or more${overdue ? ', and its due date has passed' : ''}. The reported status no longer matches the work.`,
        teams: [team],
        owner: item.assignee || ctx.lead(team),
        evidence: [item.key, ...stalled.slice(0, 8).map((w) => w.key)],
        metrics: { open: open.length, stalled: stalled.length },
      });
    } else if (overdue && open.length) {
      out.push({
        check: 'statusReality',
        severity: onTrack ? 'high' : 'medium',
        title: `"${item.summary}" is ${days(now, item.due)} days past its due date with ${open.length} issues still open`,
        explanation: `${item.key} was due ${days(now, item.due)} days ago and is still "${item.status}". Nobody has updated the date or the plan.`,
        teams: [team],
        owner: item.assignee || ctx.lead(team),
        evidence: [item.key, ...open.slice(0, 8).map((w) => w.key)],
        metrics: { overdueDays: days(now, item.due), open: open.length },
      });
    }
  }
  return out;
};

// 6. Overlapping work: different teams' epics describing the same thing.
export const epicDocuments = (ctx) => ctx.workIssues
  .filter((i) => i.isEpic && !isDone(i))
  .map((e) => ({
    key: e.key,
    project: e.project,
    summary: e.summary,
    text: [e.summary, e.summary, e.text, ...(ctx.children.get(e.key) || []).map((c) => c.summary)].join(' '),
  }));

const overlap = (ctx) => {
  const docs = epicDocuments(ctx);
  if (docs.length < 2) return { findings: [], index: [] };
  const { vectors, idf } = buildVectors(docs);
  const out = [];
  for (let a = 0; a < docs.length; a++) {
    for (let b = a + 1; b < docs.length; b++) {
      if (docs[a].project === docs[b].project) continue;
      const sim = cosine(vectors[a], vectors[b]);
      const shared = sharedTerms(vectors[a], vectors[b]);
      if (sim < ctx.settings.overlapThreshold || shared.length < 2) continue;
      const [A, B] = [docs[a], docs[b]];
      out.push({
        check: 'overlap',
        severity: sim >= 0.45 ? 'high' : 'medium',
        title: `${ctx.teamName(A.project)} and ${ctx.teamName(B.project)} may be building the same thing`,
        explanation: `"${A.summary}" (${A.key}) and "${B.summary}" (${B.key}) describe very similar work: both mention ${shared.slice(0, 4).join(', ')}. Neither epic links to the other.`,
        teams: [A.project, B.project],
        owner: ctx.byKey.get(A.key)?.assignee || ctx.lead(A.project),
        evidence: [A.key, B.key],
        metrics: { similarity: Math.round(sim * 100), sharedTerms: shared },
      });
    }
  }
  // Compact index so the agent can answer "is anyone already working on X?".
  const index = docs.map((d, i) => ({ key: d.key, project: d.project, summary: d.summary, terms: topTerms(vectors[i]) }));
  const idfTop = Object.fromEntries([...new Set(index.flatMap((d) => Object.keys(d.terms)))].map((t) => [t, idf.get(t)]));
  return { findings: out, index, idf: idfTop };
};

// 7. Undocumented decision: big epics with no Confluence page behind them.
const undocumented = (ctx) => {
  if (!ctx.pages) return [];
  const mentioned = new Set(ctx.pages.flatMap((p) => p.keys));
  const out = [];
  for (const e of ctx.workIssues) {
    if (!e.isEpic || isDone(e)) continue;
    const kids = ctx.children.get(e.key) || [];
    if (kids.length < ctx.settings.undocMinChildren) continue;
    if (mentioned.has(e.key) || kids.some((k) => mentioned.has(k.key))) continue;
    out.push({
      check: 'undocumented',
      severity: kids.length >= 2 * ctx.settings.undocMinChildren ? 'high' : 'medium',
      title: `"${e.summary}" has ${kids.length} issues but no Confluence page`,
      explanation: `${e.key} is a large body of work, yet no Confluence page mentions it or any of its issues. The decisions behind it live only in tickets and conversations.`,
      teams: [e.project],
      owner: e.assignee || ctx.lead(e.project),
      evidence: [e.key],
      metrics: { issues: kids.length },
    });
  }
  return out;
};

const findingId = (f) => createHash('sha1').update(`${f.check}|${[...f.evidence].sort().join(',')}`).digest('hex').slice(0, 16);

export const runChecks = (snapshot, settings) => {
  const ctx = buildContext(snapshot, settings);
  const ov = overlap(ctx);
  const results = {
    spreadThin: spreadThin(ctx),
    hiddenDependency: hiddenDependency(ctx),
    singlePoint: singlePoint(ctx),
    noGoal: noGoal(ctx),
    statusReality: statusReality(ctx),
    overlap: ov.findings,
    undocumented: undocumented(ctx),
  };
  const findings = Object.values(results).flat()
    .map((f) => ({ ...f, id: findingId(f) }))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
      || CHECK_RANK.indexOf(a.check) - CHECK_RANK.indexOf(b.check)
      || b.teams.length - a.teams.length);

  const teams = Object.values(snapshot.projects)
    .map((p) => {
      const issues = ctx.workIssues.filter((i) => i.project === p.key);
      return {
        key: p.key,
        name: p.name,
        lead: p.lead,
        activeEpics: issues.filter((i) => i.isEpic && !isDone(i)).length,
        recentIssues: issues.filter((i) => !i.isEpic && i.updatedAt >= ctx.now - 30 * DAY).length,
        contributors: new Set(issues.filter((i) => i.assignee).map((i) => i.assignee.id)).size,
      };
    })
    .filter((t) => t.activeEpics || t.recentIssues);

  return {
    findings,
    teams,
    epicIndex: ov.index,
    idf: ov.idf || {},
    meta: {
      issues: snapshot.issues.length,
      pages: snapshot.pages ? snapshot.pages.length : null,
      goals: ctx.goals.length,
      counts: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.length])),
    },
  };
};
