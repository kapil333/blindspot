import { kvs } from '@forge/kvs';
import { CHECKS } from './checks';
import { tokenize } from './lib/text';
import { filterVisible, visibleIssueKeys } from './lib/visibility';
import { getChunked, getFindingStates } from './lib/store';
import { withRealTeams } from './lib/teamwork';

const notScanned = { message: 'Blindspot has not scanned this site yet. Open Apps > Blindspot in Jira and click "Run first scan".' };

const teamMatches = (teams, query, names) => {
  if (!query) return true;
  const q = query.toLowerCase();
  return teams.some((t) => t.toLowerCase() === q || (names[t] || '').toLowerCase().includes(q));
};

const loadVisibleFindings = async () => {
  const meta = await kvs.get('scan:meta');
  if (!meta) return null;
  const [all, states, teams] = await Promise.all([getChunked('findings'), getFindingStates(), kvs.get('teams')]);
  const names = Object.fromEntries((teams || []).map((t) => [t.key, t.name]));
  const visible = (await filterVisible(all)).filter((f) => states[f.id]?.state !== 'dismissed');
  return { meta, names, findings: await withRealTeams(visible, meta.projectNames) };
};

const describe = (f, names, baseUrl) => ({
  id: f.id,
  type: CHECKS[f.check],
  severity: f.severity,
  title: f.title,
  explanation: f.explanation,
  teams: f.teams.map((t) => names[t] || t),
  atlassianTeamsInvolved: (f.realTeams || []).map((t) => t.name),
  suggestedOwner: f.owner?.name || null,
  evidence: f.evidence.map((k) => ({ key: k, url: `${baseUrl}/browse/${k}` })),
});

export const getFindingsAction = async (payload) => {
  console.log('getFindingsAction', JSON.stringify(payload || {}).slice(0, 300));
  const data = await loadVisibleFindings();
  if (!data) return notScanned;
  const { team, check, severity } = payload || {};
  const checkKey = check && Object.keys(CHECKS).find((k) => k.toLowerCase() === check.toLowerCase() || CHECKS[k].toLowerCase().includes(check.toLowerCase()));
  const matches = data.findings
    .filter((f) => teamMatches(f.teams, team, data.names))
    .filter((f) => !checkKey || f.check === checkKey)
    .filter((f) => !severity || f.severity === severity.toLowerCase());
  return {
    lastScan: new Date(data.meta.finishedAt).toISOString(),
    total: matches.length,
    findings: matches.slice(0, 15).map((f) => describe(f, data.names, data.meta.baseUrl)),
  };
};

export const explainFindingAction = async (payload) => {
  console.log('explainFindingAction', JSON.stringify(payload || {}).slice(0, 300));
  const data = await loadVisibleFindings();
  if (!data) return notScanned;
  const f = data.findings.find((x) => x.id === payload?.findingId);
  if (!f) return { message: 'No finding with that id is visible to you.' };
  return { ...describe(f, data.names, data.meta.baseUrl), metrics: f.metrics };
};

export const checkBeforeStartingAction = async (payload) => {
  console.log('checkBeforeStartingAction', JSON.stringify(payload || {}).slice(0, 300));
  const meta = await kvs.get('scan:meta');
  if (!meta) return notScanned;
  const [index, idf, teams] = await Promise.all([getChunked('epicIndex'), kvs.get('idf'), kvs.get('teams')]);
  const names = Object.fromEntries((teams || []).map((t) => [t.key, t.name]));
  const terms = [...new Set(tokenize(payload?.topic || ''))];
  if (!terms.length) return { message: 'Describe the work you plan to start in a few words.' };

  const q = new Map(terms.map((t) => [t, idf?.[t] || 1]));
  const qNorm = Math.sqrt([...q.values()].reduce((s, x) => s + x * x, 0)) || 1;
  const scored = index
    .map((d) => {
      let s = 0;
      const hits = [];
      for (const [t, w] of q) if (d.terms[t]) { s += (w / qNorm) * d.terms[t]; hits.push(t); }
      return { ...d, score: s, hits };
    })
    .filter((d) => d.score >= 0.12 && d.hits.length)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const visible = await visibleIssueKeys(scored.map((d) => d.key));
  const results = scored.filter((d) => visible.has(d.key)).slice(0, 5).map((d) => ({
    epic: d.key,
    summary: d.summary,
    team: names[d.project] || d.project,
    match: Math.round(Math.min(d.score, 1) * 100),
    sharedTerms: d.hits,
    url: `${meta.baseUrl}/browse/${d.key}`,
  }));
  return results.length
    ? { related: results }
    : { related: [], message: 'No open epic you can see looks similar to this work.' };
};

export const teamSnapshotAction = async (payload) => {
  console.log('teamSnapshotAction', JSON.stringify(payload || {}).slice(0, 300));
  const data = await loadVisibleFindings();
  if (!data) return notScanned;
  const teams = (await kvs.get('teams')) || [];
  const q = (payload?.team || '').toLowerCase();
  const team = teams.find((t) => t.key.toLowerCase() === q || t.name.toLowerCase().includes(q));
  if (!team) return { message: `No team matching "${payload?.team}". Teams: ${teams.map((t) => t.name).join(', ')}` };
  const findings = data.findings.filter((f) => f.teams.includes(team.key));
  return {
    team: team.name,
    lead: team.lead?.name || null,
    activeEpics: team.activeEpics,
    issuesUpdatedLast30Days: team.recentIssues,
    contributors: team.contributors,
    openFindings: findings.slice(0, 10).map((f) => describe(f, data.names, data.meta.baseUrl)),
  };
};
