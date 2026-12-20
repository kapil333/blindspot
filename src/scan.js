import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { collect } from './lib/collect';
import { runChecks } from './checks';
import { getSettings, getStatus, setChunked, setStatus } from './lib/store';

const queue = new Queue({ key: 'blindspot-scan' });
const STALE_RUN_MS = 20 * 60 * 1000;

export const requestScan = async (trigger) => {
  const status = await getStatus();
  if (status.state === 'running' && Date.now() - status.at < STALE_RUN_MS) return status;
  await setStatus({ state: 'running', trigger });
  await queue.push({ body: { trigger } });
  return getStatus();
};

export const scanWorker = async (event) => {
  const started = Date.now();
  try {
    const settings = await getSettings();
    const snapshot = await collect(settings);
    const result = runChecks(snapshot, settings);
    await setChunked('findings', result.findings);
    await setChunked('epicIndex', result.epicIndex, 100);
    await kvs.set('idf', result.idf);
    await kvs.set('teams', result.teams);
    await kvs.set('leaders', result.leaders);
    // Keep a short history of finding counts so leaders can see the trend.
    const bySeverity = (sev) => result.findings.filter((f) => f.severity === sev).length;
    const history = ((await kvs.get('history')) || []).slice(-29);
    history.push({ at: Date.now(), high: bySeverity('high'), medium: bySeverity('medium'), low: bySeverity('low') });
    await kvs.set('history', history);
    await kvs.set('scan:meta', { ...result.meta, baseUrl: snapshot.baseUrl, finishedAt: Date.now(), tookMs: Date.now() - started });
    await setStatus({ state: 'done', trigger: event.body?.trigger });
  } catch (e) {
    console.error('Scan failed', e);
    await setStatus({ state: 'failed', error: String(e.message || e).slice(0, 300) });
  }
};

export const scheduledScan = async () => {
  await requestScan('schedule');
  return { statusCode: 204 };
};
