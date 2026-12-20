import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { handlePay } from '../backend/pay.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const migration of ['0001_initial','0006_pay_tables']) db.exec(readFileSync(new URL(`../migrations/${migration}.sql`,import.meta.url),'utf8'));
  db.exec(`INSERT INTO users(sub,created_at) VALUES('alice','now'),('bob','now')`);
  db.exec(`INSERT INTO billing_orders VALUES('o','alice','pro','stripe','cs','cs','pending',5.99,'USD','now','now')`);
  const DB = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {bind: (...args)=>({first:()=>statement.get(...args), run:()=>statement.run(...args)})};
    },
    batch(statements) {
      db.exec('BEGIN');
      try { statements.forEach(s=>s.run()); db.exec('COMMIT'); }
      catch(e) { db.exec('ROLLBACK'); throw e; }
    }
  };
  const env = {DB,SHIPSITE_PROJECT_ID:'here',PAYMENT_TEST_WEBHOOK_SECRET:'offline',PAYMENT_TEST_SECRET_KEY:'offline',PAYMENT_TEST_PRO_PRICE_ID:'price',PAYMENT_TEST_PRO_PRODUCT_ID:'product'};
  const price = {id:'price',currency:'usd',unit_amount:599,product:'product',recurring:{interval:'month'}};
  const sub = {id:'sub',customer:'cus',status:'active',items:{data:[{price}]},current_period_end:2000000000,livemode:false};
  const session = {id:'cs',customer:'cus',subscription:'sub',client_reference_id:'alice',mode:'subscription',currency:'usd',amount_total:599,payment_status:'paid',metadata:{user_sub:'alice',shipsite_project_id:'here',shipsite_tier_id:'pro'}};
  const invoice = {id:'inv',subscription:'sub',customer:'cus',currency:'usd',amount_paid:599,charge:'ch'};
  const resources = {'subscriptions/sub':sub,'invoices/inv':invoice};
  t.mock.method(globalThis,'fetch',async url=>{
    const value = resources[url.split('/v1/')[1]];
    return Response.json(value || {},{status:value?200:503});
  });
  async function send(id,object=session,type='checkout.session.completed',livemode=false,previous_attributes={},tamper=false) {
    const url = new URL('https://local.invalid/api/pay/webhook');
    const body = JSON.stringify({id,type,livemode,data:{object,previous_attributes}});
    const time = Math.floor(Date.now()/1000);
    const sig = createHmac('sha256','offline').update(`${time}.${body}`).digest('hex');
    const request = new Request(url,{method:'POST',body:body+(tamper?' ':''),headers:{'stripe-signature':`t=${time},v1=${sig}`}});
    return (await handlePay(request,env,url,null,url.pathname)).status;
  }
  const one = sql=>db.prepare(sql).get();
  const count = table=>one(`SELECT COUNT(*) n FROM ${table}`).n;
  return {env,send,db,one,count,session,sub,price,resources,invoice};
}

test('rollback after effects, retry pending marker, concurrent duplicates and prior completions',async t=>{
  const {send,db,count,one}=fixture(t);
  db.exec(`INSERT INTO stripe_webhook_events VALUES('old','e','checkout.session.completed','then',NULL);
    CREATE TRIGGER fault BEFORE INSERT ON stripe_webhook_events BEGIN SELECT RAISE(ABORT,'fault'); END;`);
  assert.equal(await send('e'),500);
  assert.equal(count('subscriptions'),0);
  assert.equal(count('shipsite_events'),0);
  assert.equal(one('SELECT processed_at FROM stripe_webhook_events').processed_at,null);
  db.exec('DROP TRIGGER fault');
  assert.deepEqual(await Promise.all([send('e'),send('e')]),[200,200]);
  assert.ok(one('SELECT processed_at FROM stripe_webhook_events').processed_at);
  assert.equal(one("SELECT plan FROM users WHERE sub='alice'").plan,'pro');
  assert.equal(count('subscriptions'),1);
  assert.equal(await send('e'),200);
  assert.equal(await send('other'),200);
  assert.equal(count('shipsite_events'),1);
  db.exec(`INSERT INTO stripe_webhook_events VALUES('prev','prev','checkout.session.completed','then','then')`);
  const reads=fetch.mock.callCount();
  assert.equal(await send('prev'),200);
  assert.equal(fetch.mock.callCount(),reads);
});

test('signed foreign, unlinked, wrong buyer, price, mode or amount never grants; lookup errors retry',async t=>{
  const {send,session,price,resources,sub,count}=fixture(t);
  assert.equal(await send('bad',session,undefined,false,{},true),400);
  await send('live',session,undefined,true);
  for (const [i,change] of [{metadata:{...session.metadata,shipsite_project_id:'elsewhere'}},{id:'unlinked',metadata:{shipsite_tier_id:'pro',user_sub:'alice'}},{amount_total:1},{currency:'eur'},{client_reference_id:'bob'},{customer:'different'}].entries()) await send('bad'+i,{...session,...change});
  price.id='other'; await send('price'); price.id='price';
  assert.equal(count('subscriptions'),0);
  assert.equal(count('shipsite_events'),0);
  resources['subscriptions/sub']=null;
  assert.equal(await send('good'),500);
  resources['subscriptions/sub']=sub;
  assert.equal(await send('good'),200);
  assert.equal(count('subscriptions'),1);
});

test('untagged order and archived renewal; stale events cannot regress period or resurrect deletion',async t=>{
  const {send,session,sub,price,db,one}=fixture(t);
  session.metadata={};
  assert.equal(await send('checkout'),200);
  assert.equal(one('SELECT status FROM billing_orders').status,'completed');
  Object.assign(price,{id:'old',active:false,unit_amount:499});
  const update='customer.subscription.updated';
  sub.current_period_end+=86400;
  sub.cancel_at_period_end=true;
  assert.equal(await send('renew',sub,update),200);
  const current=()=>one('SELECT * FROM subscriptions');
  assert.equal(current().cancel_at_period_end,1);
  const end=current().current_period_end;
  sub.current_period_end-=86400;
  assert.equal(await send('stale',sub,update),200);
  assert.equal(current().current_period_end,end);
  await send('foreign',{...sub,metadata:{shipsite_project_id:'other'}},'customer.subscription.deleted');
  assert.equal(current().status,'active');
  assert.equal(await send('cancel',sub,'customer.subscription.deleted'),200);
  sub.current_period_end+=172800;
  await send('late',sub,update);
  assert.equal(current().status,'canceled');
  assert.equal(one("SELECT plan FROM users WHERE sub='alice'").plan,'free');
});

test('refund requires owned invoice, subscription and customer, records partial delta once',async t=>{
  const {send,resources,invoice,one,count,db}=fixture(t);
  await send('start');
  const charge={id:'ch',invoice:'inv',paid:true,customer:'cus',amount:599,amount_refunded:300,currency:'usd'};
  const refund=(id,change={})=>send(id,{...charge,...change},'charge.refunded',false,{amount_refunded:100});
  await refund('foreign',{metadata:{shipsite_project_id:'other'}});
  await refund('wrong',{customer:'another'});
  invoice.subscription='notours'; await refund('unlinked'); invoice.subscription='sub';
  assert.equal(count('shipsite_events'),1);
  resources['invoices/inv']=null;
  assert.equal(await refund('r'),500);
  resources['invoices/inv']=invoice;
  db.exec(`INSERT INTO shipsite_events(id,name,path,props,props_json,occurred_at,created_at) VALUES('stripe:refund:ch:100','refund','/api/pay/webhook','{"amount_usd":1}','{}','now','now')`);
  assert.equal(await refund('r'),200);
  await refund('r');
  assert.equal(count('shipsite_events'),3);
  assert.equal(JSON.parse(one("SELECT props FROM shipsite_events WHERE id='stripe:refund:ch:300'").props).amount_usd,2);
});

function liveRelay(t) {
  const f=fixture(t);
  const project='prj_c03c8ce1-1d1';
  Object.assign(f.env,{SHIPSITE_ENVIRONMENT:'production',SHIPSITE_PROJECT_ID:project,OWNER_RELAY_SECRET:'fixture-relay',PAYMENT_WEBHOOK_SECRET:'fixture-direct',PAYMENT_SECRET_KEY:'offline',PAYMENT_PRO_PRICE_ID:'price',PAYMENT_PRO_PRODUCT_ID:'product'});
  f.sub.livemode=true;
  f.session.metadata.shipsite_project_id=project;
  async function post(event,key='fixture-relay',age=0,path='relay') {
    const url=new URL('https://bulk-barcode-generator.net/api/pay/'+path);
    const body=JSON.stringify(event,null,2)+'\n';
    const ts=Math.floor(Date.now()/1000)-age;
    const mac=createHmac('sha256',key).update(ts+'.'+body).digest('hex');
    return handlePay(new Request(url,{method:'POST',body,headers:{'Stripe-Signature':`t=${ts},v1=${mac}`}}),f.env,url);
  }
  return {...f,post,project,event:{id:'evt_live',type:'checkout.session.completed',livemode:true,data:{object:f.session}}};
}

test('relay: probe and rejection paths never write',async t=>{
  const {post,event,project,env,db}=liveRelay(t);
  const probe={type:'shipsite.relay.probe',project,host:'bulk-barcode-generator.net'};
  const changes=()=>db.prepare('select total_changes() n').get().n;
  const before=changes();
  assert.equal((await post(probe)).status,204);
  assert.equal((await post({...probe,host:"bulk-barcode-generator.net"})).status,204);
  assert.equal((await post({...probe,host:"other.invalid"})).status,403);
  assert.equal((await post({...probe,host:"bulk-barcode-generator.net",project:"other"})).status,403);
  for(const args of [[probe,'fixture-direct'],[probe,undefined,301],[probe,undefined,-310],[{...probe,project:'other'}],[{...event,livemode:false}]]) assert.equal((await post(...args)).ok,false);
  event.data.object.metadata.shipsite_project_id='other';
  assert.equal((await post(event)).ok,false);
  delete env.OWNER_RELAY_SECRET;
  assert.equal((await post(probe)).ok,false);
  assert.equal(changes(),before);
});

test('relay rollback, retry and direct replay',async t=>{
  const {post,event,db,count}=liveRelay(t);
  db.exec(`CREATE TRIGGER unavailable BEFORE INSERT ON shipsite_events BEGIN SELECT RAISE(ABORT,'offline'); END`);
  assert.equal((await post(event)).status,500);
  assert.equal(count('subscriptions'),0);
  db.exec('DROP TRIGGER unavailable');
  for(const args of [[event],[event],[event,'fixture-direct',0,'webhook'],[{...event,id:'second'}]]) {
    const r=await post(...args);
    assert.equal(r.status,200);
    assert.equal((await r.json()).received,true);
  }
  assert.equal(count('shipsite_events'),1);
});

test('relay refund notifications and direct charge share one effect for a legacy subscription',async t=>{
  const {post,event,project,resources,count}=liveRelay(t);
  event.data.object.metadata={};
  assert.equal((await post(event,'fixture-direct',0,'webhook')).status,200);
  assert.equal(count('subscriptions'),1);
  const charge={id:'ch',invoice:'inv',paid:true,customer:'cus',amount:599,amount_refunded:300,currency:'usd'};
  resources['charges/ch']=charge;
  const object={id:'re',charge:'ch',amount:300,currency:'usd',status:'succeeded',metadata:{shipsite_project_id:project}};
  for (const type of ['refund.created','refund.updated']) {
    assert.equal((await post({id:type,type,livemode:true,data:{object}})).status,200);
    assert.equal(count('shipsite_events'),2);
  }
  assert.equal((await post({id:'again',type:'charge.refunded',livemode:true,data:{object:charge}},'fixture-direct',0,'webhook')).status,200);
  assert.equal(count('shipsite_events'),2);
});

for (const terminal of ['canceled','refunded']) test(`signed creation before checkout, after payment and after ${terminal}`,async t=>{
  const {post,event,session,sub,db,one,count,resources}=liveRelay(t);
  const order=one('SELECT * FROM billing_orders');
  sub.metadata={...session.metadata,order_id:order.id};
  const stripeEvent=(id,type='customer.subscription.created',object=sub)=>({id,type,livemode:true,data:{object}});
  const direct=e=>post(e,'fixture-direct',0,'webhook');
  const before=stripeEvent('before');
  const originalPlan=one("SELECT plan FROM users WHERE sub='alice'").plan;
  assert.equal((await post(before)).status,200);
  assert.equal((await direct(before)).status,200);
  assert.equal(one("SELECT plan FROM users WHERE sub='alice'").plan,originalPlan);
  assert.equal(count('stripe_webhook_events'),1);
  assert.equal(count('subscriptions'),0);
  assert.equal(count('shipsite_events'),0);
  assert.equal((await post(event)).status,200);
  const state=()=>one('SELECT * FROM subscriptions');
  const active=state();
  assert.equal(active.status,'active');
  assert.equal((await post(stripeEvent('after'))).status,200);
  const reverse=stripeEvent('reverse');
  assert.equal((await direct(reverse)).status,200);
  assert.equal((await post(reverse)).status,200);
  assert.equal(count('stripe_webhook_events'),4);
  assert.deepEqual(state(),active);
  const charge={id:'ch',invoice:'inv',paid:true,customer:'cus',amount:599,amount_refunded:599,currency:'usd',metadata:sub.metadata};
  resources['charges/ch']=charge;
  const stop=terminal==='canceled'?stripeEvent('stop','customer.subscription.deleted',{...sub,status:'canceled'}):stripeEvent('stop','charge.refunded',charge);
  assert.equal((await post(stop)).status,200);
  const ended=state();
  assert.equal(ended.status,terminal);
  assert.equal((await post(stripeEvent('late'))).status,200);
  assert.equal((await post(stripeEvent('stale','customer.subscription.updated'))).status,200);
  assert.deepEqual(state(),ended);
  assert.equal(one("SELECT plan FROM users WHERE sub='alice'").plan,'free');
  assert.equal(count('shipsite_events'),terminal==='canceled'?1:2);
});

test('relay creation validates ownership before recording and retries by original Stripe ID',async t=>{
  const {post,sub,db,one,count,event,resources}=liveRelay(t);
  const metadata=sub.metadata={...event.data.object.metadata,order_id:one('SELECT id FROM billing_orders').id};
  const created={id:'evt_created',type:'customer.subscription.created',livemode:true,data:{object:{...sub,metadata}}};
  const changes=()=>one('SELECT total_changes() n').n;
  const start=changes();
  for(const patch of [{order_id:'missing'},{user_sub:'bob'},{shipsite_project_id:'foreign'}]) {
    assert.equal((await post({...created,data:{object:{...sub,metadata:{...metadata,...patch}}}})).status,400);
  }
  assert.equal((await post({...created,livemode:false})).ok,false);
  assert.equal((await post(created,'bad')).ok,false);
  assert.equal(changes(),start);
  db.exec(`CREATE TRIGGER unavailable BEFORE INSERT ON stripe_webhook_events BEGIN SELECT RAISE(ABORT,'offline'); END`);
  assert.equal((await post(created)).status,500);
  assert.equal(count('stripe_webhook_events'),0);
  db.exec('DROP TRIGGER unavailable');
  assert.equal((await post(created,'fixture-direct',0,'webhook')).status,200);
  assert.equal((await post(created)).status,200);
  assert.equal(count('stripe_webhook_events'),1);
  assert.equal(one('SELECT provider_event_id FROM stripe_webhook_events').provider_event_id,created.id);
  assert.equal((await post(event)).status,200);
  const paid=changes();
  const wrong={...sub,metadata,customer:'wrong'};
  assert.equal((await post({...created,id:'evt_wrong',data:{object:wrong}})).status,400);
  const charge={id:'ch',invoice:'inv',paid:true,customer:'wrong',amount:599,amount_refunded:599,currency:'usd',metadata};
  resources['charges/ch']=charge;
  assert.equal((await post({id:'evt_wrong_refund',type:'charge.refunded',livemode:true,data:{object:charge}})).status,400);
  assert.equal(changes(),paid);
});
