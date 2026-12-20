import { collect } from '../src/lib/collect';
import { runChecks } from '../src/checks';
import { DEFAULT_SETTINGS } from '../src/lib/store';

(async () => {
  const t = Date.now();
  const snap = await collect(DEFAULT_SETTINGS);
  console.log(`collected ${snap.issues.length} issues, ${snap.pages?.length} pages, ${Object.keys(snap.projects).length} projects in ${Date.now() - t} ms`);
  const r = runChecks(snap, DEFAULT_SETTINGS);
  console.log('meta', JSON.stringify(r.meta));
  for (const f of r.findings) console.log(`[${f.severity}] ${f.check}: ${f.title}  <${f.evidence.slice(0, 4).join(',')}>`);
  require('fs').writeFileSync('/tmp/blindspot-snapshot.json', JSON.stringify(snap));
})().catch((e) => { console.error(e); process.exit(1); });
