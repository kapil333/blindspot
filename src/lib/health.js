// Reported health ("on track", "at risk") as teams express it: labels or a select
// custom field such as "Health" or "RAG". Matching ignores case, spaces, hyphens
// and underscores, so "On_Track", "on track" and "on-track" are the same.

export const DEFAULT_ON_TRACK = ['on-track', 'green', 'healthy', 'rag-green', 'good'];
export const DEFAULT_AT_RISK = ['at-risk', 'off-track', 'amber', 'yellow', 'red', 'rag-amber', 'rag-red', 'blocked', 'behind'];

export const normalize = (text) => String(text || '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-');

// Custom fields whose name suggests they record health.
export const HEALTH_FIELD_NAME = /health|rag|traffic|confidence|status colou?r|delivery status|project status/i;

// Returns { state: 'onTrack' | 'atRisk' | null, via: the label or field value that said so }.
// "At risk" wins when both appear: a team being honest about risk is never a mismatch.
export const healthOf = (labels, fieldValues, settings) => {
  const onTrack = new Set(settings.onTrackLabels.map(normalize));
  const atRisk = new Set(settings.atRiskLabels.map(normalize));
  const signals = [...labels.map((l) => ({ v: l, kind: 'label' })), ...fieldValues.map((v) => ({ v, kind: 'field' }))];
  const risk = signals.find((x) => atRisk.has(normalize(x.v)));
  if (risk) return { state: 'atRisk', via: risk };
  const ok = signals.find((x) => onTrack.has(normalize(x.v)));
  if (ok) return { state: 'onTrack', via: ok };
  return { state: null, via: null };
};

// Summarises which health signals exist, so admins can confirm them in settings.
export const detectSignals = (items, settings, fieldNames) => {
  const onTrack = new Set(settings.onTrackLabels.map(normalize));
  const atRisk = new Set(settings.atRiskLabels.map(normalize));
  const known = (v) => (onTrack.has(v) ? 'onTrack' : atRisk.has(v) ? 'atRisk' : null);
  const labels = new Map();
  const fields = new Map();
  for (const i of items) {
    for (const l of i.labels) labels.set(l, (labels.get(l) || 0) + 1);
    for (const [fieldId, value] of Object.entries(i.healthFields || {})) {
      const key = `${fieldId}|${value}`;
      fields.set(key, (fields.get(key) || 0) + 1);
    }
  }
  const labelRows = [...labels].map(([label, count]) => ({ label, count, meaning: known(normalize(label)) }));
  return {
    recognisedLabels: labelRows.filter((r) => r.meaning).sort((a, b) => b.count - a.count).slice(0, 10),
    otherLabels: labelRows.filter((r) => !r.meaning).sort((a, b) => b.count - a.count).slice(0, 8),
    fieldValues: [...fields].map(([key, count]) => {
      const [fieldId, value] = key.split('|');
      return { field: fieldNames[fieldId] || fieldId, value, count, meaning: known(normalize(value)) };
    }).sort((a, b) => b.count - a.count).slice(0, 12),
  };
};
