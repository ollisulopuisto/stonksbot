import {mkdir,open,readFile,writeFile,rename,unlink,stat} from 'node:fs/promises';
import {hostname} from 'node:os';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {evaluateMood} from './mood.js';
import {buildCard} from './bot.js';
import {validateQuote} from './provider.js';
import {usWatchSlot} from './us-session.js';
const DAY=86400000;
const LOCK_MAX_AGE=15*60000;
const pidAlive=pid=>{try{process.kill(pid,0);return true;}catch(e){return e.code==='EPERM';}};
const usSymbol=s=>typeof s==='string'&&/^[A-Z][A-Z0-9]{0,9}(?:[.-][AB])?$/.test(s);
export function watchOptions(env=process.env,channels=new Set()) {
  if(env.STONKSBOT_WATCH_ENABLED!=='yes')return null;
  if(env.STONKSBOT_PROVIDER!=='finnhub'||!env.STONKSBOT_STATE_DIR||!channels.size)throw Error('Watchlist requires Finnhub, persistent state and an explicit channel allowlist.');
  const removed=JSON.parse(env.STONKSBOT_WATCH_REMOVED??'{}');
  if(!removed||Array.isArray(removed)||typeof removed!=='object'||Object.entries(removed).some(([c,s])=>!channels.has(c)||!Array.isArray(s)||s.some(x=>!usSymbol(x))))throw Error('Watch removals must map allowed channel IDs to US symbol arrays.');
  const closedDates=(env.STONKSBOT_WATCH_CLOSED_DATES??'').split(',').filter(Boolean);
  if(closedDates.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x))throw Error('Invalid watchlist closure date.');
  return {stateDir:join(env.STONKSBOT_STATE_DIR,'watchlist'),channels,removed,closedDates};
}
// All writes, learning and polling share one in-process queue AND a disk lock.
// A send is marked attempted before calling Slack: an ambiguous failure may
// miss an alert, but must never spam the channel on restart/retry.
export class Watchlist {
  constructor({stateDir,channels,provider,send,removed={},closedDates=[],now=Date.now,mood={},onError=()=>{}}){Object.assign(this,{stateDir,channels,provider,send,removed,closedDates,now,mood,onError});this.queue=Promise.resolve();}
  // The lock records who holds it. A lock is stale when its process is gone
  // (same host) or it is older than LOCK_MAX_AGE; an unreadable lock is judged
  // by file age. A live, recent holder is never taken over.
  async acquire(lockPath){
    const token=JSON.stringify({pid:process.pid,host:hostname(),at:this.now(),id:randomUUID()});
    for(let attempt=0;attempt<2;attempt++){
      try{const lock=await open(lockPath,'wx',0o600);try{await lock.writeFile(token);}catch(x){await unlink(lockPath).catch(()=>{});throw x;}finally{await lock.close();}return token;}
      catch(e){
        if(e.code!=='EEXIST'||attempt)throw e;
        const seen=await readFile(lockPath,'utf8').catch(x=>{if(x.code==='ENOENT')return null;throw x;});
        if(seen!==null){
          if(!await this.lockStale(lockPath,seen))throw e;
          // Re-read right before removal so a lock someone else just took is left alone.
          if(await readFile(lockPath,'utf8').catch(()=>null)!==seen)throw e;
          await unlink(lockPath).catch(x=>{if(x.code!=='ENOENT')throw x;});
        }
      }
    }
  }
  async lockStale(lockPath,text){
    let info=null;try{info=JSON.parse(text);}catch{}
    if(info&&Number.isInteger(info.pid)&&Number.isFinite(info.at))return (info.host===hostname()&&!pidAlive(info.pid))||this.now()-info.at>LOCK_MAX_AGE;
    return this.now()-(await stat(lockPath)).mtimeMs>LOCK_MAX_AGE;
  }
  async release(lockPath,token){
    if(await readFile(lockPath,'utf8').catch(()=>null)===token)await unlink(lockPath).catch(()=>{});
  }
  locked(fn){const result=this.queue.then(async()=>{
    await mkdir(this.stateDir,{recursive:true,mode:0o700});const lockPath=join(this.stateDir,'watch.lock');const token=await this.acquire(lockPath);
    try{
      const path=join(this.stateDir,'state.json');let state={version:1,lastSlot:null,lastPoll:0,entries:[]};
      try{state=JSON.parse(await readFile(path,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Invalid watch state; no reset.');}
      if(state.version!==1||!Array.isArray(state.entries)||!Number.isFinite(state.lastPoll)||state.lastPoll>this.now()||!(state.lastSlot===null||typeof state.lastSlot==='string')||state.entries.some(e=>!e||!usSymbol(e.symbol)||!/^\w+$/.test(e.channel)||!Number.isFinite(e.lastMentionAt)||e.lastMentionAt>this.now()||![null,"It's over","We're back"].includes(e.label)))throw Error('Invalid watch state; no reset.');
      if(new Set(state.entries.map(e=>e.channel+':'+e.symbol)).size!==state.entries.length||state.entries.some(e=>state.entries.filter(x=>x.channel===e.channel).length>10))throw Error('Invalid watchlist cardinality; no reset.');
      state.entries=state.entries.filter(e=>this.channels.has(e.channel)&&this.now()-e.lastMentionAt<30*DAY&&!this.removed[e.channel]?.includes(e.symbol));
      const save=async()=>{await writeFile(path+'.tmp',JSON.stringify(state),{mode:0o600});await rename(path+'.tmp',path);};
      return await fn(state,save);
    }finally{await this.release(lockPath,token);}
  });this.queue=result.catch(()=>{});return result;}
  observe(channel,quote){return this.locked(async(state,save)=>{
    const now=this.now();if(!this.channels.has(channel)||!validUS(quote)||this.removed[channel]?.includes(quote.symbol)){await save();return;}
    const found=state.entries.find(e=>e.channel===channel&&e.symbol===quote.symbol);
    if(found)found.lastMentionAt=now;
    else if(state.entries.filter(e=>e.channel===channel).length<10){
      const verdict=evaluateMood(quote,now,this.mood);
      state.entries.push({channel,symbol:quote.symbol,lastMentionAt:now,label:verdict.basis==='unavailable'?null:verdict.label});
    }
    await save();
  });}
  tick(){return this.locked(async(state,save)=>{
    const now=this.now(),slot=usWatchSlot(now,this.closedDates);
    // lastPoll also prevents sub-2h retries across clock changes/restarts.
    if(!slot||state.lastSlot===slot.key||(state.lastPoll!==0&&now-state.lastPoll<2*3600000)){await save();return;}
    state.lastSlot=slot.key;state.lastPoll=now;await save();
    for(const symbol of new Set(state.entries.map(e=>e.symbol))){
      try{
        // Explicit .US bypasses Helsinki/Xetra discovery in the shared router.
        const quote=await this.provider.lookup(symbol+'.US',{range:'30d'});
        const time=this.now();if(!usWatchSlot(time,this.closedDates)||!freshUS(quote,time)||quote.symbol!==symbol)continue;
        const verdict=evaluateMood(quote,time,this.mood);if(verdict.basis==='unavailable')continue;
        for(const entry of state.entries.filter(e=>e.symbol===symbol)){
          if(!verdict.label){if(Math.abs(verdict.changePercent)<verdict.thresholdPercent*0.8)entry.label=null;continue;}
          if(entry.label===verdict.label)continue;
          entry.label=verdict.label;await save();
          await this.send({channel:entry.channel,symbol,card:buildCard(quote,time,this.mood),png:null});
        }
        await save();
      }catch{this.onError(Error('Watchlist lookup/send failed; no raw payload logged.'));}
    }
    await save();
  });}
}
function validUS(q){try{validateQuote(q);}catch{return false;}return q.fixture===false&&q.priceKind==='us-quote'&&q.currency==='USD'&&usSymbol(q.symbol)&&q.source==='Finnhub real-time US quote';}
export function freshUS(q,now){return validUS(q)&&q.fixture===false&&q.priceKind==='us-quote'&&q.currency==='USD'&&usSymbol(q.symbol)&&q.source==='Finnhub real-time US quote'&&Number.isFinite(Date.parse(q.asOf))&&Date.parse(q.asOf)<=now+60000&&now-Date.parse(q.asOf)<=15*60000&&new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(Date.parse(q.asOf))===new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(now);}
