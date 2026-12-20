import { runChecks } from '../src/checks';
import { DEFAULT_SETTINGS } from '../src/lib/store';
const snap = JSON.parse(require('fs').readFileSync('/tmp/blindspot-snapshot.json', 'utf8'));
for (const [label, settings] of [['WITH goals', DEFAULT_SETTINGS], ['NO goals', { ...DEFAULT_SETTINGS, goalProject: 'NOPE' }]]) {
  const r = runChecks(snap, settings);
  const by = (s) => r.findings.filter((f) => f.severity === s).length;
  console.log(`\n== ${label}: ${r.findings.length} findings (high ${by('high')}, medium ${by('medium')}) counts ${JSON.stringify(r.meta.counts)}`);
  for (const f of r.findings.filter((f) => ['high'].includes(f.severity) || f.check === 'noGoal')) console.log(`  [${f.severity}] ${f.check}: ${f.title}`);
}
