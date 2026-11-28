import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const store=new Map(),makeClass=()=>({add(){},remove(){},toggle(){return false},contains(){return false}}),els=new Map();
function el(id=''){if(!els.has(id))els.set(id,{id,classList:makeClass(),style:{cssText:'',setProperty(){}},dataset:{},innerHTML:'',textContent:'',value:'',checked:false,disabled:false,files:[],appendChild(){},remove(){},focus(){},closest(){return null},querySelector(){return null},querySelectorAll(){return[]},addEventListener(){},setAttribute(){},getAttribute(){return null}});return els.get(id)}
Object.assign(globalThis,{document:{documentElement:{classList:makeClass(),style:{setProperty(){}}},body:{classList:makeClass(),dataset:{},style:{}},activeElement:null,getElementById:el,querySelectorAll(){return[]},querySelector(){return null},addEventListener(){},createElement(){return el('created-'+Math.random())}},window:globalThis,matchMedia:()=>({matches:false}),location:{protocol:'file:',reload(){}},innerWidth:1440,localStorage:{getItem:k=>store.get('l:'+k)??null,setItem:(k,v)=>store.set('l:'+k,String(v)),removeItem:k=>store.delete('l:'+k)},sessionStorage:{getItem:k=>store.get('s:'+k)??null,setItem:(k,v)=>store.set('s:'+k,String(v)),removeItem:k=>store.delete('s:'+k)},MutationObserver:class{observe(){} disconnect(){}},confirm:()=>true,alert:()=>{}});
Object.defineProperty(globalThis,'navigator',{value:{maxTouchPoints:0,userAgent:'ERP-Smoke-Test',onLine:false},configurable:true});
Object.defineProperty(globalThis,'screen',{value:{width:1440,height:900},configurable:true});
globalThis.window.addEventListener=()=>{};globalThis.window.open=()=>null;
const {registerHooks}=await import('node:module');
registerHooks({resolve(specifier,context,next){if(specifier.startsWith('.')&&context.parentURL?.endsWith('.ts')&&!/\.[a-z]+$/.test(specifier)){try{return next(specifier+'.ts',context)}catch(e){return next(specifier+'/index.ts',context)}}return next(specifier,context)}});
await import('../src/main.ts');await new Promise(r=>setTimeout(r,400));
globalThis.__erp={DB:globalThis.DB,Accounting:globalThis.Accounting,Invoices:globalThis.Invoices,Transactions:globalThis.Transactions,Auth:globalThis.Auth,Currency:globalThis.Currency,CRM:globalThis.CRM};
const {DB,Accounting,Invoices,Transactions,Auth,Currency,CRM}=globalThis.__erp;
DB.data.meta.setupComplete=true;const admin={id:'admin-smoke',name:'Smoke Admin',role:'admin',active:true,permissions:{all:true},approvalLimit:1e12};DB.data.users=[admin];Auth.user=admin;if(!DB.data.treasuries.length)Transactions.createTreasury({name:'خزنة الاختبار',type:'cash',currency:'EGP',opening:0,silent:true});

const {Money,Periods}=globalThis;
DB.save=async()=>{globalThis.Commercial.beforeSave();return {indexedDb:true,server:true,serverAvailable:false,cache:true}};

const assert=(v,message)=>{if(!v)throw new Error(message)};
const within=(n,want,label)=>assert(Math.abs(Number(n||0)-want)<0.011,label+': expected '+want+' got '+n);
const source=p=>fs.readFileSync(resolve(root,p),'utf8');
const mainPaths={
 invoice:source('src/ui/delegated-actions.ts'),
 customer:source('src/ui/actions-handlers-master.ts'),
 voucher:source('src/ui/clean-pages.ts'),
 definition:source('src/ui/forms-definitions.ts'),
 bridge:source('src/application/document-actions.ts')
};
assert(mainPaths.invoice.includes("case 'invoiceReceipt':")&&mainPaths.invoice.includes("Forms.open('receipt',{partyType:partyType||'customer',partyId,invoiceId:id,amount,currency})"),'invoice action must open the shared receipt form with invoice ID');
assert(mainPaths.customer.includes('data-form-open="receipt" data-party-type="customer"'),'customer action must open the shared receipt form');
assert(mainPaths.voucher.includes('data-clean-action="newVoucher"'),'voucher page uses shared new voucher path');
assert(mainPaths.definition.includes("submit:o=>DocumentWorkflows.createReceipt("),'receipt form must use DocumentWorkflows');
assert(mainPaths.bridge.includes('deps.domain.addReceipt({...fields,partyType,partyId})'),'receipt form must post through shared domain service');
const base=structuredClone(DB.data),date=new Date().toISOString().slice(0,10),results=[];
function reset(){DB.data=structuredClone(base);DB._depth=0;DB.syncBlocked=false;Accounting.invalidateLineCache();Auth.user=DB.data.users[0];DB.refreshAuditBaseline()}
function invoice(p,amount,kind='customer',ptype=kind==='supplier'?'supplier':'customer',dueDate=date){const inv=Invoices.create({kind,partyId:p.id,partyType:ptype,date,dueDate,currency:'EGP',lines:[{description:'خدمة اختبار المسار المحاسبي',qty:1,price:amount,taxId:'TAX0',accountId:kind==='supplier'?'5100':'4200'}],status:'draft'});Invoices.post(inv);return inv}
function receipt(p,t,amount,invoiceId=''){return Transactions.addReceipt({date,partyType:'customer',partyId:p.id,treasuryId:t.id,amount,currency:'EGP',paymentMethod:'cash',invoiceId,note:'تجربة توحيد مسارات القبض'})}
function createTreasury(){return Transactions.createTreasury({name:'خزنة سيناريو',type:'cash',currency:'EGP',opening:100000,date,silent:true})}
function compare(inv,expected,label){const metrics=Invoices.listMetrics([inv]).get(inv.id);assert(metrics,'missing invoice metrics for '+label);within(metrics.remaining,expected,label+' list');within(Invoices.remaining(inv),expected,label+' detail');assert(metrics.status===inv.status,label+': list status '+metrics.status+' vs record '+inv.status);return metrics}
function postings(refType,id){return DB.data.journals.filter(j=>j.refType===refType&&j.refId===id&&j.status==='posted')}
function balance(refType,id){const x=postings(refType,id);for(const j of x){const deb=j.lines.reduce((n,l)=>n+Number(l.baseDebit||0),0),cr=j.lines.reduce((n,l)=>n+Number(l.baseCredit||0),0);within(deb,cr,'balanced entry '+j.no)}return x.length}
function run(label,fn){reset();try{const details=fn();results.push({label,status:'PASS',...details})}catch(e){results.push({label,status:'FAIL',error:String(e?.message||e),stack:String(e?.stack||'').split('\n').slice(0,5)})}}
for(const entry of ['invoice','voucher','customer']){
 run('EGP 50k invoice, 30k receipt from '+entry,()=>{
  const p=Transactions.addCustomer({name:'عميل '+entry,type:'company'}),t=createTreasury(),i=invoice(p,50000),before=Accounting.treasuryBalance(t.id);
  const r=receipt(p,t,30000,entry==='invoice'?i.id:'');
  within(Invoices.allocations(i.id),30000,'allocated 30k');
  compare(i,20000,'partial');
  within(Accounting.partyReceivable('customer',p.id).EGP,20000,'customer AR');
  within(Accounting.nativeBalance('1200','customer',p.id,'EGP'),20000,'customer ledger 1200');
  within(Accounting.treasuryBalance(t.id)-before,30000,'cash flow');
  assert(DB.data.receipts.filter(x=>x.id===r.id).length===1,'one receipt stored');
  assert(balance('receipt',r.id)===1,'exactly one posted receipt journal');
  assert((r.allocations||[]).length===1&&r.allocations[0].invoiceId===i.id,'single invoice matched');
  Transactions.voidReceipt(r.id,'تصحيح سند اختبار');
  compare(i,50000,'after reversal');
  within(Accounting.partyReceivable('customer',p.id).EGP,50000,'AR restored');
  within(Accounting.treasuryBalance(t.id),before,'treasury restored');
  assert(DB.data.receipts.some(x=>x.id===r.id&&x.status==='void'),'receipt remains in history as void');
  assert(balance('receipt',r.id)===0,'reversed receipt is not active');
  return {receiptNo:r.no,invoiceNo:i.no,partial:20000,afterVoid:50000};
 });
}
run('partial then remaining collection, without a second invoice posting',()=>{
 const p=Transactions.addCustomer({name:'عميل السداد الكامل',type:'individual'}),t=createTreasury(),i=invoice(p,50000);
 const first=receipt(p,t,30000,i.id);compare(i,20000,'first');const second=receipt(p,t,20000,i.id);
 compare(i,0,'fully paid');within(Accounting.partyReceivable('customer',p.id).EGP,0,'AR cleared');
 within(Invoices.allocations(i.id),50000,'total allocation');
 assert(DB.data.receipts.filter(x=>[first.id,second.id].includes(x.id)).length===2,'two distinct cash movements');
 assert(balance('receipt',first.id)===1&&balance('receipt',second.id)===1,'one journal per receipt');
 return {first:first.no,second:second.no,remaining:0};
});
run('explicit invoice vs FIFO on two different customer invoices',()=>{
 const p=Transactions.addCustomer({name:'عميل فواتير متعددة',type:'company'}),t=createTreasury(),old=invoice(p,50000),next=invoice(p,10000,'customer','customer','2099-12-31');
 const specific=receipt(p,t,5000,next.id);
 compare(old,50000,'older unchanged');compare(next,5000,'newer targeted');
 const general=receipt(p,t,30000);
 compare(old,20000,'FIFO older');compare(next,5000,'FIFO newer untouched');
 assert(general.allocations.length===1&&general.allocations[0].invoiceId===old.id,'automatic receipt allocated oldest invoice');
 return {specificInvoice:next.no,generalInvoice:old.no};
});
run('agent and customer cannot pay each other with colliding imported IDs',()=>{
 const customer=Transactions.addCustomer({name:'عميل اختبار استيراد',type:'company'}),agent=Transactions.addAgent({name:'مندوب اختبار استيراد'});
 agent.id=customer.id;
 const t=createTreasury(),ci=invoice(customer,50000,'customer','customer'),ai=invoice(agent,15000,'customer','agent');
 const rc=receipt(customer,t,30000);
 compare(ci,20000,'customer receipt');compare(ai,15000,'agent invoice remains open');
 assert(rc.allocations.every(x=>x.invoiceId===ci.id),'customer receipt cannot touch agent invoice');
 const ra=Transactions.addReceipt({date,partyType:'agent',partyId:agent.id,treasuryId:t.id,amount:10000,currency:'EGP',paymentMethod:'cash'});
 compare(ci,20000,'customer still unaffected');compare(ai,5000,'agent receipt');
 assert(ra.allocations.every(x=>x.invoiceId===ai.id),'agent receipt cannot touch customer invoice');
 let rejected=false;try{Transactions.addReceipt({date,partyType:'agent',partyId:agent.id,treasuryId:t.id,amount:1000,currency:'EGP',invoiceId:ci.id})}catch(e){rejected=/الفاتورة لا تخص الطرف المحدد/.test(String(e.message))}
 assert(rejected,'wrongly targeted agent payment to customer invoice must be rejected');
 within(Accounting.partyReceivable('customer',customer.id).EGP,20000,'customer balance separate');
 within(Accounting.partyReceivable('agent',agent.id).EGP,5000,'agent balance separate');
 return {collisionIsolated:true,customerDue:20000,agentDue:5000};
});
run('supplier settlement uses the same invoice allocations and ledger',()=>{
 const sp=Transactions.addSupplier({name:'مورد دفع اختبار',currency:'EGP'}),t=createTreasury(),i=invoice(sp,50000,'supplier','supplier'),before=Accounting.treasuryBalance(t.id);
 const p=Transactions.addPayment({date,partyType:'supplier',partyId:sp.id,treasuryId:t.id,amount:30000,currency:'EGP',paymentMethod:'cash',invoiceId:i.id});
 compare(i,20000,'supplier after payment');within(Accounting.supplierPayable(sp.id).EGP,20000,'supplier ledger');
 within(Accounting.treasuryBalance(t.id)-before,-30000,'cash paid out');
 assert(balance('payment',p.id)===1,'one payment journal');
 Transactions.voidPayment(p.id,'عكس سند صرف اختبار');compare(i,50000,'supplier reversed');within(Accounting.supplierPayable(sp.id).EGP,50000,'supplier payable restored');
 return {supplierDue:20000,afterVoid:50000};
});

run('advances are separate from invoices in customer, supplier and agent views',()=>{
 const customer=Transactions.addCustomer({name:'عميل لديه مقدم',type:'individual'}),t=createTreasury(),inv=invoice(customer,50000);
 receipt(customer,t,60000,inv.id);
 compare(inv,0,'overpayment invoice settled');
 within(Accounting.partyReceivable('customer',customer.id).EGP,0,'no customer AR after overpayment');
 within(Accounting.customerAdvance('customer',customer.id).EGP,10000,'overpayment must remain as separate customer advance');
 assert(globalThis.Party360.balanceText('customer',customer.id).includes('له مقدم'),'customer details must display advance separately');
 assert(globalThis.CleanPages.customers().includes('له مقدم'),'customer list must display advance explicitly');
 const supplier=Transactions.addSupplier({name:'مورد لديه مقدم',currency:'EGP'});
 const pay=Transactions.addPayment({date,partyType:'supplier',partyId:supplier.id,treasuryId:t.id,amount:7000,currency:'EGP',paymentMethod:'cash'});
 within(Accounting.supplierAdvance(supplier.id).EGP,7000,'supplier prepayment separate from supplier invoice');
 assert(globalThis.Party360.balanceText('supplier',supplier.id).includes('مقدم للمورد'),'supplier details must display supplier prepayment');
 assert(globalThis.CleanPages.suppliers().includes('مقدم للمورد'),'supplier list must show prepayment');
 const agent=Transactions.addAgent({name:'مندوب لديه مقدم'});
 Transactions.addReceipt({date,partyType:'agent',partyId:agent.id,treasuryId:t.id,amount:2000,currency:'EGP',paymentMethod:'cash'});
 within(Accounting.customerAdvance('agent',agent.id).EGP,2000,'agent advance separately tracked');
 assert(globalThis.Party360.balanceText('agent',agent.id).includes('له مقدم'),'agent details must display advance');
 assert(globalThis.CleanPages.agents().includes('له مقدم'),'agent list must show advance');
 return {customerAdvance:10000,supplierAdvance:7000,agentAdvance:2000};
});
const failed=results.filter(x=>x.status==='FAIL');
console.log(JSON.stringify({total:results.length,passed:results.length-failed.length,failed:failed.length,results},null,2));
if(failed.length)process.exit(1);
