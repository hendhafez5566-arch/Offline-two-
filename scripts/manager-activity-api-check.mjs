import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

const base = new URL(process.env.ERP_TEST_URL || 'http://127.0.0.1:15487');
assert.ok(['127.0.0.1','localhost'].includes(base.hostname), 'Use a disposable local ERP server');
const tenant = 'activity-'+randomUUID(), other = 'activity-'+randomUUID();
const password = 'fixture-only-password';
const passwordHash = createHash('sha256').update('|'+password).digest('hex');
const owner={id:'owner',username:'owner',role:'admin',active:true,onboardingSeen:true,passwordHash,name:'QA Manager',email:'qa@example.test'};
const staff={id:'sales',username:'sales',role:'sales',branchId:'a',active:true,passwordHash,name:'QA Sales',
    permissions:{customers:{view:true,add:true,edit:true}},viewCosts:false};
const fixtures={meta:{setupComplete:true,schema:'qa'},settings:{baseCurrency:'EGP'},users:[owner,staff],
    branches:[{id:'a'}],customers:[{id:'buyer',branchId:'a',name:'QA Buyer'}],services:[{id:'service',branchId:'a',cost:17239}]};
async function req(path, { method='GET', data, cookie='', scope=tenant, token='' }={}){
    const response=await fetch(new URL('/api/'+path,base),{method,headers:{'Content-Type':'application/json','X-ERP-Tenant':scope,
        Cookie:cookie,...(token?{Authorization:'Bearer '+token}:{})},body:data===undefined?undefined:JSON.stringify(data)});
    return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
function expect(result,status){assert.equal(result.status,status,JSON.stringify(result.body));return result}
for(const scope of [tenant,other])expect(await req('auth/setup',{scope,method:'POST',data:{setupPassword:password,data:fixtures}}),200);
const login=async(username,scope=tenant)=>expect(await req('auth/login',{scope,method:'POST',data:{username,password}}),200).cookie;
const manager=await login('owner'), employee=await login('sales'), foreign=await login('owner',other);
expect(await req('activity/events',{cookie:employee}),403);
expect(await req('activity/devices',{cookie:employee,method:'POST',data:{name:'Unapproved'}}),403);
const current=expect(await req('state/main',{cookie:employee}),200).body;
const modified=structuredClone(current.data);
modified.customers[0].name='QA Buyer Updated';
expect(await req('state/main',{cookie:employee,method:'PUT',data:{baseRevision:current.revision,data:modified}}),200);
const company=expect(await req('state/main',{cookie:manager}),200).body;
const authorized=structuredClone(company.data);
authorized.users.find(user=>user.id==='sales').permissions.customers.add=false;
expect(await req('state/main',{cookie:manager,method:'PUT',data:{baseRevision:company.revision,data:authorized}}),200);
const after=expect(await req('activity/events',{cookie:manager}),200).body.items;
const customer=after.find(event=>event.changes[0].collection==='customers').changes[0];
assert.equal(customer.actorName,'QA Sales');
assert.equal(customer.previous.name,'QA Buyer');
assert.equal(customer.updated.name,'QA Buyer Updated');
assert.equal(customer.branchId,'a');
const permission=after.find(event=>event.changes[0].collection==='users').changes[0];
assert.match(permission.previous.permissions,/customers.add/);
assert.doesNotMatch(permission.updated.permissions,/customers.add/);
assert.doesNotMatch(JSON.stringify(after),/17239|passwordHash/);
assert.deepEqual(expect(await req('activity/events',{cookie:foreign,scope:other}),200).body.items,[]);
const device=expect(await req('activity/devices',{cookie:manager,method:'POST',data:{name:'QA Offline'}}),201).body;
const input={events:[{id:'fixture-0001',entity:'receipt',entityId:'receipt-1',action:'post',amount:30000,currency:'EGP',date:'2026-01-01T00:00:00Z',documentNo:'RC-125',userName:'QA Sales'}]};
expect(await req('activity/device-events',{method:'POST',data:input,token:'x'.repeat(43)}),403);
for(let attempt=0;attempt<2;attempt++){
    const response=expect(await req('activity/device-events',{method:'POST',data:input,token:device.token,scope:other}),200);
    assert.deepEqual(response.body.received,['fixture-0001']);
}
expect(await req('audit?range=all',{cookie:manager,method:'DELETE'}),200);
const events=expect(await req('activity/events',{cookie:manager}),200).body.items;
const offline=events.filter(event=>event.changes[0].source==='offline');
assert.equal(offline.length,1);
assert.equal(offline[0].changes[0].updated.amount,30000);
assert.equal(offline[0].changes[0].verified,false);
assert.equal(events.length,after.length+1);
const devices=expect(await req('activity/devices',{cookie:manager}),200).body.items;
assert.ok(devices[0].last_seen_at);
assert.ok(!Object.hasOwn(devices[0],'token_hash'));
expect(await req('activity/devices?id='+device.id,{cookie:manager,method:'DELETE'}),200);
expect(await req('activity/device-events',{method:'POST',data:input,token:device.token}),403);
const connected=await fetch(new URL('/api/connected',base));
assert.match(await connected.text(),/content="connected"/);
console.log('PASS committed customer change, staff permissions, tenant isolation, protected audit, Offline idempotency and device revocation');
if(process.argv.includes("--browser")){
    const {spawnSync}=await import('node:child_process');
    const browserDevice=expect(await req('activity/devices',{cookie:manager,method:'POST',data:{name:'Chromium Offline'}}),201).body;
    const browser=spawnSync('python',['scripts/manager-activity-browser-check.py'],{
        stdio:'inherit',env:{...process.env,ERP_TEST_URL:base.origin,ERP_TEST_TENANT:tenant,ERP_TEST_COOKIE:manager,ERP_TEST_DEVICE:browserDevice.token}
    });
    assert.equal(browser.status,0,browser.error?.message);
    const updated=expect(await req('activity/events',{cookie:manager}),200).body.items;
    assert.equal(updated.filter(item=>item.changes[0].deviceName==='Chromium Offline').length,1);
}
