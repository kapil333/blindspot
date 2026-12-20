import { runChecks } from '../src/checks';
import { DEFAULT_SETTINGS } from '../src/lib/store';
const snap = JSON.parse(require('fs').readFileSync('/tmp/blindspot-snapshot.json', 'utf8'));
const r = runChecks(snap, DEFAULT_SETTINGS);
const by = (s) => r.findings.filter((f) => f.severity === s).length;
console.log(`high ${by('high')} medium ${by('medium')} low ${by('low')}`, JSON.stringify(r.meta.counts));
for (const f of r.findings.slice(0, 12)) console.log(`[${f.severity}] ${f.title}\n    ${f.explanation}`);
