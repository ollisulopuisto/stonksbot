import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,access,utimes} from 'node:fs/promises';
import {hostname} from 'node:os';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Watchlist,watchOptions} from '../src/watchlist.js';
import {usWatchSlot} from '../src/us-session.js';
import {createHandler} from '../src/bot.js';
const start=Date.parse('2026-11-30T14:35:00Z');
const q=(time,price=100,symbol='AAPL')=>({symbol,name:symbol,fixture:false,priceKind:'us-quote',currency:'USD',source:'Finnhub real-time US quote',price,previousClose:100,asOf:new Date(time).toISOString(),history:[]});
async function rig(){let time=start,price=100,calls=0;const sent=[],stateDir=await mkdtemp(join(tmpdir(),'watch-'));const channels=new Set(['C1','C2']);const args={stateDir,channels,now:()=>time,provider:{lookup:async symbol=>{calls++;assert.ok(symbol.endsWith('.US'));return q(time,price,symbol.slice(0,-3));}},send:async v=>sent.push(v)};return {args,sent,watch:new Watchlist(args),at:v=>{time=v;},price:v=>{price=v;},calls:()=>calls,state:async()=>JSON.parse(await readFile(join(stateDir,'state.json'),'utf8'))};}
test('disabled by default; enable validates channels, provider, exclusions and closures',()=>{
 assert.equal(watchOptions({}),null);assert.throws(()=>watchOptions({STONKSBOT_WATCH_ENABLED:'yes'}));
 const env={STONKSBOT_WATCH_ENABLED:'yes',STONKSBOT_PROVIDER:'finnhub',STONKSBOT_STATE_DIR:'/tmp/a'};
 assert.ok(watchOptions(env,new Set(['C1'])));
 for(const value of ['[]','{"C2":["AAPL"]}','{"C1":["NOKIA.HE"]}'])assert.throws(()=>watchOptions({...env,STONKSBOT_WATCH_REMOVED:value},new Set(['C1'])));
 assert.throws(()=>watchOptions({...env,STONKSBOT_WATCH_CLOSED_DATES:'2026-02-30'},new Set(['C1'])));
});
test('NYSE holidays, early close, DST differences, weekends, expiration, manual closures',()=>{
 for(const t of ['2026-11-26T16:35Z','2026-11-27T18:00Z','2026-12-24T18:00Z','2026-11-29T16:35Z','2026-11-30T14:34Z','2026-11-30T21:00Z','2029-01-02T15:35Z'])assert.equal(usWatchSlot(Date.parse(t)),null,t);
 for(const t of ['2026-11-27T14:35Z','2026-03-09T13:35Z','2026-10-26T13:35Z','2026-11-30T14:35Z'])assert.ok(usWatchSlot(Date.parse(t)),t);
 assert.equal(usWatchSlot(start,['2026-11-30']),null);
});
test('empty start, channel-isolated learning, cap10, expiry30days and persistent manual removal',async()=>{
 const r=await rig();await r.watch.tick();assert.equal(r.calls(),0);
 for(let i=0;i<11;i++)await r.watch.observe('C1',q(start,100,'S'+i));
 await r.watch.observe('C2',q(start));await r.watch.observe('C3',q(start));await r.watch.observe('C1',{...q(start),symbol:'NOKIA.HE'});
 assert.equal((await r.state()).entries.length,11);
 const w=new Watchlist({...r.args,removed:{C1:['S0']}});await w.observe('C1',q(start,100,'S0'));
 assert.equal((await r.state()).entries.some(e=>e.symbol==='S0'),false);
 r.at(start+30*86400000);await w.tick();assert.equal((await r.state()).entries.length,0);
});
test('one quote per unique symbol; two-hour gate, restart dedup,80%rearm and opposite edge',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));await r.watch.observe('C2',q(start));
 r.price(106);await r.watch.tick();assert.equal(r.calls(),1);assert.equal(r.sent.length,2);assert.deepEqual(r.sent.map(x=>x.channel),['C1','C2']);
 await new Watchlist(r.args).tick();assert.equal(r.calls(),1);
 r.at(start+2*3600000);await r.watch.tick();assert.equal(r.sent.length,2);
 r.price(104.5);r.at(start+4*3600000);await r.watch.tick();assert.equal(r.sent.length,2);
 r.price(94);r.at(start+6*3600000);await r.watch.tick();assert.equal(r.sent.length,4);assert.match(r.sent[2].card.text,/It's over/);
});
test('cold learning of existing mood is silent; non-US/fixture observations ignored',async()=>{
 const r=await rig();r.price(106);await r.watch.observe('C1',q(start,106));await r.watch.tick();assert.equal(r.sent.length,0);
 for(const change of [{fixture:true},{priceKind:'daily-close'},{currency:'EUR'},{source:'unknown'}])await r.watch.observe('C2',{...q(start),...change});
 assert.equal((await r.state()).entries.length,1);
});
test('no poll outside session; bad quotes and failed lookups cannot send or clear edge',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));
 r.at(Date.parse('2026-12-01T00:35Z'));await r.watch.tick();assert.equal(r.calls(),0);
 r.at(start+2*3600000);r.watch.provider={lookup:async()=>q(start,106)};await r.watch.tick();assert.equal(r.sent.length,0);
 r.at(start+4*3600000);r.watch.provider={lookup:async()=>{throw Error('quota');}};await r.watch.tick();assert.equal(r.sent.length,0);
});
test('send failure is persisted before Slack; restart cannot retry an ambiguous outcome',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));r.price(106);let attempts=0;r.watch.send=async()=>{attempts++;throw Error('ambiguous');};await r.watch.tick();
 r.at(start+2*3600000);const w=new Watchlist({...r.args,send:r.watch.send});await w.tick();assert.equal(attempts,1);
});
test('corrupt state, active lock and clock rollback fail closed without network',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));
 await writeFile(join(r.args.stateDir,'watch.lock'),'');await utimes(join(r.args.stateDir,'watch.lock'),new Date(start),new Date(start));await assert.rejects(r.watch.tick());assert.equal(r.calls(),0);
 const dir=await mkdtemp(join(tmpdir(),'watch-corrupt-'));await writeFile(join(dir,'state.json'),'{}');await assert.rejects(new Watchlist({...r.args,stateDir:dir}).tick());
});
const deadPid=()=>{const c=spawnSync(process.execPath,['-e','']);return c.pid;};
const lockFile=r=>join(r.args.stateDir,'watch.lock');
const exists=p=>access(p).then(()=>true,()=>false);
test('stale watch lock from a killed process (dead pid) is taken over; state survives',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));
 await writeFile(lockFile(r),JSON.stringify({pid:deadPid(),host:hostname(),at:start}));
 await r.watch.observe('C1',q(start,100,'MSFT'));await r.watch.tick();
 assert.equal((await r.state()).entries.length,2);assert.equal(await exists(lockFile(r)),false);
});
test('watch lock older than the age limit is taken over even if its pid looks alive; empty old lock too',async()=>{
 const r=await rig();
 await writeFile(lockFile(r),JSON.stringify({pid:process.pid,host:'other-host',at:start-16*60000}));
 await r.watch.observe('C1',q(start));assert.equal((await r.state()).entries.length,1);
 await writeFile(lockFile(r),'');const old=new Date(start-3600000);await utimes(lockFile(r),old,old);
 await r.watch.observe('C1',q(start,100,'MSFT'));assert.equal((await r.state()).entries.length,2);
});
test('live holder keeps mutual exclusion: fresh lock is neither taken over nor removed',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));
 for(const body of [JSON.stringify({pid:process.pid,host:hostname(),at:start-60000}),JSON.stringify({pid:deadPid(),host:'other-host',at:start-60000})]){
  await writeFile(lockFile(r),body);
  await assert.rejects(r.watch.observe('C1',q(start,100,'MSFT')));await assert.rejects(r.watch.tick());
  assert.equal(await readFile(lockFile(r),'utf8'),body);assert.equal(r.calls(),0);
 }
});
test('a holder never deletes a lock that was taken over by someone else',async()=>{
 const r=await rig();const other=JSON.stringify({pid:process.pid,host:hostname(),at:start,token:'other'});
 await r.watch.locked(async()=>{await writeFile(lockFile(r),other);});
 assert.equal(await readFile(lockFile(r),'utf8'),other);
});
test('new mentions hook gets resolved US quote after reply; bot events never learn; hook failure preserves reply',async()=>{
 let observed=0,sent=0;const h=createHandler({provider:{lookup:async()=>q(start)},now:()=>start,send:async()=>{sent++;},observe:async(c,v)=>{assert.equal(c,'C1');assert.equal(v.symbol,'AAPL');observed++;throw Error('disk');}});
 await h({channel:'C1',ts:'123.456',text:'$AAPL'});await h({channel:'C1',ts:'123.457',text:'$AAPL',bot_id:'B1'});assert.equal(observed,1);assert.equal(sent,1);
});

test('off-hours/stale successful US queries learn without generating old alerts',async()=>{
 const r=await rig();r.at(Date.parse('2026-11-29T12:00:00Z'));await r.watch.observe('C1',q(Date.parse('2026-11-27T17:00:00Z'),106));
 assert.equal((await r.state()).entries.length,1);await r.watch.tick();assert.equal(r.calls(),0);assert.equal(r.sent.length,0);
});
test('neutral under80percent re-arms and restored edge posts again; no near-threshold chatter',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));r.price(106);await r.watch.tick();
 r.price(103);r.at(start+2*3600000);await r.watch.tick();assert.equal((await r.state()).entries[0].label,null);
 r.price(106);r.at(start+4*3600000);await r.watch.tick();assert.equal(r.sent.length,2);
});

test('poll quote malformed price or wrong symbol cannot post',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));r.watch.provider={lookup:async()=>({...q(start,106),price:NaN})};await r.watch.tick();assert.equal(r.sent.length,0);
 r.at(start+2*3600000);r.watch.provider={lookup:async()=>q(start+2*3600000,106,'MSFT')};await r.watch.tick();assert.equal(r.sent.length,0);
});
test('parallel ticks serialize and use one provider lookup; removed channels receive nothing',async()=>{
 const r=await rig();await r.watch.observe('C1',q(start));r.price(106);await Promise.all([r.watch.tick(),r.watch.tick()]);assert.equal(r.calls(),1);assert.equal(r.sent.length,1);
 r.at(start+2*3600000);await new Watchlist({...r.args,channels:new Set(['C2'])}).tick();assert.equal((await r.state()).entries.length,0);
});
