import { restoreState } from './state-rollback';
import { APP, N, PrefixDefaults, S, activityActionLabel, deep, entityLabel, iid, now, sl, toast, today } from '../core/runtime';
import { Seed, SequenceMigration } from '../core/seed';
import { AdvancedAccounting } from '../accounting/advanced';
import { composeStorePresentation } from '../composition/early-presentation';
import { ServerStore } from './server-store';
import { AttachmentStore, Auth, Backup, BranchScope, ERPIntegration, Periods, Transactions } from '../core/late-bindings';
import { __set_DB } from '../core/late-bindings';
import { SaveHooks } from './save-hooks';
import { AccessControl } from '../security/access-control';
import { UiPort } from '../core/ui-port';
const DataStore={async withLock<T>(work:()=>Promise<T>):Promise<T>{const locks=globalThis.navigator?.locks;return locks?await locks.request(APP.dataDb+':write',work):await work()},writeEvents:[] as any[],recordWrite(data:any,status:string,error=''){this.writeEvents.push({revision:data.meta?.storageRevision||0,status,error,at:now()});if(this.writeEvents.length>100)this.writeEvents.shift()},db:null,_cachePending:null,_cacheScheduled:false,async open(){if(this.db)return this.db;try{this.db=await new Promise((res,rej)=>{const r=indexedDB.open(APP.dataDb,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('state'))r.result.createObjectStore('state')};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});return this.db}catch(_){return null}},async localGet(){const db=await this.open();if(!db)return null;return new Promise(res=>{try{const r=db.transaction('state').objectStore('state').get('main');r.onsuccess=()=>res(r.result||null);r.onerror=()=>res(null)}catch(_){res(null)}})},async get(){const remote=await ServerStore.get();if(remote.available){if(remote.data)return remote.data;const shell=deep(Seed),brand=ServerStore.company;if(brand){shell.company={...shell.company,name:brand.name||shell.company.name,logo:brand.logo||''};}shell.meta.setupComplete=!!remote.setupComplete;shell.meta.resetPending=!!remote.resetPending;shell.meta.serverAuthRequired=!!remote.authRequired;return shell}if(ServerStore.remoteRequired?.()){const shell=deep(Seed);shell.meta.setupComplete=true;shell.meta.serverUnavailable=true;shell.meta.serverAuthRequired=true;return shell}return this.localGet()},async localPut(data:ERPData){return this.localPutAtRevision(data,null)},async localPutAtRevision(data:ERPData,expectedRevision:number|null=null){data=deep(data);const db=await this.open();if(!db)return false;return new Promise(res=>{try{const tx=db.transaction('state','readwrite');const store=tx.objectStore('state');let conflict=false;
if(expectedRevision===null)store.put(data,'main');else{const read=store.get('main');read.onsuccess=()=>{const current=Number(read.result?.meta?.storageRevision)||0;if(current!==expectedRevision){conflict=true;tx.abort();}else store.put(data,'main')};}
tx.oncomplete=()=>{this.recordWrite(data,'commit');res(true)};tx.onerror=()=>{this.recordWrite(data,'error',tx.error?.name||'');res(false)};tx.onabort=()=>{this.recordWrite(data,'abort',conflict?'stale-revision':tx.error?.name||'');res(false)}}catch(e){this.recordWrite(data,'error',e?.name||'');res(false)}})},scheduleLocalPut(data:ERPData){this._cachePending=data;if(this._cacheScheduled)return;this._cacheScheduled=true;const run=async()=>{this._cacheScheduled=false;const latest=this._cachePending;this._cachePending=null;if(latest)await this.localPut(latest).catch(()=>false);if(this._cachePending)this.scheduleLocalPut(this._cachePending)};if(typeof requestIdleCallback==='function')requestIdleCallback(()=>run(),{timeout:1200});else setTimeout(()=>run(),250)},async put(data,expectedRevision:number|null=null){const remoteExpected=ServerStore.remoteRequired?.()||ServerStore.available===true;if(remoteExpected){this.scheduleLocalPut(data);const remote=await ServerStore.put(data);return {local:true,remote,serverAvailable:true}}const local=await this.localPutAtRevision(data,expectedRevision);return {local,remote:false,serverAvailable:false}},async clear(){if(ServerStore.available===true||ServerStore.remoteRequired?.())await ServerStore.clear();this._cachePending=null;const db=await this.open();if(db)await new Promise<void>(res=>{try{const tx=db.transaction('state','readwrite');tx.objectStore('state').clear();tx.oncomplete=()=>res();tx.onerror=()=>res()}catch(_){res()}})}};

type RestoreFile={id:string;file:Blob};
type RestoreIntent={state:ERPData;files:RestoreFile[]};
const RestoreJournal={
 async read(){const db=await DataStore.open();if(!db)throw new Error('تعذر فتح مخزن الاستعادة');return new Promise<any>((resolve,reject)=>{let r;try{r=db.transaction('state').objectStore('state').get('restore-intent')}catch(e){if(localStorage.getItem(APP.storage+'_restorePending'))reject(e);else resolve(null);return}r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>{if(localStorage.getItem(APP.storage+'_restorePending'))reject(r.error);else resolve(null)}})},
 async write(intent:RestoreIntent){localStorage.setItem(APP.storage+'_restorePending','1');const db=await DataStore.open();if(!db)throw new Error('تعذر تأمين الاستعادة');await new Promise<void>((resolve,reject)=>{const tx=db.transaction('state','readwrite');tx.objectStore('state').put(intent,'restore-intent');tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>reject(tx.error||new Error('تعذر تأمين الاستعادة'))})},
 async finish(state:ERPData){const db=await DataStore.open();if(!db)throw new Error('تعذر اعتماد الاستعادة');await new Promise<void>((resolve,reject)=>{const tx=db.transaction('state','readwrite'),store=tx.objectStore('state');store.put(state,'main');store.delete('restore-intent');tx.oncomplete=()=>resolve();tx.onerror=tx.onabort=()=>reject(tx.error||new Error('تعذر اعتماد الاستعادة'))});try{localStorage.setItem(APP.storage,JSON.stringify(state));localStorage.removeItem(APP.storage+'_restorePending')}catch(_){}},
 async files(items:RestoreFile[]){for(const item of items)if(!(await AttachmentStore.localPut(item.id,item.file)))throw new Error('تعذر حفظ مرفق النسخة المستعادة')},
 async recover(){const intent=await this.read();if(!intent){try{localStorage.removeItem(APP.storage+'_restorePending')}catch(_){}return;}await this.files(intent.files);await this.finish(intent.state)},
 async commit(state:ERPData,files:RestoreFile[],previous:ERPData,oldFiles:RestoreFile[],expectedRevision:number){
  const current:any=await DataStore.localGet();if((Number(current?.meta?.storageRevision)||0)!==expectedRevision)throw new Error('تغيرت البيانات في نافذة أخرى؛ أعد فتح النظام قبل الاستعادة');
  // Persist all recovery bytes before touching either live store. A crash replays the full candidate.
  await this.write({state,files});
  try{await this.files(files);await this.finish(state)}
  catch(error){try{await this.files(oldFiles);await this.finish(previous)}catch(_){throw new Error('توقفت الاستعادة؛ أعد فتح النظام لاستكمال النسخة المؤمنة تلقائيًا')}throw error}
  // Only unreachable old blobs may be removed after both metadata and new bytes are durable.
  const wanted=new Set(files.map(f=>f.id));for(const f of oldFiles)if(!wanted.has(f.id))await AttachmentStore.localRemove(f.id);
 }
};

type ActivityRegistration={server:string;token:string;since:string};
type DeviceActivity={id:string;date:string;entity:string;action:string;entityId?:string;userName?:string;documentNo?:string;party?:string;branchId?:string;amount?:number;currency?:string;registration:string};
const activityCollections:Record<string,string>={invoice:'invoices',receipt:'receipts',payment:'payments',booking:'bookings',umrahBooking:'umrahBookings',customer:'customers',user:'users'};
const OfflineActivity={
 key:'elhafez_activity_device_v1',
 busy:false,
 registration():ActivityRegistration|null{
  try{return JSON.parse(localStorage.getItem(this.key)||'null')}catch{return null}
 },
 configure(server:string,token:string){
  const url=new URL(server);
  if(url.protocol!=='https:'||url.username||url.password||!/^[-\w]{43}$/.test(token))throw new Error('رابط HTTPS ورمز الجهاز مطلوبان');
  if(this.registration())throw new Error('هذا الجهاز مرتبط بالفعل');
  localStorage.setItem(this.key,JSON.stringify({server:url.origin,token,since:new Date().toISOString()}));
 },
 capture(data:ERPData){
  const config=APP.offlineEdition&&this.registration();
  if(!config)return;
  const previous=((data.activityQueue||[]) as DeviceActivity[]).filter(row=>row.registration===config.since);
  const ack=this.acknowledged(config);
  const byId=new Map<string,DeviceActivity>(previous.map(row=>[row.id,row]));
  const supported=['invoice','receipt','payment','booking','umrahBooking','customer','user'];
  const actions=['create','post','update','update-nonfinancial','cancel','void','reverse','confirm','delete','approve'];
  for(const row of data.auditLog||[]){
   if(String(row.date)<config.since||!supported.includes(row.entity)||!actions.includes(row.action)||byId.has(row.id))continue;
   const collection=activityCollections[row.entity];
   const document=(data[collection] as Record<string,string|number|undefined>[]|undefined)?.find(record=>record.id===row.entityId);
   const party=(document?.partyType==='supplier'?data.suppliers:data.customers)?.find(record=>record.id===(document?.partyId||document?.customerId));
   const number=Number(document?.amount??document?.total);
   byId.set(row.id,{id:row.id,date:row.date,entity:row.entity,action:row.action,entityId:row.entityId,userName:row.userName,
       documentNo:S(document?.no),party:party?.name,branchId:row.branchId,amount:Number.isFinite(number)?number:undefined,
       currency:S(document?.currency),registration:config.since});
  }
  data.activityQueue=[...byId.values()].filter(row=>!ack.has(row.id));
 },
 acknowledged(config:ActivityRegistration){
  try{return new Set<string>(JSON.parse(localStorage.getItem(this.key+':ack:'+config.since)||'[]'))}catch{return new Set<string>()}
 },
 async pending(){
  const config=this.registration();if(!config)return 0;
  const ack=this.acknowledged(config),stored=await DataStore.localGet() as ERPData|null;
  return ((stored?.activityQueue||[]) as DeviceActivity[]).filter(row=>row.registration===config.since&&!ack.has(row.id)).length;
 },
 async sync(){
  if(!APP.offlineEdition||this.busy||navigator.onLine===false)return;
  const config=this.registration();if(!config)return;
  this.busy=true;
  try{
   const stored=await DataStore.localGet() as ERPData|null,ack=this.acknowledged(config);
   const pending=((stored?.activityQueue||[]) as DeviceActivity[]).filter(row=>row.registration===config.since&&!ack.has(row.id)).slice(0,30);
   if(!pending.length)return;
   const response=await fetch(config.server+'/api/activity/device-events',{method:'POST',credentials:'omit',
       headers:{'Content-Type':'application/json',Authorization:'Bearer '+config.token},
       body:JSON.stringify({events:pending}),signal:AbortSignal.timeout(10000)});
   if(!response.ok)return;
   const body=await response.json(),sent=new Set(pending.map(row=>row.id));
   for(const id of body.received||[])if(sent.has(id))ack.add(id);
   localStorage.setItem(this.key+':ack:'+config.since,JSON.stringify([...ack]));
  }catch{/* Keep the durable queue for retry. */}
  finally{this.busy=false}
 }
};
if(typeof window.addEventListener==='function')window.addEventListener('online',():void=>{void OfflineActivity.sync()});
if(APP.offlineEdition&&typeof indexedDB!=='undefined'&&typeof window.setInterval==='function')window.setInterval(():void=>{void OfflineActivity.sync()},30000);

type SaveOptions={silentUi?:boolean;background?:boolean};
type SaveResult={deferred?:boolean;durable?:boolean;indexedDb?:boolean;server?:boolean;serverAvailable?:boolean;cache?:boolean};
type SaveBase=(render?:boolean,options?:SaveOptions)=>Promise<SaveResult>;
type SaveDecorator=(base:SaveBase,render:boolean,options:SaveOptions)=>Promise<SaveResult>;
type ERPData={[K in keyof typeof Seed]:typeof Seed[K] extends readonly unknown[]?any[]:any}&{[extra:string]:any};/* top-level collections are arrays of records (typed so list callbacks are contextually typed); every other root member keeps its previous loose type */
const DB={pendingFileRemovals:new Set<string>(),restoring:false,durableRevision:0,saveRevision:0,pendingSaves:0,saveEvents:[] as any[],saveQueue:Promise.resolve(),rollbackVersion:0,presentation:composeStorePresentation(),data:null as unknown as ERPData,_depth:0,_dirty:false,_renderPending:false,_renderScheduled:false,syncBlocked:false,lastSaveError:'',_auditBaseline:new Map(),_lastRemoteToastAt:0,

 /** Prepare a restore synchronously without publishing the candidate as live state. */
 prepareRestore(candidate: ERPData): ERPData {
  const current=this.data;
  try {this.data=candidate;this.ensure();SequenceMigration.run(this.data);return this.data;}
  finally {this.data=current;}
 },
 /** The persistence owner installs a durably saved state and invalidates derived ledger caches. */
 installRestoredState(state: ERPData): void {this.data=state;this.saveRevision=Number(state.meta?.storageRevision)||0;this.durableRevision=this.saveRevision;this.rollbackVersion++;},
 beginRestore(): void {this.restoring=true;},
 finishRestore(): void {this.restoring=false;},
 async init(){if(!(ServerStore.available===true||ServerStore.remoteRequired?.())){const db=await DataStore.open();if(db)await DataStore.withLock(()=>RestoreJournal.recover())}let d=await DataStore.get(),migrated=false;if(!d&&ServerStore.available!==true){try{d=JSON.parse(localStorage.getItem(APP.storage)||'null')}catch(_){}}if(!d&&APP.legacyStorage&&ServerStore.available!==true){try{const old=JSON.parse(localStorage.getItem(APP.legacyStorage)||'null');if(old&&Array.isArray(old.accounts)&&Array.isArray(old.users)&&old.settings){d=old;migrated=true}}catch(_){}}const prevVersion=d?.meta?.version||'',prevSchema=d?.meta?.schema||'';this.data=d||deep(Seed);this.saveRevision=Number(this.data.meta?.storageRevision)||0;this.durableRevision=this.saveRevision;if(migrated)this.data.meta={...(this.data.meta||{}),schema:APP.schema,version:APP.version,migratedFrom:'Compatible previous local edition',serviceTypesInitialized:true,setupComplete:true};this.ensure();SequenceMigration.run(this.data);this.data.meta.storageEngine=ServerStore.available===true?'خادم مركزي آمن + ذاكرة محلية مساندة':'وضع محلي دون اتصال';if(ServerStore.available===true&&!ServerStore.authenticated)return this.data;const needsUpgradePersist=migrated||prevVersion!==APP.version||prevSchema!==APP.schema;setTimeout(()=>{const task=this.persist();Promise.resolve(task).catch(e=>console.error('[db] deferred boot persistence failed',e))},0);return this.data},
 ensure(){const d=this.data;for(const k of Object.keys(Seed))if(Array.isArray(Seed[k])&&!Array.isArray(d[k]))d[k]=[];d.meta={...Seed.meta,...d.meta,version:APP.version,schema:APP.schema};if(d.meta.serviceTypesInitialized!==true){if(!Array.isArray(d.serviceTypes)||!d.serviceTypes.length)d.serviceTypes=deep(Seed.serviceTypes);d.meta.serviceTypesInitialized=true}d.company={...Seed.company,...d.company};d.settings={...Seed.settings,...d.settings,prefixes:{...PrefixDefaults,...(d.settings?.prefixes||{})},passwordMin:Math.max(8,N(d.settings?.passwordMin||8))};d.settings.fontScale=Math.min(1.2,Math.max(.8667,N(d.settings.fontScale||1)));const legacyFonts={system:'cairo',segoe:'tajawal',arial:'noto'};if(legacyFonts[S(d.settings.fontFamily||'')])d.settings.fontFamily=legacyFonts[S(d.settings.fontFamily)];if(!['default','cairo','tajawal','noto','plex','kufi'].includes(S(d.settings.fontFamily||'default')))d.settings.fontFamily='default';if(!['light','dark','comfort'].includes(d.settings.appearance))d.settings.appearance='light';d.settings.activityRetentionDays=Math.max(7,Math.min(365,N(d.settings.activityRetentionDays||90)));d.settings.activityViewDays=Math.max(1,Math.min(365,N(d.settings.activityViewDays||30)));if(['executive','sand','graphite'].includes(d.settings.appearance))d.settings.appearance='comfort';if(!Array.isArray(d.settings.workspaces))d.settings.workspaces=deep(Seed.settings.workspaces);d.settings.workspaces=d.settings.workspaces.filter(w=>w&&w.id&&w.name&&w.id!=='hr').map(w=>({...w,pages:Array.isArray(w.pages)?w.pages:[],active:w.active!==false,color:w.color||'#52647a',icon:w.icon||'file'}));if(d.meta.v31WorkspaceCleanup!==true){for(const def of Seed.settings.workspaces){let w=d.settings.workspaces.find(x=>x.id===def.id);if(!w){d.settings.workspaces.push(deep(def));continue}Object.assign(w,{name:def.name,description:def.description,pages:deep(def.pages)});if(!w.icon)w.icon=def.icon;if(!w.color||(['#b98221','#176c5a','#176b57','#2f6f68'].includes(S(w.color).toLowerCase())&&w.id==='umrah'))w.color=def.color}d.meta.v31WorkspaceCleanup=true}if(d.meta.v32NavigationTaxonomy!==true){const prev=Object.fromEntries((d.settings.workspaces||[]).map(w=>[w.id,w])),source={umrah:'umrah',sales:'erpcrm',tourism:'tourism',procurement:'erpcrm',finance:'finance',control:'control',admin:'admin'};d.settings.workspaces=deep(Seed.settings.workspaces).map(w=>({...w,active:prev[source[w.id]]?.active!==false}));d.meta.v32NavigationTaxonomy=true}if(d.meta.v324CoreRoutes!==true){for(const id of['umrah']){const def=Seed.settings.workspaces.find(x=>x.id===id),w=d.settings.workspaces.find(x=>x.id===id);if(def&&w){w.name=def.name;w.description=def.description;w.pages=deep(def.pages);w.icon=def.icon;w.color=def.color}}d.meta.v324CoreRoutes=true}if(d.meta.v32469UmrahNavigationFix!==true){const def=Seed.settings.workspaces.find(x=>x.id==='umrah'),w=d.settings.workspaces.find(x=>x.id==='umrah');if(def&&w){w.name=def.name;w.description=def.description;w.pages=deep(def.pages);w.icon=def.icon;w.color=def.color}d.meta.v32469UmrahNavigationFix=true}if(d.meta.v32OwnerServerControl!==true){const def=Seed.settings.workspaces.find(w=>w.id==='admin'),w=d.settings.workspaces.find(w=>w.id==='admin');if(def&&w){w.name=def.name;w.description=def.description;w.pages=deep(def.pages)}d.meta.v32OwnerServerControl=true}if(d.meta.v32430SystemUX!==true){for(const id of['control','admin']){const def=Seed.settings.workspaces.find(x=>x.id===id),w=d.settings.workspaces.find(x=>x.id===id);if(def&&w){w.name=def.name;w.description=def.description;w.pages=deep(def.pages);w.icon=def.icon;w.color=def.color}}d.meta.v32430SystemUX=true}d.integratedModules=d.integratedModules||{};if(d.integratedModules.hr)delete d.integratedModules.hr;d.integrationEvents=Array.isArray(d.integrationEvents)?d.integrationEvents:[];d.meta.v32460HrRemoved=true;const requiredAccounts=[{id:'5110',name:'تكلفة برامج الحج والعمرة',type:'expense',nature:'debit',parentId:'5000'},{id:'4600',name:'فروق جرد نقدية دائنة',type:'revenue',nature:'credit',parentId:'4000'},{id:'5600',name:'فروق جرد نقدية مدينة',type:'expense',nature:'debit',parentId:'5000'}];for(const a of requiredAccounts)if(!d.accounts.some(x=>x.id===a.id))d.accounts.push({...a,posting:true,system:true,active:true});AdvancedAccounting.ensure(d);const financeDef=Seed.settings.workspaces.find(x=>x.id==='finance'),financeWs=d.settings.workspaces.find(x=>x.id==='finance');if(financeDef&&financeWs&&d.meta.advancedAccountingNavV1!==true){financeWs.pages=deep(financeDef.pages);d.meta.advancedAccountingNavV1=true}d.license={...Seed.license,...d.license};d.sequences=d.sequences||{};d.currencies=(d.currencies||[]).map(c=>({...c,decimals:Math.min(6,Math.max(0,N(c.decimals??2)))}));Periods.ensureDate(today());if(d.meta.setupComplete===true&&!d.treasuries.length)Transactions.createTreasury({name:'الخزنة الرئيسية',type:'cash',currency:d.settings.baseCurrency,opening:0,date:today(),silent:true});this.refreshAuditBaseline()},
 recordCacheConflict(snapshot){DataStore.recordWrite(snapshot,'error','stale-revision')},
 persist(){
  if(this.restoring)throw new Error('الاستعادة جارية؛ انتظر اكتمالها');
  const revision=++this.saveRevision;this.data.meta.storageRevision=revision;
  OfflineActivity.capture(this.data);
  const snapshot=deep(this.data);
  this.pendingSaves++;
  const remoteExpected=ServerStore.available===true||!!ServerStore.remoteRequired?.();
  let cacheOk=false,serialized:string|null=null;
  if(remoteExpected){try{localStorage.removeItem(APP.storage)}catch(_){}}
  else{try{serialized=JSON.stringify(snapshot)}catch(_){}}
  const run=()=>DataStore.put(snapshot,this.durableRevision).then(async r=>{
   if(r.local){this.durableRevision=revision;void OfflineActivity.sync();}
   if((remoteExpected?r.remote:r.local)){for(const id of this.pendingFileRemovals){if(!snapshot.attachments.some(a=>a.id===id)){try{await AttachmentStore.remove(id);this.pendingFileRemovals.delete(id)}catch(e){console.error('[attachments] deferred deletion failed',e)}}}}
   // A failed IndexedDB write must never publish the rejected candidate to the boot fallback.
   // If IndexedDB cannot open at all, localStorage remains the supported primary local store.
   if(!remoteExpected&&(r.local||!DataStore.db)&&serialized!==null){
    try{const cacheRevision=Number(JSON.parse(localStorage.getItem(APP.storage)||'null')?.meta?.storageRevision)||0;if(!DataStore.db&&cacheRevision!==this.durableRevision)this.recordCacheConflict(snapshot);else{localStorage.setItem(APP.storage,serialized);cacheOk=true;if(!DataStore.db)this.durableRevision=revision}}catch(_){}
   }
   const result={indexedDb:r.local,server:r.remote,serverAvailable:r.serverAvailable,cache:cacheOk};
   this.saveEvents.push({revision,status:r.local||r.remote||cacheOk?'commit':'error',at:now()});
   if(this.saveEvents.length>100)this.saveEvents.shift();
   return result;
  }).finally(()=>{this.pendingSaves--});
  const task=this.saveQueue.then(()=>DataStore.withLock(run),()=>DataStore.withLock(run));this.saveQueue=task.then(()=>{},()=>{});return task;
 },
 scheduleRender(){if(this._renderScheduled||!this.presentation.canRender())return;this._renderScheduled=true;const run=()=>{this._renderScheduled=false;try{this.presentation.render()}catch(e){console.error('[ui] deferred render failed',e)}};this.presentation.schedule(run)},
 _save(render=true,options={}){if(this._depth>0){this._dirty=true;this._renderPending=this._renderPending||render;return Promise.resolve({deferred:true,indexedDb:true,server:true,serverAvailable:ServerStore.available===true,cache:true})}SaveHooks.runBeforeSave();this.data.meta.updatedAt=now();const task=this.persist().then(r=>{r.durable=!!(r.indexedDb||r.server||(r.cache&&!DataStore.db));if(!r.durable){this.syncBlocked=true;this.lastSaveError=DataStore.writeEvents.slice(-1)[0]?.error==='stale-revision'?'تغيرت البيانات في نافذة أخرى؛ أعد فتح النظام لتحميل أحدث نسخة قبل الحفظ':'تعذر حفظ البيانات';this.presentation.notify(this.lastSaveError,'error')}else if(r.serverAvailable&&!r.server){this.syncBlocked=ServerStore.lastConflict===true;this.lastSaveError=ServerStore.lastError||'تعذر مزامنة قاعدة البيانات المركزية';const t=Date.now();if(this.syncBlocked||t-this._lastRemoteToastAt>30000){this._lastRemoteToastAt=t;UiPort.toast(this.syncBlocked?this.lastSaveError:(ServerStore.lastError&&ServerStore.lastError!=='تعذر الاتصال بالخادم'?`تعذر اعتماد الحفظ على الخادم: ${ServerStore.lastError}`:'تعذر الاتصال بالخادم الآن. سيعيد النظام المحاولة تلقائيًا عند عودة الاتصال.'),'warning')}}else{this.syncBlocked=false;this.lastSaveError=''}if(r.durable){try{SaveHooks.runAfterSave()}catch{}}return r});if(render&&typeof ERPIntegration!=='undefined'&&ERPIntegration.hostMutationDepth>0)render=false;if(render)this.scheduleRender();return task},
 /* Replace the live data with a fresher server copy, re-ensure its structure and clear the sync-blocked state (used by the native shell refresh). */
 adoptRemoteData(data:ERPData){this.data=data;this.ensure();this.clearSyncBlock()},
 clearSyncBlock(){this.syncBlocked=false;this.lastSaveError=''},
 save(render=true,options={}){return this.saveDecorator?this.saveDecorator((nextRender=render,nextOptions=options)=>this._save(nextRender,nextOptions),render,options):this._save(render,options)},
 installSaveDecorator(decorator:SaveDecorator){this.saveDecorator=decorator},
 saveDecorator:null as SaveDecorator|null,
 atomic(label,fn,{save=true,render=true,rollback=true}={}){if(this.restoring)throw new Error('الاستعادة جارية؛ انتظر اكتمالها');if(this.syncBlocked)throw new Error(this.lastSaveError||'توقفت المزامنة مؤقتًا. اسحب الصفحة لأسفل لتحديث أحدث البيانات قبل أي تعديل جديد.');const outer=this._depth===0,snap=outer&&rollback?deep(this.data):null;if(outer){this._dirty=false;this._renderPending=false}this._depth++;try{const result=fn();this._depth--;if(outer){const doSave=save||this._dirty,doRender=render||this._renderPending;this._dirty=false;this._renderPending=false;if(doSave)this.save(doRender,{background:!rollback})}return result}catch(e){this._depth--;if(outer&&snap){this.data=restoreState(this.data,snap);this.rollbackVersion=(this.rollbackVersion||0)+1}if(outer){this._dirty=false;this._renderPending=false}throw e}},
 fastAtomic(label,fn,{save=true,render=true}={}){return this.atomic(label,fn,{save,render,rollback:false})},
 async atomicAsync(label,fn,{save=true,render=true,strict=false,waitForSave=true,rollback=true}={}){if(this.restoring)throw new Error('الاستعادة جارية؛ انتظر اكتمالها');if(this.syncBlocked)throw new Error(this.lastSaveError||'توقفت المزامنة مؤقتًا. اسحب الصفحة لأسفل لتحديث أحدث البيانات قبل أي تعديل جديد.');const outer=this._depth===0,snap=outer&&rollback?deep(this.data):null;if(outer){this._dirty=false;this._renderPending=false}this._depth++;try{const result=await fn();this._depth--;if(outer){const doSave=save||this._dirty,doRender=render||this._renderPending;this._dirty=false;this._renderPending=false;if(doSave){const task=this.save(doRender,{background:!(waitForSave||strict)});if(waitForSave||strict){const r=await task;if(r&&r.durable===false)throw new Error(this.lastSaveError||'\u062a\u0639\u0630\u0631 \u062d\u0641\u0638 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a');if(strict&&r.serverAvailable&&!r.server)throw new Error(this.lastSaveError||'تعذر اعتماد التعديل على الخادم')}else Promise.resolve(task).catch(e=>console.error('[db] background save failed',e))}}return result}catch(e){this._depth=Math.max(0,this._depth-1);if(outer&&snap){this.data=restoreState(this.data,snap);this.rollbackVersion=(this.rollbackVersion||0)+1}if(outer){this._dirty=false;this._renderPending=false;if(this.presentation.canRender())this.presentation.render()}throw e}},
 auditCollection(entity){return({user:'users',branch:'branches',customer:'customers',supplier:'suppliers',agent:'agents',lead:'leads',quotation:'quotations',purchaseOrder:'purchaseOrders',program:'programs',booking:'bookings',traveler:'travelers',service:'services',invoice:'invoices',receipt:'receipts',payment:'payments',expense:'expenses',journal:'journals',treasury:'treasuries',currency:'currencies',transfer:'transfers',commission:'commissions',costcenter:'costCenters',approval:'approvals',partyGroup:'partyGroups',partyNetting:'partyNettings',attachment:'attachments',umrahProgram:'umrahPrograms',umrahBooking:'umrahBookings',programSegment:'umrahProgramSegments',supplierCommitment:'umrahSupplierCommitments',umrahSupplier:'umrahSupplierCommitments',umrahTraveler:'umrahTravelers'})[entity]||''},
 auditSnapshot(entity,id){const col=this.auditCollection(entity),r=col&&this.data?.[col]?.find?.(x=>x.id===id);if(!r)return null;const keys=['no','name','title','description','status','date','dueDate','amount','total','currency','partyId','customerId','supplierId','programId','persons','discount','departureDate','returnDate','capacity','phone','email','active'];const o={};for(const k of keys)if(r[k]!==undefined&&typeof r[k]!=='object')o[k]=r[k];return o},
 refreshAuditBaseline(){this._auditBaseline=new Map();if(!this.data)return;const entities=['user','branch','customer','supplier','agent','lead','quotation','purchaseOrder','program','booking','traveler','service','invoice','receipt','payment','expense','journal','treasury','currency','transfer','commission','costcenter','approval','partyGroup','partyNetting','attachment','umrahProgram','umrahBooking','programSegment','supplierCommitment','umrahTraveler'];for(const e of entities){const col=this.auditCollection(e);for(const r of this.data[col]||[]){const snap=this.auditSnapshot(e,r.id);if(snap)this._auditBaseline.set(`${e}:${r.id}`,snap)}}},
 auditChanges(before,after){const labels={no:'الرقم',name:'الاسم',title:'العنوان',description:'البيان',status:'الحالة',date:'التاريخ',dueDate:'الاستحقاق',amount:'المبلغ',total:'الإجمالي',currency:'العملة',partyId:'الطرف',customerId:'العميل',supplierId:'المورد',programId:'البرنامج',persons:'الأفراد',discount:'الخصم',departureDate:'السفر',returnDate:'العودة',capacity:'السعة',phone:'الهاتف',email:'البريد',active:'نشط'};const out=[];for(const k of new Set([...Object.keys(before||{}),...Object.keys(after||{})]))if(S(before?.[k])!==S(after?.[k]))out.push({field:k,label:labels[k]||k,before:before?.[k]??'',after:after?.[k]??''});return out.slice(0,12)},
 log(action,entity,id,details=''){const key=`${entity}:${id}`,before=this._auditBaseline.get(key)||null,after=this.auditSnapshot(entity,id),changes=this.auditChanges(before,after),changeText=changes.length?changes.map(c=>`${c.label}: ${c.before===''?'—':sl(c.before)} → ${c.after===''?'—':sl(c.after)}`).join(' • '):'',raw=typeof details==='string'?details:S((details as any)?.note||''),summary=[raw,changeText].filter(Boolean).join(' • ')||`${activityActionLabel(action)} ${entityLabel(entity)}`;this.data.auditLog.unshift({id:iid(),date:now(),userId:(typeof Auth!=='undefined'&&AccessControl.currentUser()?.id)||'',userName:(typeof Auth!=='undefined'&&AccessControl.currentUser()?.name)||'',branchId:(typeof BranchScope!=='undefined'&&BranchScope?.currentId?.())||'',action,entity,entityId:id,details:raw,summary,changes});if(after)this._auditBaseline.set(key,after);else this._auditBaseline.delete(key);if(this.data.auditLog.length>2000)this.data.auditLog.length=2000},
 async factoryReset(){try{localStorage.removeItem(APP.storage);localStorage.removeItem('erp_public_brand_v1:'+ServerStore.tenant());localStorage.removeItem(Backup?.key?.()||'');sessionStorage.removeItem(APP.session)}catch(_){}await DataStore.clear();if(typeof AttachmentStore!=='undefined')await AttachmentStore.clear();location.reload()},
 reset(){return this.factoryReset()},
 export(mode='download'){return Backup.export(mode)},
 import(file){return Backup.import(file)}
};
__set_DB(DB);

const DBEnsureAccountingLifecycleBase=DB.ensure.bind(DB);
DB.ensure=function(){const legacyAppearance=this.data?.settings?.appearance,result=DBEnsureAccountingLifecycleBase();if(this.data.meta.v32473AccountingSourceRepair!==true){for(const inv of this.data.invoices||[]){if(!['void','cancelled'].includes(inv.status)||!inv.sourceId)continue;if(inv.sourceType==='purchaseOrder'){const po=(this.data.purchaseOrders||[]).find(x=>x.id===inv.sourceId);if(po&&po.invoiceId===inv.id){po.lastVoidedInvoiceId=inv.id;po.lastVoidedInvoiceNo=inv.no;po.invoiceHistory=[...new Set([...(po.invoiceHistory||[]),inv.id])];po.invoiceId='';po.status=['approved','received'].includes(po.preConversionStatus)?po.preConversionStatus:'received';const c=(this.data.umrahSupplierCommitments||[]).find(x=>x.hostPOId===po.id||x.key===po.sourceId||x.id===po.sourceId);if(c&&c.hostInvoiceId===inv.id){c.status='committed';c.lastVoidedInvoiceId=inv.id;c.lastVoidedInvoiceNo=inv.no;c.hostInvoiceId='';c.hostInvoiceNo='';delete c.invoicedAt}}}else if(inv.sourceType==='quotation'){const q=(this.data.quotations||[]).find(x=>x.id===inv.sourceId);if(q&&q.invoiceId===inv.id){q.lastVoidedInvoiceId=inv.id;q.lastVoidedInvoiceNo=inv.no;q.invoiceHistory=[...new Set([...(q.invoiceHistory||[]),inv.id])];q.invoiceId='';q.status='accepted'}}}this.data.meta.v32473AccountingSourceRepair=true}if(this.data.meta.v32475SafeCleanup!==true){if(['executive','sand','graphite'].includes(legacyAppearance))this.data.settings.appearance='comfort';for(const key of['autoPostExpenses','allowMasterDelete','flexibleNonFinancial'])delete this.data.settings[key];const oldRoutes=new Set(['umrah-suite','umrah-contracts-link','umrah-management-link','hr-suite']);for(const w of this.data.settings.workspaces||[])w.pages=(w.pages||[]).filter(p=>!oldRoutes.has(p));this.data.meta.v32475SafeCleanup=true}if(this.data.meta.v3256CancelIntegrity!==true){const commitments=this.data.umrahSupplierCommitments||[],programs=new Map<string,any>((this.data.umrahPrograms||[]).map(p=>[String(p.id||''),p])),invoices=this.data.invoices||[],removeIds=new Set<string>();for(const po of this.data.purchaseOrders||[]){if(po?.sourceType!=='umrah-procurement'||po?.status!=='draft')continue;const poId=String(po.id||''),linked=commitments.filter(c=>String(c.hostPOId||'')===poId||String(c.key||'')===String(po.sourceId||'')),activeLinked=linked.some(c=>c.active!==false&&String(c.status||'')!=='cancelled'),executed=(po.lines||[]).some(l=>N(l.receivedQty)>0||N(l.invoicedQty)>0),hasInvoice=invoices.some(i=>i.active!==false&&!['void','cancelled','reversed'].includes(String(i.status||''))&&String(i.sourceType||'')==='purchaseOrder'&&String(i.sourceId||'')===poId),programCancelled=String(programs.get(String(po.programId||''))?.status||'')==='cancelled';if(!activeLinked&&!executed&&!hasInvoice&&(linked.length||programCancelled)){for(const c of linked){if(c.active===false||String(c.status||'')==='cancelled'){c.cancelledHostPOId=c.cancelledHostPOId||c.hostPOId||poId;c.cancelledHostPONo=c.cancelledHostPONo||c.hostPONo||po.no||'';c.hostPOId='';c.hostPONo=''}}removeIds.add(poId)}}if(removeIds.size)this.data.purchaseOrders=(this.data.purchaseOrders||[]).filter(po=>!removeIds.has(String(po.id||'')));this.data.meta.v3256CancelIntegrity=true;this.data.meta.v3256RemovedStaleDraftPOs=removeIds.size}return result};
/* Offline-edition factory reset entry point: lets presentation trigger the reset without touching the DB global. */
const factoryResetOfflineEdition=()=>DB.factoryReset();
const installSaveDecorator=(decorator:SaveDecorator)=>DB.installSaveDecorator(decorator);
const saveWithoutDecorator=DB._save.bind(DB);
export { DB, DBEnsureAccountingLifecycleBase, DataStore, RestoreJournal, factoryResetOfflineEdition, installSaveDecorator, saveWithoutDecorator };
export type { ERPData };

if(typeof window!=='undefined')window.addEventListener('beforeunload',e=>{if(DB.pendingSaves>0||DB.lastSaveError){e.preventDefault();e.returnValue=''}});

export { OfflineActivity };
