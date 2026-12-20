import { kvs, WhereConditions } from '@forge/kvs';
import { DEFAULT_AT_RISK, DEFAULT_ON_TRACK } from './health';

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
  maxPages: 500,
  // Work with no activity for this long is treated as abandoned, whatever the scan window.
  abandonedDays: 90,
  goalProject: 'GOAL',
  onTrackLabels: DEFAULT_ON_TRACK,
  atRiskLabels: DEFAULT_AT_RISK,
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

// Values an admin can choose on the settings dialog. Presets keep a scan within
// Forge's 15-minute limit for a queue consumer.
export const SETTING_OPTIONS = {
  windowDays: [30, 60, 90, 180, 365],
  maxPages: [250, 500, 1000, 2000, 5000],
};

export const saveSettings = async (input) => {
  const current = await getSettings();
  const next = { ...current };
  for (const key of Object.keys(SETTING_OPTIONS)) {
    if (input[key] != null) {
      const value = Number(input[key]);
      if (!SETTING_OPTIONS[key].includes(value)) throw new Error(`Invalid value for ${key}`);
      next[key] = value;
    }
  }
  if (input.goalProject != null) {
    const key = String(input.goalProject).trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(key)) throw new Error('Goals project key must look like a Jira project key, e.g. GOAL');
    next.goalProject = key;
  }
  for (const key of ['onTrackLabels', 'atRiskLabels']) {
    if (input[key] != null) {
      const list = (Array.isArray(input[key]) ? input[key] : String(input[key]).split(','))
        .map((l) => String(l).trim()).filter(Boolean);
      if (list.length > 40 || list.some((l) => l.length > 50)) throw new Error('Use up to 40 labels, each under 50 characters');
      next[key] = [...new Set(list)];
    }
  }
  next.reviewed = true;
  await kvs.set('settings', next);
  return next;
};

export const getSettings = async () => {
  const stored = (await kvs.get('settings')) || {};
  const settings = { ...DEFAULT_SETTINGS, ...stored };
  // Earlier versions stored a single on-track label.
  if (stored.onTrackLabel && !stored.onTrackLabels) settings.onTrackLabels = [...new Set([stored.onTrackLabel, ...DEFAULT_ON_TRACK])];
  delete settings.onTrackLabel;
  return settings;
};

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
