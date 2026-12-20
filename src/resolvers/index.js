import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { CHECKS } from '../checks';
import { filterVisible, isJiraAdmin } from '../lib/visibility';
import { getChunked, getFindingStates, getStatus, setFindingState } from '../lib/store';
import { requestScan } from '../scan';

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
  const findings = visible.map((f) => ({ ...f, state: states[f.id]?.state || 'new', stateBy: states[f.id]?.by }));

  // Portfolio data is computed by the app across all projects, so only Jira admins see it.
  const [leaders, history] = isLeader ? await Promise.all([kvs.get('leaders'), kvs.get('history')]) : [null, null];

  return {
    status,
    meta,
    leaders,
    history: history || [],
    checks: CHECKS,
    isLeader,
    hiddenCount: all.length - visible.length,
    findings,
    teams: teams || [],
  };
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
