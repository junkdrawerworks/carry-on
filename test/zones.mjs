// The unit tests again in three time zones far from this machine's:  node test/zones.mjs
// Days, "yesterday" and the forecast's edge go by the phone's own clock, so a test that only holds in some zones would
// fail for someone elsewhere with nothing wrong. Samoa (UTC-11), India (UTC+5:30, a half hour) and the Line Islands
// (UTC+14, the first to reach a new day) between them catch a test that leans on where midnight falls. The random
// sequences on two phones run once already, in this machine's zone (they passed in all three when added); skipped
// here, the three runs take about 5 s rather than 18.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('unit.test.mjs', import.meta.url));
let failed = 0;
for (const zone of ['Pacific/Pago_Pago', 'Asia/Kolkata', 'Pacific/Kiritimati']) {
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=dot', '--test-skip-pattern=random sequences', file], { env: { ...process.env, TZ: zone }, encoding: 'utf8' });
  if (run.status === 0) { console.log(`${zone}: all pass`); continue; }
  failed++;
  console.log(`${zone}: failing\n${run.stdout}${run.stderr}`);
}
process.exit(failed ? 1 : 0);
