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

const AdvancedAccounting=globalThis.AdvancedAccounting;
const yesterday=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
run('writeoff 20k of remaining 50k invoice after 30k receipt, then reverse',()=>{
 const c=Transactions.addCustomer({name:'شطب رصيد حقيقي',type:'company'}),t=createTreasury(),i=invoice(c,50000);
 receipt(c,t,30000,i.id);compare(i,20000,'before writeoff');
 const before=Accounting.accountBalance('5700').net;
 const x=AdvancedAccounting.customerWriteOff({customerId:c.id,amount:20000,currency:'EGP',date,invoiceId:i.id,reason:'دين معدوم مؤكّد'});
 compare(i,0,'after writeoff');within(Accounting.partyReceivable('customer',c.id).EGP,0,'bad debt closes only remaining AR');
 within(Accounting.accountBalance('5700').net-before,20000,'bad-debt expense debit');
 assert(x.invoiceAllocations.length===1&&x.invoiceAllocations[0].invoiceId===i.id,'writeoff allocated to targeted invoice');
 assert(balance('customer-settlement',x.id)===1,'one balanced bad-debt journal');
 AdvancedAccounting.reverseSettlement('customer',x.id,'عكس اختبار الدين المعدوم');
 compare(i,20000,'after bad-debt reversal');within(Accounting.partyReceivable('customer',c.id).EGP,20000,'bad-debt reversal restores receivable');
 within(Accounting.accountBalance('5700').net,before,'bad-debt expense reversal');
 return {badDebtExpense:20000,remainingAfterReversal:20000};
});
run('reject writeoff amount larger than selected invoice without changing general ledger',()=>{
 const c=Transactions.addCustomer({name:'شطب تجاوز فاتورة',type:'individual'}),i1=invoice(c,10000),i2=invoice(c,30000),before=DB.data.journals.length;
 let rejected=false;
 try{AdvancedAccounting.customerWriteOff({customerId:c.id,amount:20000,currency:'EGP',date,invoiceId:i1.id})}catch(e){rejected=/الشطب يجب أن يغطي/.test(String(e.message))}
 assert(rejected,'over-allocation should be rejected before journal');
 assert(DB.data.journals.length===before,'no extra accounting entries after rejected writeoff');
 compare(DB.data.invoices.find(x=>x.id===i1.id),10000,'first invoice unchanged');
 compare(DB.data.invoices.find(x=>x.id===i2.id),30000,'other invoice unchanged');
 within(Accounting.partyReceivable('customer',c.id).EGP,40000,'no inaccurate AR');
 return {blocked:true};
});
run('reject writeoff backdated before invoice while AR exists today',()=>{
 const c=Transactions.addCustomer({name:'شطب بتاريخ غير صحيح',type:'individual'}),i=invoice(c,5000),before=DB.data.journals.length;
 let rejected=false;
 try{AdvancedAccounting.customerWriteOff({customerId:c.id,amount:5000,currency:'EGP',date:yesterday,invoiceId:i.id})}catch(e){rejected=/قبل تاريخ إصدارها|الشطب يجب أن يغطي/.test(String(e.message))}
 assert(rejected,'historically impossible writeoff must be rejected');
 assert(DB.data.journals.length===before,'no backdated writeoff journal created');
 compare(DB.data.invoices.find(x=>x.id===i.id),5000,'invoice preserved');
 return {blocked:true};
});
run('reject writeoff booked to revenue account',()=>{
 const c=Transactions.addCustomer({name:'حساب شطب خاطئ',type:'individual'}),i=invoice(c,9000),before=DB.data.journals.length;
 let rejected=false;
 try{AdvancedAccounting.customerWriteOff({customerId:c.id,amount:3000,currency:'EGP',date,invoiceId:i.id,expenseAccountId:'4200'})}catch(e){rejected=/حساب مصروف/.test(String(e.message))}
 assert(rejected&&DB.data.journals.length===before,'writeoff cannot debit revenue');
 return {blocked:true};
});
run('reject advanced customer settlement dated before invoice or before originating payment',()=>{
 const c=Transactions.addCustomer({name:'تسوية مقدم مستقبلية',type:'company'}),t=createTreasury();
 const advance=receipt(c,t,10000);
 const i=invoice(c,50000);
 const before=DB.data.journals.length;
 let early=false;
 try{AdvancedAccounting.applyCustomerAdvance({invoiceId:i.id,amount:5000,date:yesterday})}catch(e){early=/قبل تاريخ إصدارها/.test(String(e.message))}
 assert(early,'advance cannot be applied before invoice date');
 assert(DB.data.journals.length===before,'no illegal advance journal');
 const refundBefore=DB.data.payments.length;
 let future=false;
 try{Transactions.addPayment({date:yesterday,partyType:'customerAdvance',partyId:c.id,treasuryId:t.id,amount:2000,currency:'EGP',paymentMethod:'cash'})}catch(e){future=/سندات سابقة|قيود سابقة/.test(String(e.message))}
 assert(future&&DB.data.payments.length===refundBefore,'refund cannot consume payment from the future');
 within(Accounting.customerAdvance('customer',c.id).EGP,10000,'advance maintained after failed backdating');
 return {backdatingBlocked:true};
});
run('reject cancellation income being credited to expense account',()=>{
 const c=Transactions.addCustomer({name:'رسوم إلغاء على حساب غلط',type:'company'}),t=createTreasury();
 receipt(c,t,7000);
 const before=DB.data.journals.length;
 let rejected=false;
 try{AdvancedAccounting.customerCancellationFee({customerId:c.id,amount:2000,date,currency:'EGP',revenueAccountId:'5700'})}catch(e){rejected=/حساب إيراد/.test(String(e.message))}
 assert(rejected&&DB.data.journals.length===before,'cancellation fee must credit revenue only');
 within(Accounting.customerAdvance('customer',c.id).EGP,7000,'customer deposit unchanged');
 return {accountTypeBlocked:true};
});
run('bank receipt reference cannot be posted twice for same customer and treasury',()=>{
 const c=Transactions.addCustomer({name:'تحويل بنكي مكرر',type:'company'}),t=createTreasury(),i=invoice(c,50000);
 const base={date,partyType:'customer',partyId:c.id,treasuryId:t.id,currency:'EGP',paymentMethod:'bank',referenceNo:'BANK-TRX-123456',amount:30000};
 const r=Transactions.addReceipt(base);const before=DB.data.journals.length;
 let rejected=false;
 try{Transactions.addReceipt({...base,referenceNo:' bank-trx-123456 '})}catch(e){rejected=/مسجل بالفعل/.test(String(e.message))}
 assert(rejected,'duplicate bank reference must be blocked');
 assert(DB.data.journals.length===before,'duplicate reference never creates journal');
 compare(i,20000,'remaining after duplicate rejected');
 assert(balance('receipt',r.id)===1,'one bank cash journal');
 return {repeatedReferenceRejected:true};
});
run('supplier bank payment reference cannot be posted twice',()=>{
 const s=Transactions.addSupplier({name:'مورد حوالات',currency:'EGP'}),t=createTreasury(),i=invoice(s,50000,'supplier','supplier');
 const body={date,partyType:'supplier',partyId:s.id,treasuryId:t.id,amount:10000,currency:'EGP',paymentMethod:'bank',referenceNo:'REF-SUPPLIER-111'};
 const first=Transactions.addPayment(body);const before=DB.data.journals.length;
 let rejected=false;try{Transactions.addPayment({...body})}catch(e){rejected=/مسجل بالفعل/.test(String(e.message))}
 assert(rejected&&DB.data.journals.length===before,'supplier duplicate must not double-pay');
 compare(i,40000,'supplier single payment');
 assert(balance('payment',first.id)===1,'one payable journal');
 return {repeatedSupplierReferenceRejected:true};
});
run('unknown payment method is rejected before recording ledger',()=>{
 const c=Transactions.addCustomer({name:'طريقة قبض غير صالحة',type:'individual'}),t=createTreasury(),before=DB.data.journals.length;
 let rejected=false;try{Transactions.addReceipt({date,partyType:'customer',partyId:c.id,treasuryId:t.id,amount:1200,currency:'EGP',paymentMethod:'unknown-processor'})}catch(e){rejected=/طريقة الدفع غير معروفة/.test(String(e.message))}
 assert(rejected&&DB.data.journals.length===before,'cannot interpret unknown payment method as cash');
 return {unknownMethodRejected:true};
});
run('credit note after partial payment preserves allocation, advance and net',()=>{
 const c=Transactions.addCustomer({name:'إشعار دائن بعد التحصيل',type:'company'}),t=createTreasury(),i=invoice(c,50000);
 receipt(c,t,30000,i.id);
 const note=Invoices.adjust(i.id,'credit',40000,'إلغاء جزء من الخدمة',date);
 compare(i,0,'invoice net after credit');
 within(Accounting.partyReceivable('customer',c.id).EGP,0,'customer AR after credit');
 within(Accounting.customerAdvance('customer',c.id).EGP,20000,'credit excess becomes separate advance');
 within(Invoices.allocations(i.id),10000,'only net amount is applied to invoice');
 Invoices.reverseAdjustment(note,'تصحيح إشعار دائن');
 compare(i,20000,'credit reversed');
 within(Accounting.customerAdvance('customer',c.id).EGP,0,'credit reversal removes resulting advance');
 return {creditNote:40000,creditReturnedToAdvance:20000};
});


run('zero credit-note amount must never silently reduce invoice by full remaining',()=>{
 const c=Transactions.addCustomer({name:'إشعار صفر',type:'company'}),i=invoice(c,50000),before=DB.data.journals.length;
 let rejected=false;try{Invoices.adjust(i.id,'credit',0,'اختبار تصفير الإشعار',date)}catch(e){rejected=/قيمة الإشعار/.test(String(e.message))}
 assert(rejected&&DB.data.journals.length===before,'zero cannot mean auto-credit the full invoice');
 compare(DB.data.invoices.find(x=>x.id===i.id),50000,'unchanged invoice after zero credit note');
 return {zeroGuard:true};
});
run('invalid credit note kind and backdated note do not post GL',()=>{
 const c=Transactions.addCustomer({name:'نوع إشعار خاطئ',type:'company'}),i=invoice(c,50000),before=DB.data.journals.length;
 let wrong=false,old=false,reason=false;
 try{Invoices.adjust(i.id,'cancel',1000,'نوع غير صحيح',date)}catch(e){wrong=/نوع الإشعار/.test(String(e.message))}
 try{Invoices.adjust(i.id,'credit',1000,'تاريخ خطأ',yesterday)}catch(e){old=/قبل تاريخ الفاتورة/.test(String(e.message))}
 try{Invoices.adjust(i.id,'credit',1000,'',date)}catch(e){reason=/سبب الإشعار/.test(String(e.message))}
 assert(wrong&&old&&reason&&DB.data.journals.length===before,'invalid notes must be rejected before ledger mutation');
 compare(DB.data.invoices.find(x=>x.id===i.id),50000,'unchanged invoice after rejected notes');
 return {kindBlocked:true,backdateBlocked:true,reasonRequired:true};
});


run('manual journal cannot duplicate an already invoiced customer receivable',()=>{
 const c=Transactions.addCustomer({name:'حساب لا يقبل قيد يدوي',type:'company'}),i=invoice(c,50000),t=createTreasury();
 receipt(c,t,30000,i.id);compare(i,20000,'before attempted manual AR');
 const before=DB.data.manualJournalDrafts.length,journals=DB.data.journals.length;
 let rejected=false;try{globalThis.ManualJournal.createDraft({date,memo:'تحصيل ثاني خطأ',lines:[{accountId:'1200',debit:30000,partyType:'customer',partyId:c.id,currency:'EGP'},{accountId:'4200',credit:30000,currency:'EGP'}]})}catch(e){rejected=/محجوز للمستندات النظامية/.test(String(e.message))}
 assert(rejected&&DB.data.manualJournalDrafts.length===before&&DB.data.journals.length===journals,'manual duplicate AR must be blocked');
 within(Accounting.partyReceivable('customer',c.id).EGP,20000,'AR unchanged after manual attempt');
 return {manualARBlocked:true};
});
run('manual journal rejects treasury and protects legacy imported draft during posting',()=>{
 const t=createTreasury(),protectedAccount=Accounting.treasuryAccountId(t.id);
 const before=DB.data.manualJournalDrafts.length;
 let rejected=false,recurring=false,postBlocked=false;
 try{globalThis.ManualJournal.createDraft({date,memo:'محاولة تعديل خزنة',lines:[{accountId:protectedAccount,debit:1000,currency:'EGP',treasuryId:t.id},{accountId:'4200',credit:1000,currency:'EGP'}]})}catch(e){rejected=/محجوز للمستندات النظامية/.test(String(e.message))}
 try{globalThis.ManualJournal.addRecurring({name:'تكرار خزنة خاطئ',memo:'تكرار',date,lines:[{accountId:'1200',debit:200,currency:'EGP'},{accountId:'4200',credit:200,currency:'EGP'}]})}catch(e){recurring=/محجوز للمستندات النظامية/.test(String(e.message))}
 const legacy={id:'legacy-control-draft',no:'MJ-OLD',date,memo:'ترحيل قيد مستورد غير سليم',status:'draft',lines:[{accountId:protectedAccount,debit:1000,currency:'EGP',treasuryId:t.id},{accountId:'4200',credit:1000,currency:'EGP'}]};
 DB.data.manualJournalDrafts.push(legacy);const journals=DB.data.journals.length;
 try{globalThis.ManualJournal.postDraft(legacy.id)}catch(e){postBlocked=/محجوز للمستندات النظامية/.test(String(e.message))}
 assert(rejected&&recurring&&postBlocked&&DB.data.journals.length===journals&&legacy.status==='draft','manual controls must be blocked on every pathway');
 assert(DB.data.manualJournalDrafts.length===before+1,'historical imported draft preserved rather than deleted');
 return {treasuryProtected:true,importedDraftNotPosted:true};
});
run('legitimate manual expense reclassification remains available',()=>{
 const before=DB.data.journals.length;
 const m=globalThis.ManualJournal.createDraft({date,memo:'نقل تصنيف مصروف',lines:[{accountId:'5200',debit:500,currency:'EGP'},{accountId:'5700',credit:500,currency:'EGP'}]});
 const j=globalThis.ManualJournal.postDraft(m.id);
 assert(j.id&&DB.data.journals.length===before+1&&m.status==='posted','legitimate manual journal must post once');
 assert(balance('manual',m.id)===1,'manual reclass journal balanced');
 let noReason=false;try{globalThis.ManualJournal.reverse(m.id,'')}catch(e){noReason=/سبب عكس/.test(String(e.message))}
 assert(noReason&&m.status==='posted','manual journal reversal requires documented reason');
 globalThis.ManualJournal.reverse(m.id,'إلغاء قيد اختبار');
 assert(m.status==='void','reclassification reversible, not deleted');
 return {legitimateAdjustment:true};
});


run('postdated customer cheque cannot clear before maturity and clears exactly once',()=>{
 const c=Transactions.addCustomer({name:'شيك تحصيل',type:'company'}),bank=Transactions.createTreasury({name:'بنك تحصيل الشيك',type:'bank',currency:'EGP',opening:0,date,silent:true}),inv=invoice(c,50000);
 const tomorrow=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
 const r=Transactions.addReceipt({date,partyType:'customer',partyId:c.id,treasuryId:bank.id,amount:30000,currency:'EGP',invoiceId:inv.id,paymentMethod:'cheque',referenceNo:'CHK-10001',bankName:'بنك العميل',valueDate:tomorrow});
 const ch=()=>DB.data.cheques.find(x=>x.voucherId===r.id);
 assert(ch()&&ch().status==='received','cheque entered into custody');
 const bankBefore=Accounting.treasuryBalance(bank.id),count=DB.data.journals.length;
 let early=false,depositEarly=false;
 try{Transactions.clearCheque(ch().id,bank.id,date)}catch(e){early=/قبل تاريخ استحقاقه/.test(String(e.message))}
 try{Transactions.depositCheque(ch().id,bank.id,yesterday)}catch(e){depositEarly=/بتاريخ سابق/.test(String(e.message))}
 assert(early&&depositEarly&&DB.data.journals.length===count&&ch().status==='received','early cheque posting denied with no ledger mutation');
 within(Accounting.treasuryBalance(bank.id),bankBefore,'uncleared cheque does not change bank balance');
 Transactions.depositCheque(ch().id,bank.id,date);
 assert(ch().status==='deposited','cheque deposit status');
 Transactions.clearCheque(ch().id,bank.id,tomorrow);
 assert(ch().status==='cleared','cheque cleared on due date');
 within(Accounting.treasuryBalance(bank.id)-bankBefore,30000,'bank debited once upon cheque clearance');
 compare(DB.data.invoices.find(x=>x.id===inv.id),20000,'invoice after cheque clearance');
 const after=DB.data.journals.length;let repeat=false;
 try{Transactions.clearCheque(ch().id,bank.id,tomorrow)}catch(e){repeat=/الشيك غير متاح/.test(String(e.message))}
 assert(repeat&&DB.data.journals.length===after,'cannot clear cheque twice');
 return {postdatedGuard:true,bankCreditOnClear:30000};
});


run('supplier credit note after full payment funds 500 refund and 1500 cancellation fee',()=>{
 const supplier=Transactions.addSupplier({name:'فندق يرد مبلغ الحجز',currency:'EGP'}),bank=createTreasury(),inv=invoice(supplier,2000,'supplier','supplier');
 const paid=Transactions.addPayment({date,partyType:'supplier',partyId:supplier.id,treasuryId:bank.id,amount:2000,currency:'EGP',paymentMethod:'cash'});
 compare(inv,0,'supplier paid 2000');
 const noteId=Invoices.adjust(inv.id,'credit',2000,'إلغاء الحجز',date);
 within(Accounting.supplierAdvance(supplier.id).EGP,2000,'credit note creates advance');
 const refund=Transactions.addReceipt({date,partyType:'supplierAdvance',partyId:supplier.id,treasuryId:bank.id,amount:500,currency:'EGP',paymentMethod:'cash'});
 within(Accounting.supplierAdvance(supplier.id).EGP,1500,'refund leaves supplier advance 1500');
 assert(refund.advanceConsumptions?.some(a=>a.invoiceAdjustmentId===noteId&&Math.abs(a.amount-500)<0.01),'refund traces back to credit note, not duplicate cash voucher');
 const cancel=AdvancedAccounting.supplierCancellation({supplierId:supplier.id,amount:1500,currency:'EGP',date,reason:'رسوم إلغاء غير قابلة للاسترداد'});
 assert(cancel.advanceConsumptions?.some(a=>a.invoiceAdjustmentId===noteId),'cancellation consumes remaining credit note advance');
 within(Accounting.supplierAdvance(supplier.id).EGP,0,'supplier advance closed exactly');
 within(Accounting.supplierPayable(supplier.id).EGP,0,'no phantom supplier AP');
 let rejected=false;try{Invoices.reverseAdjustment(noteId,'محاولة عكس بعد استخدام الرصيد')}catch(e){rejected=/استخدام|رد|الرصيد/.test(String(e.message))}
 assert(rejected,'cannot reverse credit note while refund and settlement depend on it');
 assert(balance('payment',paid.id)===1&&balance('receipt',refund.id)===1,'cash vouchers have one journal each');
 return {creditNote:2000,refunded:500,cancellationExpense:1500,remainingAdvance:0};
});
run('transfer EGP 10000 between cash and bank is neither revenue nor expense',()=>{
 const cash=createTreasury(),bank=Transactions.createTreasury({name:'بنك التحويل الاختباري',type:'bank',currency:'EGP',opening:0,date,silent:true});
 const sourceBefore=Accounting.treasuryBalance(cash.id),targetBefore=Accounting.treasuryBalance(bank.id);
 const pl=()=>Accounting.lines().filter(l=>['revenue','expense'].includes(Accounting.account(l.accountId)?.type)).reduce((sum,l)=>sum+(Number(l.baseCredit)||0)-(Number(l.baseDebit)||0),0);
 const profitBefore=pl();
 const transfer=Transactions.transfer({from:cash.id,to:bank.id,amount:10000,date,note:'إيداع من الخزنة في البنك'});
 within(Accounting.treasuryBalance(cash.id),sourceBefore-10000,'source cash reduced once');
 within(Accounting.treasuryBalance(bank.id),targetBefore+10000,'bank increased once');
 within(pl(),profitBefore,'internal transfer does not create profit or loss');
 assert(balance('transfer',transfer.id)===1,'one transfer journal');
 Transactions.reverseTransfer(transfer.id,'تراجع التحويل في نفس يومه');
 within(Accounting.treasuryBalance(cash.id),sourceBefore,'source cash restored');
 within(Accounting.treasuryBalance(bank.id),targetBefore,'bank restored');
 within(pl(),profitBefore,'transfer reversal not profit or expense');
 assert(DB.data.transfers.some(t=>t.id===transfer.id&&t.status==='void'),'transfer archived as void');
 return {transfer:10000,profitEffect:0,afterVoidBalancesRestored:true};
});
run('reject backdated treasury transfers and mismatched same-currency receipts',()=>{
 const cash=createTreasury(),bank=Transactions.createTreasury({name:'بنك اختبارات التاريخ',type:'bank',currency:'EGP',opening:0,date,silent:true});
 const before=DB.data.journals.length,records=DB.data.transfers.length;
 let old=false,mismatch=false,invalid=false;
 try{Transactions.transfer({from:cash.id,to:bank.id,amount:10000,date:yesterday})}catch(e){old=/الرصيد غير كاف/.test(String(e.message))}
 try{Transactions.transfer({from:cash.id,to:bank.id,amount:10000,received:9000,date})}catch(e){mismatch=/بنفس العملة/.test(String(e.message))}
 try{Transactions.transfer({from:cash.id,to:bank.id,amount:10000,received:'abc',date})}catch(e){invalid=/غير صحيحة/.test(String(e.message))}
 assert(old&&mismatch&&invalid,'all invalid treasury transfer forms must be blocked');
 assert(DB.data.journals.length===before&&DB.data.transfers.length===records,'no journal or movement after invalid transfer');
 return {backdateRejected:old,mismatchRejected:mismatch,invalidAmountRejected:invalid};
});


run('credit note remains nonreversible while its refund source is referenced despite other advances',()=>{
 const supplier=Transactions.addSupplier({name:'مورد إشعارين لهما نفس العملة',currency:'EGP'}),t=createTreasury();
 const first=invoice(supplier,2000,'supplier','supplier'),second=invoice(supplier,2000,'supplier','supplier');
 Transactions.addPayment({date,partyType:'supplier',partyId:supplier.id,treasuryId:t.id,amount:2000,currency:'EGP',paymentMethod:'cash',invoiceId:first.id});
 Transactions.addPayment({date,partyType:'supplier',partyId:supplier.id,treasuryId:t.id,amount:2000,currency:'EGP',paymentMethod:'cash',invoiceId:second.id});
 const note1=Invoices.adjust(first.id,'credit',2000,'إلغاء خدمة أولى',date),note2=Invoices.adjust(second.id,'credit',2000,'إلغاء خدمة ثانية',date);
 within(Accounting.supplierAdvance(supplier.id).EGP,4000,'two notes produce 4000 advance');
 const refund=Transactions.addReceipt({date,partyType:'supplierAdvance',partyId:supplier.id,treasuryId:t.id,amount:500,currency:'EGP',paymentMethod:'cash'});
 const source=refund.advanceConsumptions.find(a=>a.invoiceAdjustmentId);
 assert(source&&[note1,note2].includes(source.invoiceAdjustmentId),'refund is traced to a specific credit note');
 within(Accounting.supplierAdvance(supplier.id).EGP,3500,'other advance could otherwise mask source dependency');
 let blocked=false;
 try{Invoices.reverseAdjustment(source.invoiceAdjustmentId,'عكس إشعار ما زال عليه رد')}catch(e){blocked=/مرتبط بهذا الإشعار/.test(String(e.message))}
 assert(blocked,'cannot reverse source credit note while refund linked, even if total advance is enough');
 Transactions.voidReceipt(refund.id,'عكس استرداد المورد');
 Invoices.reverseAdjustment(source.invoiceAdjustmentId,'عكس الإشعار بعد عكس الاسترداد');
 within(Accounting.supplierAdvance(supplier.id).EGP,2000,'remaining independent credit note preserved');
 return {refunded:500,creditNotes:2,linkedReversalGuard:true};
});


run('cash count cannot create a negative treasury and only posts real variance once',()=>{
 const cash=createTreasury(),initial=Accounting.treasuryBalance(cash.id),before=DB.data.journals.length;
 let negative=false,invalid=false;
 try{Transactions.cashCount({treasuryId:cash.id,date,actual:-500,postDifference:'yes'})}catch(e){negative=/غير سالب/.test(String(e.message))}
 try{Transactions.cashCount({treasuryId:cash.id,date,actual:'abc',postDifference:'yes'})}catch(e){invalid=/غير سالب/.test(String(e.message))}
 assert(negative&&invalid&&DB.data.journals.length===before,'invalid count cannot post fabricated cash shortage');
 const counted=Transactions.cashCount({treasuryId:cash.id,date,actual:initial-1000,postDifference:'yes',note:'فرق جرد فعلي بقرار المراجع'});
 assert(counted.differencePosted&&counted.status==='posted','cash count difference was recorded');
 within(Accounting.treasuryBalance(cash.id),initial-1000,'cash count treasury now equals physical balance');
 assert(balance('cash-count',counted.id)===1,'cash shortage booked once to expense');
 const after=DB.data.journals.length;
 const recounted=Transactions.cashCount({treasuryId:cash.id,date,actual:initial-1000,postDifference:'yes'});
 assert(!recounted.differencePosted&&DB.data.journals.length===after,'second identical count does not double charge shortage');
 return {shortage:1000,noDuplicateShortage:true,negativeBlocked:true};
});
run('bank reconciliation refuses malformed statement balance without changing books',()=>{
 const bank=Transactions.createTreasury({name:'بنك لا يقبل كشف خاطئ',type:'bank',currency:'EGP',opening:6000,date,silent:true}),before=DB.data.journals.length,entries=DB.data.bankReconciliations.length;
 let blank=false,invalid=false;
 try{Transactions.reconcileBank({treasuryId:bank.id,date,statementBalance:''})}catch(e){blank=/رصيد كشف البنك/.test(String(e.message))}
 try{Transactions.reconcileBank({treasuryId:bank.id,date,statementBalance:'not-a-number'})}catch(e){invalid=/رصيد كشف البنك/.test(String(e.message))}
 assert(blank&&invalid&&DB.data.journals.length===before&&DB.data.bankReconciliations.length===entries,'invalid bank statement cannot create reconciliation');
 const valid=Transactions.reconcileBank({treasuryId:bank.id,date,statementBalance:6000});
 assert(valid.status==='matched'&&DB.data.journals.length===before,'valid matching statement never posts artificial income/expense');
 return {invalidBalancesRejected:true,matched:true};
});

for(const kind of ['customer','supplier'])run('cash '+kind+' duplicate and excess confirmation',()=>{
 const t=createTreasury(), party=kind==='customer'?Transactions.addCustomer({name:'QA cash'}):Transactions.addSupplier({name:'QA cash',currency:'EGP'});
 const inv=invoice(party,50000,kind), outgoing=kind==='supplier';
 const post=fields=>outgoing?Transactions.addPayment(fields,{ignoreApproval:true}):Transactions.addReceipt(fields);
 const rows=()=>outgoing?DB.data.payments:DB.data.receipts;
 const fields={date,partyType:kind,partyId:party.id,treasuryId:t.id,amount:30000,currency:'EGP',paymentMethod:'cash',invoiceId:inv.id};
 const first=post(fields), journalCount=DB.data.journals.length, voucherCount=rows().length, before=Accounting.treasuryBalance(t.id);
 let duplicatePrompt='', excessPrompt='';
 try {post({...fields,invoiceId:'',confirmVoucher:msg=>{duplicatePrompt=msg;return false}})} catch(error){assert(/إيقاف الحفظ/.test(error.message),'expected duplicate rejection')}
 assert(duplicatePrompt.includes(first.no),'identified first voucher without invoice link');
 try {post({...fields,confirmVoucher:msg=>{if(msg.includes(first.no))return true;excessPrompt=msg;return false}})} catch(error){assert(/إيقاف الحفظ/.test(error.message),'expected excess rejection')}
 assert(excessPrompt.includes('دفعة مقدمة'),'show advance before posting');
 assert(rows().length===voucherCount&&DB.data.journals.length===journalCount,'decline leaves no duplicate voucher or journal');
 within(Accounting.treasuryBalance(t.id),before,'cash stays unchanged after declining');
 const approved=post({...fields,confirmVoucher:()=>true});
 assert(first.id!==approved.id&&rows().length===voucherCount+1,'distinct authorized movement');
 within(approved.allocations[0].invoiceAmount,20000,'amount allocated to selected invoice');
 return {duplicatePrompt:true,excessPrompt:true};
});

run('repeated internal transfer requires confirmation without changing the ledger',()=>{
 const from=createTreasury(),to=Transactions.createTreasury({name:'Transfer destination',type:'cash',currency:'EGP',opening:0,date,silent:true});
 const fields={from:from.id,to:to.id,amount:10000,date};
 const first=Transactions.transfer(fields), count=DB.data.journals.length;
 let prompt='';
 try {Transactions.transfer({...fields,confirmTransfer:msg=>{prompt=msg;return false}})} catch(error){assert(/إيقاف الحفظ/.test(error.message),'expected duplicate decline')}
 assert(prompt.includes(first.no),'duplicate identifies the original transfer');
 assert(DB.data.transfers.length===1&&DB.data.journals.length===count,'declined transfer has no accounting effect');
 within(Accounting.treasuryBalance(to.id),10000,'destination not credited twice');
 const second=Transactions.transfer({...fields,confirmTransfer:()=>true});
 assert(second.id!==first.id,'confirmed separate transfer recorded');
 return {original:first.no,second:second.no};
});

const failed=results.filter(x=>x.status==='FAIL');
console.log(JSON.stringify({total:results.length,passed:results.length-failed.length,failed:failed.length,results},null,2));
if(failed.length)process.exit(1);
