import fs from 'node:fs';
import assert from 'node:assert/strict';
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
const code=fs.readFileSync(resolve(root,'dist/app.js'),'utf8')+`\n;globalThis.__erp={APP,DB,DataStore,AutoOps,CommercialActions,Backup,Auth,Pages};`;

vm.runInThisContext(code,{filename:"app.js"});
await new Promise(resolve=>setTimeout(resolve,400));
const {APP,DB,DataStore,AutoOps,CommercialActions,Backup,Auth,Pages}=globalThis.__erp;
const indexKey='autosnapshot:index';
const records=new Map();
let failKey='',failCount=0,failName='UnknownError';

// Stage mutations until transaction completion so a failed put rolls back every key.
const fakeDatabase={
 transaction(){
  const pending=new Map(records);
  let queued=0,aborted=false,dirty=false;
  const tx={
   abort(){
    aborted=true;
    queueMicrotask(()=>tx.onabort?.());
   },
   objectStore(){
    const request=(work)=>{
     queued++;
     const req={};
     queueMicrotask(()=>{
      if(aborted)return;
      try{req.result=work()}catch(error){
       req.error=error;
       req.onerror?.();
       tx.onerror?.({target:req});
       tx.abort();
       return;
      }
      req.onsuccess?.();
      if(--queued===0 && !aborted){
       if(dirty){
        records.clear();
        for(const [key,value] of pending)records.set(key,value);
       }
       tx.oncomplete?.();
      }
     });
     return req;
    };
    return {
     get:key=>request(()=>structuredClone(pending.get(key))),
     getAllKeys:()=>request(()=>[...pending.keys()]),
     put:(value,key)=>request(()=>{
      if(key===failKey && failCount>0){
       failCount--;
       throw new DOMException('injected failure',failName);
      }
      pending.set(key,structuredClone(value));
      dirty=true;
     }),
     delete:key=>request(()=>{pending.delete(key);dirty=true})
    };
   }
  };
  return tx;
 }
};
const entries=()=>records.get(indexKey)?.entries??[];
const admin={id:'admin-smoke',role:'admin',active:true,permissions:{all:true}};
Auth.user=admin;
const banner=el('backupWarningBar');
let hidden=true;
banner.classList.add=()=>{hidden=true};
banner.classList.remove=()=>{hidden=false};
assert.equal(await AutoOps.snapshot(),false,'IndexedDB unavailable is harmless');

DataStore.db=fakeDatabase;
records.set("main",structuredClone(DB.data));
let savedTimer, reloadTimer, reloads=0;
const schedule=globalThis.setTimeout;
const cancel=globalThis.clearTimeout;
globalThis.setTimeout=(fn,delay,...args)=>{
 if(delay===90_000){savedTimer={fn};return savedTimer}
 if(delay===500){reloadTimer=fn;return {}}
 return schedule(fn,delay,...args);
};
globalThis.clearTimeout=(timer)=>{
 if(timer && timer===savedTimer)savedTimer=undefined;
 else cancel(timer);
};
location.reload=()=>{reloads++};

assert.equal(await AutoOps.snapshot(),false);
assert.match(Pages["backup-center"](),/0 من 3/);
AutoOps.renderWarningBar();
assert.equal(hidden,false);
assert.match(banner.innerHTML,/لم تؤكد بعد/);

DB.data.users=[admin];
DB.data.meta.setupComplete=true;
DB.data.company.name='النسخة الأولى';
assert.equal((await DB.save(false)).durable,true);
assert.ok(savedTimer,'A durable save schedules a snapshot');
const runScheduled=AutoOps.snapshot;
let scheduledResult;
AutoOps.snapshot=(...args)=>scheduledResult=runScheduled.apply(AutoOps,args);
savedTimer.fn();
assert.equal(await scheduledResult,true);
AutoOps.snapshot=runScheduled;
assert.equal(entries().length,1);
const [first]=entries();
const original=records.get(first.key);
const json=JSON.stringify(original.data);
assert.equal(original.format,'erp-professional-suite-autosnapshot');
assert.equal(original.formatVersion,1);
assert.equal(original.appVersion,APP.version);
assert.equal(original.schema,APP.schema);
assert.equal(original.reason,'scheduled');
assert.equal(original.stateRevision,original.data.meta.storageRevision);
assert.equal(original.bytes,Buffer.byteLength(json));
assert.equal(original.checksum,await Backup.checksum(json));
assert.equal(await AutoOps.snapshot(),false,'Identical state within six hours does not write');
const clock=Date.now;
Date.now=()=>clock()+7*60*60*1000;
assert.equal(await AutoOps.snapshot(),false,'Identical state beyond six hours does not write');
Date.now=clock;

failKey='main';
failCount=1;
savedTimer=undefined;
DB.data.company.name='حفظ فاشل';
assert.equal((await DB.save(false)).durable,false);
assert.equal(savedTimer,undefined,'A failed save must not schedule a snapshot');
assert.equal(entries().length,1);

DB.data.company.name='تعديل محفوظ';
assert.equal((await DB.save(false)).durable,true);
assert.equal(await AutoOps.snapshot(),false,'Changed state waits six hours');
Date.now=()=>clock()+7*60*60*1000;
assert.equal(await AutoOps.snapshot(),true,'Changed state after six hours is captured');
Date.now=clock;

const concurrent=await Promise.all([AutoOps.take('manual'),AutoOps.take('manual')]);
assert.deepEqual(concurrent,[true,false]);
assert.equal(await AutoOps.take('manual'),true,'Manual snapshots are forced');
assert.equal(entries().length,3);
assert.equal(records.has(first.key),false);

const keysBefore=[...records.keys()];
const entriesBefore=structuredClone(entries());
failKey=indexKey;
failCount=1;
assert.equal(await AutoOps.take('manual'),false);
assert.deepEqual([...records.keys()],keysBefore,'Failed index put leaves no partial record');
assert.deepEqual(entries(),entriesBefore);
assert.match(records.get(indexKey).lastError,/injected failure/);
DB.restoring=true;
assert.equal(await AutoOps.take('manual'),false);
DB.restoring=false;

// The index can change between the initial read and the write transaction.
const goodIndex=structuredClone(records.get(indexKey));
const checksum=Backup.checksum;
Backup.checksum=async function(text){
 const hash=await checksum.call(this,text);
 records.set(indexKey,{...goodIndex,entries:[null]});
 return hash;
};
assert.equal(await AutoOps.take('manual'),false);
Backup.checksum=checksum;
assert.deepEqual([...records.keys()],keysBefore);
assert.deepEqual(records.get(indexKey).entries,[null]);
records.set(indexKey,goodIndex);

await CommercialActions.confirmOffsiteBackup();
assert.equal(await AutoOps.take('manual'),true);
const pinned=entries()[0];
assert.ok(records.get(pinned.key).data.meta.lastOffsiteBackupAt);
sessionStorage.setItem('erp_backup_warning_dismissed','1');
DB.data.company.name='الحالة الحالية قبل الاستعادة';
assert.equal((await DB.save(false)).durable,true);
const beforeRevision=DB.durableRevision;
let revisionArgument;
const putAtRevision=DataStore.localPutAtRevision;
DataStore.localPutAtRevision=function(state,expected){
 revisionArgument=expected;
 return putAtRevision.call(this,state,expected);
};
const restoring=AutoOps.restoreLatest();
await CommercialActions.restoreLatestSnapshot();
assert.match(el('toast').textContent,/الاستعادة جارية بالفعل/);
await restoring;
assert.equal(records.get('main').meta.lastOffsiteBackupAt,undefined);
assert.equal(DB.data.meta.lastOffsiteBackupName,undefined);
assert.equal(hidden,false);
assert.match(banner.innerHTML,/لم تؤكد بعد/);
assert.equal(DB.data.company.name,'تعديل محفوظ');
assert.equal(records.get(entries()[0].key).data.company.name,'الحالة الحالية قبل الاستعادة');
assert.equal(entries()[0].reason,'before-restore');
assert.equal(entries()[1].key,pinned.key);
assert.equal(revisionArgument,beforeRevision);
assert.equal(DB.data.meta.storageRevision,beforeRevision+1);
assert.ok(reloadTimer);
reloadTimer();
assert.equal(reloads,1);
await assert.rejects(AutoOps.restoreLatest(),/أحدث نسخة تلقائية هي نسخة ما قبل استعادة سابقة/);

assert.equal(await AutoOps.take('manual'),true);
const corrupt=entries()[0];
records.get(corrupt.key).data.company.name='corrupted data';
await assert.rejects(AutoOps.restoreLatest(),/النسخة التلقائية تالفة/);
assert.equal(DB.data.company.name,'تعديل محفوظ');
assert.equal(entries().find(entry=>entry.key===corrupt.key).corrupt,true);
assert.match(Pages["backup-center"](),/نسخة تالفة/);

Backup.deliver=async()=>({saved:true,name:'local.erpbackup'});
await Backup.export('download');
assert.ok(DB.data.meta.lastLocalExportAt);
assert.equal(DB.data.meta.lastLocalExportName,'local.erpbackup');
assert.equal(DB.data.meta.lastOffsiteBackupAt,undefined);
assert.equal(hidden,false);
assert.match(banner.innerHTML,/آخر ملف نسخة على هذا الجهاز/);
Backup.deliver=async()=>({shared:true,name:'shared.erpbackup'});
await Backup.export('share');
assert.equal(DB.data.meta.lastLocalExportName,'shared.erpbackup');
assert.equal(DB.data.meta.lastOffsiteBackupAt,undefined);
assert.equal(hidden,false);
await CommercialActions.confirmOffsiteBackup();
assert.ok(DB.data.meta.lastOffsiteBackupAt);
assert.equal(DB.data.meta.lastOffsiteBackupName,'shared.erpbackup');
assert.equal(hidden,true);
assert.equal(records.get('main').meta.lastOffsiteBackupAt,DB.data.meta.lastOffsiteBackupAt);

Date.now=()=>clock()+8*24*60*60*1000;
AutoOps.renderWarningBar();
assert.equal(hidden,false);
assert.match(banner.innerHTML,/قبل 8 يومًا/);
Date.now=clock;

// A full package may contain a confirmation, but restore must clear it.
const fullBackup=await Backup.build();
assert.ok(fullBackup.data.meta.lastOffsiteBackupAt);
const currentExportAt='2026-01-01T00:00:00.000Z';
assert.notEqual(fullBackup.data.meta.lastLocalExportAt,currentExportAt);
DB.data.meta.lastLocalExportAt=currentExportAt;
DB.data.meta.lastLocalExportName='current-device.erpbackup';
assert.equal((await DB.save(false)).durable,true);
sessionStorage.setItem('erp_backup_warning_dismissed','1');
const beginRestore=DB.beginRestore;
let fullRestoreStarted=false;
DB.beginRestore=function(){
 assert.equal(entries()[0].reason,'before-restore');
 assert.equal(records.get(entries()[0].key).data.meta.storageRevision,this.durableRevision);
 fullRestoreStarted=true;
 beginRestore.call(this);
};
await Backup.restorePackage(fullBackup);
DB.beginRestore=beginRestore;
assert.ok(fullRestoreStarted);
assert.equal(records.get('main').meta.lastLocalExportAt,currentExportAt);
assert.equal(records.get('main').meta.lastLocalExportName,'current-device.erpbackup');
assert.equal(DB.data.meta.lastOffsiteBackupAt,undefined);
assert.equal(records.get('main').meta.lastOffsiteBackupAt,undefined);
assert.equal(hidden,false);

const oldKey=entries().at(-1).key;
failKey=indexKey;
failName='QuotaExceededError';
failCount=0;
// Fail snapshot writes only. Index bookkeeping must still be able to commit.
const transaction=fakeDatabase.transaction;
let quotaAttempts=0;
fakeDatabase.transaction=()=>{
 const tx=transaction(),getStore=tx.objectStore;
 tx.objectStore=()=>{
  const store=getStore();
  const put=store.put;
  store.put=(value,key)=>{
   if(value.format==='erp-professional-suite-autosnapshot'){
    quotaAttempts++;
    failKey=key;
    failCount=1;
   }
   return put(value,key);
  };
  return store;
 };
 return tx;
};
assert.equal(await AutoOps.take('manual'),false);
assert.equal(quotaAttempts,2);
assert.equal(records.has(oldKey),false);
assert.equal(entries().length,2);
assert.equal(records.get(indexKey).blockedReason,'quota');
assert.match(banner.innerHTML,/مساحة التخزين لا تكفي/);
assert.equal(await AutoOps.take('manual'),false);
assert.equal(quotaAttempts,2);
assert.equal((await DB.save(false)).durable,true,'Quota backoff does not affect state saves');
const blockedUntil=records.get(indexKey).blockedUntil;
Date.now=()=>blockedUntil;
assert.equal(AutoOps.snapshotStatus().quota,false);
const page=Pages['backup-center']();
assert.match(page,/لا تؤكد قبل[\s\S]*?<\/small><\/p><\/div><div class="card mt-16"><div class="card-head"><div><h3>استعادة نسخة محفوظة/);
assert.match(banner.innerHTML,/لم تؤكد بعد/);
fakeDatabase.transaction=transaction;
assert.equal(await AutoOps.take('manual'),true);
Date.now=clock;
// Repair the index while leaving both source records and current data intact.
for(const key of records.keys()){
 if(key.startsWith('autosnapshot:'))records.delete(key);
}
for(const name of ['الحساب الأول','الحساب الثاني']){
 DB.data.company.name=name;
 assert.equal((await DB.save(false)).durable,true);
 assert.equal(await AutoOps.take('manual'),true);
}
const originalEntries=structuredClone(entries());
const originalSnapshots=new Map(originalEntries.map(({key})=>[key,structuredClone(records.get(key))]));
const liveBeforeRepair=structuredClone(DB.data);
const committedBeforeRepair=structuredClone(records.get('main'));
records.delete(indexKey);
await AutoOps.refreshSnapshotStatus();
assert.equal(AutoOps.snapshotStatus().indexDamaged,true);
assert.match(Pages['backup-center'](),/متوقفة — الفهرس تالف/);
assert.match(banner.innerHTML,/الفهرس تالف/);
assert.equal(await AutoOps.take('manual'),false);
assert.equal(records.has(indexKey),false);
records.set(indexKey,{format:'broken-index'});
await AutoOps.refreshSnapshotStatus();
assert.equal(AutoOps.snapshotStatus().indexDamaged,true);
await CommercialActions.repairSnapshotIndex();
assert.match(el('toast').textContent,/تم إصلاح فهرس النسخ التلقائي/);
assert.deepEqual(entries(),originalEntries);
assert.equal(AutoOps.snapshotStatus().indexDamaged,false);
assert.deepEqual(DB.data,liveBeforeRepair);
assert.deepEqual(records.get('main'),committedBeforeRepair);
for(const [key, original] of originalSnapshots){
 assert.deepEqual(records.get(key),original);
 assert.equal(await Backup.checksum(JSON.stringify(original.data)),original.checksum);
}
assert.equal(Object.hasOwn(records.get(indexKey),'protectedKeys'),false);
// Old repaired indexes may still carry the retired property until their next rotation.
records.get(indexKey).protectedKeys=[...originalSnapshots.keys()];
for(let attempt=0;attempt<3;attempt++){
 DB.data.company.name='نسخة بعد الإصلاح '+attempt;
 assert.equal((await DB.save(false)).durable,true);
 assert.equal(await AutoOps.take('manual'),true);
}
const storedKeys=[...records.keys()].filter(key=>key.startsWith('autosnapshot:') && key!==indexKey).sort();
assert.equal(storedKeys.length,3,'Only three physical records remain after rotating repaired snapshots');
assert.deepEqual(storedKeys,entries().map(entry=>entry.key).sort());
for(const key of originalSnapshots.keys())assert.equal(records.has(key),false);
assert.equal(Object.hasOwn(records.get(indexKey),'protectedKeys'),false);
records.set(indexKey,{format:'broken-index'});
for(const [key,value] of records){
 if(key.startsWith('autosnapshot:') && key!==indexKey)value.checksum='bad-checksum';
}
const beforeFailedRepair=structuredClone(records);
await assert.rejects(AutoOps.repairSnapshotIndex(),/فشل إصلاح النسخ التلقائي/);
assert.deepEqual(records,beforeFailedRepair);
console.log('PASS autosnapshot smoke: scheduling, rotation, atomic failure, restore, index repair, export metadata and quota');
