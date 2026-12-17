import test from 'node:test';
import assert from 'node:assert/strict';
import { marketSession, usSession } from '../src/eodhd-symbols.js';

test('session checks reuse one formatter per time zone without caching the answer', (t) => {
  const make = Intl.DateTimeFormat;
  const zones = [];
  t.mock.method(Intl, 'DateTimeFormat', function (...args) {
    zones.push(args[1].timeZone);
    return new make(...args);
  });
  const instant = value => Date.parse(value);
  // UTC times change with daylight saving; the local session edges stay put.
  for (const [day, usOpen, usClose, helOpen, xetraOpen] of [
    ['2026-02-02', '14:30', '21:00', '08:00', '08:00'],
    ['2026-07-06', '13:30', '20:00', '07:00', '07:00'],
  ]) {
    const at = time => instant(`${day}T${time}:00Z`);
    assert.equal(usSession(at(usOpen) - 1), false);
    assert.equal(usSession(at(usOpen)), true);
    assert.equal(usSession(at(usClose)), false);
    assert.equal(marketSession(at(helOpen) - 1, 'NOKIA.HE'), false);
    assert.equal(marketSession(at(helOpen), 'NOKIA.HE'), true);
    assert.equal(marketSession(at(xetraOpen) - 1, 'EUNL.XETRA'), false);
    assert.equal(marketSession(at(xetraOpen), 'EUNL.XETRA'), true);
  }
  assert.deepEqual(zones.sort(), ['America/New_York', 'Europe/Berlin', 'Europe/Helsinki']);
});
