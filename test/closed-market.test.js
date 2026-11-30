import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCard } from '../src/bot.js';
const us = asOf => ({symbol:'AAPL',name:'Apple',price:106,currency:'USD',asOf:new Date(asOf).toISOString(),source:'Finnhub',fixture:false,priceKind:'us-quote',history:[]});
// 2026-11-30 is a Monday. 14:30Z = 09:30 ET (open), 21:00Z = 16:00 ET (close).
test('real-time US quote older than 15 min is STALE during the regular session', () => {
  const now = Date.parse('2026-11-30T17:00:00Z');
  assert.match(buildCard(us(now - 3600000), now).text, /STALE/);
  assert.doesNotMatch(buildCard(us(now - 60000), now).text, /STALE/);
});
test('real-time US quote is not STALE after the close, before the open or at the weekend (#27)', () => {
  const closes = Date.parse('2026-11-30T21:00:00Z');
  for (const now of [closes + 3 * 3600000, Date.parse('2026-12-01T13:00:00Z'), Date.parse('2026-11-29T15:00:00Z')]) {
    assert.doesNotMatch(buildCard(us(closes - 60000), now).text, /STALE/, new Date(now).toISOString());
  }
});
test('session edges: open at 09:30 ET, closed at 16:00 ET', () => {
  const open = Date.parse('2026-11-30T14:30:00Z'), close = Date.parse('2026-11-30T21:00:00Z');
  assert.match(buildCard(us(open - 3600000), open + 1000).text, /STALE/);
  assert.doesNotMatch(buildCard(us(open - 3600000), open - 60000).text, /STALE/);
  assert.match(buildCard(us(close - 3600000), close - 60000).text, /STALE/);
  assert.doesNotMatch(buildCard(us(close - 3600000), close).text, /STALE/);
});
test('closure never hides future-time, daily-close or demo labels', () => {
  const now = Date.parse('2026-11-29T15:00:00Z');
  assert.match(buildCard(us(now + 120000), now).text, /INVALID TIME/);
  assert.match(buildCard({...us(now - 3600000), fixture: true, priceKind: undefined,
    history: [{date:'2026-11-25',close:100},{date:'2026-11-26',close:106}]}, now).text, /DEMO/);
});
