export const adfToText = (node) => {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfToText).join(node.type === 'doc' ? '\n' : ' ');
  return inner.replace(/\s+/g, ' ').trim();
};

// Common English words plus words every work item uses, which say nothing about
// what the work is actually about.
const STOP = new Set(`a an and are as at be been but by can could did do does for from had has have how i if in
into is it its may more most must no not of on or our out over should so some such than that the their them then
there these they this those through to too under up us use used using via was we were what when where which while
who why will with within without would you your also all any each per new add added adding update updated updating
fix fixed fixing create created creating make making support supports improve improving improvement implement
implementing implementation work working task tasks story stories epic issue issues feature features ticket need
needs needed should allow allows ensure user users team teams page pages based able get set run done etc via one
two three first phase part v1 v2 q1 q2 q3 q4 2025 2026 2027 please description summary acceptance criteria`.split(/\s+/));

const stem = (w) => w
  .replace(/(ies)$/, 'y')
  .replace(/(ing|ed|es)$/, '')
  .replace(/s$/, '');

// The first original word seen for each stem, so explanations can show real words.
const surfaceForms = new Map();
export const surface = (term) => surfaceForms.get(term) || term;

export const tokenize = (text) => (text || '')
  .toLowerCase()
  .replace(/https?:\/\/\S+/g, ' ')
  .split(/[^a-z0-9]+/)
  .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
  .map((w) => {
    const t = stem(w);
    if (!surfaceForms.has(t) || w.length < surfaceForms.get(t).length) surfaceForms.set(t, w);
    return t;
  })
  .filter((w) => w.length > 2 && !STOP.has(w));

// Builds TF-IDF vectors for a list of { id, text } documents.
export const buildVectors = (docs) => {
  const tfs = docs.map((d) => {
    const tf = new Map();
    for (const t of tokenize(d.text)) tf.set(t, (tf.get(t) || 0) + 1);
    return tf;
  });
  const df = new Map();
  for (const tf of tfs) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const n = docs.length;
  const idf = new Map([...df].map(([t, c]) => [t, Math.log((n + 1) / (c + 1)) + 1]));
  const vectors = tfs.map((tf) => {
    const v = new Map();
    for (const [t, c] of tf) v.set(t, (1 + Math.log(c)) * idf.get(t));
    const norm = Math.sqrt([...v.values()].reduce((s, x) => s + x * x, 0)) || 1;
    for (const [t, x] of v) v.set(t, x / norm);
    return v;
  });
  return { vectors, idf };
};

export const cosine = (a, b) => {
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  let s = 0;
  for (const [t, x] of small) if (big.has(t)) s += x * big.get(t);
  return s;
};

export const sharedTerms = (a, b, max = 6) => [...a.keys()]
  .filter((t) => b.has(t))
  .sort((x, y) => a.get(y) * b.get(y) - a.get(x) * b.get(x))
  .slice(0, max);

export const topTerms = (v, max = 30) => Object.fromEntries(
  [...v].sort((a, b) => b[1] - a[1]).slice(0, max).map(([t, x]) => [t, Math.round(x * 1000) / 1000])
);
