import { EPS, N, S, deep, esc, icon, live, toast } from '../core/runtime';
import { Store } from './store-view';
import { Commercial } from '../commercial/product';
import { Accounting } from '../accounting/engine';
import { Invoices } from '../accounting/invoices';
import { Seed } from '../core/seed';
import { DailyWorkspaceLayout, Nav, SuiteWorkspaceNav, HiddenCorePages } from './navigation';
import { WorkCenter } from '../core/late-bindings';
import { UI } from '../core/late-bindings';
import { UiBaseMethods } from '../core/late-bindings';
import { UIDocument } from './ui-fonts';
import { AccessControl } from '../security/access-control';
const UI_WorkspaceNav = {
    workspaces(){
        const configured = Store.get('settings').workspaces || [];
        const definitions = Seed.settings.workspaces;
        const known = new Set(definitions.flatMap(w => w.pages));
        return DailyWorkspaceLayout.flatMap(section => {
            const primary = definitions.find(w => w.id === section.id);
            const pages = section.sources.flatMap(source => {
                const def = definitions.find(w => w.id === source);
                const saved = configured.find(w => w.id === source);
                if (saved?.active === false) return [];
                return [...def.pages, ...(saved?.pages || []).filter(p => !known.has(p))];
            });
            if (section.id === 'finance' && configured.find(w => w.id === 'finance')?.active !== false) {
                pages.push('cheques','assets','loans','budgets');
            }
            const workspace = {...primary, ...section, pages:[...new Set(pages)].filter(p => !HiddenCorePages.has(p))};
            return this.workspaceModules(workspace).length ? [workspace] : [];
        });
    },
    activeWorkspace(){return this.workspaces().find(w=>w.id===this.workspaceId)||null},
    workspaceForPage(page){
        const workspaces = this.workspaces();
        return workspaces.find(w => w.pages.includes(page))
            || workspaces.find(w => w.sources.some(id => Seed.settings.workspaces.find(def => def.id === id)?.pages.includes(page)))
            || null;
    },
    workspaceModules(ws=this.activeWorkspace()){
        if (!ws) return [];
        const standard = Nav.flatMap(group => group[1]);
        const metadata = [...(SuiteWorkspaceNav[ws.id] || []), ...standard];
        const pages = new Set(ws.pages);
        const modules = [];
        for (const item of metadata) {
            const [page] = item;
            if (!pages.has(page) || page === 'vendorowner' || !AccessControl.can(page)) continue;
            pages.delete(page);
            if (['umrah-contracts','umrah-procurement','purchaseorders'].includes(page)) {
                modules.push([...item.slice(0,4),'المشتريات والتعاقدات']);
            } else if (['assets','loans','budgets','accruals'].includes(page)) {
                modules.push([...item.slice(0,4),'المحاسبة المتقدمة']);
            } else if (page === 'suppliers') {
                modules.push([...item.slice(0,4),'الفواتير والمدفوعات']);
            } else {
                modules.push(item);
            }
        }
        return modules;
    },
    captureNavLocation(){return{type:'page',page:this.current||'dashboard',workspaceId:this.workspaceId||'',focusId:this.focusId||''}},
    navKey(loc){return loc?`page:${loc.workspaceId||''}:${loc.page||''}:${loc.focusId||''}`:''},
    restoreNavHistory(history:unknown){this.navHistory=Array.isArray(history)?history.slice(-30):[]},
    pushNavLocation(loc=this.captureNavLocation()){if(this._navRestoring||!loc)return;const last=this.navHistory[this.navHistory.length-1];if(last&&this.navKey(last)===this.navKey(loc))return;this.navHistory.push(deep(loc));if(this.navHistory.length>60)this.navHistory.shift();this.updateNavButtons()},
    restoreNavLocation(loc){if(!loc)return false;this._navRestoring=true;try{this.workspaceId=loc.workspaceId||'';if(loc.page==='dashboard'&&this.workspaceId){this.openWorkspace(this.workspaceId,{skipHistory:true});return true}this.openPage(loc.page||'dashboard',loc.focusId||'',{skipHistory:true,keepWorkspace:true,forceNav:true});return true}finally{this._navRestoring=false;this.updateNavButtons()}},
    navModuleActive(p){return this.current===p},
    openModule(p){return this.openPage(p)},
    openWorkspaceModule(p,e){e?.preventDefault?.();e?.stopPropagation?.();if(typeof p!=='string'||!p)return toast('مسار الوحدة غير صالح','error');const allowed=this.workspaceModules().some(x=>x[0]===p);if(!allowed)return toast('الوحدة المطلوبة غير متاحة','error');this.setSidebarOpen(false);return this.openPage(p)},
    openWorkspace(id,opts: any={}){
        const sectionId = DailyWorkspaceLayout.find(section => section.sources.includes(id))?.id || id;
        const workspace = this.workspaces().find(w => w.id === sectionId);
        if (!workspace) return toast('القسم غير موجود أو موقوف','error');
        const modules = this.workspaceModules(workspace);
        const preferred = {sales:'customers',umrah:'umrah-programs',finance:'invoices',admin:'settings'}[sectionId];
        const landing = modules.find(([page]) => page === preferred) || modules[0];
        return this.openPage(landing[0], '', opts);
    },
    backHome(opts: any={}){if(!opts.skipHistory&&!this._navRestoring&&!(this.current==='dashboard'&&!this.workspaceId))this.pushNavLocation();this.workspaceId='';this.current='dashboard';this.focusId='';this.openPage('dashboard','',{skipHistory:true,keepWorkspace:true,forceNav:true});this.updateNavButtons()},
    filterReportCards(input){const q=S(input.value).trim().toLowerCase();UIDocument.querySelectorAll('#reportGrid .report-card').forEach(c=>c.style.display=!q||S(c.dataset.search).includes(q)?'':'none')},
    pageMeta(p=this.current){if(p==='customer-more')return[p,'customers','المزيد','ملف العميل الكامل والإجراءات'];return Nav.flatMap(x=>x[1]).find(x=>x[0]===p)||Object.values(SuiteWorkspaceNav).flat().find(x=>x[0]===p)||[p,'file',p,'']},
    pageHeader(title,description='',actions=''){
        const ws=this.activeWorkspace();return `<header class="page-hero"><div class="page-head"><div class="breadcrumb">${esc(ws?.name||'مساحة عملي')}</div><h2>${esc(title)}</h2>${description?`<p class="page-description">${esc(description)}</p>`:''}</div><div class="page-actions">${actions}</div></header>`;
    },
    shortcutKey(){return `elhafez-shortcuts:${AccessControl.currentUser()?.id||'guest'}`},
    shortcutAllowed(p){return !!p&&p!=='dashboard'&&!HiddenCorePages.has(p)&&AccessControl.can(p)&&!!this.workspaceForPage(p)},
    shortcuts(){let a=[];try{a=JSON.parse(localStorage.getItem(this.shortcutKey())||'[]')}catch(_){a=[]}const seen=new Set();return(Array.isArray(a)?a:[]).filter(p=>typeof p==='string'&&this.shortcutAllowed(p)&&!seen.has(p)&&(seen.add(p),true)).slice(0,12)},
    saveShortcuts(a){localStorage.setItem(this.shortcutKey(),JSON.stringify(a.slice(0,12)))},
    isShortcut(p=this.current){return this.shortcuts().includes(p)},
    toggleShortcut(p=this.current){if(!this.shortcutAllowed(p))return toast('هذه الصفحة لا تحتاج اختصارًا','warning');const a=this.shortcuts(),i=a.indexOf(p);if(i>=0)a.splice(i,1);else a.push(p);this.saveShortcuts(a);this.renderNav();this.updateShortcutButton();toast(i>=0?'تمت إزالة الصفحة من اختصاراتي':'تمت إضافة الصفحة إلى اختصاراتي')},
    shortcutNav(){const a=this.shortcuts();if(!a.length)return'';const active=a.includes(this.current);return `<div class="nav-group shortcut-nav-group workspace-accordion"><details class="umrah-nav-group shortcut-nav-details" data-sidebar-accordion="1" ${active?'open':''} ontoggle="UI.workspaceAccordionToggle(this)"><summary class="umrah-nav-group-title"><span>★ اختصاراتي</span><i class="workspace-nav-chevron" aria-hidden="true"></i></summary><div class="umrah-nav-group-body">${a.map(p=>{const m=this.pageMeta(p);return `<button type="button" class="nav-btn ${this.current===p?'active':''}" data-ui-page="${p}"><span class="nav-ico">${icon(m[1]||'file')}</span><span class="nav-copy"><b>${esc(m[2]||p)}</b></span></button>`}).join('')}</div></details></div>`},
    updateShortcutButton(){const b=UIDocument.getElementById('shortcutToggleBtn');if(!b)return;const allowed=this.shortcutAllowed(this.current);b.classList.toggle('hidden',!allowed);if(!allowed)return;const on=this.isShortcut(this.current);b.textContent=on?'★':'☆';b.title=on?'إزالة الصفحة من اختصاراتي':'إضافة الصفحة إلى اختصاراتي';b.setAttribute('aria-label',b.title)},
    workspaceNavItems(mods){
        const groups:Array<{name:string,items:any[]}>=[];
        for(const item of mods.filter(m=>m[0]!=='umrah-dashboard')){const name=item[4]||'العمل اليومي';let group=groups.find(g=>g.name===name);if(!group){group={name,items:[]};groups.push(group)}group.items.push(item)}
        return `<nav class="section-navigation" aria-label="وظائف القسم">${groups.map(g=>g.items.length===1?`<button type="button" class="section-tab ${this.navModuleActive(g.items[0][0])?'active':''}" data-workspace-page="${g.items[0][0]}">${esc(g.items[0][2])}</button>`:`<details class="section-nav-group ${g.items.some(i=>this.navModuleActive(i[0]))?'active':''}"><summary>${esc(g.name)}</summary><div class="section-nav-menu">${g.items.map(i=>`<button type="button" class="nav-btn ${this.navModuleActive(i[0])?'active':''}" data-workspace-page="${i[0]}">${esc(i[2])}</button>`).join('')}</div></details>`).join('')}</nav>`;
    },
    sectionNavigation(){const ws=this.activeWorkspace();return ws?this.workspaceNavItems(this.workspaceModules(ws)):''},
    workspaceAccordionToggle(el){if(!el?.open)return;const group=el.parentElement?.closest?.('.workspace-accordion');if(!group)return;for(const other of group.children)if(other!==el&&other instanceof HTMLDetailsElement&&other.open)other.open=false},
    renderNav(){
        const ws=this.activeWorkspace(),home=`<button type="button" class="nav-btn ${!ws?'active':''}" data-main-home="1" data-ui-back-home="1"><span class="nav-ico">${icon('dashboard')}</span><span class="nav-copy"><b>الرئيسية</b></span></button>`;
        const sections=this.workspaces().map(w=>`<button type="button" class="nav-btn ${ws?.id===w.id?'active':''}" data-workspace-home="${esc(w.id)}" data-ui-workspace="${esc(w.id)}"><span class="nav-ico">${icon(w.icon||'file')}</span><span class="nav-copy"><b>${esc(w.name)}</b></span></button>`).join('');
        UIDocument.getElementById('nav').innerHTML=`<nav class="main-section-nav" aria-label="الأقسام الرئيسية">${home}${sections}</nav><div class="mobile-side-tools"><button class="btn small ghost" data-ui-mobile-search="1">بحث</button><button class="btn small danger" data-auth-logout="1">خروج</button></div>`;
    },
    refreshNavActive(){this.renderNav()},
    navBadge(p){if(p==='workcenter'&&typeof WorkCenter!=='undefined')return WorkCenter.items().length||'';if(p==='audit')return Accounting.audit().filter(x=>x.level==='critical').length||'';if(p==='invoices'){const inv=Store.get('invoices')||[],metrics=Invoices.listMetrics(inv);return inv.filter(x=>live(x)&&x.status!=='draft'&&N(metrics.get(x.id)?.remaining)>EPS).length||'';}if(p==='agents')return Store.get('commissions').filter(x=>x.status==='pending').length||'';if(p==='approvals')return Store.get('approvals').filter(x=>x.status==='pending').length||'';return''},
    setSidebarOpen(open){const sidebar=UIDocument.getElementById('sidebar'),backdrop=UIDocument.getElementById('mainSidebarBackdrop'),mobile=innerWidth<=780,on=mobile&&!!open;sidebar?.classList.toggle('open',on);backdrop?.classList.toggle('show',on);UIDocument.body.classList.toggle('main-sidebar-open',on);return on},
    closeMobileSidebar(){if(innerWidth<=780)this.setSidebarOpen(false);return true},
    toggleMenu(){const sidebar=UIDocument.getElementById('sidebar');if(innerWidth<=780){this.setSidebarOpen(!sidebar?.classList.contains('open'));return true}UIDocument.body.classList.toggle('sidebar-temp-hidden');if(UIDocument.body.classList.contains('sidebar-hidden'))UIDocument.body.classList.remove('sidebar-hidden');return true},
    openPage: function(page,id='',opts: any={}){if(this.current==='settings'&&page!=='settings'&&this.settingsDirty&&!confirm('توجد تعديلات غير محفوظة في الإعدادات. هل تريد مغادرة الصفحة؟'))return false;if(page!=='settings')this.settingsDirty=false;return UiBaseMethods.openPageCommercial(page,id,opts)},
    renderCurrent: function(){UiBaseMethods.renderCurrentCommercial();if(this.current==='settings')this.initSettingsTabs()},
    updateTopbar(){const n=Commercial.notifications(),b=UIDocument.getElementById('notificationBadge');if(b){b.textContent=n.length>99?'99+':n.length;b.classList.toggle('hidden',!n.length)}this.updateNavButtons();this.updateShortcutButton()},
    updateNavButtons(){const backs=[...UIDocument.querySelectorAll('[data-global-nav="back"]')],ups=[...UIDocument.querySelectorAll('[data-global-nav="up"]')];for(const back of backs)back.disabled=!this.navHistory.length;const canUp=this.current!=='dashboard'||!!this.workspaceId;for(const up of ups)up.disabled=!canUp},
    goBack(){const loc=this.navHistory.pop();if(!loc){this.updateNavButtons();return toast('لا يوجد مكان سابق للرجوع إليه','warning')}return this.restoreNavLocation(loc)},
    goUp(){
        if (this.current !== 'dashboard' || this.workspaceId) return this.backHome();
        return toast('أنت بالفعل في أعلى مستوى','warning');
    }
};
export { UI_WorkspaceNav };
