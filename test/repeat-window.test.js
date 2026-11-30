import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/bot.js';
let t=Date.parse('2026-11-27T18:00:00Z');
const base=()=>({symbol:'AAPL',name:'Apple',price:106,previousClose:100,currency:'USD',asOf:new Date(t).toISOString(),source:'synthetic',fixture:false,priceKind:'us-quote',history:[]});
function rig(opts={}){opts={repeatWindowMs:15*60_000,...opts};
 const posts=[],reactions=[];let lookups=0;
 const h=createHandler({provider:{lookup:async()=>{lookups++;return base();}},now:()=>t,react:async p=>reactions.push(p),send:async p=>posts.push(p),...opts});
 return {h,posts,reactions,lookups:()=>lookups};
}
const ev=(text,ts,channel='C1')=>({channel,ts,text});
test('repeat in window: no lookup, card or chart; reaction kept on the new message',async()=>{
 t=Date.parse('2026-11-27T18:00:00Z');const r=rig();
 await r.h(ev('$AAPL','1.1'));await r.h(ev('look at $AAPL','1.2'));
 assert.equal(r.posts.length,1);assert.equal(r.lookups(),1);
 assert.deepEqual(r.reactions.map(x=>[x.timestamp,x.name]),[['1.1','back'],['1.2','back']]);
});
test('over verdict repeat also keeps its reaction',async()=>{
 t=Date.parse('2026-11-27T18:00:00Z');const r=rig({provider:{lookup:async()=>({...base(),price:94})}});
 await r.h(ev('$AAPL','2.1'));await r.h(ev('$AAPL','2.2'));
 assert.equal(r.posts.length,1);assert.deepEqual(r.reactions.map(x=>x.name),['over','over']);
});
test('posts again after the window, in another channel, for another range, or for questions',async()=>{
 t=Date.parse('2026-11-27T18:00:00Z');const r=rig();
 await r.h(ev('$AAPL','3.1'));
 await r.h(ev('$AAPL','3.2','C2'));
 await r.h(ev('$AAPL 7d','3.3'));
 await r.h(ev('is $AAPL back?','3.4'));
 await r.h(ev('how much has $AAPL moved today?','3.5'));
 assert.equal(r.posts.length,5);
 t+=16*60_000;await r.h(ev('$AAPL','3.6'));
 assert.equal(r.posts.length,6);
});
test('window 0 disables suppression; multi-ticker repeat gets no reaction',async()=>{
 t=Date.parse('2026-11-27T18:00:00Z');const off=rig({repeatWindowMs:0});
 await off.h(ev('$AAPL','4.1'));await off.h(ev('$AAPL','4.2'));assert.equal(off.posts.length,2);
 const r=rig();await r.h(ev('$AAPL','5.1'));await r.h(ev('$AAPL $MSFT','5.2'));
 assert.equal(r.posts.length,2);
 assert.deepEqual(r.reactions.map(x=>x.timestamp),['5.1']);
});
test('demo fixtures are never suppressed',async()=>{
 t=Date.parse('2026-11-27T18:00:00Z');const r=rig({provider:{lookup:async()=>({...base(),fixture:true})}});
 await r.h(ev('$AAPL','6.1'));await r.h(ev('$AAPL','6.2'));assert.equal(r.posts.length,2);
});
