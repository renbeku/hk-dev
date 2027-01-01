import test from 'node:test';
import assert from 'node:assert/strict';
import { exactMomentOf, localDay, localTime } from '../src/zone.js';
test('exact wall clock skips spring time gaps and preserves valid times, including midnight', () => {
  const day = '2027-03-28', tz = 'Europe/Berlin';
  for (const m of [120,135,150,165]) assert.equal(exactMomentOf(day,m,tz),null);
  for (const m of [60,75,90,105,180,195,210,225]) { const at=exactMomentOf(day,m,tz); assert.ok(at); assert.equal(localDay(at,tz),day); }
  const midnight=exactMomentOf(day,1440,tz); assert.equal(localDay(midnight,tz),'2027-03-29'); assert.equal(localTime(midnight,tz),'00:00');
  assert.ok(exactMomentOf('2027-10-31',150,tz));
  assert.ok(exactMomentOf(day,150,'Asia/Yerevan'));
});
