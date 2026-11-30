import assert from 'node:assert/strict';
import { hasPermission, mayViewCosts } from '../server/dist/authz.js';

const admin={id:'owner',role:'admin'};
const manager={id:'manager',role:'manager'};
const managerRestricted={id:'manager-limited',role:'manager',viewCosts:false};
const cashierRestricted={id:'cashier',role:'cashier',viewCosts:false};
const cashierGranted={id:'cashier-granted',role:'cashier',viewCosts:true};
const salesForced={id:'sales',role:'sales',viewCosts:false,permissions:{suppliers:{view:true,edit:true},payments:{add:true}}};
assert.ok(mayViewCosts(admin)&&hasPermission(admin,'expenses','add'),'admin must retain cost permissions');
assert.ok(mayViewCosts(manager)&&hasPermission(manager,'purchaseorders','approve'),'existing manager default must be compatible');
assert.ok(!mayViewCosts(managerRestricted)&&!hasPermission(managerRestricted,'purchaseorders','approve'),'manager without costs cannot authorize PO');
assert.ok(!hasPermission(managerRestricted,'expenses','add'),'manager without costs cannot create expenses');
assert.ok(hasPermission(managerRestricted,'customers','view'),'customer workflow must remain available');
assert.ok(!hasPermission(cashierRestricted,'payments','add'),'cashier explicitly restricted from costs cannot make payment');
assert.ok(hasPermission({id:'cashier-default',role:'cashier'},'payments','add'),'existing cashier without explicit cost setting retains treasury workflow');
assert.ok(hasPermission({id:'auditor-default',role:'auditor'},'expenses','view'),'auditor can review financial expenses without losing audit access');
assert.ok(hasPermission(cashierGranted,'payments','add'),'cashier with approved visibility retains payment flow');
assert.ok(!hasPermission(salesForced,'suppliers','edit')&&!hasPermission(salesForced,'payments','add'),'custom page grants cannot bypass restricted costs');
assert.ok(hasPermission(salesForced,'customers','view'),'sales/customer access stays available');
process.env.DATABASE_URL ||= 'postgresql://localhost:1/unused_projection_test';
const {clientPayload,mergeScopedPayload}=await import('../server/dist/repository/postgres-state-repository.js');
const restricted={id:'staff',role:'sales',branchId:'a'};
const state={license:{},users:[{...restricted,passwordHash:'HASH'},admin],branches:[{id:'a'},{id:'b'}],
 customers:[{id:'customer-a',branchId:'a',name:'Before',internalCost:800},{id:'customer-b',branchId:'b'}],
 services:[{id:'service-a',branchId:'a',sale:20000,cost:18000}],
 invoices:[{id:'sales',branchId:'a',kind:'customer',lines:[{price:20000,cost:18000}]},{id:'buy',branchId:'a',kind:'supplier',lines:[{price:18000}]}],
 journals:[{id:'private',branchId:'a',lines:[{baseDebit:18000}]}],secretFutureCollection:[{amount:18000}]};
const view=clientPayload(state,restricted,{});
assert.equal(view.customers.length,1);
assert.equal(view.users.length,1);
assert.equal(view.invoices.length,1);
assert.ok(!JSON.stringify(view).includes('18000')&&!JSON.stringify(view).includes('HASH'));
assert.deepEqual(clientPayload(state,admin,{}).journals,state.journals);
const submitted=structuredClone(view);
submitted.customers[0].name='After';
const latest=structuredClone(state);
latest.customers[0].internalCost=900;
latest.services[0].cost=19000;
const merged=mergeScopedPayload(latest,submitted,restricted);
assert.equal(merged.customers.find(row=>row.id==='customer-a').name,'After');
assert.equal(merged.customers.find(row=>row.id==='customer-a').internalCost,900);
assert.ok(merged.customers.some(row=>row.id==='customer-b'));
assert.deepEqual(merged.services,latest.services);
assert.deepEqual(merged.journals,latest.journals);
assert.deepEqual(merged.secretFutureCollection,latest.secretFutureCollection);
assert.throws(()=>mergeScopedPayload(state,{...view,invoices:[...view.invoices,{id:'inject'}]},restricted),{statusCode:403});
assert.throws(()=>mergeScopedPayload(state,{...view,customers:[...view.customers,{id:'customer-b',branchId:'a'}]},restricted),{statusCode:403});
assert.throws(()=>mergeScopedPayload(state,{...view,customers:[{id:'customer-a',branchId:'b'}]},restricted),{statusCode:403});
const crmState={...state,leads:[
 {id:'lead-a',branchId:'a',name:'Before',privateCost:777},
 {id:'lead-b',branchId:'b',name:'Other branch'}
],followups:[{id:'follow-b',leadId:'lead-b',result:'Private'}]};
const crmView=clientPayload(crmState,restricted,{});
assert.equal(crmView.leads.length,1);
assert.equal(crmView.followups.length,0);
assert.ok(!JSON.stringify(crmView).includes('777'));
crmView.leads[0].name='Updated inquiry';
crmView.followups.push({id:'follow-a',leadId:'lead-a',result:'Called',userId:'spoof'});
const crmSaved=mergeScopedPayload(crmState,crmView,restricted);
assert.equal(crmSaved.leads[0].privateCost,777);
assert.equal(crmSaved.leads[0].name,'Updated inquiry');
assert.equal(crmSaved.followups.find(row=>row.id==='follow-a').userId,'staff');
assert.ok(crmSaved.followups.some(row=>row.id==='follow-b'));
assert.throws(()=>mergeScopedPayload(crmState,{...crmView,followups:[{id:'follow-a',leadId:'lead-b'}]},restricted),{statusCode:403});
console.log('Server cost projection and preservation: PASS');
