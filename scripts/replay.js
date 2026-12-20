import { runChecks } from '../src/checks';
import { DEFAULT_SETTINGS } from '../src/lib/store';
const snap = JSON.parse(require('fs').readFileSync('/tmp/blindspot-snapshot.json', 'utf8'));
const r = runChecks(snap, DEFAULT_SETTINGS);
const by = (s) => r.findings.filter((f) => f.severity === s).length;
console.log(`high ${by('high')} medium ${by('medium')} low ${by('low')}`);
console.log(JSON.stringify(r.leaders.goals, null, 1));
console.log(r.leaders.effort.slice(0, 8));
