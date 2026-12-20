import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { CHECKS } from '../checks';
import { filterVisible, isJiraAdmin } from '../lib/visibility';
import { SETTING_OPTIONS, getChunked, getFindingStates, getSettings, getStatus, saveSettings, setFindingState } from '../lib/store';
import { requestScan } from '../scan';
import { withRealTeams } from '../lib/teamwork';

const resolver = new Resolver();

resolver.define('getOverview', async () => {
  const [status, meta, teams, isLeader] = await Promise.all([
    getStatus(),
    kvs.get('scan:meta'),
    kvs.get('teams'),
    isJiraAdmin(),
  ]);
  if (!meta) return { status, checks: CHECKS, isLeader, findings: [], teams: [] };

  const [all, states] = await Promise.all([getChunked('findings'), getFindingStates()]);
  const visible = await filterVisible(all);
  const findings = (await withRealTeams(visible, meta.projectNames))
    .map((f) => ({ ...f, state: states[f.id]?.state || 'new', stateBy: states[f.id]?.by }));

  // Portfolio data is computed by the app across all projects, so only Jira admins see it.
  const [leaders, history] = isLeader ? await Promise.all([kvs.get('leaders'), kvs.get('history')]) : [null, null];

  // After the first scan, admins get a one-time prompt to review detected health signals.
  const reviewSuggested = isLeader && !(await getSettings()).reviewed && Boolean(meta.healthSignals);

  return {
    status,
    meta,
    reviewSuggested,
    leaders,
    history: history || [],
    checks: CHECKS,
    isLeader,
    hiddenCount: all.length - visible.length,
    findings,
    teams: teams || [],
  };
});

resolver.define('getSettings', async () => ({
  settings: await getSettings(),
  options: SETTING_OPTIONS,
  signals: (await kvs.get('scan:meta'))?.healthSignals || null,
}));

resolver.define('saveSettings', async ({ payload }) => {
  // Settings change the scan for everyone, so only Jira admins may save them.
  if (!(await isJiraAdmin())) throw new Error('Only Jira administrators can change Blindspot settings.');
  return saveSettings(payload || {});
});

resolver.define('runScan', async () => requestScan('manual'));

resolver.define('getStatus', async () => getStatus());

resolver.define('setFindingState', async ({ payload, context }) => {
  const { id, state } = payload;
  if (!['new', 'acknowledged', 'dismissed'].includes(state)) throw new Error('Invalid state');
  await setFindingState(id, { state, by: context.accountId, at: Date.now() });
  return { id, state };
});

export const handler = resolver.getDefinitions();
