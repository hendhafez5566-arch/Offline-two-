import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const seed = read('src/core/seed.ts');
const nav = read('src/ui/navigation.ts');
const workspace = read('src/ui/ui-workspace-nav.ts');
const exportCode = read('src/commercial/data-exchange.ts');
const permissions = read('src/security/access-control.ts');
const forms = read('src/ui/forms.ts');
const dashboard = read('src/ui/operations-pages.ts');

// Existing accounting records/routes and ledgers must not be deleted by scope cleanup.
assert.match(seed, /id:'sales',name:'المبيعات والعملاء CRM'/);
assert.match(seed, /pages:\['crm','customers','agents','quotations'\]/);
assert.match(seed, /id:'finance'.*'invoices','receipts','payments','expenses'/);
assert.match(nav, /const HiddenCorePages = new Set/);
for (const retired of ['crm','branches','market-readiness','quick-guide','owner','workcenter','umrah-hajj-services','umrah-booking-new']) {
  assert.ok(nav.includes(`'${retired}'`), `Retired page must remain named for safe navigation filtering: ${retired}`);
}
assert.match(workspace, /\.filter\(p\s*=>[^\n]*!HiddenCorePages\.has\(p\)/);
assert.match(seed, /id:'procurement'.*pages:\['suppliers','purchaseorders'\]/);
assert.match(seed, /id:'tourism'.*pages:\['services'\]/);
assert.match(seed, /id:'umrah'.*'umrah-programs','umrah-program-workspace','umrah-costing','umrah-bookings'/);
assert.match(workspace, /shortcutAllowed\(p\).*HiddenCorePages\.has\(p\)/);
assert.ok(nav.includes('x.fromTreasuryId||x.from')&&nav.includes('x.toTreasuryId||x.to'),'Recent treasuries must include transfer from/to keys');
// Historical workcenter, branches and commercial setup stay present for old data and direct review.
assert.match(seed, /pages:\['workcenter','owner','reports','approvals','audit','activity'\]/);
assert.match(seed, /'market-readiness','quick-guide'/);
assert.match(exportCode, /\['customers','suppliers','agents'\]\.includes\(type\)/);
assert.match(exportCode, /protectedValue/);
assert.match(permissions, /u\.viewCosts===true/);
assert.ok(forms.includes("Store.atomicAsync('commercialDocumentCommit'")&&forms.includes("{strict:true}"),'Quotation and purchase order saves must be atomic and strict');
assert.ok(!forms.includes("UI.closeModal(true);completion.persist();toast('تم الحفظ')"),'Do not claim save before persistence finishes');
assert.match(dashboard, /const mods=UI\.workspaceModules\(ws\)/, 'Dashboard modules must pass through the workspace filter');
assert.ok(!dashboard.includes('data-ui-page=\\"workcenter\\"'),'Do not link to standalone retired workcenter');
console.log('ERP core scope static guard: PASS');
