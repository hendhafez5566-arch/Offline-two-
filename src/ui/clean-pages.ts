import { Store } from './store-view';
import { EPS, N, byId, currencyFlag, esc, expenseModeLabel, fmt, formatDate, icon, live, money, paymentMethodLabel, today } from '../core/runtime';
import { ActionPolicy } from '../core/action-policy';
import { CleanPageQueries } from '../application/clean-page-queries';
import { composeCleanPageDeps } from '../core/late-bindings';
import { Commercial } from '../commercial/product';
import { Currency } from '../accounting/currency-periods';
import { Accounting } from '../accounting/engine';
import { Invoices } from '../accounting/invoices';
import { PurchaseOrderFulfillment } from '../crm/purchase-order-fulfillment';
import { CRM } from '../crm/crm';
import { Auth } from '../security/auth';
import { Insights } from '../finance/insights';
import { UI } from './ui';
import { Pages } from '../core/late-bindings';
import { __set_CleanPages } from '../core/late-bindings';
import { AccessControl } from '../security/access-control';
const cleanDeps = () => composeCleanPageDeps();
const CleanPages={
 invoiceKind:'customer',
 setInvoiceKind(kind){if(kind==='supplier'&&!AccessControl.canViewCosts())return;this.invoiceKind=kind==='supplier'?'supplier':'customer';(UI.listFilters as any).invoices='all';UI.renderCurrent()},
 actions(primary='',more=[]){return UI.rowActions(primary,more)},
 balanceText(map,positiveClass='money-in'){const parts=Object.entries(map||{}).filter(([,v])=>Math.abs(N(v))>EPS);return parts.length?parts.map(([c,v])=>`<span class="${positiveClass}">${money(Math.abs(N(v)),c)}</span>`).join(' · '):'<span class="muted">0</span>'},
 crm(){
  const all=CleanPageQueries.leads(cleanDeps()),leadById=new Map<any,any>(all.map(x=>[x.id,x])),followups=CleanPageQueries.followups(cleanDeps()),nextByLead=new Map<any,any>();
  for(const f of followups){if(!f.leadId||!f.nextDate)continue;const prev=nextByLead.get(f.leadId);if(!prev||f.nextDate<prev.nextDate)nextByLead.set(f.leadId,f)}
  const items=UI.applyListFilter('crm',all,{new:x=>x.status==='new',qualified:x=>x.status==='qualified',won:x=>x.status==='won',attention:x=>!x.customerId&&!['won','lost'].includes(x.status)}),row=x=>{const next=nextByLead.get(x.id),primary=!x.customerId&&AccessControl.can('crm','edit')?`<button class="btn small primary" data-clean-action="leadFollowup" data-clean-id="${esc(x.id)}">متابعة</button>`:'',more=[AccessControl.can('crm','edit')?`<button class="btn small ghost" data-form-open="lead" data-edit-id="${esc(x.id)}">تعديل</button>`:'',!x.customerId&&AccessControl.can('crm','edit')?`<button class="btn small success" data-clean-action="convertLead" data-clean-id="${esc(x.id)}">تحويل لعميل</button>`:'',!x.customerId&&AccessControl.can('crm','delete')?`<button class="btn small danger" data-clean-action="removeLead" data-clean-id="${esc(x.id)}">حذف</button>`:''];return Pages.row(x.id,`<td><b>${esc(x.name)}</b><div class="text-sm muted">${esc(x.no)} · ${esc(x.phone||'-')}</div></td><td>${esc(x.service||'-')}</td><td>${UI.badge(x.status)}</td><td>${next?formatDate(next.nextDate):'-'}</td><td>${this.actions(primary,more)}</td>`)};
  const due=followups.filter(f=>f.nextDate&&f.nextDate<=today()&&!['won','lost'].includes(leadById.get(f.leadId)?.status)).length,cards=[{key:'all',label:'كل الفرص',value:all.length,note:'كل المراحل',cls:'info',ic:'customers'},{key:'attention',label:'تحتاج متابعة',value:all.filter(x=>!x.customerId&&!['won','lost'].includes(x.status)).length,note:`${due} متابعة مستحقة`,cls:'warn',ic:'clock'},{key:'qualified',label:'فرص جادة',value:all.filter(x=>x.status==='qualified').length,note:'قيد التفاوض',cls:'purple',ic:'profit'},{key:'won',label:'تم الفوز',value:all.filter(x=>x.status==='won').length,note:'تحولت لعملاء',cls:'good',ic:'check'}];
  return Pages.head('إدارة العملاء المحتملين','قائمة خفيفة للفرص؛ المتابعات المستحقة تظهر أيضًا في مركز العمل.',AccessControl.can('crm','add')?'<button class="btn primary" data-form-open="lead">+ عميل محتمل</button>':'')+UI.smartFilterStrip('crm',cards)+(UI as any).dataTable(['العميل المحتمل','الخدمة','المرحلة','المتابعة القادمة','إجراء'],items,row,'لا توجد فرص ضمن الفلتر',{searchText:x=>`${x.no||''} ${x.name||''} ${x.phone||''} ${x.service||''} ${x.status||''}`,sortValues:[x=>x.name||'',x=>x.service||'',x=>x.status||'',x=>nextByLead.get(x.id)?.nextDate||'']})
 },
 quotations(){
  const all=CleanPageQueries.quotations(cleanDeps()),customerNames=new Map(CleanPageQueries.customers(cleanDeps()).map(x=>[x.id,x.name||''])),partyName=q=>customerNames.get(q.partyId)||'',items=UI.applyListFilter('quotations',all,{draft:q=>q.status==='draft',sent:q=>q.status==='sent',accepted:q=>q.status==='accepted',history:q=>['converted','void','cancelled','rejected'].includes(q.status)}),row=q=>{const expired=q.validUntil&&q.validUntil<today()&&!['converted','void','cancelled','rejected'].includes(q.status),primary=q.status==='accepted'&&AccessControl.can('quotations','approve')?`<button class="btn small primary" data-clean-action="convertQuotation" data-clean-id="${esc(q.id)}">تحويل لفاتورة</button>`:q.status==='draft'&&!expired&&AccessControl.can('quotations','edit')?`<button class="btn small primary" data-clean-action="sendQuotation" data-clean-id="${esc(q.id)}">إرسال</button>`:'',more=[AccessControl.can('quotations','print')?`<button class="btn small ghost" data-clean-action="printQuotation" data-clean-id="${esc(q.id)}">طباعة</button>`:'',ActionPolicy.canEdit('quotation',q)&&AccessControl.can('quotations','edit')?`<button class="btn small ghost" data-form-open="quotation" data-edit-id="${esc(q.id)}">تعديل</button>`:'',['draft','sent'].includes(q.status)&&!expired&&AccessControl.can('quotations','approve')?`<button class="btn small success" data-clean-action="acceptQuotation" data-clean-id="${esc(q.id)}">قبول</button>`:'',['draft','sent'].includes(q.status)&&AccessControl.can('quotations','delete')?`<button class="btn small danger" data-clean-action="removeQuotation" data-clean-id="${esc(q.id)}">حذف</button>`:''];return Pages.row(q.id,`<td><b>${esc(q.no)}</b><div class="text-sm muted">${formatDate(q.date)}</div></td><td>${esc(partyName(q)||'-')}</td><td>${money(CRM.quotationTotal(q),q.currency)}</td><td>${expired?'<span class="badge red">منتهي</span>':formatDate(q.validUntil)}</td><td>${UI.badge(q.status)}</td><td>${this.actions(primary,more)}</td>`)};
  const cards=[{key:'all',label:'كل العروض',value:all.length,note:'كل الحالات',cls:'info',ic:'file'},{key:'draft',label:'مسودات',value:all.filter(x=>x.status==='draft').length,note:'قابلة للتعديل',cls:'purple',ic:'edit'},{key:'sent',label:'مرسلة',value:all.filter(x=>x.status==='sent').length,note:'بانتظار الرد',cls:'warn',ic:'clock'},{key:'accepted',label:'مقبولة',value:all.filter(x=>x.status==='accepted').length,note:'جاهزة للتحويل',cls:'good',ic:'check'}];
  return Pages.head('عروض الأسعار','دورة واضحة من المسودة حتى القبول والتحويل، مع منع التعامل مع العرض المنتهي.',AccessControl.can('quotations','add')?'<button class="btn primary" data-form-open="quotation">+ عرض سعر</button>':'')+UI.smartFilterStrip('quotations',cards)+(UI as any).dataTable(['العرض','العميل','القيمة','الصلاحية','الحالة','إجراء'],items,row,'لا توجد عروض ضمن الفلتر',{searchText:q=>`${q.no||''} ${partyName(q)} ${q.date||''} ${q.validUntil||''} ${q.status||''}`,sortValues:[q=>q.no||'',q=>partyName(q),q=>CRM.quotationTotal(q),q=>q.validUntil||'',q=>q.status||'']})
 },
 customers(){
  const all=CleanPageQueries.customers(cleanDeps()),balances=new Map(),advances=new Map(),dueIds=new Set();let receivableBase=0;
  for(const x of all){const b=Accounting.partyReceivable('customer',x.id);balances.set(x.id,b);advances.set(x.id,Accounting.customerAdvance('customer',x.id));if(Object.values(b||{}).some(v=>N(v)>EPS))dueIds.add(x.id);receivableBase+=Insights.balanceBase(b,true)}
  const due=x=>dueIds.has(x.id),items=UI.applyListFilter('customers',all,{active:x=>x.active!==false,due,stopped:x=>x.active===false}),row=x=>Pages.row(x.id,`<td><b>${esc(x.name)}</b><div class="text-sm muted">${esc(x.no||'')}</div></td><td>${esc(x.phone||'-')}</td><td><div><small class="muted">فواتير:</small> ${this.balanceText(balances.get(x.id),'money-in')}</div>${Object.values(advances.get(x.id)||{}).some(v=>N(v)>EPS)?`<div><small class="muted">له مقدم:</small> ${this.balanceText(advances.get(x.id),'money-out')}</div>`:''}</td><td>${x.active===false?'<span class="badge gray">موقوف</span>':'<span class="badge green">نشط</span>'}</td><td data-no-compact-details="1">${(UI as any).partyControls('customer',x.id,{compact:true})}</td>`),cards=[{key:'all',label:'إجمالي العملاء',value:all.length,note:'كل الملفات',cls:'info',ic:'customers'},{key:'active',label:'نشط',value:all.filter(x=>x.active!==false).length,note:'متاح للعمليات',cls:'good',ic:'check'},{key:'due',label:'عليهم مستحقات',value:dueIds.size,note:money(receivableBase,CleanPageQueries.baseCurrency(cleanDeps())),cls:'warn',ic:'wallet'},{key:'stopped',label:'موقوف',value:all.filter(x=>x.active===false).length,note:'غير متاح',cls:'bad',ic:'archive'}];
  return Pages.head('العملاء','القائمة للبحث والاختيار فقط؛ كل الحجوزات والمالية والمستندات داخل ملف العميل.',AccessControl.can('customers','add')?'<button class="btn primary" data-form-open="customer">+ عميل</button>':'')+UI.smartFilterStrip('customers',cards)+(UI as any).dataTable(['العميل','الهاتف','المديونية / المقدم','الحالة','إجراء'],items,row,'لا يوجد عملاء ضمن الفلتر',{searchText:x=>`${x.no||''} ${x.name||''} ${x.phone||''} ${x.email||''} ${x.taxNo||''}`,sortValues:[x=>x.name||'',x=>x.phone||'',x=>Insights.balanceBase(balances.get(x.id),true),x=>x.active===false?0:1]})
 },
 suppliers(){
  const all=CleanPageQueries.suppliers(cleanDeps()),balances=new Map(),advances=new Map(),dueIds=new Set();let payableBase=0;
  for(const x of all){const b=Accounting.supplierPayable(x.id);balances.set(x.id,b);advances.set(x.id,Accounting.supplierAdvance(x.id));if(Object.values(b||{}).some(v=>N(v)>EPS))dueIds.add(x.id);payableBase+=Insights.balanceBase(b,true)}
  const due=x=>dueIds.has(x.id),items=UI.applyListFilter('suppliers',all,{active:x=>x.active!==false,due,stopped:x=>x.active===false}),row=x=>Pages.row(x.id,`<td><b>${esc(x.name)}</b><div class="text-sm muted">${esc(x.no||'')}</div></td><td>${esc(x.phone||x.mobile||'-')}</td><td><div><small class="muted">مستحق للمورد:</small> ${this.balanceText(balances.get(x.id),'money-out')}</div>${Object.values(advances.get(x.id)||{}).some(v=>N(v)>EPS)?`<div><small class="muted">مقدم للمورد:</small> ${this.balanceText(advances.get(x.id),'money-in')}</div>`:''}</td><td>${x.active===false?'<span class="badge gray">موقوف</span>':'<span class="badge green">نشط</span>'}</td><td data-no-compact-details="1">${(UI as any).partyControls('supplier',x.id,{compact:true})}</td>`),cards=[{key:'all',label:'إجمالي الموردين',value:all.length,note:'كل الملفات',cls:'info',ic:'suppliers'},{key:'active',label:'نشط',value:all.filter(x=>x.active!==false).length,note:'متاح للتعامل',cls:'good',ic:'check'},{key:'due',label:'مستحق للموردين',value:dueIds.size,note:money(payableBase,CleanPageQueries.baseCurrency(cleanDeps())),cls:'warn',ic:'payments'},{key:'stopped',label:'موقوف',value:all.filter(x=>x.active===false).length,note:'غير متاح',cls:'bad',ic:'archive'}];
  const buttons=(AccessControl.can('invoices','add')?'<button class="btn soft" data-form-open="supplierInvoice">فاتورة مورد</button>':'')+(AccessControl.can('suppliers','add')?'<button class="btn primary" data-form-open="supplier">+ مورد</button>':'');
  return Pages.head('الموردون','العقود والمشتريات والفواتير والمدفوعات تظهر داخل ملف المورد بدل تكرارها في القائمة.',buttons)+UI.smartFilterStrip('suppliers',cards)+(UI as any).dataTable(['المورد','الهاتف','المستحق / المقدم','الحالة','إجراء'],items,row,'لا يوجد موردون ضمن الفلتر',{searchText:x=>`${x.no||''} ${x.name||''} ${x.phone||''} ${x.mobile||''} ${x.email||''} ${x.taxNo||''}`,sortValues:[x=>x.name||'',x=>x.phone||x.mobile||'',x=>Insights.balanceBase(balances.get(x.id),true),x=>x.active===false?0:1]})
 },
 agents(){
  const all=CleanPageQueries.agents(cleanDeps()),pendingIds=new Set(CleanPageQueries.commissions(cleanDeps()).filter(c=>c.status==='pending').map(c=>c.agentId)),balances=new Map(all.map(x=>[x.id,Accounting.agentPayable(x.id)])),agentReceivables=new Map(all.map(x=>[x.id,Accounting.partyReceivable('agent',x.id)])),agentAdvances=new Map(all.map(x=>[x.id,Accounting.customerAdvance('agent',x.id)])),pending=x=>pendingIds.has(x.id),items=UI.applyListFilter('agents',all,{active:x=>x.active!==false,pending,stopped:x=>x.active===false}),row=x=>Pages.row(x.id,`<td><b>${esc(x.name)}</b><div class="text-sm muted">${esc(x.no||'')}</div></td><td>${esc(x.phone||'-')}</td><td><div><small class="muted">له عمولات:</small> ${this.balanceText(balances.get(x.id),'money-out')}</div>${Object.values(agentReceivables.get(x.id)||{}).some(v=>N(v)>EPS)?`<div><small class="muted">عليه فواتير:</small> ${this.balanceText(agentReceivables.get(x.id),'money-in')}</div>`:''}${Object.values(agentAdvances.get(x.id)||{}).some(v=>N(v)>EPS)?`<div><small class="muted">له مقدم:</small> ${this.balanceText(agentAdvances.get(x.id),'money-out')}</div>`:''}</td><td>${pending(x)?'<span class="badge orange">عمولة معلقة</span>':(x.active===false?'<span class="badge gray">موقوف</span>':'<span class="badge green">نشط</span>')}</td><td data-no-compact-details="1">${(UI as any).partyControls('agent',x.id,{compact:true})}</td>`),cards=[{key:'all',label:'إجمالي المندوبين',value:all.length,note:'كل الملفات',cls:'info',ic:'agents'},{key:'active',label:'نشط',value:all.filter(x=>x.active!==false).length,note:'متاح للبيع',cls:'good',ic:'check'},{key:'pending',label:'عمولات معلقة',value:all.filter(pending).length,note:'تحتاج متابعة',cls:'warn',ic:'clock'},{key:'stopped',label:'موقوف',value:all.filter(x=>x.active===false).length,note:'غير متاح',cls:'bad',ic:'archive'}];
  return Pages.head('المندوبون','ملف المندوب يجمع العملاء والمبيعات والعمولات والمدفوعات؛ القائمة تظل بسيطة.',AccessControl.can('agents','add')?'<button class="btn primary" data-form-open="agent">+ مندوب</button>':'')+UI.smartFilterStrip('agents',cards)+(UI as any).dataTable(['المندوب','الهاتف','العمولات / الفواتير / المقدم','الحالة','إجراء'],items,row,'لا يوجد مندوبون ضمن الفلتر',{searchText:x=>`${x.no||''} ${x.name||''} ${x.phone||''} ${x.email||''}`,sortValues:[x=>x.name||'',x=>x.phone||'',x=>Insights.balanceBase(balances.get(x.id),true),x=>pending(x)?2:x.active===false?0:1]})
 },
 invoices(){
  if(this.invoiceKind==='supplier'&&!AccessControl.canViewCosts())return '<div class="empty-state">غير مسموح مشاهدة التكلفة والربحية</div>';
  const kind=this.invoiceKind,all=CleanPageQueries.invoices(cleanDeps()).filter(x=>x.kind===kind),customerNames=new Map(CleanPageQueries.customers(cleanDeps()).map(x=>[x.id,x.name||''])),supplierNames=new Map(CleanPageQueries.suppliers(cleanDeps()).map(x=>[x.id,x.name||''])),agentNames=new Map(CleanPageQueries.agents(cleanDeps()).map(x=>[x.id,x.name||''])),partyName=x=>kind==='supplier'?(supplierNames.get(x.partyId)||''):(x.partyType==='agent'?(agentNames.get(x.partyId)||''):(customerNames.get(x.partyId)||'')),metrics=Invoices.listMetrics(all),metric=x=>metrics.get(x.id)||{total:Invoices.total(x),net:Invoices.total(x),remaining:0,status:x.status},isOpen=x=>live(x)&&x.status!=='draft'&&metric(x).remaining>EPS,overdue=x=>isOpen(x)&&(x.dueDate||x.date)<today(),open=all.filter(isOpen),items=UI.applyListFilter('invoices',all,{draft:x=>x.status==='draft',open:isOpen,overdue,paid:x=>live(x)&&x.status!=='draft'&&metric(x).remaining<=EPS,history:x=>!live(x)}),row=x=>{const m=metric(x),party=partyName(x),rem=m.remaining;let primary='';if(x.status==='draft'&&AccessControl.can('invoices','edit'))primary=`<button class="btn small primary" data-clean-action="postInvoice" data-clean-id="${esc(x.id)}">ترحيل</button>`;else if(live(x)&&rem>EPS&&kind==='supplier'&&AccessControl.can('payments','add'))primary=`<button class="btn small primary" data-clean-action="invoicePayment" data-clean-party-type="supplier" data-clean-party-id="${x.partyId}" data-clean-id="${esc(x.id)}" data-clean-amount="${rem}" data-clean-currency="${x.currency}">سداد</button>`;else if(live(x)&&rem>EPS&&kind==='customer'&&AccessControl.can('receipts','add'))primary=`<button class="btn small primary" data-clean-action="invoiceReceipt" data-clean-party-type="${x.partyType||'customer'}" data-clean-party-id="${x.partyId}" data-clean-id="${esc(x.id)}" data-clean-amount="${rem}" data-clean-currency="${x.currency}">تحصيل</button>`;const more=[kind==='customer'&&live(x)&&x.status!=='draft'&&rem>EPS&&N(Accounting.customerAdvance(x.partyType||'customer',x.partyId)[x.currency])>EPS&&AccessControl.can('receipts','add')?`<button class="btn small ghost" data-clean-action="applyAdvance" data-clean-id="${esc(x.id)}" data-clean-amount="${Math.min(rem,N(Accounting.customerAdvance(x.partyType||'customer',x.partyId)[x.currency]))}">تطبيق مقدم</button>`:'',AccessControl.can('invoices','print')?`<button class="btn small ghost" data-print-invoice="${esc(x.id)}">طباعة</button>`:'',x.status==='draft'&&AccessControl.can('invoices','edit')?`<button class="btn small ghost" data-clean-action="editInvoice" data-clean-kind="${kind}" data-clean-id="${esc(x.id)}">تعديل</button>`:'',live(x)&&x.status!=='draft'&&AccessControl.can('invoices','void')?`<button class="btn small warning" data-clean-action="invoiceAdjust" data-clean-id="${esc(x.id)}" data-clean-amount="${rem}">إشعار دائن/مدين</button>`:'',live(x)&&x.status!=='draft'&&AccessControl.can('invoices','void')?`<button class="btn small danger" data-clean-action="cancelInvoice" data-clean-id="${esc(x.id)}">إلغاء</button>`:''];return Pages.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(party||'-')}</td><td>${money(m.total,x.currency)}</td><td class="${rem>EPS?(kind==='supplier'?'money-out':'money-in'):''}">${money(rem,x.currency)}</td><td>${formatDate(x.dueDate)}</td><td>${UI.badge(m.status)}${live(x)&&x.status!=='draft'?`<small class="invoice-paid-amount money-in">${kind==='supplier'?'المسدد':'المحصل'} ${money(m.allocated||0,x.currency)}</small>`:''}</td><td>${this.actions(primary,more)}</td>`)};
  const base=CleanPageQueries.baseCurrency(cleanDeps()),cards=[{key:'all',label:kind==='supplier'?'فواتير الموردين':'فواتير المبيعات',value:all.length,note:'كل الحالات',cls:'info',ic:'invoices'},{key:'open',label:'متبقي مفتوح',value:open.length,note:money(open.reduce((sum,x)=>sum+Currency.toBase(metric(x).remaining,x.currency),0),base),cls:'warn',ic:'wallet'},{key:'overdue',label:'متأخرة',value:all.filter(overdue).length,note:'تجاوزت الاستحقاق',cls:'bad',ic:'warning'},{key:'paid',label:'مسددة',value:all.filter(x=>live(x)&&x.status!=='draft'&&metric(x).remaining<=EPS).length,note:'مقفلة ماليًا',cls:'good',ic:'check'}],tabs=`<div class="clean-tabs"><button class="btn ${kind==='customer'?'primary':'ghost'}" data-clean-action="setInvoiceKind" data-clean-kind="customer">المبيعات</button>${AccessControl.canViewCosts()?`<button class="btn ${kind==='supplier'?'primary':'ghost'}" data-clean-action="setInvoiceKind" data-clean-kind="supplier">المشتريات</button>`:''}</div>`,add=AccessControl.can('invoices','add')?`<button class="btn primary" data-clean-action="newInvoice" data-clean-kind="${kind}">+ ${kind==='supplier'?'فاتورة مورد':'فاتورة مبيعات'}</button>`:'';
  return Pages.head('الفواتير','افصل بين المبيعات والمشتريات، وافتح تفاصيل الفاتورة عند الحاجة بدل عرض كل المعلومات مرة واحدة.',tabs+add)+UI.smartFilterStrip('invoices',cards)+(UI as any).dataTable(['الفاتورة','الطرف','الإجمالي','المتبقي','الاستحقاق','الحالة','إجراء'],items,row,'لا توجد فواتير ضمن الفلتر',{searchText:x=>`${x.no||''} ${partyName(x)} ${x.date||''} ${x.dueDate||''} ${x.externalNo||''} ${x.description||''}`,sortValues:[x=>x.no||'',x=>partyName(x),x=>metric(x).total,x=>metric(x).remaining,x=>x.dueDate||x.date||'',x=>metric(x).status]})
 },
 receipts(){return this.vouchers('receipt')},
 payments(){return this.vouchers('payment')},
 vouchers(type){
  const receipt=type==='receipt',page=receipt?'receipts':'payments',all=CleanPageQueries.vouchers(cleanDeps(),page),customerNames=new Map(CleanPageQueries.customers(cleanDeps()).map(x=>[x.id,x.name||''])),supplierNames=new Map(CleanPageQueries.suppliers(cleanDeps()).map(x=>[x.id,x.name||''])),agentNames=new Map(CleanPageQueries.agents(cleanDeps()).map(x=>[x.id,x.name||''])),partyName=x=>x.partyType==='supplier'?(supplierNames.get(x.partyId)||''):x.partyType==='agent'?(agentNames.get(x.partyId)||''):(customerNames.get(x.partyId)||''),allocated=x=>live(x)&&((x.allocations||[]).length>0||!!x.commissionId),items=UI.applyListFilter(page,all,{live:x=>live(x),allocated,advance:x=>live(x)&&!(x.allocations||[]).length&&!x.commissionId,reversed:x=>!live(x)}),row=x=>{const more=[AccessControl.can(page,'print')?`<button class="btn small ghost" data-clean-action="printVoucher" data-clean-kind="${type}" data-clean-id="${esc(x.id)}">طباعة</button>`:'',live(x)&&AccessControl.can(page,'void')?`<button class="btn small danger" data-clean-action="voidVoucher" data-clean-kind="${receipt?'receipt':'payment'}" data-clean-id="${esc(x.id)}">عكس</button>`:''];return Pages.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(partyName(x)||'-')}</td><td class="${receipt?'money-in':'money-out'}">${money(x.amount,x.currency)}</td><td>${esc(paymentMethodLabel(x.paymentMethod))}</td><td>${UI.badge(x.status)}</td><td>${this.actions('',more)}</td>`)};
  const cards=[{key:'all',label:receipt?'كل المقبوضات':'كل المدفوعات',value:all.length,note:'كل الحالات',cls:'info',ic:page},{key:'live',label:'سارية',value:all.filter(live).length,note:'مؤثرة ماليًا',cls:'good',ic:'check'},{key:'allocated',label:'مخصصة',value:all.filter(allocated).length,note:'مرتبطة بفواتير/عمولات',cls:'purple',ic:'invoices'},{key:'reversed',label:'معكوسة',value:all.filter(x=>!live(x)).length,note:'مرجع تاريخي',cls:'bad',ic:'archive'}];
  return Pages.head(receipt?'سندات القبض':'سندات الصرف',receipt?'تحصيلات العملاء والدفعات المقدمة في قائمة مختصرة.':'سداد الموردين والعمولات والتسويات في قائمة مختصرة.',AccessControl.can(page,'add')?`<button class="btn primary" data-clean-action="newVoucher" data-clean-kind="${receipt?'receipt':'payment'}">+ ${receipt?'سند قبض':'سند صرف'}</button>`:'')+UI.smartFilterStrip(page,cards)+(UI as any).dataTable(['السند',receipt?'من':'إلى','المبلغ','الطريقة','الحالة','إجراء'],items,row,receipt?'لا توجد سندات قبض':'لا توجد سندات صرف',{searchText:x=>`${x.no||''} ${partyName(x)} ${x.date||''} ${x.reference||''} ${x.note||x.description||''}`,sortValues:[x=>x.no||'',x=>partyName(x),x=>N(x.amount),x=>paymentMethodLabel(x.paymentMethod),x=>x.status||'']})
 },
 purchaseorders(){
  const all=CleanPageQueries.purchaseOrders(cleanDeps()),supplierNames=new Map(CleanPageQueries.suppliers(cleanDeps()).map(x=>[x.id,x.name||''])),supplierName=po=>supplierNames.get(po.supplierId)||'',items=UI.applyListFilter('purchaseorders',all,{draft:x=>x.status==='draft',approved:x=>x.status==='approved',partial:x=>['partiallyReceived','partiallyInvoiced'].includes(x.status),received:x=>x.status==='received',invoiced:x=>x.status==='converted'||!!x.invoiceId,void:x=>['void','cancelled','reversed'].includes(x.status)}),row=po=>{const received=PurchaseOrderFulfillment.received(po),ordered=PurchaseOrderFulfillment.ordered(po),primary=po.status==='draft'&&AccessControl.can('purchaseorders','approve')?`<button class="btn small primary" data-clean-action="approvePO" data-clean-id="${esc(po.id)}">اعتماد</button>`:['approved','partiallyReceived','received','partiallyInvoiced'].includes(po.status)&&AccessControl.can('purchaseorders','edit')?`<button class="btn small primary" data-clean-action="receivePO" data-clean-id="${esc(po.id)}">تحديث التنفيذ</button>`:'',more=[AccessControl.can('purchaseorders','print')?`<button class="btn small ghost" data-clean-action="printPO" data-clean-id="${esc(po.id)}">طباعة</button>`:'',ActionPolicy.canEdit('purchaseOrder',po)&&AccessControl.can('purchaseorders','edit')?`<button class="btn small ghost" data-form-open="purchaseOrder" data-edit-id="${esc(po.id)}">تعديل</button>`:'',['approved','partiallyReceived','received','partiallyInvoiced'].includes(po.status)&&AccessControl.can('purchaseorders','approve')?`<button class="btn small success" data-clean-action="convertPO" data-clean-id="${esc(po.id)}">فاتورة المورد</button>`:'',['approved','partiallyReceived','received'].includes(po.status)&&AccessControl.can('purchaseorders','delete')?`<button class="btn small warn" data-clean-action="voidPO" data-clean-id="${esc(po.id)}">إلغاء</button>`:'',po.status==='draft'&&AccessControl.can('purchaseorders','delete')?`<button class="btn small danger" data-clean-action="removePO" data-clean-id="${esc(po.id)}">حذف</button>`:''];return Pages.row(po.id,`<td><b>${esc(po.no)}</b><div class="text-sm muted">${formatDate(po.date)}</div></td><td>${esc(supplierName(po)||'-')}</td><td>${money(CRM.poTotal(po),po.currency)}</td><td>${fmt(received)} / ${fmt(ordered)}</td><td>${UI.badge(po.status)}</td><td>${this.actions(primary,more)}</td>`)};
  const cards=[{key:'all',label:'كل الأوامر',value:all.length,note:'كل الحالات',cls:'info',ic:'purchaseorders'},{key:'draft',label:'مسودات',value:all.filter(x=>x.status==='draft').length,note:'قابلة للتعديل',cls:'purple',ic:'edit'},{key:'partial',label:'تنفيذ جزئي',value:all.filter(x=>['partiallyReceived','partiallyInvoiced'].includes(x.status)).length,note:'تحتاج استكمال',cls:'warn',ic:'clock'},{key:'received',label:'مكتملة التنفيذ',value:all.filter(x=>x.status==='received').length,note:'جاهزة للفوترة',cls:'good',ic:'check'}];
  return Pages.head('أوامر الشراء','تابع التنفيذ الفعلي لكل بند ثم فوّتِر ما تم تنفيذه؛ لا حاجة لصف أزرار طويل.',AccessControl.can('purchaseorders','add')?'<button class="btn primary" data-form-open="purchaseOrder">+ أمر شراء</button>':'')+UI.smartFilterStrip('purchaseorders',cards)+(UI as any).dataTable(['أمر الشراء','المورد','القيمة','المنفذ / المطلوب','الحالة','إجراء'],items,row,'لا توجد أوامر شراء ضمن الفلتر',{searchText:po=>`${po.no||''} ${supplierName(po)} ${po.date||''} ${po.status||''}`,sortValues:[po=>po.no||'',po=>supplierName(po),po=>CRM.poTotal(po),po=>PurchaseOrderFulfillment.received(po),po=>po.status||'']})
 },
 setTreasuryTab(tab){this.treasuryTab=tab;UI.renderCurrent()},
 expenses(){
  const all=CleanPageQueries.expenses(cleanDeps()),items=UI.applyListFilter('expenses',all,{draft:x=>x.status==='draft',posted:x=>x.status==='posted',prepaid:x=>x.mode==='prepaid'&&live(x),history:x=>!live(x)}),row=x=>{const primary=x.status==='draft'&&AccessControl.can('expenses','edit')?`<button class="btn small primary" data-clean-action="postExpense" data-clean-id="${esc(x.id)}">ترحيل</button>`:'',more=[AccessControl.can('expenses','print')?`<button class="btn small ghost" data-clean-action="printExpense" data-clean-id="${esc(x.id)}">طباعة</button>`:'',x.status==='draft'&&AccessControl.can('expenses','edit')?`<button class="btn small ghost" data-form-open="expense" data-edit-id="${esc(x.id)}">تعديل</button>`:'',x.status==='draft'&&AccessControl.can('expenses','delete')?`<button class="btn small danger" data-clean-action="deleteExpense" data-clean-id="${esc(x.id)}">حذف</button>`:'',x.status==='posted'&&AccessControl.can('expenses','void')?`<button class="btn small danger" data-clean-action="voidExpense" data-clean-id="${esc(x.id)}">عكس</button>`:''];return Pages.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(x.category||'-')}</td><td class="money-out">${money(x.amount,x.currency)}</td><td>${esc(expenseModeLabel(x.mode))}</td><td>${UI.badge(x.status)}</td><td>${this.actions(primary,more)}</td>`)};
  const cards=[{key:'all',label:'كل المصروفات',value:all.length,note:'كل المعالجات',cls:'info',ic:'expenses'},{key:'draft',label:'مسودات',value:all.filter(x=>x.status==='draft').length,note:'قابلة للتعديل',cls:'purple',ic:'edit'},{key:'posted',label:'مرحلة',value:all.filter(x=>x.status==='posted').length,note:'مؤثرة ماليًا',cls:'good',ic:'check'},{key:'prepaid',label:'مقدمة',value:all.filter(x=>x.mode==='prepaid'&&live(x)).length,note:'تستهلك دوريًا',cls:'warn',ic:'clock'}],tools=`${AccessControl.can('expenses','edit')?'<button class="btn ghost" data-clean-action="manageExpenseCategories">إدارة التصنيفات</button>':''}${AccessControl.can('expenses','add')?'<button class="btn primary" data-form-open="expense">+ مصروف</button>':''}`;
  return Pages.head('المصروفات','المصروف يظهر مرة واحدة؛ تفاصيل الاستحقاق أو الجدول المقدم تفتح من المستند نفسه.',tools)+UI.smartFilterStrip('expenses',cards)+(UI as any).dataTable(['المصروف','التصنيف','المبلغ','المعالجة','الحالة','إجراء'],items,row,'لا توجد مصروفات ضمن الفلتر',{searchText:x=>`${x.no||''} ${x.category||''} ${x.date||''} ${x.description||x.note||''}`,sortValues:[x=>x.no||'',x=>x.category||'',x=>N(x.amount),x=>expenseModeLabel(x.mode),x=>x.status||'']})
 },
 treasury(){const tab=this.treasuryTab||'accounts',ts=CleanPageQueries.treasuries(cleanDeps()),active=ts.filter(x=>x.active!==false),tabs=`<div class="clean-tabs"><button class="btn ${tab==='accounts'?'primary':'ghost'}" data-treasury-tab="accounts">الحسابات</button><button class="btn ${tab==='transfers'?'primary':'ghost'}" data-treasury-tab="transfers">التحويلات</button><button class="btn ${tab==='bank'?'primary':'ghost'}" data-treasury-tab="bank">المطابقة البنكية</button></div>`,cards=`<div class="treasury-card-grid">${active.map(t=>`<div class="treasury-card"><div class="treasury-card-head"><h4>${esc(t.name)}</h4><span class="currency-chip">${currencyFlag(t.currency)} ${t.currency}</span></div><div class="treasury-balance ${Accounting.treasuryBalance(t.id)>=0?'money-in':'money-out'}">${money(Accounting.treasuryBalance(t.id),t.currency)}</div><small>${t.type==='bank'?'بنك':'خزنة'}</small></div>`).join('')}</div>`;let body='',buttons=tabs;if(tab==='accounts'){buttons+=(AccessControl.can('treasury','add')?'<button class="btn primary" data-form-open="treasury">+ خزنة / بنك</button>':'');const rows=ts.map(t=>Pages.row(t.id,`<td><b>${esc(t.name)}</b><div class="text-sm muted">${esc(t.no)}</div></td><td>${t.type==='bank'?'بنك':'خزنة'}</td><td>${currencyFlag(t.currency)} ${t.currency}</td><td class="${Accounting.treasuryBalance(t.id)>=0?'money-in':'money-out'}">${money(Accounting.treasuryBalance(t.id),t.currency)}</td><td>${t.active===false?'<span class="badge gray">موقوف</span>':'<span class="badge green">نشط</span>'}</td><td>${this.actions(`<button class="btn small primary" data-statement-type="treasury" data-statement-id="${esc(t.id)}">كشف الحركة</button>`,[AccessControl.can('treasury','edit')?`<button class="btn small ghost" data-form-open="treasury" data-edit-id="${esc(t.id)}">تعديل</button>`:'',AccessControl.can('treasury','edit')?`<button class="btn small ghost" data-clean-action="toggleTreasury" data-clean-id="${esc(t.id)}">${t.active===false?'تشغيل':'إيقاف'}</button>`:''])}</td>`));body=cards+UI.table(['الحساب','النوع','العملة','الرصيد','الحالة','إجراء'],rows,'لا توجد خزائن أو بنوك')}else if(tab==='transfers'){buttons+=(AccessControl.can('treasury','add')?'<button class="btn primary" data-form-open="transfer">+ تحويل</button>':'');const rows=CleanPageQueries.transfers(cleanDeps()).map(x=>Pages.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(byId(CleanPageQueries.treasuriesUnguarded(cleanDeps()),x.from)?.name||'-')}</td><td>${money(x.amount,x.sourceCurrency)}</td><td>${esc(byId(CleanPageQueries.treasuriesUnguarded(cleanDeps()),x.to)?.name||'-')}</td><td>${money(x.received,x.targetCurrency)}</td><td>${UI.badge(x.status)}</td><td>${this.actions('',[`<button class="btn small ghost" data-clean-action="printTransfer" data-clean-id="${esc(x.id)}">طباعة</button>`,live(x)&&AccessControl.can('treasury','void')?`<button class="btn small danger" data-clean-action="reverseTransfer" data-clean-id="${esc(x.id)}">عكس</button>`:''])}</td>`));body=UI.table(['التحويل','من','المبلغ','إلى','المستلم','الحالة','إجراء'],rows,'لا توجد تحويلات')}else{buttons+=(AccessControl.can('treasury','approve')?'<button class="btn soft" data-form-open="bankStatement">استيراد كشف</button><button class="btn primary" data-form-open="bankReconcile">مطابقة</button>':'');const rows=CleanPageQueries.bankReconciliations(cleanDeps()).slice(0,100).map(x=>`<tr><td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(byId(CleanPageQueries.treasuriesUnguarded(cleanDeps()),x.treasuryId)?.name||'-')}</td><td>${money(x.system,x.currency)}</td><td>${money(x.statement,x.currency)}</td><td class="${Math.abs(x.diff)<=.01?'money-in':'money-out'}">${money(x.diff,x.currency)}</td><td>${UI.badge(x.status)}</td></tr>`);body=UI.table(['المطابقة','البنك','رصيد النظام','كشف البنك','الفرق','الحالة'],rows,'لا توجد مطابقات بنكية')+`<div class="card mt-12"><h3>حركات الكشف المستوردة</h3>${AccessControl.can('treasury','approve')?ts.filter(t=>t.type==='bank').map(t=>`<button class="btn soft" data-advanced-action="reconcileImportedBank" data-advanced-id="${esc(t.id)}">مطابقة حركات ${esc(t.name)}</button>`).join(''):''}${UI.table(['البنك','التاريخ','المرجع','المبلغ','الحالة','القيد'],Store.get('bankStatementLines').map(x=>`<tr><td>${esc(byId(ts,x.treasuryId)?.name||'')}</td><td>${formatDate(x.date)}</td><td>${esc(x.reference)}</td><td>${money(x.amount,x.currency)}</td><td>${x.status==='matched'?'مطابق':'معلق'}</td><td>${esc(x.matchedJournalId||'—')}</td></tr>`),'لا توجد حركات مستوردة')}</div>`}return Pages.head('الخزينة والبنوك','كل وظيفة في تبويبها بدل خلط الخزن والتحويلات والجرد والمطابقة في شاشة واحدة.',buttons)+body},
 reports(){
    const groups: [string, [string,string,string[][]][]][] = [
  [
    "الإدارة والرقابة",
    [
      [
        "الموقف المالي والرقابة",
        "الربحية والسيولة والاستثناءات ونشاط الموظفين",
        [
          [
            "executive",
            "الموقف المالي للشركة",
            "الربح والسيولة والالتزامات ومقارنة الفترات"
          ],
          [
            "managerExceptions",
            "المتابعة الإدارية والاستثناءات",
            "مديونيات متأخرة واستحقاقات قريبة ومستندات غير مرحلة"
          ],
          [
            "staffActivity",
            "رقابة الموظفين",
            "العمليات المسجلة حسب الموظف والفترة"
          ]
        ]
      ]
    ]
  ],
  [
    "المحاسبة والمالية",
    [
      [
        "قائمة الدخل",
        "الإيرادات والمصروفات وصافي الربح",
        [
          [
            "income",
            "قائمة الدخل",
            "الإيرادات والمصروفات وصافي النتيجة"
          ]
        ]
      ],
      [
        "الميزانية العمومية",
        "الأصول والخصوم وحقوق الملكية",
        [
          [
            "balance",
            "الميزانية",
            "الأصول والخصوم وحقوق الملكية"
          ]
        ]
      ],
      [
        "ميزان المراجعة",
        "الأرصدة وحركات الحسابات",
        [
          [
            "trial",
            "ميزان المراجعة",
            "الافتتاحي وحركة الفترة والختامي"
          ]
        ]
      ],
      [
        "التدفقات النقدية",
        "تشغيلي واستثماري وتمويلي",
        [
          [
            "cashflow",
            "التدفقات النقدية",
            "تشغيلي / استثماري / تمويلي"
          ]
        ]
      ],
      [
        "الدفاتر المحاسبية",
        "الأستاذ العام والقيود اليومية",
        [
          [
            "gl",
            "الأستاذ العام",
            "حركة الحسابات"
          ],
          [
            "journals",
            "القيود",
            "سجل القيود"
          ]
        ]
      ],
      [
        "تحليل المصروفات",
        "تصنيف المصروفات وحركتها",
        [
          [
            "expenses",
            "المصروفات",
            "تحليل المصروفات"
          ]
        ]
      ],
      [
        "التقرير الضريبي",
        "ملخص الضرائب وتفاصيل الفواتير",
        [
          [
            "tax",
            "ملخص الضرائب",
            "المخرجات والمدخلات"
          ],
          [
            "taxDetail",
            "تفاصيل الضرائب",
            "تفاصيل الفواتير"
          ]
        ]
      ],
      [
        "العملات",
        "فروق العملة والمراكز المفتوحة",
        [
          [
            "fx",
            "فروق العملة",
            "محققة وغير محققة"
          ],
          [
            "exposure",
            "التعرض للعملات",
            "المراكز المفتوحة"
          ]
        ]
      ]
    ]
  ],
  [
    "الخزائن والبنوك",
    [
      [
        "حركة الخزائن والإغلاق",
        "القبض والصرف وحركة الخزن والإغلاق اليومي",
        [
          [
            "treasuryDaily",
            "الحركة اليومية للخزن",
            "وارد وصادر"
          ],
          [
            "collections",
            "التحصيلات",
            "سندات القبض"
          ],
          [
            "payments",
            "المدفوعات",
            "سندات الصرف"
          ],
          [
            "dailyClosing",
            "الإغلاق اليومي",
            "الرصيد والجرد والتحصيل لكل خزنة وعملة"
          ]
        ]
      ]
    ]
  ],
  [
    "العملاء والموردون والمناديب",
    [
      [
        "كشوف الحساب والمديونيات",
        "التعاملات وأعمار مديونيات العملاء والموردين",
        [
          [
            "partyTransactions",
            "تفاصيل التعاملات",
            "كشف الحساب حسب تعاملات الطرف الفعلية"
          ],
          [
            "arAging",
            "أعمار العملاء والمندوبين",
            "استحقاقات الفواتير في تاريخ محدد"
          ],
          [
            "apAging",
            "أعمار مستحقات الموردين",
            "الالتزامات في تاريخ محدد"
          ]
        ]
      ],
      [
        "المبيعات والعمولات",
        "حسب العميل والمندوب وعمولات المناديب",
        [
          [
            "salesCustomer",
            "المبيعات حسب العميل",
            "تجميع المبيعات"
          ],
          [
            "salesAgent",
            "المبيعات حسب المندوب",
            "مبيعات المندوبين"
          ],
          [
            "commissions",
            "العمولات",
            "عمولات المندوبين"
          ]
        ]
      ],
      [
        "تكاليف الموردين",
        "تحليل التكلفة حسب المورد",
        [
          [
            "supplierCosts",
            "تكاليف الموردين",
            "تكاليف حسب المورد"
          ]
        ]
      ]
    ]
  ],
  [
    "السياحة والحج والعمرة",
    [
      [
        "أداء وربحية البرامج",
        "المقارنة المالية والإشغال والسعة",
        [
          [
            "seasonPerformance",
            "أداء الموسم والمقارنة المالية للبرامج",
            "التحصيل والمستحقات والإشغال والربح المتوقع والمحقق"
          ],
          [
            "programOccupancy",
            "إشغال البرامج",
            "السعة والمتاح"
          ]
        ]
      ],
      [
        "ربحية الخدمات السياحية",
        "البيع والوساطة والإيراد والتكلفة",
        [
          [
            "serviceLedger",
            "ربحية وأداء الخدمات السياحية",
            "البيع والوساطة والإيراد والتكلفة والنتيجة"
          ]
        ]
      ],
      [
        "التقرير الشامل للتأشيرات",
        "المجموعات والحالات والموقف المالي والمطابقة",
        [
          [
            "visaGroups",
            "كشف مجموعات التأشيرات",
            "أعداد وحالات أفراد كل دفعة"
          ],
          [
            "visaStatus",
            "حالات التأشيرات",
            "حالة كل مسافر"
          ],
          [
            "visaGroupFinance",
            "الموقف المالي لمجموعات التأشيرات",
            "الفواتير والتحصيل والتكلفة والربح الفعلي للمجموعات المستقلة"
          ],
          [
            "visaReconciliation",
            "مطابقة التأشيرات والفواتير",
            "اكتشاف التأشيرات غير المفوترة والأرقام المتعارضة"
          ]
        ]
      ],
      [
        "كشوف التشغيل السياحي",
        "الحجوزات والمعتمرون والطيران والغرف والنقل والجوازات",
        [
          [
            "bookings",
            "الحجوزات",
            "حالات الحجوزات"
          ],
          [
            "travelers",
            "المسافرون",
            "الجوازات والتأشيرات"
          ],
          [
            "flightManifest",
            "كشف مسافري الطيران",
            "الأسماء والرحلات وأرقام التذاكر"
          ],
          [
            "roomingRegister",
            "كشف توزيع الغرف",
            "أسماء النزلاء والإقامات"
          ],
          [
            "busRegister",
            "كشف توزيع الحافلات",
            "الأسماء والمسارات"
          ],
          [
            "arrivals",
            "الوصول والمغادرة",
            "الرحلات والنقل حسب الفترة"
          ],
          [
            "passportExpiry",
            "انتهاء الجوازات",
            "متابعة الصلاحية"
          ]
        ]
      ],
      [
        "حسابات الوكلاء والشركاء",
        "الوكيل السعودي والشركات المصرية والمناديب",
        [
          [
            "saudiAgent",
            "كشف حساب الوكيل السعودي",
            "الفواتير والتحويلات والمقدمات حسب العملة"
          ],
          [
            "egyptianPartners",
            "الشركات المصرية والمندوبون",
            "المجموعات وأعداد المعتمرين والموقف المالي حسب الطرف"
          ]
        ]
      ]
    ]
  ]
];
    const allowed=([k])=>(k!=='staffActivity'||AccessControl.can('activity'))&&(k!=='trial'||AccessControl.can('trial','print'))&&(!['visaGroups','visaReconciliation','visaGroupFinance','egyptianPartners'].includes(k)||AccessControl.can('umrah-visas'))&&(Commercial.canViewCosts()||!['income','balance','cashflow','gl','journals','tax','taxDetail','fx','exposure','expenses','payments','trial','dailyClosing','treasuryDaily','staffActivity','serviceLedger','seasonPerformance','saudiAgent','visaGroupFinance','egyptianPartners','managerExceptions','visaReconciliation','serviceProfit','supplierCosts','programProfitability','executive','apAging'].includes(k));
    const searchText = (value: string) => esc(value.toLowerCase());
    const option = ([k,n,d]: string[], title: string, desc: string, single: boolean) => `<button type="button" class="${single?'report-card report-family report-single':'report-option'}" ${single?'data-report-family':''} data-report-option data-search="${searchText(title+' '+desc+' '+n+' '+d)}" data-clean-action="reportRange" data-clean-kind="${k}">${single?`<div class="report-icon">${icon('reports')}</div>`:''}<b>${single?title:n}</b><small>${single?desc:d}</small></button>`;
    const family = ([title,desc,reports]: [string,string,string[][]]) => {
        const visible = reports.filter(allowed);
        if (!visible.length) return '';
        if (reports.length === 1) return option(visible[0],title,desc,true);
        return `<details class="report-family report-family-expand" data-report-family data-search="${searchText(title+' '+desc)}"><summary class="report-card"><div class="report-icon">${icon('reports')}</div><b>${title}</b><small>${desc}</small><span class="report-family-count">${visible.length} عرض</span></summary><div class="report-family-options">${visible.map(r=>option(r,title,desc,false)).join('')}</div></details>`;
    };
    const sections = groups.map(([name,families])=>{const cards=families.map(family).join('');return cards?`<section class="report-group"><h3>${name}</h3><div class="report-grid">${cards}</div></section>`:''}).join('');
    return Pages.head('التقارير','اختر المجموعة ثم التقرير المطلوب، أو ابحث باسمه.')+`<div class="report-search-box"><input type="search" aria-label="البحث في التقارير" placeholder="ابحث عن تقرير..." data-filter-report-cards="1"></div><div id="reportGrid" class="clean-report-groups report-center-compact">${sections}<p class="empty-state report-no-results" data-report-empty hidden>لا توجد تقارير مطابقة للبحث.</p></div>`;
    }

};
__set_CleanPages(CleanPages);
export { CleanPages };
