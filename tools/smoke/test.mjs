// Driver: runs every stage in its own node process with a hard timeout, so a
// hung SwiftShader frame can never wedge the whole suite.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
let stages = [
  '1-menu', '2-settings', '3-controls', '4-game', '5-shoot', '6-flash',
  '7-pistol', '8-mp5', '9-awm', '10-shop', '11-zombies', '12-wave',
];

if (process.argv.length > 2) stages = process.argv.slice(2);
let failed = 0;
const report = [];
for (const s of stages) {
  let ok = false, detail = '', dt = '0', attempts = 0;
  while (attempts < 2 && !ok) {
    attempts++;
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [path.join(dir, 'stage.mjs'), s], {
      cwd: dir, timeout: 80000, encoding: 'utf8',
    });
    dt = ((Date.now() - t0) / 1000).toFixed(1);
    // a killed stage leaves its chrome behind — clean up before the next one
    spawnSync('pkill', ['-9', '-f', 'chrom[e]'], { encoding: 'utf8' });
    ok = r.status === 0;
    detail = '';
    if (r.error) { detail = 'TIMEOUT/KILL: ' + r.error.message; ok = false; }
    else {
      try {
        const last = (r.stdout || '').trim().split('\n').pop();
        const j = JSON.parse(last);
        if (j.errors?.length) { detail = j.errors.join(' | '); ok = false; }
      } catch { detail = (r.stdout || '').slice(-300) + (r.stderr || '').slice(-300); if (r.status !== 0) ok = false; }
    }
    if (!ok && attempts < 2) console.error(`  ↻ ${s} failed (${detail || 'timeout'}) — retry`);
  }
  report.push(`${ok ? '✓' : '✗'} ${s} (${dt}s${attempts > 1 ? `, try${attempts}` : ''})${detail ? ' — ' + detail : ''}`);
  if (!ok) failed++;
}
console.log(report.join('\n'));
console.log(failed ? `\nFAILED: ${failed}/${stages.length}` : `\nPASSED: ${stages.length}/${stages.length}`);
process.exit(failed ? 1 : 0);
