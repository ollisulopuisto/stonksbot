// Explicit interoperability aliases only. Never guess suffixes or currencies.
export function eodhdSymbol(input){
 const symbol=String(input).toUpperCase();
 if(symbol==='EUNL')return 'EUNL.XETRA';
 return symbol.replace(/\.DE$/,'.XETRA');
}
export const markets={HE:{mic:'XHEL',currency:'EUR',zone:'Europe/Helsinki',start:600,end:1110,label:'Helsinki'},XETRA:{mic:'XETR',currency:'EUR',zone:'Europe/Berlin',start:540,end:1050,label:'Xetra'}};
export function marketFor(symbol){return markets[eodhdSymbol(symbol).split('.').at(-1)];}
export const eodhdSupported=s=>typeof s==='string'&&/^[A-Z][A-Z0-9-]{0,12}\.(HE|XETRA)$/.test(eodhdSymbol(s))&&eodhdSymbol(s).length<=16;
export function marketDate(now,symbol){return new Intl.DateTimeFormat('en-CA',{timeZone:marketFor(symbol)?.zone??'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
// Reuse the timezone formatter, not the formatted dates or session results.
const sessionFormatters=new Map();
function inRegularSession(now, market){
 let formatter=sessionFormatters.get(market.zone);
 if(!formatter){
  formatter=new Intl.DateTimeFormat('en-US',{timeZone:market.zone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  sessionFormatters.set(market.zone,formatter);
 }
 const p=Object.fromEntries(formatter.formatToParts(now).map(x=>[x.type,x.value]));
 const mins=Number(p.hour)*60+Number(p.minute);
 return !['Sat','Sun'].includes(p.weekday)&&mins>=market.start&&mins<market.end;
}
// Conservative regular weekday window, not a live holiday/open-state feed.
export function marketSession(now,symbol){const m=marketFor(symbol);return m?inRegularSession(now,m):false;}
// US regular hours (NYSE/Nasdaq), weekday window only, no holiday feed. US
// symbols carry no suffix, so they have no entry in `markets`.
const US_SESSION={zone:'America/New_York',start:570,end:960};
export function usSession(now){return inRegularSession(now,US_SESSION);}
// Is the quote's exchange in its regular session? Listed markets use their own
// window; unsuffixed USD symbols use the US window. Anything else is unknown and
// counts as open, so an unidentified market keeps the normal age rule.
export function quoteSessionOpen(now,quote){
 if(marketFor(quote.symbol))return marketSession(now,quote.symbol);
 if(quote.currency==='USD'&&!String(quote.symbol).includes('.'))return usSession(now);
 return true;
}
