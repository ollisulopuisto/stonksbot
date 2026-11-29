// Offline NYSE core-session calendar. No holiday-service/network dependency.
// Source: https://www.nyse.com/trade/hours-calendars/ (checked 2026-11-29).
// Unknown years fail closed; refresh this table before 2029. Unscheduled
// exchange closures require WATCHLIST_CLOSED_DATES and a restart.
const holidays = {
  2026: ['01-01','01-19','02-16','04-03','05-25','06-19','07-03','09-07','11-26','12-25'],
  2027: ['01-01','01-18','02-15','03-26','05-31','06-18','07-05','09-06','11-25','12-24'],
  2028: ['01-17','02-21','04-14','05-29','06-19','07-04','09-04','11-23','12-25'],
};
const early = new Set(['2026-11-27','2026-12-24','2027-11-26','2028-07-03','2028-11-24']);
const formatter = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function usWatchSlot(now, closedDates = []) {
  const p = Object.fromEntries(formatter.formatToParts(now).map(x=>[x.type,x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  if (!holidays[p.year] || ['Sat','Sun'].includes(p.weekday) || holidays[p.year].includes(`${p.month}-${p.day}`) || closedDates.includes(date)) return null;
  const minute = Number(p.hour)*60+Number(p.minute), close=early.has(date)?13*60:16*60;
  // Five minutes after open, then two-hour slots. Never fetch before regular
  // open, during extended hours, or at/after an early/normal close.
  if (minute<575 || minute>=close) return null;
  return {date, key:`${date}:${Math.floor((minute-575)/120)}`};
}
