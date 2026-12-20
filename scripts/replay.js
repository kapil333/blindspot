import { runChecks } from '../src/checks';
import { DEFAULT_SETTINGS } from '../src/lib/store';
const snap = JSON.parse(require('fs').readFileSync('/tmp/blindspot-snapshot.json', 'utf8'));
// Simulate a site where nobody labels health: drop health signals from every issue.
const unlabelled = { ...snap, issues: snap.issues.map((i) => ({ ...i, health: null, healthVia: null })) };
for (const [label, data] of [['WITH health labels', snap], ['NO health labels', unlabelled]]) {
  const r = runChecks(data, DEFAULT_SETTINGS);
  console.log(`\n== ${label}`);
  for (const f of r.findings.filter((f) => f.check === 'statusReality')) console.log(`  [${f.severity}] ${f.title}\n      ${f.explanation}`);
}
