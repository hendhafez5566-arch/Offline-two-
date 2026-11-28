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
assert.match(seed, /id:'sales',name:'العملاء والمندوبون'/);
assert.match(seed, /pages:\['customers','agents','quotations'\]/);
assert.match(seed, /id:'finance'.*'reports','approvals','audit'/);
assert.match(nav, /const HiddenCorePages = new Set/);
for (const retired of ['crm','budgets','loans','assets','cheques','branches','market-readiness','quick-guide','owner','workcenter','umrah-hajj-services']) {
  assert.ok(nav.includes(`'${retired}'`), `Retired page must remain named for safe navigation filtering: ${retired}`);
}
assert.match(workspace, /\.filter\(p=>!HiddenCorePages\.has\(p\)\)/);
assert.match(workspace, /w\.id!=='control'/);
assert.match(workspace, /ws\.pages\.includes\(m\[0\]\)/);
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
assert.ok(dashboard.includes('!HiddenCorePages.has(x.page)'),'Dashboard work items must respect retired modules');
assert.ok(!dashboard.includes('data-ui-page=\\"workcenter\\"'),'Do not link to standalone retired workcenter');
console.log('ERP core scope static guard: PASS');
