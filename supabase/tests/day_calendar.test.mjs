// The site's own day count around the Gen 1 launch, in the time zones that get it wrong first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const url = new URL('../../src/utils/dayCalc.ts', import.meta.url).href;
const LAUNCH = Date.parse('2027-01-01T00:00:00Z');
const HOUR = 3600000;

/** Day index and hours to the next day, at each hour offset from launch, in a time zone. */
function run(tz, hours) {
  const code = `import(${JSON.stringify(url)}).then((m) => console.log(JSON.stringify(${JSON.stringify(hours)}.map((h) => {
    const t = ${LAUNCH} + h * ${HOUR}; const c = m.getTimeUntilNextDay(t); return [m.getDayIndex(t), c.hours]; }))))`;
  return JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }));
}

for (const tz of ['America/Phoenix', 'UTC', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
  test(`${tz}: Gen 1 starts exactly at launch and the countdown points at it`, () => {
    const [before, after] = run(tz, [-1, 0]);
    assert.deepEqual(before, [365, 1]);
    assert.equal(after[0], 366);
  });
  test(`${tz}: every day index shows up once, in order, and the countdown is never over`, () => {
    const hours = Array.from({ length: 24 * 6 }, (_, i) => i - 60);
    const rows = run(tz, hours);
    rows.forEach(([index, left], i) => {
      if (i && index !== rows[i - 1][0]) assert.equal(index, rows[i - 1][0] + 1);
      const at = rows[i + left];
      if (left > 0 && at) assert.equal(at[0], index + 1, `${tz} hour ${hours[i]}: next day in ${left}h`);
    });
  });
}
