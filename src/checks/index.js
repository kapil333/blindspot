import { createHash } from 'crypto';
import { buildVectors, cosine, sharedTerms, surface, topTerms } from '../lib/text';
import { detectSignals, normalize } from '../lib/health';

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
      if (blocked.updatedAt < now - s.abandonedDays * DAY) continue;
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
  // Health labels say how work is going, not what area it belongs to.
  const ignore = new Set([...s.onTrackLabels, ...s.atRiskLabels].map(normalize));
  for (const i of ctx.workIssues) {
    if (i.isEpic || !i.assignee) continue;
    for (const c of i.components) addTo(`c:${i.project}:${c}`, `the ${c} component`, i.project, i);
    for (const l of i.labels) if (!ignore.has(normalize(l))) addTo(`l:${l}`, `"${l}" work`, i.project, i);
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
      severity: open >= 3 ? 'medium' : 'low',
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

// 4. Work tied to no goal. Goal links are optional: with no goals this check is off,
// and when most work is unlinked it reports one company-level gap instead of one
// finding per team. Per-team findings appear only when linking is the norm.
const LINKING_NORM = 0.5;

const noGoal = (ctx) => {
  if (!ctx.goals.length) return [];
  const { now } = ctx;
  const since = now - 30 * DAY;
  const linkedToGoal = (epic) => ctx.goalKeys.has(epic.parent) || epic.links.some((l) => ctx.goalKeys.has(l.key));

  const activeEpics = new Map();
  const byTeam = new Map();
  for (const i of ctx.workIssues) {
    if (i.isEpic || i.updatedAt < since) continue;
    if (!byTeam.has(i.project)) byTeam.set(i.project, { total: 0, unlinked: new Map() });
    const t = byTeam.get(i.project);
    t.total++;
    const epic = i.parent && ctx.byKey.get(i.parent);
    if (!epic?.isEpic || isDone(epic)) continue;
    activeEpics.set(epic.key, epic);
    if (!linkedToGoal(epic)) t.unlinked.set(epic.key, (t.unlinked.get(epic.key) || 0) + 1);
  }
  if (!activeEpics.size) return [];

  const linked = [...activeEpics.values()].filter(linkedToGoal);
  const linkedShare = linked.length / activeEpics.size;
  if (linkedShare < LINKING_NORM) {
    const unlinked = [...activeEpics.values()].filter((e) => !linkedToGoal(e));
    const teams = [...new Set(unlinked.map((e) => e.project))];
    return [{
      check: 'noGoal',
      severity: 'medium',
      title: `Only ${linked.length} of ${activeEpics.size} active epics ${linked.length === 1 ? 'is' : 'are'} linked to a company goal`,
      explanation: `Across ${teams.length} ${teams.length === 1 ? 'team' : 'teams'}, most active work is not connected to any goal, so nobody can see which work serves which priority. Linking each epic to the goal it supports makes goal health visible on the Leaders tab.`,
      teams,
      owner: null,
      evidence: unlinked.slice(0, 10).map((e) => e.key),
      metrics: { linked: linked.length, active: activeEpics.size },
    }];
  }

  const out = [];
  for (const [team, t] of byTeam) {
    if (!t.unlinked.size) continue;
    const share = [...t.unlinked.values()].reduce((a, b) => a + b, 0) / t.total;
    out.push({
      check: 'noGoal',
      severity: share >= 0.5 ? 'high' : share >= 0.2 ? 'medium' : 'low',
      title: `${pct(share)} of ${ctx.teamName(team)}'s recent work is tied to no goal`,
      explanation: `${t.unlinked.size} active ${t.unlinked.size === 1 ? 'epic is' : 'epics are'} not linked to any company goal, while most teams link their work. Either the work supports a goal that should be linked, or it is effort spent outside the company's stated priorities.`,
      teams: [team],
      owner: ctx.lead(team),
      evidence: [...t.unlinked.keys()],
      metrics: { share: Math.round(share * 100), epics: t.unlinked.size },
    });
  }
  return out;
};

// 5. Status vs. reality: what is reported (health, a due date, "in progress") against
// whether the work under it is actually moving. Three tiers, strongest first:
//   1. reported on track (label or health field) but stalled -> high
//   2. a due date ahead (within 30 days) but stalled         -> high within 14 days, else medium
//   3. simply "in progress" but nothing under it is moving   -> medium
// Past-due work is reported separately. Work reported at risk is never a mismatch.
const statusReality = (ctx) => {
  const { settings: s, now } = ctx;
  const out = [];
  const goalOf = (epic) => ctx.goals.find((g) => epic.parent === g.key || epic.links.some((l) => l.key === g.key));
  const goalEpics = (goal) => ctx.workIssues.filter((e) => e.isEpic && (e.parent === goal.key || e.links.some((l) => l.key === goal.key)));
  const flaggedEpics = new Set();

  const assess = (item, work) => {
    if (item.health === 'atRisk') return null;
    const open = work.filter((w) => !isDone(w));
    const stalled = open.filter((w) => days(now, w.movedAt) >= s.statusStallDays);
    const share = open.length ? stalled.length / open.length : 0;
    const lastTouch = Math.max(item.updatedAt, ...work.map((w) => w.updatedAt));
    if (lastTouch < now - s.abandonedDays * DAY) return null; // abandoned, not hidden
    const base = { open, stalled, share };
    if (item.due && item.due < now && open.length) return { ...base, kind: 'overdue' };
    if (open.length < 3) return null;
    if (item.health === 'onTrack' && share >= s.statusStallShare) return { ...base, kind: 'reported' };
    const dueIn = item.due ? Math.ceil((item.due - now) / DAY) : null;
    if (dueIn != null && dueIn <= 30 && share >= s.statusStallShare) return { ...base, kind: 'due', dueIn };
    if (item.statusCategory === 'indeterminate' && share >= 0.6) return { ...base, kind: 'inProgress' };
    return null;
  };

  const stalledLine = (r) => `${r.stalled.length} of its ${r.open.length} open issues have not changed status in ${s.statusStallDays} days or more.`;

  for (const epic of ctx.workIssues.filter((i) => i.isEpic && !isDone(i))) {
    const r = assess(epic, ctx.children.get(epic.key) || []);
    if (!r) continue;
    flaggedEpics.add(epic.key);
    const goal = goalOf(epic);
    const goalNote = goal
      ? ` It supports the goal "${goal.summary}" (${goal.key})${goal.health === 'onTrack' ? ', which is also reported on track' : ''}.`
      : '';
    const common = {
      check: 'statusReality',
      teams: [epic.project, ...(goal ? [goal.project] : [])],
      owner: epic.assignee || ctx.lead(epic.project),
      evidence: [epic.key, ...(goal ? [goal.key] : []), ...(r.kind === 'overdue' ? r.open : r.stalled).slice(0, 8).map((w) => w.key)],
      metrics: { open: r.open.length, stalled: r.stalled.length, kind: r.kind },
    };
    if (r.kind === 'reported') {
      out.push({ ...common, severity: 'high',
        title: `"${epic.summary}" is reported on track, but ${pct(r.share)} of its open work hasn't moved in ${s.statusStallDays}+ days`,
        explanation: `${epic.key} is marked on track (${epic.healthVia}). ${stalledLine(r)}${goalNote}` });
    } else if (r.kind === 'due') {
      out.push({ ...common, severity: r.dueIn <= 14 ? 'high' : 'medium',
        title: `"${epic.summary}" is due in ${r.dueIn} days, but ${pct(r.share)} of its open work hasn't moved in ${s.statusStallDays}+ days`,
        explanation: `${epic.key} is due on ${new Date(epic.due).toISOString().slice(0, 10)}. ${stalledLine(r)} At this pace the date looks unlikely.${goalNote}` });
    } else if (r.kind === 'inProgress') {
      out.push({ ...common, severity: 'medium',
        title: `"${epic.summary}" is in progress, but ${pct(r.share)} of its open work hasn't moved in ${s.statusStallDays}+ days`,
        explanation: `${epic.key} is "${epic.status}". ${stalledLine(r)} It may be quietly paused while still counted as active.${goalNote}` });
    } else {
      out.push({ ...common, severity: epic.health === 'onTrack' || goal ? 'high' : 'medium',
        title: `"${epic.summary}" is ${days(now, epic.due)} days past its due date with ${r.open.length} issues still open`,
        explanation: `${epic.key} was due ${days(now, epic.due)} days ago and is still "${epic.status}". Nobody has updated the date or the plan.${goalNote}` });
    }
  }

  for (const goal of ctx.goals.filter((g) => !isDone(g) && g.health === 'onTrack')) {
    const epics = goalEpics(goal);
    if (epics.some((e) => flaggedEpics.has(e.key))) continue;
    const r = assess(goal, epics.flatMap((e) => ctx.children.get(e.key) || []));
    if (!r || r.kind !== 'reported') continue;
    out.push({
      check: 'statusReality',
      severity: 'high',
      title: `Goal "${goal.summary}" is reported on track, but ${pct(r.share)} of the work behind it hasn't moved in ${s.statusStallDays}+ days`,
      explanation: `${goal.key} is marked on track (${goal.healthVia}). ${r.stalled.length} of ${r.open.length} open issues under its linked epics have not changed status in ${s.statusStallDays} days or more.`,
      teams: [goal.project, ...new Set(epics.map((e) => e.project))],
      owner: goal.assignee || ctx.lead(goal.project),
      evidence: [goal.key, ...r.stalled.slice(0, 8).map((w) => w.key)],
      metrics: { open: r.open.length, stalled: r.stalled.length, kind: 'reported' },
    });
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
      // Epics already linked to each other are known to both teams, so not a blind spot.
      if (ctx.byKey.get(docs[a].key)?.links.some((l) => l.key === docs[b].key)) continue;
      const sim = cosine(vectors[a], vectors[b]);
      const shared = sharedTerms(vectors[a], vectors[b]);
      if (sim < ctx.settings.overlapThreshold || shared.length < 2) continue;
      const [A, B] = [docs[a], docs[b]];
      out.push({
        check: 'overlap',
        severity: sim >= 0.45 ? 'high' : 'medium',
        title: `${ctx.teamName(A.project)} and ${ctx.teamName(B.project)} may be building the same thing`,
        explanation: `"${A.summary}" (${A.key}) and "${B.summary}" (${B.key}) describe very similar work: both mention ${shared.slice(0, 4).map(surface).join(', ')}. Neither epic links to the other.`,
        teams: [A.project, B.project],
        owner: ctx.byKey.get(A.key)?.assignee || ctx.lead(A.project),
        evidence: [A.key, B.key],
        metrics: { similarity: Math.round(sim * 100), sharedTerms: shared.map(surface) },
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
      severity: 'medium',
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

// Portfolio view for leaders: each goal's reported status next to what the work shows,
// and how much of each team's recent effort is tied to a goal.
const leadersView = (ctx, findings) => {
  const { settings: s, now } = ctx;
  const goalEpics = (goal) => ctx.workIssues.filter((e) => e.isEpic && (e.parent === goal.key || e.links.some((l) => l.key === goal.key)));
  const blockedKeys = new Set(findings.filter((f) => f.check === 'hiddenDependency').map((f) => f.evidence[1]));

  const goals = ctx.goals.map((g) => {
    const epics = goalEpics(g);
    const work = epics.flatMap((e) => ctx.children.get(e.key) || []);
    const open = work.filter((w) => !isDone(w));
    const stalled = open.filter((w) => days(now, w.movedAt) >= s.statusStallDays);
    const blocked = open.filter((w) => blockedKeys.has(w.key));
    const share = open.length ? stalled.length / open.length : 0;
    const overdue = epics.some((e) => e.due && e.due < now && !isDone(e));
    let actual;
    if (isDone(g)) actual = 'Done';
    else if (!epics.length) actual = 'No work linked';
    else if (share >= 0.7 || (share >= s.statusStallShare && blocked.length)) actual = 'Off track';
    else if (share >= s.statusStallShare || overdue || blocked.length) actual = 'At risk';
    else actual = 'On track';
    return {
      key: g.key,
      summary: g.summary,
      reported: g.health === 'onTrack' ? 'On track' : g.health === 'atRisk' ? 'At risk' : g.status,
      actual,
      epics: epics.map((e) => e.key),
      teams: [...new Set(epics.map((e) => e.project))],
      open: open.length,
      stalled: stalled.length,
      blocked: blocked.length,
    };
  });

  const order = ['Off track', 'At risk', 'On track', 'No work linked', 'Done'];
  goals.sort((a, b) => order.indexOf(a.actual) - order.indexOf(b.actual));

  const since = now - 30 * DAY;
  const linked = (epic) => ctx.goalKeys.has(epic.parent) || epic.links.some((l) => ctx.goalKeys.has(l.key));
  const effort = {};
  for (const i of ctx.workIssues) {
    if (i.isEpic || i.updatedAt < since) continue;
    const e = effort[i.project] || (effort[i.project] = { team: i.project, goal: 0, noGoal: 0, noEpic: 0 });
    const epic = i.parent && ctx.byKey.get(i.parent);
    if (!epic?.isEpic) e.noEpic++;
    else if (linked(epic)) e.goal++;
    else e.noGoal++;
  }
  return { goals, effort: Object.values(effort).sort((a, b) => (b.goal + b.noGoal + b.noEpic) - (a.goal + a.noGoal + a.noEpic)) };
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
  // People involved in each finding (assignees of its evidence), used to look up
  // their real Atlassian Teams at view time.
  const peopleOf = (f) => [...new Set([
    ...f.evidence.map((k) => ctx.byKey.get(k)?.assignee?.id),
    f.owner?.id,
  ].filter(Boolean))].slice(0, 12);
  const findings = Object.values(results).flat()
    .map((f) => ({ ...f, id: findingId(f), people: peopleOf(f) }))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
      || CHECK_RANK.indexOf(a.check) - CHECK_RANK.indexOf(b.check)
      || b.teams.length - a.teams.length);

  const leaders = leadersView(ctx, findings);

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
    leaders,
    epicIndex: ov.index,
    idf: ov.idf || {},
    meta: {
      goalProject: settings.goalProject,
      healthSignals: detectSignals(
        ctx.issues.filter((i) => i.isEpic || ctx.goalKeys.has(i.key)),
        settings,
        Object.fromEntries((snapshot.healthFields || []).map((f) => [f.id, f.name])),
      ),
      windowDays: settings.windowDays,
      maxPages: settings.maxPages,
      projectNames: Object.fromEntries(Object.values(snapshot.projects).map((p) => [p.key, p.name])),
      issues: snapshot.issues.length,
      pages: snapshot.pages ? snapshot.pages.length : null,
      goals: ctx.goals.length,
      counts: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.length])),
    },
  };
};
