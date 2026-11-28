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
assert.ok(!hasPermission(cashierRestricted,'payments','add'),'cashier without cost visibility cannot make payment');
assert.ok(hasPermission(cashierGranted,'payments','add'),'cashier with approved visibility retains payment flow');
assert.ok(!hasPermission(salesForced,'suppliers','edit')&&!hasPermission(salesForced,'payments','add'),'custom page grants cannot bypass restricted costs');
assert.ok(hasPermission(salesForced,'customers','view'),'sales/customer access stays available');
console.log('Server cost permission parity: PASS (server full-state response requires separate data projection)');
