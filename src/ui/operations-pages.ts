import { APP, EPS, N, S, byId, esc, formatDate, icon, live, money, sl } from '../core/runtime';
import { OperationsPageQueries } from '../application/operations-page-queries';
import { BranchScope, UmrahCore_Forms, composeOperationsPageDeps } from '../core/late-bindings';
const opsPageDeps = () => composeOperationsPageDeps();
import { Commercial } from '../commercial/product';
import { Currency } from '../accounting/currency-periods';
import { Invoices } from '../accounting/invoices';
import { Transactions } from '../accounting/transactions';
import { Auth } from '../security/auth';
import { Insights } from '../finance/insights';
import { UI } from './ui';
import { CleanPages } from './clean-pages';
import { AccessControl } from '../security/access-control';
import { Store } from './store-view';
const operationCollections={service:'services',booking:'bookings','umrah-booking':'umrahBookings'} as const;
const operationPages={service:'services',booking:'bookings','umrah-booking':'umrah-bookings'} as const;
type OperationKind=keyof typeof operationCollections;

function operationFileButton(kind:OperationKind,id:string){
    return `<button type="button" class="btn small soft" data-operation-file="${kind}" data-operation-id="${esc(id)}">الملف المالي</button> `;
}

function openOperationFile(kind:string,id:string){
    if(!Object.prototype.hasOwnProperty.call(operationCollections,kind))return;
    const type=kind as OperationKind, page=operationPages[type], branch=BranchScope.currentId();
    const inBranch=(row:{branchId?:string})=>!row.branchId||(BranchScope.can(row.branchId)&&(!branch||branch===row.branchId));
    if(!AccessControl.can(page))return;
    const entry=Store.get(operationCollections[type]).find(row=>row.id===id&&inBranch(row));
    if(!entry)return;
    const linked=(row:{sourceType?:string;sourceId?:string})=>row.sourceType===type&&row.sourceId===id;
    const isSupplier=(row:{kind?:string;partyType?:string})=>row.kind==='supplier'||row.partyType==='supplier';
    const directIds=new Set([entry.invoiceId,entry.hostInvoiceId,entry.customerInvoiceId,entry.supplierInvoiceId].filter(Boolean));
    const invoices=Store.get('invoices').filter(row=>inBranch(row)&&AccessControl.canReadRecord(row,'invoices')&&(directIds.has(row.id)||linked(row)));
    const invoiceIds=new Set(invoices.map(row=>row.id));
    const open=(target:string,recordId:string,label:string)=>
        `<button type="button" class="btn small ghost" data-ui-close-page="${target}" data-ui-close-page-id="${esc(recordId)}">${esc(label)}</button>`;
    const line=(label:string,detail:string,action='')=>
        `<div class="info-row"><div><b>${esc(label)}</b><div class="muted">${detail}</div></div>${action}</div>`;
    const metrics=Invoices.listMetrics(invoices);
    const brokerage=type==='service'&&entry.accountingRole==='intermediary';
    const canViewCosts=AccessControl.canViewCosts();
    const invoiceRows=invoices.map(row=>{
        const posted=live(row)&&row.status!=='draft';
        const {total,remaining:openBalance}=metrics.get(row.id);
        const remaining=posted?openBalance:0;
        const details=`${money(total,row.currency)} • ${esc(sl(row.status))}${posted?' • متبقي '+money(remaining,row.currency):''}`;
        const supplier=isSupplier(row);
        const label=supplier?'فاتورة مورد':row.partyType==='agent'?'فاتورة مندوب':'فاتورة عميل';
        const original=`<button type="button" class="btn small ghost" data-operation-invoice="${supplier?'supplier':'customer'}" data-operation-invoice-id="${esc(row.id)}">${esc(row.no)}</button>`;
        const print=AccessControl.can('invoices','print')?`<button type="button" class="btn small ghost" data-print-invoice="${esc(row.id)}">طباعة</button>`:'';
        const settlement=remaining>EPS&&AccessControl.can(supplier?'payments':'receipts','add')?
            `<button type="button" class="btn small primary" data-clean-action="${supplier?'invoicePayment':'invoiceReceipt'}" data-clean-id="${esc(row.id)}" data-clean-party-type="${esc(row.partyType||'customer')}" data-clean-party-id="${esc(row.partyId)}" data-clean-currency="${esc(row.currency)}" data-clean-amount="${esc(remaining)}">${supplier?'صرف':'قبض'}</button>`:'';
        return line(label,details,`<div class="quick-actions">${original}${print}${settlement}</div>`);
    });
    const commissions=AccessControl.canViewCosts()&&AccessControl.can('agents')?
        Store.get('commissions').filter(row=>inBranch(row)&&(entry.commissionId===row.id||linked(row))):[];
    const commissionIds=new Set(commissions.map(row=>row.id));
    const voucherRows=(collection:'receipts'|'payments')=>{
        if(!AccessControl.can(collection))return [];
        return Store.get(collection).filter(row=>inBranch(row)&&AccessControl.canReadRecord(row,collection)).flatMap(row=>{
            const allocations=(row.allocations||[]).filter(a=>invoiceIds.has(a.invoiceId));
            if(!allocations.length&&!linked(row)&&!invoiceIds.has(row.pendingInvoiceId)&&!commissionIds.has(row.commissionId))return [];
            const value=allocations.length?allocations.map(a=>money(a.invoiceAmount,a.invoiceCurrency)).join(' + '):money(row.amount,row.currency);
            const detail=(allocations.length?'المخصص للفواتير: ':'')+value+' • '+esc(sl(row.status));
            const action=AccessControl.can(collection,'print')?`<button type="button" class="btn small ghost" data-clean-action="printVoucher" data-clean-kind="${collection==='receipts'?'receipt':'payment'}" data-clean-id="${esc(row.id)}">${esc(row.no)}</button>`:open(collection,row.id,row.no);
            return [line(collection==='receipts'?'سند قبض':'سند صرف',detail,action)];
        });
    };
    const commissionRows=commissions.map(row=>line('عمولة '+S(row.no),money(row.amount,row.currency)+' • '+esc(sl(row.status))));
    const contractsVisible=AccessControl.canViewCosts()&&AccessControl.can('umrah-contracts');
    const serviceAllocations=contractsVisible&&type==='service'?(Store.get('serviceInventoryAllocations')||[]).filter(row=>row.serviceId===id&&inBranch(row)):[];
    const programReservations=contractsVisible&&type==='umrah-booking'&&entry.programId?(Store.get('umrahContractReservations')||[]).filter(row=>row.programId===entry.programId&&row.active!==false&&inBranch(row)):[];
    const capacity=serviceAllocations.length||programReservations.length?
        line('التعاقدات والسعة',programReservations.length?'سعة مرتبطة بالبرنامج المشترك':'سعة مرتبطة بالخدمة',open('umrah-contracts','','فتح التعاقدات')):'';
    // Use original invoice lines so changes to exchange rates cannot change the recorded fee.
    const brokerageRows=brokerage&&canViewCosts?invoices.filter(row=>!isSupplier(row)).flatMap(row=>{
        const fee=Invoices.effectiveLines(row).filter(item=>item.line.accountId==='4200');
        if(!(row.lines||[]).some(item=>item.accountId==='2760')||!fee.length)return [];
        const net=fee.reduce((sum,item)=>sum+item.net,0),tax=fee.reduce((sum,item)=>sum+item.tax,0);
        return [line('عمولة الوساطة',money(net,row.currency)+' قبل الضريبة • ضريبة '+money(tax,row.currency)+' • '+esc(sl(row.status)))];
    }):[];
    const cost=canViewCosts&&type==='service'&&!brokerage&&entry.cost!==undefined?
        line('التكلفة المسجلة للخدمة',money(entry.cost,entry.costCurrency||entry.saleCurrency)):'';
    const finance=[...invoiceRows,...voucherRows('receipts'),...voucherRows('payments'),...commissionRows,...brokerageRows,cost,capacity].join('');
    UmrahCore_Forms.view('الملف المالي — '+S(entry.no),type==='service'?'الخدمة السياحية':'الحجز',
        `<div class="card" data-operation-finance>${finance||'<div class="empty">لا توجد مستندات مالية مرتبطة متاحة للعرض.</div>'}</div>`);
}

const Pages_Operations = {
    openOperationFile,
    dashboard(){const ws=UI.activeWorkspace();if(ws){const mods=UI.workspaceModules(ws);return `<div class="workspace-shell" style="--ws-color:${esc(ws.color||'#52647a')}"><div class="workspace-hero"><div class="workspace-hero-main"><div class="workspace-hero-icon">${icon(ws.icon||'file','lg')}</div><div><h2>${esc(ws.name)}</h2></div></div><button class="btn ghost workspace-home-btn" data-ui-back-home="1">${icon('chevron','sm')} الرجوع للصفحة الرئيسية</button></div><div class="workspace-grid">${mods.length?mods.map(m=>`<button class="workspace-module" data-pages-action="openModule" data-pages-id="${m[0]}"><div class="module-icon">${icon(m[1])}</div><h3>${esc(m[2])}</h3></button>`).join(''):'<div class="empty-state">لا توجد وحدات متاحة لك داخل هذا القسم.</div>'}</div></div>`}const all=UI.workspaces().filter(w=>UI.workspaceModules(w).length);const quick=[
 AccessControl.can('invoices','add')?'<button class="btn primary" data-clean-action="newInvoice" data-clean-kind="customer">فاتورة مبيعات</button>':'',
 AccessControl.can('receipts','add')?'<button class="btn ghost" data-form-open="receipt">سند قبض</button>':'',
 AccessControl.can('payments','add')?'<button class="btn ghost" data-form-open="payment">سند صرف</button>':''
 ].join('');return `<div class="portal-shell"><div class="portal-brand-hero"><img src="./icons/erp-192.png" alt="Elhafez Tourism"><div class="portal-brand-copy"><small>${esc(APP.manufacturer)}</small><b>${esc(APP.name)}</b><span>${esc(APP.product)}</span><em>${esc(APP.descriptionAr)}</em></div><div class="portal-brand-route" aria-hidden="true">✈</div></div>${quick?`<div class="quick-actions">${quick}</div>`: ''}<div class="portal-grid">${all.length?all.map(w=>{const count=UI.workspaceModules(w).length;return `<button class="portal-card" style="--ws:${esc(w.color||'#52647a')}" data-ui-workspace="${esc(w.id)}"><div class="portal-icon">${icon(w.icon||'file','lg')}</div><h3>${esc(w.name)}</h3><div class="portal-card-foot"><span>${count} ${count===1?'وحدة':'وحدات'}</span><b>دخول ←</b></div></button>`}).join(''):'<div class="empty-state">لا توجد أقسام مفعلة للعرض. يمكن لمدير النظام إضافتها من الإعدادات.</div>'}</div></div>`},
    crm(){return CleanPages.crm()},
    quotations(){return CleanPages.quotations()},
    purchaseorders(){return CleanPages.purchaseorders()},
    customers(){return CleanPages.customers()},
    suppliers(){return CleanPages.suppliers()},
    agents(){return CleanPages.agents()},
    programs(){const all=OperationsPageQueries.collection(opsPageDeps(),'programs'),activePred=x=>x.active!==false&&!['cancelled','closed'].includes(x.status),fullPred=x=>N(x.capacity)>0&&Transactions.bookedCount(x.id)>=N(x.capacity),items=UI.applyListFilter('programs',all,{active:activePred,full:fullPred,stopped:x=>x.active===false,history:x=>['cancelled','closed'].includes(x.status)}),rows=items.map(x=>{const used=Transactions.bookedCount(x.id),avail=Math.max(0,N(x.capacity)-used),pr=Insights.programProfit(x),committed=Insights.programCommitted(x),planned=Currency.toBase(N(x.plannedCost),x.plannedCostCurrency||x.currency,x.date),forecastCost=Math.max(pr.expense,0)+committed,forecastProfit=pr.revenue-forecastCost;return this.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${esc(x.name)}</div></td><td>${formatDate(x.date)} → ${formatDate(x.endDate)}</td><td>${used}/${x.capacity}</td><td>${avail}</td><td>${money(x.priceQuad||0,x.currency)}</td><td>${planned?money(planned,OperationsPageQueries.baseCurrency(opsPageDeps())):'-'}</td><td>${committed?money(committed,OperationsPageQueries.baseCurrency(opsPageDeps())):'-'}</td><td class="${pr.profit>=0?'money-in':'money-out'}">${money(pr.profit,OperationsPageQueries.baseCurrency(opsPageDeps()))}<div class="text-sm muted">توقع ${money(forecastProfit,OperationsPageQueries.baseCurrency(opsPageDeps()))}</div></td><td>${x.active===false?'<span class="badge gray">موقوف</span>':UI.badge(x.status||'open')}</td><td>${this.can('programs','print',`<button class="btn small soft" data-pages-action="programProfit" data-pages-id="${esc(x.id)}">ربحية</button> <button class="btn small ghost" data-pages-action="roomingReport" data-pages-id="${esc(x.id)}">Rooming</button>`)}${this.can('purchaseorders','add',` <button class="btn small soft" data-pages-action="programPO" data-pages-id="${esc(x.id)}">شراء</button>`)}${this.can('programs','edit',` <button class="btn small ghost" data-form-open="program" data-edit-id="${esc(x.id)}">تعديل</button> <button class="btn small ghost" data-pages-action="toggleMaster" data-pages-kind="programs" data-pages-id="${esc(x.id)}">${x.active===false?'تشغيل':'إيقاف'}</button>`)}${this.can('programs','delete',` <button class="btn small danger" data-pages-action="removeProgram" data-pages-id="${esc(x.id)}">حذف</button>`)}</td>`)});return this.head('برامج العمرة','السعة ومخزون الغرف والأسعار وخط السير والتكلفة التقديرية وأوامر الشراء والربحية الفعلية والمتوقعة في دورة واحدة.',this.can('bookings','add','<button class="btn soft" data-form-open="booking">حجز</button>')+this.can('programs','add','<button class="btn primary" data-form-open="program">+ برنامج</button>'))+UI.smartFilterStrip('programs',[{key:'all',label:'كل البرامج',value:all.length,note:'كل الحالات',cls:'info',ic:'programs'},{key:'active',label:'نشطة',value:all.filter(activePred).length,note:'متاحة للتشغيل',cls:'good',ic:'check'},{key:'full',label:'مكتملة السعة',value:all.filter(fullPred).length,note:'لا يوجد مقاعد متاحة',cls:'warn',ic:'customers'},{key:'stopped',label:'موقوفة',value:all.filter(x=>x.active===false).length,note:'غير متاحة لعمليات جديدة',cls:'bad',ic:'archive'},{key:'history',label:'ملغاة / مغلقة',value:all.filter(x=>['cancelled','closed'].includes(x.status)).length,note:'سجل تاريخي',cls:'purple',ic:'archive'}])+UI.table(['الكود / البرنامج','الفترة','الإشغال','المتاح','سعر رباعي','تقديري','ملتزم','الربحية','الحالة','إجراءات'],rows,'لا توجد برامج ضمن الفلتر')},
    bookings(){const all=OperationsPageQueries.collection(opsPageDeps(),'bookings'),items=UI.applyListFilter('bookings',all,{draft:x=>x.status==='draft',confirmed:x=>x.status==='confirmed',completed:x=>x.status==='completed',history:x=>['cancelled','void','reversed'].includes(x.status)}),rows=items.map(x=>{const c=byId(OperationsPageQueries.collection(opsPageDeps(),'customers'),x.customerId),p=byId(OperationsPageQueries.collection(opsPageDeps(),'programs'),x.programId),inv=byId(OperationsPageQueries.collection(opsPageDeps(),'invoices'),x.invoiceId),rem=inv?Invoices.remaining(inv):0,tc=OperationsPageQueries.collection(opsPageDeps(),'travelers').filter(t=>t.bookingId===x.id&&t.active!==false).length,rooms=OperationsPageQueries.collection(opsPageDeps(),'roomAllocations').filter(r=>r.bookingId===x.id).map(r=>`${r.rooms}×${r.roomType}`).join('، ');return this.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(c?.name||'-')}</td><td>${esc(p?.name||'-')}</td><td>${x.persons} / ${tc} ملفات</td><td>${esc(rooms||'-')}</td><td>${money(x.total,x.currency)}</td><td class="${rem>EPS?'money-in':''}">${money(rem,x.currency)}</td><td>${UI.badge(x.status)}</td><td>${operationFileButton("booking",x.id)}${inv?`<button class="btn small soft" data-print-invoice="${esc(inv.id)}">فاتورة</button> `:''}<button class="btn small ghost" data-pages-action="showTravelers" data-pages-id="${esc(x.id)}">المسافرون</button>${x.status==='draft'&&AccessControl.can('bookings','edit')?` <button class="btn small ghost" data-form-open="booking" data-edit-id="${esc(x.id)}">تعديل</button>`:''}${['confirmed','completed'].includes(x.status)&&AccessControl.can('bookings','edit')?` <button class="btn small ghost" data-form-open="booking" data-edit-id="${esc(x.id)}">المسافرون / ملاحظات</button>`:''}${x.status==='draft'&&AccessControl.can('bookings','edit')?` <button class="btn small success" data-pages-action="confirmBooking" data-pages-id="${esc(x.id)}">تأكيد</button>`:''}${x.status==='confirmed'&&AccessControl.can('bookings','edit')?` <button class="btn small success" data-pages-action="completeBooking" data-pages-id="${esc(x.id)}">إكمال</button>`:''}${x.status==='completed'&&AccessControl.can('bookings','approve')?` <button class="btn small warning" data-pages-action="reopenBooking" data-pages-id="${esc(x.id)}">إعادة فتح</button>`:''}${['draft','confirmed'].includes(x.status)&&AccessControl.can('bookings','void')?` <button class="btn small danger" data-pages-action="cancelBooking" data-pages-id="${esc(x.id)}">إلغاء</button>`:''}</td>`)});return this.head('الحجوزات والمسافرون','دعم توزيع متعدد للغرف وحفظ بيانات المسافرين دون حذفها عند تعديل الحجز.',this.can('bookings','add','<button class="btn primary" data-form-open="booking">+ حجز</button>'))+UI.smartFilterStrip('bookings',[{key:'all',label:'كل الحجوزات',value:all.length,note:'كل الحالات',cls:'info',ic:'bookings'},{key:'draft',label:'مسودات',value:all.filter(x=>x.status==='draft').length,note:'قابلة للتعديل',cls:'purple',ic:'edit'},{key:'confirmed',label:'مؤكدة',value:all.filter(x=>x.status==='confirmed').length,note:'قيد التشغيل',cls:'good',ic:'check'},{key:'completed',label:'مكتملة',value:all.filter(x=>x.status==='completed').length,note:'تم التنفيذ',cls:'good',ic:'archive'},{key:'history',label:'ملغاة / معكوسة',value:all.filter(x=>['cancelled','void','reversed'].includes(x.status)).length,note:'للمراجعة',cls:'bad',ic:'archive'}])+UI.table(['رقم الحجز','العميل','البرنامج','الأفراد','الغرف','الإجمالي','المتبقي','الحالة','إجراءات'],rows,'لا توجد حجوزات ضمن الفلتر')},
    services(){const all=OperationsPageQueries.collection(opsPageDeps(),'services'),items=UI.applyListFilter('services',all,{draft:x=>x.status==='draft',confirmed:x=>x.status==='confirmed',completed:x=>x.status==='completed',history:x=>!live(x)}),rows=items.map(x=>{const profit=Currency.toBase(x.sale,x.saleCurrency,x.date)-Currency.toBase(x.cost,x.costCurrency,x.date),ci=byId(OperationsPageQueries.collection(opsPageDeps(),'invoices'),x.customerInvoiceId),comm=byId(OperationsPageQueries.collection(opsPageDeps(),'commissions'),x.commissionId),billing=ci?Invoices.refresh(ci):(x.status==='draft'?'draft':'-');return this.row(x.id,`<td><b>${esc(x.no)}</b><div class="text-sm muted">${formatDate(x.date)}</div></td><td>${esc(x.type)}</td><td>${esc(byId(OperationsPageQueries.collection(opsPageDeps(),'customers'),x.customerId)?.name||'-')}</td><td>${esc(byId(OperationsPageQueries.collection(opsPageDeps(),'suppliers'),x.supplierId)?.name||'-')}</td><td class="money-in">${money(x.sale,x.saleCurrency)}</td><td class="money-out">${Commercial.canViewCosts()?money(x.cost,x.costCurrency):'••••'}</td><td class="${profit>=0?'money-in':'money-out'}">${Commercial.canViewCosts()?money(profit,OperationsPageQueries.baseCurrency(opsPageDeps())):'••••'}</td><td>${UI.badge(x.status)}<div class="text-sm muted">فاتورة: ${sl(billing)}</div></td><td>${comm?`${UI.badge(comm.status)}<div class="text-sm muted">${money(comm.amount,comm.currency)}</div>`:'-'}</td><td>${operationFileButton("service",x.id)}${x.customerInvoiceId?`<button class="btn small ghost" data-print-invoice="${x.customerInvoiceId}">فاتورة البيع</button> `:''}${x.supplierInvoiceId&&Commercial.canViewCosts()?`<button class="btn small ghost" data-print-invoice="${x.supplierInvoiceId}">فاتورة التكلفة</button> `:''}${x.status==='draft'&&AccessControl.can('services','edit')?`<button class="btn small ghost" data-form-open="service" data-edit-id="${esc(x.id)}">تعديل</button> `:''}${['confirmed','completed'].includes(x.status)&&AccessControl.can('services','edit')?`<button class="btn small ghost" data-form-open="service" data-edit-id="${esc(x.id)}">تفاصيل تشغيلية</button> `:''}${x.status==='draft'&&AccessControl.can('services','approve')?`<button class="btn small success" data-pages-action="confirmService" data-pages-id="${esc(x.id)}">تأكيد</button> `:''}${x.status==='draft'&&AccessControl.can('services','delete')?`<button class="btn small danger" data-pages-action="deleteService" data-pages-id="${esc(x.id)}">حذف</button> `:''}${x.status==='confirmed'&&AccessControl.can('services','edit')?`<button class="btn small success" data-pages-action="completeService" data-pages-id="${esc(x.id)}">إكمال تشغيلي</button> `:''}${x.status==='completed'&&AccessControl.can('services','approve')?`<button class="btn small warning" data-pages-action="reopenService" data-pages-id="${esc(x.id)}">إعادة فتح</button> `:''}${['confirmed','completed'].includes(x.status)&&AccessControl.can('services','void')?`<button class="btn small danger" data-pages-action="cancelService" data-pages-id="${esc(x.id)}">إلغاء/عكس</button> `:''}${this.can('documents','add',`<button class="btn small ghost" data-pages-action="serviceAttachment" data-pages-id="${esc(x.id)}">مرفق</button>`)}</td>`)});return this.head('الخدمات السياحية','أنواع خدمات قابلة للإدارة، بحث سريع عن الأطراف، وحالة مالية متزامنة مع الفاتورة.',this.can('services','edit','<button class="btn soft" data-pages-action="manageServiceTypes">أنواع الخدمات</button>')+this.can('services','add','<button class="btn primary" data-form-open="service">+ خدمة</button>'))+UI.smartFilterStrip('services',[{key:'all',label:'كل الخدمات',value:all.length,note:'كل الحالات',cls:'info',ic:'services'},{key:'draft',label:'مسودات',value:all.filter(x=>x.status==='draft').length,note:'قابلة للتعديل',cls:'purple',ic:'edit'},{key:'confirmed',label:'مؤكدة',value:all.filter(x=>x.status==='confirmed').length,note:'قيد التنفيذ',cls:'warn',ic:'clock'},{key:'completed',label:'مكتملة',value:all.filter(x=>x.status==='completed').length,note:'منفذة',cls:'good',ic:'check'},{key:'history',label:'ملغاة / معكوسة',value:all.filter(x=>!live(x)).length,note:'مرجع تاريخي',cls:'bad',ic:'archive'}])+UI.table(['الرقم','النوع','العميل','المورد','البيع','التكلفة','الهامش','حالة الخدمة / الفاتورة','العمولة','إجراءات'],rows,'لا توجد خدمات ضمن الفلتر')},
    expenses(){return CleanPages.expenses()},
    receipts(){return CleanPages.receipts()},
    payments(){return CleanPages.payments()}
};
export { Pages_Operations };
