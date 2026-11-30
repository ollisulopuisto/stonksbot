import {marketSession,quoteSessionOpen} from './eodhd-symbols.js';
import { requestedRange,chartForRange } from './chart-ranges.js';
import { resolveName } from './name-lookup.js';
import { chartPng } from './chart.js';
import { questionSymbols, moveQuestionSymbols } from './questions.js';
import { validateQuote } from './provider.js';
import { evaluateMood, oldDailyDate } from './mood.js';

const plainMessage = text => text.replace(/```[\s\S]*?```|`[^`]*`|<[^>]*>|https?:\/\/\S+/g, ' ');
export function extractTickers(text = '') {
  // Cashtags avoid common English words such as IT, ON and A.
  const plain = plainMessage(text);
  return [...new Set([...plain.matchAll(/(?:^|[^\w$])\$([A-Za-z][A-Za-z0-9]{0,9}(?:[.-][A-Za-z0-9]{1,5})?)(?!\w)/g)].map(m => m[1].toUpperCase()))].slice(0, 3);
}
// Explicit, bounded phrase grammar. Unrecognized cashtags still use normal cards.
export function moodQuestionTickers(text = '') {
  const plain = plainMessage(text);
  const questions = questionSymbols(plain);
  return extractTickers(text).filter(symbol => questions.has(symbol));
}
export function moveQuestionTickers(text = '') {
  const questions = moveQuestionSymbols(plainMessage(text));
  return extractTickers(text).filter(symbol => questions.has(symbol));
}
export function relativeAge(asOf, now) {
  const age=now-Date.parse(asOf);
  if(age < -60000)return 'INVALID TIME';
  const minutes=Math.floor(Math.max(0,age)/60000);
  if(minutes<1)return 'updated just now';
  if(minutes<60)return `updated ${minutes} min ago`;
  if(minutes<1440)return `updated ${Math.floor(minutes/60)} h ago`;
  return `updated ${Math.floor(minutes/1440)} d ago`;
}
export function buildCard(quote, now = Date.now(), mood = {}, question = false, moveQuestion = false) {
  validateQuote(quote);
  const age=now-Date.parse(quote.asOf), daily=quote.priceKind==='daily-close';
  const delayed=quote.priceKind==='delayed-quote';
  const old=delayed&&age>3*86400000;
  const stale=daily?oldDailyDate(quote.asOf,now):age>(delayed?65:15)*60000&&(delayed?marketSession(now,quote.symbol):quoteSessionOpen(now,quote));
  const status=quote.fixture?'DEMO':age < -60000?'INVALID TIME':old?'OLD DATA':stale?'STALE':delayed?(marketSession(now,quote.symbol)?'delayed':'outside regular hours, delayed'):null;
  const ageText=daily?relativeAge(quote.asOf,now).replace('updated','daily close age'):relativeAge(quote.asOf,now);
  const result=quote.fixture?null:evaluateMood(quote,now,mood);
  // Unknown mood is silence, not a warning or a fabricated answer.
  const answer=result?.basis!=='unavailable'?(result?.label || (question?'no trigger':null)):null;
  let moveText='';
  if(moveQuestion&&!quote.fixture){
    const pct=result&&result.basis!=='unavailable'?result.changePercent:(Number.isFinite(quote.previousClose)&&quote.previousClose>0?(quote.price/quote.previousClose-1)*100:null);
    moveText=Number.isFinite(pct)?` · ${pct>=0?'+':''}${pct.toFixed(2)}% ${daily?'daily close move':'today'}`:' · move unavailable';
  }
  const label=quote.name && quote.name !== quote.symbol ? `${quote.name.replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,120)} ($${quote.symbol})` : quote.symbol;
  const text=`${label}${quote.exchange?` · ${quote.exchange==='XETR'?'Xetra':quote.exchange==='XHEL'?'Helsinki':quote.exchange} (${quote.exchange})`:''}: ${quote.price.toFixed(2)} ${quote.currency}. ${ageText}${status?` · ${status}`:''}${moveText}${answer?` · ${answer}`:''}`;
  const fallback=text.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
  return {text:fallback,blocks:[{type:'section',text:{type:'plain_text',text,emoji:false}}]};
}

export function replyOptions(env = process.env) {
 const replyMode=env.STONKSBOT_REPLY_MODE ?? 'channel';
 if(!['channel','thread'].includes(replyMode)) throw Error('STONKSBOT_REPLY_MODE must be channel or thread.');
 return {replyMode};
}
export function createHandler({ provider, send, now = Date.now, onError = () => {}, mood = {}, replyMode = 'channel', react = async () => {}, reactionNames = {over:'over',back:'back'}, nameIndex = null, observe = async () => {}, repeatWindowMs = 0 }) {
 replyOptions({STONKSBOT_REPLY_MODE:replyMode});
  const delivered = new Map();
  const reacted = new Map();
  const inFlight = new Set();
  const recent = new Map(); // channel:symbol:range -> {until, reaction}
  let active = 0;
  return async event => {
    if (!event || event.bot_id || event.subtype || !/^[A-Z0-9]+$/.test(event.channel ?? '') || !/^\d+\.\d+$/.test(event.ts ?? '')) return;
    const range=requestedRange(event.text);
    let symbols = extractTickers(event.text);
    const questions = new Set(moodQuestionTickers(event.text));
    const moves = new Set(moveQuestionTickers(event.text));
    const matchedNames=new Map();
    const notices=[];
    const key = `${event.channel}:${event.ts}`;
    const time = now();
    for(const [k,v] of recent)if(v.until<=time)recent.delete(k);
    for(const [k,until] of reacted)if(until<=time)reacted.delete(k);
    for (const [k, until] of delivered) if (until <= time) delivered.delete(k);
    if (delivered.has(key) || inFlight.has(key) || active >= 4) return;
    inFlight.add(key); active++;
    try {
    if(nameIndex){
      const cashtag=!!symbols.length;
      const queries=symbols.length?symbols:(event.type==='app_mention'&&/<@[A-Z0-9]+>/.test(event.text??'')?[plainMessage(event.text).replace(/\s+(7d|30d|3m|1y)[?.!]?\s*$/i,'').trim()]:[]);
      symbols=[];
      for(const query of queries){
        if(/\.(HE|US|DE|XETRA)$/.test(query)||(cashtag&&await provider.hasExactSymbol?.(query))){symbols.push(query);continue;}
        const resolved=resolveName(nameIndex,query,{strict:false,namesOnly:!cashtag,mode:cashtag?'cashtag':'mention'});
        if(cashtag&&((resolved.route&&resolved.route!==query)||resolved.strong&&resolved.notice)&&await provider.hasExactSymbol?.(query,{discover:true})){symbols.push(query);continue;}
        if(resolved.notice){
          if(resolved.strong&&cashtag)notices.push(resolved.notice);
          else if(cashtag)symbols.push(query.toUpperCase().replace(/-([AB])$/,'.$1'));
          continue;
        }
        if(!resolved.route){if(cashtag)symbols.push(query.toUpperCase());continue;}
        const route=resolved.route.replace(/-([AB])$/,'.$1');
        if(questions.has(query))questions.add(route);
        symbols.push(route);if(resolved.name)matchedNames.set(route,resolved.name);
      }
      symbols=[...new Set(symbols)].slice(0,3);
    }
    if (!symbols.length&&!notices.length) return;
      for(const text of notices){await send({channel:event.channel,...(replyMode==='thread'?{thread_ts:/^\d+\.\d+$/.test(event.thread_ts??'')?event.thread_ts:event.ts}:{}),card:{text,blocks:[{type:'section',text:{type:'plain_text',text}}]},png:null});}
      for (const symbol of symbols) {
        const symbolKey = `${key}:${symbol}`;
        if (delivered.has(symbolKey)) continue;
        const repeatKey=`${event.channel}:${symbol}:${range??''}`;
        const repeat=repeatWindowMs>0&&!questions.has(symbol)&&!moves.has(symbol)?recent.get(repeatKey):null;
        if(repeat){
          // Same symbol and range was just posted here: no lookup, card or chart; keep the reaction.
          const reactionKey=`${key}:${repeat.reaction}`;
          if(symbols.length===1&&notices.length===0&&repeat.reaction&&!reacted.has(reactionKey)){
            try{await react({channel:event.channel,timestamp:event.ts,name:repeat.reaction});reacted.set(reactionKey,now()+10*60_000);}
            catch(error){onError(Error(`Slack reaction failed (${error?.slackCode??'unknown'}); card posting continues.`));}
          }
          delivered.set(symbolKey,now()+10*60_000);continue;
        }
        let quote = await provider.lookup(symbol,{range});
        if(quote&&matchedNames.has(symbol))quote={...quote,name:matchedNames.get(symbol)};
        if (!quote) continue;
        if(quote.resolutionNotice){
          const text=quote.resolutionNotice;
          await send({channel:event.channel,...(replyMode==='thread'?{thread_ts:/^\d+\.\d+$/.test(event.thread_ts??'')?event.thread_ts:event.ts}:{}),symbol,card:{text,blocks:[{type:'section',text:{type:'plain_text',text}}]},png:null});
          delivered.set(symbolKey,now()+10*60_000);continue;
        }
        // Independent of card posting, and only uses this same provider result.
        const verdict=quote.fixture?null:evaluateMood(quote,now(),mood);
        const reaction=verdict?.label === "We're back" ? reactionNames.back : verdict?.label === "It's over" ? reactionNames.over : null;
        const reactionKey=`${key}:${reaction}`;
        if(symbols.length === 1 && notices.length === 0 && reaction && !reacted.has(reactionKey)) {
          try { await react({channel:event.channel,timestamp:event.ts,name:reaction});reacted.set(reactionKey,now()+10*60_000);if(reacted.size>500)reacted.delete(reacted.keys().next().value); }
          catch(error) { onError(Error(`Slack reaction failed (${error?.slackCode??'unknown'}); card posting continues.`)); }
        }
        const card = buildCard(quote, now(), mood, questions.has(symbol), moves.has(symbol));
        const chart=chartForRange(quote,range,now());
        if(chart.notice){card.text+=' · '+chart.notice;card.blocks.push({type:'context',elements:[{type:'plain_text',text:chart.notice}]});}
        await send({ channel: event.channel, ...(replyMode === 'thread' ? { thread_ts: /^\d+\.\d+$/.test(event.thread_ts ?? '') ? event.thread_ts : event.ts } : {}), symbol, card, chartTitle: (chart.label??range)+' · '+(quote.historyKind === 'daily-close' ? `${quote.symbol} ${quote.priceKind === 'delayed-quote' ? 'EODHD' : 'Alpha Vantage'} daily closes, not live${quote.priceKind === 'us-quote' ? '; quote: Finnhub' : ''}` : quote.fixture ? `${quote.symbol} DEMO fixture history` : `${quote.symbol} daily close history`), png: chart.points.length >= 2 ? chartPng(chart.points,640,320,{ ...quote, range:chart.label??range, historyKind: quote.historyKind }) : null });
        try { await observe(event.channel, quote); } catch { onError(Error('Watchlist learning failed; normal reply delivered.')); }
        delivered.set(symbolKey, now() + 10 * 60_000);
        if(repeatWindowMs>0&&!quote.fixture)recent.set(repeatKey,{until:now()+repeatWindowMs,reaction});
        if(recent.size>500)recent.delete(recent.keys().next().value);
      }
      delivered.set(key, now() + 10 * 60_000);
      if (delivered.size > 500) delivered.delete(delivered.keys().next().value);
    } catch (error) { onError(error); }
    finally { inFlight.delete(key); active--; }
  };
}
