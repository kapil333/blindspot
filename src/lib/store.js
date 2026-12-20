import { kvs, WhereConditions } from '@forge/kvs';

// Forge KVS values are size-limited, so large arrays are split across keys:
// `<prefix>:meta` holds the chunk count and `<prefix>:<n>` holds each chunk.
const CHUNK = 50;

export const setChunked = async (prefix, items, size = CHUNK) => {
  const oldMeta = await kvs.get(`${prefix}:meta`);
  const chunks = Math.ceil(items.length / size);
  for (let i = 0; i < chunks; i++) {
    await kvs.set(`${prefix}:${i}`, items.slice(i * size, (i + 1) * size));
  }
  for (let i = chunks; i < (oldMeta?.chunks || 0); i++) {
    await kvs.delete(`${prefix}:${i}`);
  }
  await kvs.set(`${prefix}:meta`, { chunks, count: items.length });
};

export const getChunked = async (prefix) => {
  const meta = await kvs.get(`${prefix}:meta`);
  if (!meta) return [];
  const parts = await Promise.all(
    Array.from({ length: meta.chunks }, (_, i) => kvs.get(`${prefix}:${i}`))
  );
  return parts.flatMap((p) => p || []);
};

export const DEFAULT_SETTINGS = {
  windowDays: 90,
  maxIssues: 5000,
  goalProject: 'GOAL',
  onTrackLabel: 'on-track',
  thinWindowDays: 14,
  thinMinEpics: 4,
  thinEpicsPerPerson: 0.8,
  blockerStallDays: 7,
  singlePointMinIssues: 8,
  statusStallDays: 10,
  statusStallShare: 0.4,
  overlapThreshold: 0.3,
  undocMinChildren: 10,
  leaderGroup: '',
};

export const getSettings = async () => ({ ...DEFAULT_SETTINGS, ...((await kvs.get('settings')) || {}) });

export const getStatus = async () => (await kvs.get('scan:status')) || { state: 'never' };
export const setStatus = (status) => kvs.set('scan:status', { ...status, at: Date.now() });

export const getFindingStates = async () => {
  const states = {};
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith('state:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) states[r.key.slice(6)] = r.value;
    cursor = page.nextCursor;
  } while (cursor);
  return states;
};

export const setFindingState = (id, value) => kvs.set(`state:${id}`, value);
