import { APP, S, activityActionLabel, approvalTypeLabel, byId, currencyFlag, entityLabel, esc, fmt, formatDate, formatDateTime, live, money, sl } from '../core/runtime';
import { Store } from './store-view';
import { Currency } from '../accounting/currency-periods';
import { Accounting } from '../accounting/engine';
import { Auth } from '../security/auth';
import { Insights } from '../finance/insights';
import { UI } from './ui';
import { CleanPages } from './clean-pages';
import { AccessControl } from '../security/access-control';
import { OfflineActivity } from '../persistence/browser-store';
import { ServerStore } from '../persistence/server-store';
const Pages_Admin = {
    treasury(){return CleanPages.treasury()},
    currencies(){const rows=Store.get('currencies').map(c=>{const hist=Store.get('fxRates').filter(x=>x.code===c.code).sort((a,b)=>b.date.localeCompare(a.date)),source=hist[0]?.source||'-';let acts='-';if(c.code!==Store.get('settings').baseCurrency&&AccessControl.can('currencies','edit'))acts=`<button class="btn small ghost" data-pages-action="editCurrency" data-pages-id="${esc(c.code)}">تعديل / سعر</button> <button class="btn small soft" data-pages-action="liveRate" data-pages-id="${esc(c.code)}">تحديث مباشر</button> <button class="btn small ghost" data-pages-action="toggleCurrency" data-pages-id="${esc(c.code)}">${c.active===false?'تشغيل':'إيقاف'}</button>${AccessControl.can('currencies','delete')?` <button class="btn small danger" data-pages-action="removeCurrency" data-pages-id="${esc(c.code)}">حذف</button>`:''}`;return this.row(c.id,`<td><span class="currency-chip">${currencyFlag(c.code)} <b>${c.code}</b></span></td><td>${esc(c.name)}</td><td>${esc(c.symbol||'-')}</td><td>${c.code===Store.get('settings').baseCurrency?'1':fmt(Currency.rate(c.code),6)}</td><td>${c.rateMode==='live'?'مباشر':'يدوي'}<div class="text-sm muted">${esc(source)}</div></td><td>${hist.length}</td><td>${c.code===Store.get('settings').baseCurrency?'<span class="badge blue">أساسية</span>':c.active===false?'<span class="badge gray">موقوفة</span>':'<span class="badge green">نشطة</span>'}</td><td>${acts}</td>`)});const fxr=Store.get('fxRevaluations').map(x=>`<tr><td>${esc(x.no)}</td><td>${formatDate(x.date)}</td><td>${x.details.length}</td><td>${UI.badge(x.status)}</td></tr>`);return this.head('العملات وأسعار الصرف','أسعار تاريخية وفروق محققة وإعادة تقييم غير محققة بنهاية الفترة.',this.can('currencies','approve','<button class="btn warning" data-pages-action="fxRevalue">إعادة تقييم العملات</button>')+this.can('currencies','add','<button class="btn primary" data-form-open="currency">+ عملة</button>'))+UI.table(['الكود','العملة','الرمز','السعر الحالي','المصدر','عدد الأسعار','الحالة','إجراءات'],rows,'لا توجد عملات',{search:false})+`<div class="card mt-16"><div class="card-head"><h3>إعادات التقييم</h3></div>${UI.table(['الرقم','التاريخ','عدد المراكز','الحالة'],fxr,'لا توجد إعادات تقييم')}</div>`},
    taxes(){const rows=Store.get('taxCodes').map(x=>{let acts='-';if(AccessControl.can('taxes','edit')){acts=`<button class="btn small ghost" data-form-open="tax" data-edit-id="${esc(x.id)}">تعديل</button>`;if(x.id!=='TAX0')acts+=` <button class="btn small ghost" data-pages-action="toggleTax" data-pages-id="${esc(x.id)}">${x.active===false?'تشغيل':'إيقاف'}</button>${AccessControl.can('taxes','delete')?` <button class="btn small danger" data-pages-action="removeTax" data-pages-id="${esc(x.id)}">حذف</button>`:''}`}return this.row(x.id,`<td><b>${x.id}</b></td><td>${esc(x.name)}</td><td>${x.rate}%</td><td>${esc(x.type)}</td><td>${x.inputAccount}</td><td>${x.outputAccount}</td><td>${x.active===false?'<span class="badge gray">موقوف</span>':'<span class="badge green">نشط</span>'}</td><td>${acts}</td>`)});return this.head('الضرائب','كل كود ضريبة يرحّل فعليًا على حساب المدخلات/المخرجات المحدد له.',this.can('taxes','add','<button class="btn primary" data-form-open="tax">+ كود ضريبة</button>')+this.can('reports','print','<button class="btn soft" data-pages-action="reportRange" data-pages-kind="tax">تقرير الضرائب</button>'))+UI.table(['الكود','الاسم','النسبة','الاستخدام','مدخلات','مخرجات','الحالة','إجراءات'],rows,'لا توجد أكواد')},
    periods(){const fys=[...Store.get('fiscalYears')].sort((a,b)=>b.from.localeCompare(a.from)),fy=fys[0],rows=fy?Store.get('periods').filter(x=>x.fiscalYearId===fy.id).map(p=>`<tr><td>${p.month}/${p.year}</td><td>${formatDate(p.from)}</td><td>${formatDate(p.to)}</td><td>${UI.badge(p.status)}</td><td>${AccessControl.can('periods','edit')?(p.status==='closed'?`<button class="btn small success" data-pages-action="reopenPeriod" data-pages-id="${esc(p.id)}">إعادة فتح</button>`:`<button class="btn small soft" data-pages-action="monthEndChecklist" data-pages-id="${esc(p.id)}">فحص الإقفال</button> <button class="btn small danger" data-pages-action="closePeriod" data-pages-id="${esc(p.id)}">إغلاق</button>`):'-'}</td></tr>`):[];const fyRows=fys.map(x=>`<tr><td>${esc(x.label)}</td><td>${formatDate(x.from)}</td><td>${formatDate(x.to)}</td><td>${UI.badge(x.status)}</td><td>${x.status==='open'&&AccessControl.can('periods','approve')?`<button class="btn small danger" data-pages-action="closeYear" data-pages-id="${esc(x.id)}">إقفال السنة</button>`:x.status==='closed'&&AccessControl.can('periods','approve')?`<button class="btn small warning" data-pages-action="reopenYear" data-pages-id="${esc(x.id)}">إعادة فتح</button>`:'-'}</td></tr>`);return this.head('الفترات المالية','السنة المالية تتبع شهر البداية المحدد في الإعدادات وليست مقيدة بين يناير وديسمبر.')+`<div class="card"><div class="card-head"><h3>السنوات المالية</h3></div>${UI.table(['السنة','من','إلى','الحالة','إجراء'],fyRows,'لا توجد سنوات')}</div><div class="card mt-16"><div class="card-head"><h3>فترات ${esc(fy?.label||'')}</h3></div>${UI.table(['الفترة','من','إلى','الحالة','إجراء'],rows,'لا توجد فترات')}</div>`},
    reports(){return CleanPages.reports()},
    approvals(){const all=Store.get('approvals'),items=UI.applyListFilter('approvals',all,{pending:x=>x.status==='pending',approved:x=>x.status==='approved',rejected:x=>x.status==='rejected'}),rows=items.map(x=>this.row(x.id,`<td><b>${esc(x.no)}</b></td><td>${formatDateTime(x.requestedAt)}</td><td>${esc(approvalTypeLabel(x.type))}</td><td>${money(x.baseAmount,Store.get('settings').baseCurrency)}</td><td>${esc(byId(Store.get('users'),x.requestedBy)?.name||'-')}</td><td>${UI.badge(x.status)}</td><td>${x.status==='pending'&&AccessControl.can('approvals','approve')?`<button class="btn small success" data-pages-action="approveRequest" data-pages-id="${esc(x.id)}">اعتماد</button> <button class="btn small danger" data-pages-action="rejectRequest" data-pages-id="${esc(x.id)}">رفض</button>`:'-'}</td>`)),cards=[{key:'all',label:'كل الاعتمادات',value:all.length,note:'كل الحالات',cls:'info',ic:'approvals'},{key:'pending',label:'بانتظار الاعتماد',value:all.filter(x=>x.status==='pending').length,note:'تحتاج قرارًا',cls:'warn',ic:'clock'},{key:'approved',label:'معتمدة',value:all.filter(x=>x.status==='approved').length,note:'تمت الموافقة',cls:'good',ic:'check'},{key:'rejected',label:'مرفوضة',value:all.filter(x=>x.status==='rejected').length,note:'سجل للمراجعة',cls:'bad',ic:'archive'}];return this.head('الاعتمادات','العمليات التي تتجاوز صلاحية المستخدم لا تُرحل قبل اعتماد المسؤول.')+UI.smartFilterStrip('approvals',cards)+UI.table(['الرقم','الطلب','النوع','القيمة الأساسية','طالب الاعتماد','الحالة','إجراء'],rows,'لا توجد طلبات ضمن الفلتر')},
    audit(){const report=Accounting.lastIntegrityReport(),crit=report.critical,warn=[...report.warnings,...Insights.systemWarnings()],health=Insights.health(),labels={ledger:'الأستاذ والقيود',invoices:'الفواتير والتحصيل',purchases:'المشتريات والموردون',tax:'الضرائب',currency:'العملات',umrah:'الحج والعمرة','cost-centers':'مراكز التكلفة',other:'أخرى'},issue=i=>`<div class="audit-item ${i.level==='critical'?'critical':''}"><div class="audit-item-head"><b>${esc(i.code||i.title||'تنبيه')}</b>${i.page?`<button class="btn small ghost" data-pages-action="openIssue" data-pages-page="${esc(i.page)}" data-pages-ref="${i.refId||''}">فتح السجل</button>`:''}</div><p>${esc(i.msg||i.text||'')}</p></div>`;return this.head('مركز الرقابة المالية','فحص موحد للدورة المحاسبية والمستندية بدل إنشاء قسم رقابة مكرر.',`<button class="btn ghost" data-pages-action="rerunIntegrity">فحص سلامة الدورة الآن</button><button class="btn primary" data-pages-action="autoFix">إصلاح الآمن فقط</button>`)+`<div class="info-note">آخر فحص: ${formatDateTime(report.checkedAt)} • ${report.durationMs} مللي ثانية • شمل ${report.counts.journals} قيدًا و${report.counts.invoices} فاتورة و${report.counts.purchaseOrders} أمر شراء و${report.counts.parties} طرفًا.</div><div class="card mt-16"><div class="audit-overview"><div class="health-ring" style="--health:${health}"><strong>${health}%</strong><small>سلامة النظام</small></div><div class="grid kpi-grid" style="margin:0">${UI.kpi('أخطاء حرجة',crit.length,'تمنع الاعتماد',crit.length?'bad':'good','warning')}${UI.kpi('تنبيهات',warn.length,'تحتاج متابعة','warn','shield')}${UI.kpi('قيود',report.counts.journals,'تم فحصها','info','journal')}${UI.kpi('فواتير',report.counts.invoices,'تم فحصها','purple','invoices')}</div></div></div>${Object.keys(report.categories).length?`<div class="card mt-16"><h3>نطاق الفحص</h3><div class="integrity-category-grid">${Object.entries(report.categories).map(([k,n])=>`<div><span>${esc(labels[k]||k)}</span><b>${n}</b></div>`).join('')}</div></div>`:''}<div class="split-equal mt-16"><div class="card"><h3>الأخطاء الحرجة</h3>${crit.length?crit.map(issue).join(''):'<div class="audit-ok">✓ لا توجد أخطاء حرجة</div>'}</div><div class="card"><h3>التنبيهات</h3>${warn.length?warn.map(issue).join(''):'<div class="audit-ok">✓ لا توجد تنبيهات</div>'}</div></div>`},
    activity(){
        setTimeout(()=>{ const root=document.querySelector<HTMLElement>('[data-manager-activity]');if(root)void bindManagerActivity(root); },0);
        return this.head('سجل النشاط والتنبيهات','')+`<div data-manager-activity dir="rtl"><div class="actions">
            <button type="button" class="btn primary" data-activity-tab="log">سجل النشاط</button>
            <button type="button" class="btn soft" data-activity-tab="settings">إعدادات التنبيهات</button>
            </div><div class="mt-16" data-activity-log>${APP.offlineEdition?this.activityLocal():''}</div>
            <div class="mt-16" data-activity-settings hidden></div></div>`;
    },
    activityLocal() {
        const range = S(Store.get('settings').activityRange || '30d');
        const days = {day:1,'7d':7,'30d':30,'365d':365,all:99999}[range] || 30;
        const cutoff = Date.now() - days * 86400000;
        const events = Store.get('auditLog') || [];
        const items = events.filter(event => range === 'all' || Date.parse(event.date) >= cutoff).slice(0, 1000);
        const users = new Map(Store.get('users').map(user => [user.id, user.name]));
        const tones = {create:'green', post:'green', confirm:'green', approve:'green', update:'orange', cancel:'red', reverse:'red', void:'red', remove:'red'};
        const cards = items.map(event => {
            const actor = event.userName || users.get(event.userId) || 'النظام';
            const changes = (event.changes || []).slice(0, 10).map(change => `<div><b>${esc(change.label || change.field)}</b>
                <span>${esc(change.before === '' ? '—' : sl(change.before))} ← ${esc(change.after === '' ? '—' : sl(change.after))}</span></div>`).join('');
            return `<article class="activity-event"><header><div><span class="badge ${tones[event.action] || 'gray'}">${esc(activityActionLabel(event.action))}</span>
                <strong>${esc(entityLabel(event.entity))}</strong></div><time datetime="${esc(event.date)}">${formatDateTime(event.date)}</time></header>
                <div class="activity-event-actor">${esc(actor)}</div>
                <div>${esc(event.details || (!changes ? event.summary : '') || '')}</div>
                ${changes ? `<details><summary>تفاصيل التغيير</summary><div class="audit-change-list">${changes}</div></details>` : ''}</article>`;
        });
        const options = [['day','آخر 24 ساعة'],['7d','آخر 7 أيام'],['30d','آخر 30 يومًا'],['365d','آخر سنة'],['all','كل السجل']];
        return `<div class="card activity-history-toolbar"><label class="field">عرض النشاط<select data-activity-range="1">${options.map(([value,label]) =>
            `<option value="${value}"${range === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
            <small class="muted">${items.length} عملية</small>
            ${AccessControl.currentUser()?.role === 'admin' ? '<details class="danger-actions-menu"><summary class="btn small ghost">إدارة السجل المحلي</summary><button class="btn small danger" data-pages-action="clearActivity" data-pages-kind="all">تنظيف السجل يدويًا</button></details>' : ''}
            </div><div class="activity-event-list">${cards.join('') || '<p class="empty-state">لا يوجد نشاط في الفترة</p>'}</div>`;
    }

};
export { Pages_Admin };

type ManagerEvent = {event_key:string;created_at:string;changes:Array<Record<string,unknown>>};
const activityOperations:Record<string,string>={create:'إضافة',update:'تعديل',cancel:'إلغاء',remove:'حذف',post:'ترحيل',reverse:'عكس',void:'إلغاء',confirm:'تأكيد',approve:'اعتماد'};
async function activityRequest(path:string,method='GET',input?:object){
    const response=await fetch('/api/activity/'+path,{method,headers:ServerStore.headers(),credentials:'include',
        cache:'no-store',body:input?JSON.stringify(input):undefined});
    const result=await response.json();
    if(!response.ok)throw new Error(response.status===403?'يتطلب هذا الإجراء صلاحية مدير الشركة':result.error||'تعذر تنفيذ الطلب');
    return result;
}

async function bindManagerActivity(root:HTMLElement){
    const log=root.querySelector<HTMLElement>('[data-activity-log]')!;
    const settings=root.querySelector<HTMLElement>('[data-activity-settings]')!;
    const say=(element:HTMLElement,message:string)=>{element.textContent=message};
    const bind=(element:HTMLElement,selector:string,work:(button:HTMLButtonElement)=>Promise<void>)=>{
        element.querySelectorAll<HTMLButtonElement>(selector).forEach(button=>{
            button.addEventListener('click',async()=>{button.disabled=true;try{await work(button)}catch(error){
                say(element.querySelector<HTMLElement>('[role="status"]')!,error instanceof Error?error.message:'تعذر تنفيذ الطلب');
            }finally{button.disabled=false}});
        });
    };
    async function showLog(){
        say(log,'جارٍ تحميل السجل…');
        try{
            const {items}=await activityRequest('events') as {items:ManagerEvent[]};
            log.innerHTML=`<div class="card activity-history-toolbar"><label>الموظف أو رقم المستند <input type="search" data-activity-search></label>
                <label>من تاريخ <input type="date" data-activity-date></label><label>الإجراء <select data-activity-operation><option value="">الكل</option>
                ${Object.entries(activityOperations).map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></label></div><div data-activity-results></div>`;
            const search=log.querySelector<HTMLInputElement>('[data-activity-search]')!,date=log.querySelector<HTMLInputElement>('[data-activity-date]')!,
                operation=log.querySelector<HTMLSelectElement>('[data-activity-operation]')!,results=log.querySelector<HTMLElement>('[data-activity-results]')!;
            function render(){
                const rows=items.flatMap(item=>item.changes.filter(event=>
                    (!operation.value||event.operation===operation.value)&&
                    (!date.value||String(event.occurredAt||item.created_at).slice(0,10)>=date.value)&&
                    [event.actorName,event.documentNo,event.recordId].some(value=>String(value||'').toLowerCase().includes(search.value.trim().toLowerCase()))
                ).map(event=>`<tr><td>${esc(formatDateTime(event.occurredAt||item.created_at))}</td><td>${esc(event.actorName||'—')}</td>
                    <td>${esc(activityOperations[String(event.operation)]||event.operation)} ${esc(event.label)}</td>
                    <td>${esc(event.documentNo||event.recordId||'—')}</td><td>${event.source==='offline'?'وارد من جهاز Offline':'محفوظ على الخادم'}</td>
                    <td><details><summary>التفاصيل</summary><div>${esc(event.party||'')}${event.branchId?' · '+esc(event.branchId):''}</div>
                    <div>${esc(event.actorRole||event.deviceName||'')}</div>${event.source==='offline'?'<div>وقت الاستلام '+esc(formatDateTime(item.created_at))+'</div>':''}
                    ${renderActivityDiff(event.previous,event.updated)}${renderActivityDelivery(item)}</details></td></tr>`));
                results.innerHTML=UI.table(['الوقت','الموظف','العملية','المستند','المصدر','التفاصيل'],rows,'لا توجد عمليات ضمن الفلتر',{search:false});
            }
            search.oninput=date.oninput=operation.onchange=render;
            render();
        }catch(error){say(log,error instanceof Error?error.message:'تعذر تحميل السجل')}
    }
    async function showSettings(){
        say(settings,'جارٍ تحميل الإعدادات…');
        try{
            if(APP.offlineEdition){
                const configured=OfflineActivity.registration();
                settings.innerHTML=`<div class="card"><h3>مزامنة نشاط هذا الجهاز</h3>
                    ${configured?`<p>الأحداث المعلقة: ${await OfflineActivity.pending()}</p><button type="button" class="btn primary" data-activity-sync>إرسال المعلق</button>`:
                    '<label>عنوان خادم الشركة <input type="url" data-device-server placeholder="https://"></label> <label>رمز تفعيل الجهاز <input type="password" autocomplete="off" data-device-token></label> <button type="button" class="btn primary" data-activity-configure>ربط الجهاز</button>'}
                    <p role="status" aria-live="polite"></p></div>`;
                bind(settings,'[data-activity-configure]',async()=>{
                    OfflineActivity.configure(settings.querySelector<HTMLInputElement>('[data-device-server]')!.value.trim(),settings.querySelector<HTMLInputElement>('[data-device-token]')!.value.trim());
                    await showSettings();
                });
                bind(settings,'[data-activity-sync]',async()=>{await OfflineActivity.sync();await showSettings()});
                return;
            }
            const state=await activityRequest('alerts');
            const devices=await activityRequest('devices') as {items:Array<{name:string;id:string;last_seen_at?:string;active:boolean}>};
            settings.innerHTML=`<div class="card"><h3>قنوات التنبيه</h3>
                <label>مستوى التنبيهات <select data-alert-level><option value="important">المهم فقط</option><option value="all" ${state.level==='all'?'selected':''}>كل الأنشطة</option></select></label>
                <p><label><input type="checkbox" data-alert-email ${state.email_enabled?'checked':''} ${state.emailVerified?'':'disabled'}> البريد الإلكتروني</label> · ${state.emailVerified?'البريد موثّق':'وثّق بريد حساب المدير لتفعيله'}</p>
                <p><label><input type="checkbox" data-alert-telegram ${state.telegram_enabled?'checked':''} ${state.linked?'':'disabled'}> Telegram</label>
                · ${state.linked?'مرتبط':state.telegramConfigured?'بانتظار الربط':'يتطلب إعداد الخادم'}</p>
                <div class="actions"><button type="button" class="btn primary" data-alert-save>حفظ</button>
                ${state.telegramConfigured?'<button type="button" class="btn soft" data-alert-pair>ربط Telegram</button>':''}
                <button type="button" class="btn soft" data-alert-test="telegram" ${state.telegram_enabled?'':'disabled'}>اختبار Telegram</button>
                <button type="button" class="btn soft" data-alert-test="email" ${state.email_enabled?'':'disabled'}>اختبار البريد</button></div>
                <p role="status" aria-live="polite"></p></div><div class="card mt-16"><h3>أجهزة Offline</h3>
                <label>اسم الجهاز <input data-device-name maxlength="120"></label> <button type="button" class="btn soft" data-device-enroll>إنشاء رمز جهاز</button>
                <div data-device-secret></div>${devices.items.map(device=>`<p>${esc(device.name)} · ${device.last_seen_at?esc(formatDateTime(device.last_seen_at)):'لم تصل أحداث بعد'}
                ${device.active?`<button type="button" class="btn small ghost" data-device-revoke="${esc(device.id)}">إلغاء التفعيل</button>`:' · موقوف'}</p>`).join('')}</div>`;
            const status=settings.querySelector<HTMLElement>('[role="status"]')!;
            bind(settings,'[data-alert-save]',async()=>{
                await activityRequest('alerts','POST',{action:'save',level:settings.querySelector<HTMLSelectElement>('[data-alert-level]')!.value,
                    email:settings.querySelector<HTMLInputElement>('[data-alert-email]')!.checked,telegram:settings.querySelector<HTMLInputElement>('[data-alert-telegram]')!.checked});
                await showSettings();say(settings.querySelector<HTMLElement>('[role="status"]')!,'تم حفظ الإعدادات');
            });
            bind(settings,'[data-alert-pair]',async()=>{
                const result=await activityRequest('alerts','POST',{action:'pair'}),url=new URL(result.url);
                if(url.origin!=='https://t.me')throw new Error('رابط الربط غير صالح');
                status.innerHTML=`<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">افتح البوت واضغط Start</a> ثم أعد فتح تبويب الإعدادات.`;
            });
            bind(settings,'[data-alert-test]',async button=>{
                await activityRequest('alerts','POST',{action:'test',channel:button.dataset.alertTest});
                say(status,'أضيف الإشعار التجريبي إلى قائمة الإرسال');
            });
            bind(settings,'[data-device-enroll]',async()=>{
                const {token}=await activityRequest('devices','POST',{name:settings.querySelector<HTMLInputElement>('[data-device-name]')!.value.trim()});
                say(settings.querySelector<HTMLElement>('[data-device-secret]')!,'انسخ رمز التفعيل الآن: '+token);
            });
            bind(settings,'[data-device-revoke]',async button=>{
                await activityRequest('devices?id='+encodeURIComponent(button.dataset.deviceRevoke||''),'DELETE');await showSettings();
            });
        }catch(error){say(settings,error instanceof Error?error.message:'تعذر تحميل الإعدادات')}
    }
    root.querySelectorAll<HTMLButtonElement>('[data-activity-tab]').forEach(button=>{button.addEventListener('click',()=>{
        const active=button.dataset.activityTab==='settings';
        for(const tab of root.querySelectorAll<HTMLButtonElement>('[data-activity-tab]')){
            tab.classList.toggle('primary',tab===button);tab.classList.toggle('soft',tab!==button);
            tab.setAttribute('aria-pressed',String(tab===button));
        }
        log.hidden=active;settings.hidden=!active;
        if(active)void showSettings();else if(!APP.offlineEdition)void showLog();
    })});
    if(!APP.offlineEdition)await showLog();
}

function renderActivityDiff(previous:unknown,updated:unknown){
    const before=previous as Record<string,unknown>|null,after=updated as Record<string,unknown>|null;
    const labels:Record<string,string>={status:'الحالة',total:'الإجمالي',amount:'المبلغ',billedAmount:'قيمة الفاتورة',currency:'العملة',reason:'السبب',voidReason:'سبب الإلغاء',cancelReason:'سبب الإلغاء',name:'الاسم',type:'النوع',active:'نشط',role:'الدور',viewCosts:'عرض التكاليف',approvalLimit:'حد الاعتماد',allowedBranchIds:'الفروع',permissions:'الصلاحيات'};
    return Object.entries(labels).filter(([key])=>before?.[key]!==after?.[key]).map(([key,label])=>
        `<div><b>${label}</b> ${esc(before?.[key]??'—')} ← ${esc(after?.[key]??'—')}</div>`).join('');
}
function renderActivityDelivery(item:ManagerEvent){
    const delivery=(item as ManagerEvent&{delivery?:Array<{channel:string;status:string}>}).delivery||[];
    const labels:Record<string,string>={pending:'معلق',sending:'قيد الإرسال',sent:'مرسل',failed:'فشل'};
    return delivery.map(entry=>`<div>${entry.channel==='telegram'?'Telegram':'البريد'} · ${esc(labels[entry.status]||'—')}</div>`).join('');
}
