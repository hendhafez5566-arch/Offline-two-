import { APP, FileNames, N, S, byId, deep, esc, formatDateTime, iid, now, toast, today } from '../core/runtime';
import { Numbering } from '../core/numbering';
import { ServerStore } from '../persistence/server-store';
import { DB, DataStore, RestoreJournal } from '../persistence/browser-store';
import { SaveHooks } from '../persistence/save-hooks';
import { Currency } from '../accounting/currency-periods';
import { Auth, Party360 } from '../core/late-bindings';
import { __set_AttachmentStore, __set_Attachments, __set_Backup } from '../core/late-bindings';
import { AccessControl } from '../security/access-control';
const AttachmentStore={db:null,legacyDb:null,
 async open(name=APP.filesDb){if(name===APP.filesDb&&this.db)return this.db;if(name===APP.legacyFilesDb&&this.legacyDb)return this.legacyDb;const db=await new Promise((res,rej)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('files'))r.result.createObjectStore('files')};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});if(name===APP.filesDb)this.db=db;else if(name===APP.legacyFilesDb)this.legacyDb=db;return db},
 async localPut(id:string,file:Blob){try{const db=await this.open();return await new Promise((res,rej)=>{const tx=db.transaction('files','readwrite');tx.objectStore('files').put(file,id);tx.oncomplete=()=>res(true);tx.onerror=tx.onabort=()=>rej(tx.error||new Error('تم إلغاء حفظ المرفق'))})}catch(_){return false}},
 async put(id,file){const local=await this.localPut(id,file);if(ServerStore.available===true&&ServerStore.authenticated){const r=await fetch(`/api/files/${encodeURIComponent(id)}`,{method:'PUT',headers:ServerStore.headers({'Content-Type':file.type||'application/octet-stream','X-File-Name':encodeURIComponent(file.name||'file')}),credentials:'include',body:file});if(!r.ok){if(local)await this.localRemove(id);throw new Error('تعذر رفع المرفق إلى الخادم')}}else if(!local)throw new Error('تعذر حفظ ملف المرفق');return true},
 async _get(name,id){try{const db=await this.open(name);return await new Promise((res,rej)=>{const r=db.transaction('files').objectStore('files').get(id);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}catch(_){return null}},
 async get(id:string){if(ServerStore.available===true&&ServerStore.authenticated){try{const r=await fetch(`/api/files/${encodeURIComponent(id)}`,{headers:ServerStore.headers(),credentials:'include',cache:'no-store'});if(r.ok){const b=await r.blob();await this.localPut(id,b);return b}}catch(_){}}let f=await this._get(APP.filesDb,id);if(!f&&APP.legacyFilesDb){try{f=await this._get(APP.legacyFilesDb,id);if(f)await this.put(id,f)}catch(_){}}return f},
 async localRemove(id:string){try{const db=await this.open();return await new Promise((res,rej)=>{const tx=db.transaction('files','readwrite');tx.objectStore('files').delete(id);tx.oncomplete=()=>res(true);tx.onerror=tx.onabort=()=>rej(tx.error||new Error('تم إلغاء حفظ المرفق'))})}catch(_){return false}},
 async remove(id){if(ServerStore.available===true&&ServerStore.authenticated){const r=await fetch(`/api/files/${encodeURIComponent(id)}`,{method:'DELETE',headers:ServerStore.headers(),credentials:'include'});if(!r.ok&&r.status!==404)throw new Error('تعذر حذف المرفق من الخادم')}await this.localRemove(id)},
 async clear(){const db=await this.open();if(!db)throw new Error('تعذر فتح تخزين المرفقات');return new Promise<void>((res,rej)=>{const tx=db.transaction('files','readwrite');tx.objectStore('files').clear();tx.oncomplete=()=>res();tx.onerror=tx.onabort=()=>rej(tx.error||new Error('تم إلغاء حفظ المرفق'));tx.onabort=()=>rej(tx.error||new Error('تم إلغاء حذف المرفقات'))})}
};
__set_AttachmentStore(AttachmentStore);
const Attachments={
 _countSource:null,_countIndex:null,
 _counts(){const src=DB.data.attachments||[];if(this._countSource===src&&this._countIndex)return this._countIndex;const m=new Map();for(const x of src){const k=`${x.entityType}|${x.entityId}`;m.set(k,(m.get(k)||0)+1)}this._countSource=src;this._countIndex=m;return m},
 count(type,id){return this._counts().get(`${type}|${id}`)||0},
 invalidateCounts(){this._countSource=null;this._countIndex=null},
 async add(o,file){AccessControl.require('documents','add');if(!file)throw new Error('اختر ملفًا');if(file.size>20*1024*1024)throw new Error('الحد الأقصى للمرفق 20MB');const same=DB.data.attachments.filter(x=>x.entityType===o.entityType&&x.entityId===o.entityId&&S(x.name||x.fileName).toLowerCase()===S(o.name||file.name).toLowerCase()),version=(same.reduce((m,x)=>Math.max(m,N(x.version)||1),0)||0)+1,a={id:iid(),no:Numbering.next('attachment'),entityType:o.entityType,entityId:o.entityId,name:o.name||file.name,fileName:file.name,mime:file.type,size:file.size,sha256:await Backup.blobHash(file),version,expiryDate:o.expiryDate||'',createdAt:now(),createdBy:AccessControl.currentUser()?.id||''};if(!(await AttachmentStore.put(a.id,file)))throw new Error('تعذر حفظ المرفق');DB.data.attachments.unshift(a);this.invalidateCounts();DB.log('attach',o.entityType,o.entityId,`${a.fileName} v${version}`);setTimeout(()=>{try{if(typeof Party360!=='undefined')Party360.refreshFilesIfVisible(o.entityType,o.entityId)}catch(_){}},40);return a},
 async recoverContent(id,file){
  AccessControl.require('documents','edit');const a=byId(DB.data.attachments,id);if(!a)throw new Error('المرفق غير موجود');
  if(await AttachmentStore.get(id))throw new Error('محتوى المرفق موجود؛ لا يمكن استبداله من إجراء الاستعادة');
  if(!file||file.size>20*1024*1024)throw new Error('اختر الملف الأصلي بحد أقصى 20MB');
  if(file.name!==a.fileName||(a.size!==undefined&&file.size!==N(a.size)))throw new Error('اسم الملف وحجمه لا يطابقان المرفق الأصلي');
  const hash=await Backup.blobHash(file);if(a.sha256&&a.sha256!==hash)throw new Error('محتوى الملف لا يطابق البصمة الأصلية');
  if(!(await AttachmentStore.put(id,file)))throw new Error('تعذر حفظ محتوى المرفق');
  a.sha256=hash;a.contentRecoveredAt=now();a.contentRecoveredBy=AccessControl.currentUser()?.id||'';DB.log('attachmentRecovery','attachment',id,'استعادة المحتوى من الملف الأصلي دون تغيير المعرف أو التاريخ');return a;
 },
 list(type,id){return DB.data.attachments.filter(x=>x.entityType===type&&x.entityId===id)},
 async file(id){const a=byId(DB.data.attachments,id);if(!a)throw new Error('المرفق غير موجود');const file=await AttachmentStore.get(id);if(!file)throw new Error('ملف المرفق غير موجود في التخزين المحلي');return{a,file}},
 async preview(id){AccessControl.require('documents','view');const{a,file}=await this.file(id),u=URL.createObjectURL(file);if(/^image\//.test(a.mime)||a.mime==='application/pdf'){const e=document.createElement('a');e.href=u;e.target='_blank';e.rel='noopener';e.click();setTimeout(()=>URL.revokeObjectURL(u),60000)}else{URL.revokeObjectURL(u);await this.download(id)}},
 async download(id){AccessControl.require('documents','view');const{a,file}=await this.file(id),u=URL.createObjectURL(file),e=document.createElement('a');e.href=u;e.download=a.fileName;e.click();setTimeout(()=>URL.revokeObjectURL(u),1000)},
 async remove(id){AccessControl.require('documents','delete');const a=byId(DB.data.attachments,id);if(!a)return;DB.pendingFileRemovals.add(id);DB.data.attachments=DB.data.attachments.filter(x=>x.id!==id);this.invalidateCounts();DB.log('delete','attachment',id,a.fileName);setTimeout(()=>{try{if(typeof Party360!=='undefined')Party360.refreshFilesIfVisible(a.entityType,a.entityId)}catch(_){}},40)}
};
__set_Attachments(Attachments);
const Backup={
 async blobToBase64(blob){const buf=new Uint8Array(await blob.arrayBuffer());let bin='';const step=0x8000;for(let i=0;i<buf.length;i+=step)bin+=String.fromCharCode(...buf.subarray(i,i+step));return btoa(bin)},
 base64ToBlob(b64,mime='application/octet-stream'){const bin=atob(b64),buf=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)buf[i]=bin.charCodeAt(i);return new Blob([buf],{type:mime})},
 async checksum(text){if(globalThis.crypto?.subtle){const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return[...new Uint8Array(buf)].map(x=>x.toString(16).padStart(2,'0')).join('')}return btoa(unescape(encodeURIComponent(text))).slice(0,64)},
 async blobHash(blob){const buf=await blob.arrayBuffer();if(globalThis.crypto?.subtle){const d=await crypto.subtle.digest('SHA-256',buf);return[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('')}return this.checksum(await this.blobToBase64(blob))},
 key(){return`erp_external_protection_v2:${ServerStore?.tenant?.()||'default'}`},
 status(){try{return JSON.parse(localStorage.getItem(this.key())||'{}')}catch(_){return{}}},
 mark(kind,name){try{const x=this.status();x[kind]={at:now(),name};localStorage.setItem(this.key(),JSON.stringify(x))}catch(_){}},
 cleanName(v){return S(v||'ERP').replace(/[^\p{L}\p{N}._-]+/gu,'_').replace(/^_+|_+$/g,'').slice(0,80)||'ERP'},
 filename(kind='backup',through=''){const company=DB.data?.company?.name||APP.name||'Elhafez Tourism';return kind==='archive'?FileNames.archive(company,through):FileNames.backup(company)},
 async fullState(sourceData){if(sourceData)return deep(sourceData);if(ServerStore.available===true||ServerStore.remoteRequired?.()){if(!(await ServerStore.probe(true))||!ServerStore.authenticated)throw new Error('يجب تسجيل الدخول كمدير لإنشاء نسخة كاملة');const full=await ServerStore.exportState();if(full)return deep(full)}return deep(DB.data)},
 async build(kind='backup',opts:any={}){const data=await this.fullState(opts.sourceData);if(data.license)data.license={...data.license,activationKey:''};const attachments=[],blobMap=new Map<string,any>();for(const a of data.attachments||[]){const f=await AttachmentStore.get(a.id);if(!f)throw new Error(`تعذر إنشاء نسخة كاملة: ملف المرفق ${a.fileName||a.no||a.id} غير موجود`);const hash=await this.blobHash(f);if((a.sha256&&a.sha256!==hash)||(a.size!==undefined&&N(a.size)!==f.size))throw new Error(`فشل فحص سلامة المرفق ${a.fileName||a.id}`);attachments.push({id:a.id,name:a.fileName||f.name||'',mime:a.mime||f.type||'',size:f.size,sha256:hash});if(!blobMap.has(hash))blobMap.set(hash,{sha256:hash,mime:a.mime||f.type||'',size:f.size,data:await this.blobToBase64(f)})}const blobs=[...blobMap.values()],payload=JSON.stringify({data,attachments,blobs}),pkg={format:kind==='archive'?'erp-professional-suite-archive':'erp-professional-suite-backup',formatVersion:4,kind:kind==='archive'?'archive':'backup',schema:APP.schema,appVersion:APP.version,companyId:S(data.company?.companyId||data.license?.companyId||''),companyName:S(data.company?.name||''),archiveThrough:S(opts.archiveThrough||''),label:S(opts.label||''),exportedAt:now(),checksum:await this.checksum(payload),data,attachments,blobs};return pkg},
 bytesBase64(bytes){let bin='';const step=0x8000;for(let i=0;i<bytes.length;i+=step)bin+=String.fromCharCode(...bytes.subarray(i,i+step));return btoa(bin)},
 nativeBridge(){const bridge=(globalThis as any).NativeBackup;return bridge&&typeof bridge.beginBackupTransfer==='function'&&typeof bridge.appendBackupChunk==='function'&&typeof bridge.finishBackupTransfer==='function'?bridge:null},
 waitNativeDelivery(id,timeoutMs=120000){return new Promise<any>((resolve,reject)=>{let timer:any=null;const done=(e:any)=>{const d=e?.detail||{};if(S(d.id)!==S(id))return;window.removeEventListener('erp:native-backup-delivery',done as EventListener);if(timer)clearTimeout(timer);if(d.status==='success')resolve(d);else reject(new Error(S(d.message||'تعذر تسليم ملف النسخة الاحتياطية')))};window.addEventListener('erp:native-backup-delivery',done as EventListener);timer=setTimeout(()=>{window.removeEventListener('erp:native-backup-delivery',done as EventListener);reject(new Error('انتهت مهلة حفظ أو مشاركة ملف النسخة الاحتياطية'))},timeoutMs)})},
 async nativeDeliver(blob,name,type,mode){const bridge=this.nativeBridge();if(!bridge)throw new Error('واجهة حفظ النسخ على Android غير متاحة');const id=S(bridge.beginBackupTransfer(name,type,mode));if(!id)throw new Error('تعذر بدء إنشاء ملف النسخة على الجهاز');try{const chunkSize=192*1024;for(let offset=0;offset<blob.size;offset+=chunkSize){const bytes=new Uint8Array(await blob.slice(offset,Math.min(blob.size,offset+chunkSize)).arrayBuffer()),chunk=this.bytesBase64(bytes);if(bridge.appendBackupChunk(id,chunk)!==true)throw new Error('تعذر كتابة ملف النسخة على الجهاز')}const result=this.waitNativeDelivery(id);if(bridge.finishBackupTransfer(id)!==true)throw new Error('تعذر إكمال ملف النسخة على الجهاز');const detail=await result;return{name,shared:mode==='share',saved:mode==='download',native:true,detail}}catch(e){try{bridge.cancelBackupTransfer?.(id)}catch(_){}throw e}},
 browserSave(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);return{name,shared:false,saved:true,native:false}},
 async browserShare(blob,name,type,pkg){const file=new File([blob],name,{type});if(navigator.share&&(!navigator.canShare||navigator.canShare({files:[file]}))){try{await navigator.share({title:pkg.kind==='archive'?'أرشيف النظام':'نسخة احتياطية للنظام',text:pkg.kind==='archive'?`أرشيف ${pkg.archiveThrough||''}`:'نسخة احتياطية كاملة للنظام',files:[file]});return{name,shared:true,saved:false,native:false}}catch(e){if(e?.name==='AbortError')return{name,shared:false,saved:false,cancelled:true,native:false};throw e}}const out=this.browserSave(blob,name);toast('المشاركة المباشرة غير مدعومة في هذا المتصفح؛ تم تنزيل الملف ويمكن مشاركته من Downloads.','warning');return{...out,fallback:true}},
 async deliver(pkg,mode='download'){const text=JSON.stringify(pkg),name=this.filename(pkg.kind,pkg.archiveThrough),type=pkg.kind==='archive'?'application/x-erp-archive':'application/x-erp-backup',blob=new Blob([text],{type}),bridge=this.nativeBridge();if(bridge)return this.nativeDeliver(blob,name,type,mode);if(mode==='share')return this.browserShare(blob,name,type,pkg);return this.browserSave(blob,name)},
 async export(mode='download',opts:any={}){const kind=opts.kind==='archive'?'archive':'backup',pkg=await this.build(kind,opts),out=await this.deliver(pkg,mode);if(out.cancelled)return pkg;if(out.saved)this.mark(kind,out.name);if(kind==='backup'&&(out.saved===true||out.shared===true))await AutoSnapshot.recordLocalExport(out.name).catch(()=>{});toast(kind==='archive'?(out.shared?'تم إنشاء الأرشيف وفتح قائمة المشاركة':out.fallback?'تم حفظ الأرشيف في Downloads ويمكن مشاركته من هناك':'تم حفظ ملف الأرشيف على الجهاز'):(out.shared?'تم إنشاء النسخة وفتح قائمة المشاركة':out.fallback?'تم حفظ النسخة في Downloads ويمكن مشاركتها من هناك':'تم حفظ النسخة الاحتياطية على الجهاز'),'ok');return pkg},
 async normalizeLegacy(raw){if(raw?.formatVersion>=4&&(raw?.format==='erp-professional-suite-backup'||raw?.format==='erp-professional-suite-archive'))return raw;if(raw?.format==='erp-professional-suite-portable'||raw?.format==='erp-professional-suite-backup'){const files=raw.files||[],attachments=[],blobMap=new Map<string,any>();for(const f of files){const blob=this.base64ToBlob(f.data,f.mime),hash=await this.blobHash(blob);attachments.push({id:f.id,name:f.name||f.id,mime:f.mime||'',size:blob.size,sha256:hash});if(!blobMap.has(hash))blobMap.set(hash,{sha256:hash,mime:f.mime||'',size:blob.size,data:f.data})}return{...raw,format:raw.kind==='archive'?'erp-professional-suite-archive':'erp-professional-suite-backup',formatVersion:4,attachments,blobs:[...blobMap.values()]}}return{format:'legacy',formatVersion:1,kind:'backup',data:raw,attachments:[],blobs:[]}},
 async verifyPackage(pkg){const data=pkg.data;if(!data||!Array.isArray(data.accounts)||!Array.isArray(data.users))throw new Error('ملف النسخة غير صالح');const blobMap=new Map<string,any>((pkg.blobs||[]).map((x:any)=>[x.sha256,x] as [string,any]));const ids=new Set((pkg.attachments||[]).map(x=>x.id));for(const a of data.attachments||[])if(!ids.has(a.id))throw new Error(`النسخة غير مكتملة: محتوى المرفق ${a.fileName||a.id} مفقود`);for(const a of pkg.attachments||[]){const b=blobMap.get(a.sha256);if(!b)throw new Error(`النسخة غير مكتملة: مرفق ${a.name||a.id} مفقود`);const blob=this.base64ToBlob(b.data,b.mime||a.mime),hash=await this.blobHash(blob);if(hash!==a.sha256||blob.size!==N(a.size))throw new Error(`فشل فحص سلامة المرفق ${a.name||a.id}`)}if(pkg.checksum){const check=await this.checksum(JSON.stringify({data:pkg.data,attachments:pkg.attachments||[],blobs:pkg.blobs||[]}));if(check!==pkg.checksum)throw new Error('فشل فحص سلامة الملف؛ النسخة قد تكون تالفة أو ناقصة')}return true},
 async read(file){if(!file)throw new Error('اختر ملف النسخة');let raw;try{raw=JSON.parse(await file.text())}catch(_){throw new Error('الملف غير صالح أو غير قابل للقراءة')}const pkg=await this.normalizeLegacy(raw);await this.verifyPackage(pkg);const d=pkg.data;if(d.meta?.schema!==APP.schema&&d.meta?.schema!=='erp-professional-suite-v8')throw new Error('ملف النسخة غير متوافق مع هذا النظام');const currentCompany=S(DB.data?.company?.companyId||DB.data?.license?.companyId||''),fileCompany=S(pkg.companyId||d.company?.companyId||d.license?.companyId||'');if(currentCompany&&fileCompany&&currentCompany!==fileCompany)throw new Error('هذه النسخة تخص شركة مختلفة ولا يمكن فتحها هنا');return pkg},
 async restorePackage(pkg){if(pkg.kind==='archive')throw new Error('ملف الأرشيف للعرض فقط ولا يمكن استعادته كبيانات تشغيل');await this.verifyPackage(pkg);const d=deep(pkg.data),blobMap=new Map<string,any>((pkg.blobs||[]).map((x:any)=>[x.sha256,x] as [string,any]));d.meta={...(d.meta||{}),schema:APP.schema,version:APP.version,setupComplete:d.meta?.setupComplete!==false,restoredAt:now(),restoredFrom:'backup'};clearOffsiteConfirmation(d);preserveLocalExport(d);if(ServerStore.available===true||ServerStore.remoteRequired?.()){if(!(await ServerStore.probe(true))||!ServerStore.authenticated)throw new Error('يجب تسجيل الدخول كمدير لاستعادة النسخة');for(const f of pkg.attachments||[]){const b=blobMap.get(f.sha256),blob=this.base64ToBlob(b.data,b.mime||f.mime),file=new File([blob],f.name||f.id,{type:f.mime||b.mime||'application/octet-stream'});await AttachmentStore.put(f.id,file)}const r=await ServerStore.restoreState(d,(pkg.attachments||[]).map(f=>f.id));if(!r?.ok)throw new Error('تعذر استعادة النسخة على الخادم');await AttachmentStore.clear();if(!(await DataStore.localPut(d)))throw new Error('تعذر حفظ بيانات النسخة المستعادة');try{sessionStorage.removeItem(APP.session)}catch(_){}showBackupWarningAfterRestore();toast('تمت استعادة النسخة بنجاح. سيتم إعادة تسجيل الدخول.','ok');setTimeout(()=>location.reload(),700);return r}await AutoOps.take('before-restore');DB.beginRestore();
 try{
 await DB.saveQueue;
 await DataStore.withLock(async()=>{
 const previous=deep(DB.data),oldFiles: {id:string;file:Blob}[]=[];
 for(const a of previous.attachments||[]){const file=await AttachmentStore.get(a.id);if(!file)throw new Error('تعذر تأمين المرفقات الحالية قبل الاستعادة');oldFiles.push({id:a.id,file})}
 const staged=DB.prepareRestore(deep(d));staged.meta.storageRevision=Math.max(DB.saveRevision,N(staged.meta.storageRevision))+1;
 const files=(pkg.attachments||[]).map(f=>{const b=blobMap.get(f.sha256);return{id:f.id,file:new File([this.base64ToBlob(b.data,b.mime||f.mime)],f.name||f.id,{type:f.mime||b.mime||'application/octet-stream'})}});
 await RestoreJournal.commit(staged,files,previous,oldFiles,DB.durableRevision);DB.installRestoredState(staged);
 });
 }finally{DB.finishRestore()}
 showBackupWarningAfterRestore();
 toast('تمت استعادة النسخة على الجهاز','ok');setTimeout(()=>location.reload(),500);return{ok:true}},
 async import(file){const pkg=await this.read(file);return this.restorePackage(pkg)}
};
__set_Backup(Backup);
const AUTOSNAPSHOT_KEEP = 3;
const AUTOSNAPSHOT_MIN_GAP_MS = 6 * 60 * 60 * 1000;
const AUTOSNAPSHOT_STALE_MS = 48 * 60 * 60 * 1000;
const OFFSITE_STALE_DAYS = 7;
const AUTOSNAPSHOT_QUOTA_RETRY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SNAPSHOT_INDEX_KEY = 'autosnapshot:index';
const WARNING_DISMISSED_KEY = 'erp_backup_warning_dismissed';
const QUOTA_MESSAGE = 'مساحة التخزين لا تكفي لحفظ النسخة التلقائية. احذف ملفات غير لازمة ثم أعد المحاولة.';
const CORRUPT_MESSAGE = 'النسخة التلقائية تالفة أو غير مكتملة؛ لم يتم استبدال البيانات.';

type SnapshotReason = 'startup' | 'scheduled' | 'manual' | 'before-restore';
type SnapshotEntry = {
 key: string; takenAt: string; reason: SnapshotReason; checksum: string;
 bytes: number; appVersion: string; corrupt?: boolean;
};
type SnapshotIndex = {
 format: 'erp-autosnapshot-index'; version: 1; entries: SnapshotEntry[];
 protectedKeys?: string[]; blockedReason?: 'quota'; blockedUntil?: number; lastError?: string;
};
type SnapshotState = typeof DB.data;
type SnapshotRecord = Omit<SnapshotEntry, 'key' | 'corrupt'> & {
 format: 'erp-professional-suite-autosnapshot'; formatVersion: 1; schema: string;
 companyId: string; stateRevision: number; data: SnapshotState;
};

let snapshotInProgress = false;
let snapshotRestoreInProgress = false;
let scheduledSnapshot: ReturnType<typeof setTimeout>;
let snapshotIndex = emptySnapshotIndex();
let snapshotBlockedUntil = 0;
let snapshotIndexDamaged = false;
const INDEX_ERROR = 'فهرس النسخ التلقائية تالف أو غير قابل للقراءة؛ لم يتم حذف أي نسخة.';
const REPAIR_ERROR = 'فشل إصلاح النسخ التلقائي؛ لم يتم تعديل الفهرس أو النسخ.';

function snapshotKeys(keys: IDBValidKey[]): string[] {
 return keys.filter((key): key is string=>typeof key==='string' && key.startsWith('autosnapshot:') && key!==SNAPSHOT_INDEX_KEY);
}

function emptySnapshotIndex(): SnapshotIndex {
 return {format:'erp-autosnapshot-index',version:1,entries:[]};
}

function parseSnapshotIndex(value: SnapshotIndex | undefined, stored = value !== undefined): SnapshotIndex {
 if(!stored)return emptySnapshotIndex();
 if(value?.format!=='erp-autosnapshot-index' || value.version!==1 || !Array.isArray(value.entries) ||
   (value.protectedKeys!==undefined && (!Array.isArray(value.protectedKeys) ||
    value.protectedKeys.some(key=>typeof key!=='string')))){
  throw new Error(INDEX_ERROR);
 }
 let previousEpoch=Infinity;
 for(const entry of value.entries){
  const epoch=Date.parse(entry?.takenAt);
  if(!entry || !Number.isFinite(epoch) || epoch>=previousEpoch || entry.key!=='autosnapshot:'+epoch ||
    !['startup','scheduled','manual','before-restore'].includes(entry.reason) ||
    typeof entry.checksum!=='string' || !entry.checksum || !Number.isSafeInteger(entry.bytes) || entry.bytes<0 ||
    typeof entry.appVersion!=='string'){
   throw new Error(INDEX_ERROR);
  }
  previousEpoch=epoch;
 }
 return value;
}

function readSnapshotIndex(value: SnapshotIndex | undefined, keys: IDBValidKey[]): SnapshotIndex {
 const stored=keys.includes(SNAPSHOT_INDEX_KEY);
 if(!stored && snapshotKeys(keys).length)throw new Error(INDEX_ERROR);
 return parseSnapshotIndex(value,stored);
}

function snapshotRequest<T>(request: IDBRequest<T>): Promise<T> {
 return new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
}

// All changes to the index and its records commit together, including rotation.
function changeSnapshotIndex(db: IDBDatabase, change: (index: SnapshotIndex, store: IDBObjectStore, keys: IDBValidKey[]) => SnapshotIndex, decode = readSnapshotIndex): Promise<SnapshotIndex> {
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('state','readwrite'),store=tx.objectStore('state');
  const request=store.get(SNAPSHOT_INDEX_KEY),keys=store.getAllKeys();
  let index: SnapshotIndex;
  let failure: unknown;
  keys.onsuccess=()=>{
   try{index=change(decode(request.result,keys.result),store,keys.result)}
   catch(error){failure=error;tx.abort()}
  };
  tx.onerror=event=>{failure=failure || (event.target as IDBRequest).error};
  tx.onabort=()=>reject(failure || tx.error || new Error('تعذر حفظ النسخة التلقائية'));
  tx.oncomplete=()=>resolve(index);
 });
}

function isSnapshotAdmin() {
 const user=AccessControl.currentUser();
 return user?.role==='admin' || user?.permissions?.all;
}

function clearOffsiteConfirmation(state: SnapshotState) {
 delete state.meta.lastOffsiteBackupAt;
 delete state.meta.lastOffsiteBackupName;
}

function preserveLocalExport(state: SnapshotState) {
 const localMeta=DB.data?.meta;
 for(const key of ['lastLocalExportAt','lastLocalExportName']){
  if(localMeta?.[key]===undefined)delete state.meta[key];
  else state.meta[key]=localMeta[key];
 }
}

function showBackupWarningAfterRestore() {
 try{sessionStorage.removeItem(WARNING_DISMISSED_KEY)}catch{}
 AutoSnapshot.refreshDisplay();
}

const AutoSnapshot={
 onChange: () => {},
 async list(): Promise<SnapshotEntry[]> {
  const db: IDBDatabase=await DataStore.open();
  if(!db)return [];
  try{
   const store=db.transaction('state').objectStore('state');
   const [index,keys]=await Promise.all([snapshotRequest(store.get(SNAPSHOT_INDEX_KEY)),snapshotRequest(store.getAllKeys())]);
   snapshotIndex=readSnapshotIndex(index,keys);
   snapshotIndexDamaged=false;
   return snapshotIndex.entries;
  }catch{
   snapshotIndexDamaged=true;
   snapshotIndex=emptySnapshotIndex();
   throw new Error(INDEX_ERROR);
  }
 },
 status(){
  const latest=snapshotIndex.entries[0],meta=DB.data?.meta;
  const days=Math.floor((Date.now()-Date.parse(latest?.takenAt))/DAY_MS);
  return {
   latest,count:snapshotIndex.entries.filter(entry=>!entry.corrupt).length,keep:AUTOSNAPSHOT_KEEP,
   indexDamaged:snapshotIndexDamaged,
   corrupt:snapshotIndex.entries.some(entry=>entry.corrupt),
   quota:Math.max(snapshotBlockedUntil,snapshotIndex.blockedUntil||0)>Date.now(),
   staleDays:days*DAY_MS>=AUTOSNAPSHOT_STALE_MS?days:0,
   localExportAt:meta?.lastLocalExportAt,offsiteBackupAt:meta?.lastOffsiteBackupAt
  };
 },
 async take(reason: SnapshotReason, force=true): Promise<boolean> {
  if(snapshotInProgress || DB.restoring || DB.data?.meta?.setupComplete!==true)return false;
  snapshotInProgress=true;
  let db: IDBDatabase|null=null;
  try{
   db=await DataStore.open();
   if(!db || DB.restoring)return false;
   const [latest]=await this.list();
   if(Math.max(snapshotBlockedUntil,snapshotIndex.blockedUntil||0)>Date.now())return false;
   if(!force && latest && Date.now()-Date.parse(latest.takenAt)<AUTOSNAPSHOT_MIN_GAP_MS)return false;
   const committed=await DataStore.localGet() as SnapshotState|null;
   if(!committed?.meta?.setupComplete || !Array.isArray(committed.accounts) || !committed.accounts.length)return false;
   const json=JSON.stringify(committed);
   const checksum=await Backup.checksum(json);
   if(DB.restoring || (!force && latest?.checksum===checksum))return false;
   let written=false;
   const write=()=>changeSnapshotIndex(db,(index,store,keys)=>{
    written=false;
    const newest=index.entries[0];
    if(DB.restoring || (index.blockedUntil||0)>Date.now() ||
      (!force && newest && (newest.checksum===checksum || Date.now()-Date.parse(newest.takenAt)<AUTOSNAPSHOT_MIN_GAP_MS)))return index;
    let epoch=Math.max(Date.parse(now()),newest?Date.parse(newest.takenAt)+1:0);
    const occupied=new Set(keys);
    while(occupied.has('autosnapshot:'+epoch))epoch++;
    const takenAt=new Date(epoch).toISOString(),key='autosnapshot:'+epoch;
    const summary={takenAt,reason,checksum,bytes:new TextEncoder().encode(json).byteLength,appVersion:APP.version};
    const record: SnapshotRecord={format:'erp-professional-suite-autosnapshot',formatVersion:1,...summary,
     schema:APP.schema,companyId:committed.company?.companyId||committed.license?.companyId||'',
     stateRevision:Number(committed.meta?.storageRevision)||0,data:committed};
    const entry={key,...summary};
    written=true;
    const next={...emptySnapshotIndex(),entries:[entry,...index.entries].slice(0,AUTOSNAPSHOT_KEEP)};
    if(index.protectedKeys)next.protectedKeys=index.protectedKeys;
    store.put(record,key);
    store.put(next,SNAPSHOT_INDEX_KEY);
    const keep=new Set<IDBValidKey>([SNAPSHOT_INDEX_KEY,...next.entries.map(item=>item.key),...(index.protectedKeys||[])]);
    for(const storedKey of keys){
     if(typeof storedKey==='string' && storedKey.startsWith('autosnapshot:') && !keep.has(storedKey))store.delete(storedKey);
    }
    return next;
   });
   let updated: SnapshotIndex;
   try{updated=await write()}
   catch(error){
    if(error?.name!=='QuotaExceededError')throw error;
    await changeSnapshotIndex(db,(index,store)=>{
     if(index.entries.length<2)return index;
     const oldest=index.entries.slice(1).reverse().find(entry=>!index.protectedKeys?.includes(entry.key));
     if(!oldest)return index;
     index.entries=index.entries.filter(entry=>entry.key!==oldest.key);
     store.delete(oldest.key);
     store.put(index,SNAPSHOT_INDEX_KEY);
     return index;
    });
    updated=await write();
   }
   snapshotIndex=updated;
   if(!written)return false;
   snapshotBlockedUntil=0;
   DB.data.meta.lastSnapshotAt=updated.entries[0].takenAt;
   DB.data.meta.lastSnapshotReason=updated.entries[0].reason;
   return true;
  }catch(error){
   if(error?.message===INDEX_ERROR){snapshotIndexDamaged=true;return false}
   const quota=error?.name==='QuotaExceededError';
   if(quota)snapshotBlockedUntil=Date.now()+AUTOSNAPSHOT_QUOTA_RETRY_MS;
   if(db){
    try{
     snapshotIndex=await changeSnapshotIndex(db,(index,store)=>{
      index.lastError=quota?QUOTA_MESSAGE:String(error?.message||error);
      if(quota){index.blockedReason='quota';index.blockedUntil=snapshotBlockedUntil}
      store.put(index,SNAPSHOT_INDEX_KEY);
      return index;
     });
    }catch{ /* An exhausted store can reject even the error record. */ }
   }
   return false;
  }finally{
   snapshotInProgress=false;
   this.refreshDisplay();
  }
 },
 async repair(){
  if(!isSnapshotAdmin())throw new Error('هذه العملية متاحة لمدير النظام فقط');
  if(snapshotInProgress || snapshotRestoreInProgress || DB.restoring)throw new Error('توجد عملية نسخ أو استعادة جارية؛ انتظر اكتمالها.');
  snapshotInProgress=true;
  try{
   const db: IDBDatabase=await DataStore.open();
   if(!db)throw new Error(REPAIR_ERROR);
   const keys=snapshotKeys(await snapshotRequest(db.transaction('state').objectStore('state').getAllKeys()));
   const candidates: SnapshotEntry[]=[];
   for(const key of keys){
    const record=await snapshotRequest<SnapshotRecord>(db.transaction('state').objectStore('state').get(key));
    if(record?.format!=='erp-professional-suite-autosnapshot' || record.formatVersion!==1 ||
      !record.data?.meta || !Array.isArray(record.data.accounts))continue;
    const {takenAt,reason,checksum,bytes,appVersion}=record;
    const entry={key,takenAt,reason,checksum,bytes,appVersion};
    try{
     parseSnapshotIndex({...emptySnapshotIndex(),entries:[entry]});
     const serialized=JSON.stringify(record.data);
     if(new TextEncoder().encode(serialized).byteLength===bytes && await Backup.checksum(serialized)===checksum){
      candidates.push(entry);
     }
    }catch{ /* A malformed record must not stop validation of the other copies. */ }
   }
   if(!candidates.length)throw new Error(REPAIR_ERROR);
   candidates.sort((a,b)=>Date.parse(b.takenAt)-Date.parse(a.takenAt));
   const repaired={...emptySnapshotIndex(),entries:candidates.slice(0,AUTOSNAPSHOT_KEEP),protectedKeys:keys};
   const scanned=new Set(keys);
   snapshotIndex=await changeSnapshotIndex(db,(_,store,storedKeys)=>{
    const current=snapshotKeys(storedKeys);
    if(DB.restoring || current.length!==scanned.size || current.some(key=>!scanned.has(key)))throw new Error(REPAIR_ERROR);
    store.put(repaired,SNAPSHOT_INDEX_KEY);
    return repaired;
   },emptySnapshotIndex);
   snapshotIndexDamaged=false;
   snapshotBlockedUntil=0;
  }catch{
   try{await this.list()}catch{}
   throw new Error(REPAIR_ERROR);
  }finally{
   snapshotInProgress=false;
   this.refreshDisplay();
  }
 },
 refreshDisplay(){
  try{this.renderWarningBar();this.onChange()}catch{ /* Display does not affect backup or save. */ }
 },
 async restoreLatest(){
  if(!isSnapshotAdmin())throw new Error('هذه العملية متاحة لمدير النظام فقط');
  if(snapshotRestoreInProgress || DB.restoring)throw new Error('الاستعادة جارية بالفعل؛ انتظر اكتمالها.');
  snapshotRestoreInProgress=true;
  try{
   const [latest]=await this.list();
   if(!latest)throw new Error('لا توجد نسخة تلقائية لاستعادتها.');
   const target={key:latest.key,checksum:latest.checksum,takenAt:latest.takenAt,reason:latest.reason};
   if(target.reason==='before-restore')throw new Error('أحدث نسخة تلقائية هي نسخة ما قبل استعادة سابقة؛ لا يمكن استخدامها.');
   if(latest.corrupt)throw new Error(CORRUPT_MESSAGE);
   if(!confirm('استعادة أحدث نسخة تلقائية؟ سيتم استبدال البيانات الحالية، وسيتم حفظ نسخة من الوضع الحالي أولًا.'))return;
   await DB.saveQueue;
   const expectedRevision=DB.durableRevision;
   if(!await this.take('before-restore'))throw new Error(this.status().quota?QUOTA_MESSAGE:'تعذر حفظ نسخة من الوضع الحالي قبل الاستعادة.');
   if(DB.restoring)throw new Error('الاستعادة جارية بالفعل؛ انتظر اكتمالها.');
   DB.beginRestore();
   try{
    await DataStore.withLock(async()=>{
     const db: IDBDatabase=await DataStore.open();
     const record=await snapshotRequest<SnapshotRecord>(db.transaction('state').objectStore('state').get(target.key));
     let valid=false;
     try{
      valid=record?.format==='erp-professional-suite-autosnapshot' && record.formatVersion===1 &&
       record.takenAt===target.takenAt && record.reason===target.reason && record.checksum===target.checksum &&
       !!record.data?.meta && Array.isArray(record.data.accounts) &&
       await Backup.checksum(JSON.stringify(record.data))===target.checksum;
     }catch{ /* The record may not be serializable. */ }
     if(!valid){
      try{
       snapshotIndex=await changeSnapshotIndex(db,(index,store)=>{
        const entry=index.entries.find(item=>item.key===target.key);
        if(entry)entry.corrupt=true;
        store.put(index,SNAPSHOT_INDEX_KEY);
        return index;
       });
      }catch{ /* A failed marker must not permit a corrupt restore. */ }
      this.refreshDisplay();
      throw new Error(CORRUPT_MESSAGE);
     }
     const staged=DB.prepareRestore(deep(record.data));
     clearOffsiteConfirmation(staged);
     staged.meta.storageRevision=Math.max(DB.saveRevision,Number(staged.meta.storageRevision)||0)+1;
     if(!await DataStore.localPutAtRevision(staged,expectedRevision))throw new Error('تغيرت البيانات في نافذة أخرى؛ أعد فتح النظام قبل الاستعادة');
     await DB.installRestoredState(staged);
    });
   }finally{DB.finishRestore()}
   showBackupWarningAfterRestore();
   toast('تمت استعادة النسخة التلقائية. سيتم إعادة تحميل النظام.','ok');
   setTimeout(()=>location.reload(),500);
  }finally{snapshotRestoreInProgress=false}
 },

 async recordLocalExport(name: string){
  DB.data.meta.lastLocalExportAt=now();
  DB.data.meta.lastLocalExportName=name||'';
  try{await DB.save(false)}finally{this.refreshDisplay()}
 },
 async confirmOffsiteBackup(){
  await DB.atomicAsync('offsiteBackupConfirmed',()=>{
   const meta=DB.data.meta;
   meta.lastOffsiteBackupAt=now();
   meta.lastOffsiteBackupName=meta.lastLocalExportAt?String(meta.lastLocalExportName||''):'';
   DB.log('offsiteBackupConfirmed','backup','',meta.lastOffsiteBackupName);
  },{render:false});
  this.refreshDisplay();
 },
 renderWarningBar(){
  const bar=document.getElementById('backupWarningBar');
  if(!bar)return;
  const {indexDamaged,quota,localExportAt,offsiteBackupAt}=this.status();
  const days=Math.floor((Date.now()-Date.parse(offsiteBackupAt))/DAY_MS);
  let message='';
  if(indexDamaged)message='النسخ التلقائي على الجهاز متوقف: الفهرس تالف. افتح النسخ الاحتياطي لإصلاحه.';
  else if(quota)message='النسخ التلقائي على الجهاز متوقف: مساحة التخزين لا تكفي.';
  else if(!offsiteBackupAt)message='لم تؤكد بعد أن هناك نسخة احتياطية محفوظة خارج هذا الجهاز. إذا فُقد الجهاز، ستفقد البيانات.';
  else if(days>=OFFSITE_STALE_DAYS)message=`آخر تأكيد لنسخة احتياطية خارج هذا الجهاز كان قبل ${days} يومًا. إذا فُقد الجهاز أو تلف، ستفقد البيانات.`;
  let dismissed=false;
  try{dismissed=sessionStorage.getItem(WARNING_DISMISSED_KEY)==='1'}catch{}
  if(!isSnapshotAdmin() || (dismissed && !indexDamaged) || !message){bar.classList.add('hidden');return}
  const localNote=localExportAt && (!offsiteBackupAt || Date.parse(localExportAt)>Date.parse(offsiteBackupAt))
   ?`<small>آخر ملف نسخة على هذا الجهاز: ${esc(formatDateTime(localExportAt))}. وجوده على التليفون لا يحميك من فقدانه.</small>`:'';
  bar.innerHTML=`<div>${message}${localNote}</div><div class="quick-actions"><button class="btn soft" data-ui-page="backup-center">فتح النسخ الاحتياطي</button><button type="button" class="btn ghost" data-dismiss-backup-warning>لاحقًا</button></div>`;
  const dismiss=bar.querySelector('[data-dismiss-backup-warning]');
  dismiss?.addEventListener('click',()=>{
   try{sessionStorage.setItem(WARNING_DISMISSED_KEY,'1')}catch{}
   bar.classList.add('hidden');
  });
  bar.classList.remove('hidden');
 },
 afterSave(){
  clearTimeout(scheduledSnapshot);
  scheduledSnapshot=setTimeout((): void=>{void AutoOps.snapshot()},90_000);
  // A background check should not hold Node's smoke-test processes open.
  (scheduledSnapshot as unknown as {unref?:()=>void}).unref?.();
 }
};
SaveHooks.registerAfterSave(()=>AutoSnapshot.afterSave());

const AutoOps={snapshot(reason: 'startup' | 'scheduled' = 'scheduled'){return AutoSnapshot.take(reason,false)},
 take(reason: SnapshotReason){return AutoSnapshot.take(reason)},
 restoreLatest(){return AutoSnapshot.restoreLatest()},
 repairSnapshotIndex(){return AutoSnapshot.repair()},
 async refreshSnapshotStatus(){
  try{await AutoSnapshot.list()}catch{}
  AutoSnapshot.refreshDisplay();
 },
 renderWarningBar(){AutoSnapshot.renderWarningBar()},
 confirmOffsiteBackup(){return AutoSnapshot.confirmOffsiteBackup()},
 snapshotStatus(){return AutoSnapshot.status()},
 async loadSnapshotStatus(){
  try{
   const [latest]=await AutoSnapshot.list();
   if(latest && DB.data?.meta){
    DB.data.meta.lastSnapshotAt=latest.takenAt;
    DB.data.meta.lastSnapshotReason=latest.reason;
   }
  }catch{ /* IndexedDB may be unavailable. */ }
  AutoSnapshot.refreshDisplay();
 },
 snapshotCardChanged(render: () => void){AutoSnapshot.onChange=render},
 async refreshLiveFx(){if(!navigator.onLine)return;for(const c of Currency.active().filter(x=>x.code!==DB.data.settings.baseCurrency&&x.rateMode==='live')){const last=DB.data.fxRates.filter(r=>r.code===c.code).sort((a,b)=>b.date.localeCompare(a.date))[0];if(last?.date===today())continue;try{await Currency.fetchLive(c.code)}catch(e){DB.log('automation-warning','currency',c.code,'تعذر تحديث السعر المباشر: '+S(e.message||e))}}DB.save(false)},run(){this.renderWarningBar();void this.loadSnapshotStatus().then(()=>this.snapshot('startup'));this.refreshLiveFx()}};
export { AttachmentStore, Attachments, AutoOps, Backup };
