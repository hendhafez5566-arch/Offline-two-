import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool, withTx } from '../server/dist/context.js';
import { acceptTelegramWebhook, drainManagerAlerts, importDeviceEvents, enrollActivityDevice, managerAlerts, recordManagerEvents } from '../server/dist/activity-notifications.js';

if(process.env.ERP_TEST_ACTIVITY_DELIVERY!=='1'||new URL(process.env.DATABASE_URL).hostname!=='127.0.0.1'){
    throw new Error('Run with a dedicated disposable localhost PostgreSQL database');
}
Object.assign(process.env,{ERP_TELEGRAM_BOT_TOKEN:'fixture',ERP_TELEGRAM_BOT_NAME:'fixture_bot',ERP_TELEGRAM_WEBHOOK_SECRET:'fixture-secret',
    RESEND_API_KEY:'fixture',EMAIL_FROM:'alerts@example.test'});
const tenant='delivery-'+randomUUID();
const manager={id:'qa',role:'admin',active:true,email:'director@example.test',emailVerifiedAt:'2026-01-01',name:'QA Manager'};
const actor={id:'sales',role:'sales',name:'QA Sales',permissions:{invoices:{add:true}}};
const attempts=[];
const seen=new Map();
globalThis.fetch=async(url,request)=>{
    const endpoint=new URL(url), channel=endpoint.hostname==='api.telegram.org'?'telegram':'email';
    assert.ok(['api.telegram.org','api.resend.com'].includes(endpoint.hostname));
    const payload=JSON.parse(request.body);
    assert.doesNotMatch(JSON.stringify(payload),/cost|17239|passwordHash|session/);
    const key=channel==='email'?request.headers['Idempotency-Key']:String(payload.chat_id)+payload.text;
    attempts.push({channel,key});
    const count=(seen.get(key)||0)+1;seen.set(key,count);
    return new Response(JSON.stringify(count===1?{ok:false}:{ok:true,id:'fixture'}),{status:count===1?503:200});
};
async function settings(method,input={}){return (await managerAlerts(tenant,manager,method,input)).body}
try{
    await pool.query("insert into erp_users(tenant_key,user_id,username_normalized,active,user_data) values($1,$2,'activityqa',true,$3::jsonb)",
        [tenant,manager.id,JSON.stringify(manager)]);
    const {url}=await settings('POST',{action:'pair'});
    const code=new URL(url).searchParams.get('start');
    const message={message:{text:'/start '+code,chat:{id:123,type:'private'},from:{id:123}}};
    assert.equal(await acceptTelegramWebhook('invalid',message),false);
    assert.equal((await settings('GET')).linked,false);
    assert.equal(await acceptTelegramWebhook('fixture-secret',message),true);
    assert.equal((await settings('GET')).linked,true);
    await settings('POST',{action:'save',level:'important',email:true,telegram:true});
    const before={customers:[{id:'buyer',name:'QA Buyer'}],invoices:[],receipts:[]};
    const receipts=[{id:'r',no:'RC-125',partyId:'buyer',branchId:'a',amount:30000,currency:'EGP',status:'posted',cost:17239}];
    const after={...before,receipts,invoices:[{id:'inv',no:'INV-1',partyId:'buyer',branchId:'a',currency:'EGP',lines:[{qty:1,price:50000}]}]};
    await assert.rejects(withTx(async c=>{await recordManagerEvents(c,tenant,1,before,after,actor);throw Error('rollback fixture')}));
    const count=async table=>Number((await pool.query('select count(*) from '+table+' where tenant_key=$1',[tenant])).rows[0].count);
    assert.equal(await count('erp_activity_outbox'),0);
    assert.equal(await count('erp_audit_events'),0);
    for(let i=0;i<2;i++)await withTx(c=>recordManagerEvents(c,tenant,2,before,after,actor));
    await withTx(c=>recordManagerEvents(c,tenant,3,after,{...after,receipts:[{...receipts[0],status:'void',voidReason:'QA'}]},actor));
    const device=await enrollActivityDevice(tenant,manager,'QA');
    const events=[{id:'offline-123',entity:'invoice',action:'post',date:new Date().toISOString(),amount:2500}];
    for(let i=0;i<2;i++)await withTx(c=>importDeviceEvents(c,device.token,events));
    assert.equal(await count('erp_audit_events'),4);
    assert.equal(await count('erp_activity_outbox'),8);
    for(let i=0;i<8;i++)await drainManagerAlerts();
    assert.equal(attempts.length,8);
    await pool.query("update erp_activity_outbox set due_at=now() where tenant_key=$1 and status='pending'",[tenant]);
    for(let i=0;i<9;i++)await drainManagerAlerts();
    assert.equal(attempts.length,16);
    assert.equal(new Set(attempts.map(({key})=>key)).size,8);
    const result=await pool.query('select distinct status from erp_activity_outbox where tenant_key=$1',[tenant]);
    assert.deepEqual(result.rows,[{status:'sent'}]);
    console.log('PASS transactional rollback, 50,000 invoice, 30,000 receipt and cancellation, Telegram pairing, duplicate event, two-channel outage and retry (mock providers)');
}finally{await pool.end()}
