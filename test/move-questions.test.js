import test from 'node:test';
import assert from 'node:assert/strict';
import { moveQuestionTickers, createHandler } from '../src/bot.js';
import { slackReactor } from '../src/reactions.js';
const yes=[
 'how much has $NVDA moved today?','how much is $NVDA up today?','how much is $NVDA down?','how far has $NVDA moved?',
 "what's the move on $NVDA today?",'what is the change for $NVDA?','how much did $NVDA gain today','how much has $NVDA dropped?',
 'hey how much has $NVDA changed today please?','how many percent has $NVDA moved','how much has $NVDA risen today?',
 'paljonko $NVDA on liikkunut tänään?','kuinka paljon $NVDA on noussut tänään?','kuinka paljon $NVDA on laskenut?',
 'miten paljon $NVDA on liikkunut?','montako prosenttia $NVDA on noussut tänään?','paljonko $NVDA on muuttunut?',
 'hei, paljonko $NVDA on pudonnut tänään?','$NVDA today','$NVDA tänään','$NVDA tänään?','what about $NVDA today','mites $NVDA tänään','tell me $NVDA today please','$NVDA, tänään kiitos','kuinka paljon $NVDA on liikkunut nyt','PALJONKO $NVDA ON LIIKKUNUT TÄNÄÄN?',
];
for(const t of yes) test(`move question: ${t}`,()=>assert.deepEqual(moveQuestionTickers(t),['NVDA']));
test('ordinary chat, prices, code, URLs and multi-ticker sentences are not move questions',()=>{
 for(const t of ['$NVDA','how much is $NVDA?','I think $NVDA moved a lot','`how much has $NVDA moved`','https://x/how-much-has/$NVDA/moved','paljonko $NVDA maksaa?','how much has NVDA moved today?','$NVDA todayish','$NVDA tänäänkin','$NVDA is back','how much have $NVDA and $AMD moved?'])
  assert.deepEqual(moveQuestionTickers(t),[],t);
});
const now=Date.parse('2026-11-27T18:00:00Z');
const base={symbol:'NVDA',name:'Nvidia',price:102.31,previousClose:100,currency:'USD',asOf:new Date(now).toISOString(),source:'Finnhub',fixture:false,priceKind:'us-quote',history:[]};
test('two tickers in one today sentence both get the move',()=>assert.deepEqual(moveQuestionTickers('$NVDA and $AMD today?'),['NVDA','AMD']));
test('move question card always states the move; plain cashtag does not; no extra lookup',async()=>{
 for(const [text,expect] of [['how much has $NVDA moved today?',true],['$NVDA',false]]){
  const posts=[];let lookups=0;
  await createHandler({provider:{lookup:async()=>{lookups++;return base;}},send:async p=>posts.push(p),now:()=>now})({channel:'C1',ts:'1.2',text});
  assert.equal(lookups,1);assert.equal(posts.length,1);
  assert.equal(/\+2\.31% today/.test(posts[0].card.text),expect,posts[0].card.text);
 }
});
test('move unavailable is said plainly, not fabricated',async()=>{
 const posts=[];
 await createHandler({provider:{lookup:async()=>({...base,previousClose:undefined})},send:async p=>posts.push(p),now:()=>now})({channel:'C1',ts:'1.2',text:'how much has $NVDA moved today?'});
 assert.match(posts[0].card.text,/move unavailable/);
});
test('reaction failure logs only a safe Slack error code',async()=>{
 const errors=[];
 await createHandler({provider:{lookup:async()=>({...base,price:110})},send:async()=>{},now:()=>now,onError:e=>errors.push(e.message),
  react:slackReactor({reactions:{add:async()=>{throw {data:{error:'missing_scope'}};}}})})({channel:'C1',ts:'1.2',text:'$NVDA'});
 assert.deepEqual(errors,['Slack reaction failed (missing_scope); card posting continues.']);
 errors.length=0;
 await createHandler({provider:{lookup:async()=>({...base,price:110})},send:async()=>{},now:()=>now,onError:e=>errors.push(e.message),
  react:slackReactor({reactions:{add:async()=>{throw {data:{error:'Bearer xoxb-secret'}};}}})})({channel:'C1',ts:'1.3',text:'$NVDA'});
 assert.deepEqual(errors,['Slack reaction failed (unknown); card posting continues.']);
});
