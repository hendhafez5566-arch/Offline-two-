import { Invoices } from '../../accounting/invoices';
import { Currency } from '../../accounting/currency-periods';
import { CommercialData } from '../../commercial/data-exchange';
import { Print } from '../../reports/printing';
import { reportWorkbook } from '../../reports/report-workbook';
import { AccessControl } from '../../security/access-control';
import { DB } from '../../persistence/browser-store';
import { esc, iid, live, money, now, today, toast } from '../runtime';
import { UmrahCore_Bridge, UmrahCore_DB } from './data';
import { UmrahCore_Forms } from './forms';
import { UmrahCore_Ops } from './operations';
import { UmrahCore_visaStatusLabel } from './ui';

const fieldNames = {
  name: ['الاسم', 'اسم المعتمر', 'name', 'traveler name'],
  passport: ['رقم الجواز', 'جواز السفر', 'passport', 'passport number'],
  visa: ['رقم التأشيرة', 'تأشيرة', 'visa', 'visa number'],
  mofa: ['الموفا', 'رقم الموفا', 'mofa', 'mofa number'],
  sale: ['سعر البيع', 'sale', 'sale price'],
  cost: ['التكلفة', 'cost', 'cost price'],
  reference: ['المرجع الخارجي', 'reference', 'external reference'],
} as const;

type Row = { name: string; passport: string; visa: string; mofa: string; sale: string; cost: string; reference: string };
type Mapping = Record<keyof Row, number>;
type VisaMember = {
  id: string; travelerId: string; batchId: string; active?: boolean; status: string;
  visaNo?: string; issuedAt?: string; mofaNo?: string; externalRef?: string;
  sale?: number; cost?: number; salesInvoiceId?: string; salesLineId?: string; supplierInvoiceId?: string;
};
type VisaTraveler = { id: string; nameAr?: string; passportNo?: string; visaStatus?: string; visaNo?: string };
function travelerIndex() {
  return new Map<string, VisaTraveler>((UmrahCore_Ops.scoped('travelers') as VisaTraveler[]).map(row => [row.id, row]));
}

const identifier = (value: unknown) => String(value ?? '').normalize('NFKC').trim().toUpperCase();
const byField = (headers: string[], aliases: readonly string[]) => headers.findIndex(header => aliases.some(alias => CommercialData.norm(header) === CommercialData.norm(alias)));

function mappedRows(input: unknown[][], mapping: Mapping) {
  return input.map(row => Object.fromEntries(Object.entries(mapping).map(([key, index]) => [key, String(row[index] ?? '').trim()])) as Row);
}

function batchFor(id: string) {
  const batch = UmrahCore_Ops.scoped('visaBatches').find(row => row.id === id && row.kind === 'visaOnly');
  if (!batch) throw new Error('مجموعة التأشيرات غير متاحة');
  return batch;
}

function groupMembers(id: string): VisaMember[] {
  return (UmrahCore_Ops.scoped('visaItems') as VisaMember[]).filter(row => row.batchId === id && row.active !== false);
}

function assessRows(rows: Row[], batchId = '') {
  const members = groupMembers(batchId);
  const travelers = travelerIndex();
  const current = new Map(members.map(row => [identifier(travelers.get(row.travelerId)?.passportNo), row]));
  const existingVisas = new Map(UmrahCore_DB.data.visaItems
    .filter(row => row.active !== false && row.status !== 'cancelled' && row.visaNo)
    .map(row => [identifier(row.visaNo), row]));
  const occurrences = (keys: string[]) => {
    const counts = new Map<string, number>();
    for (const key of keys.filter(Boolean)) counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  };
  const passports = occurrences(rows.map(row => identifier(row.passport)));
  const visas = occurrences(rows.map(row => identifier(row.visa)));
  return rows.map(row => {
    const passport = identifier(row.passport);
    const visa = identifier(row.visa);
    const existing = current.get(passport);
    const conflictingVisa = existingVisas.get(visa);
    let error = '';
    if (!row.name || !passport) error = 'الاسم ورقم الجواز مطلوبان';
    else if (passport.startsWith('=') || visa.startsWith('=')) error = 'المعرّف يجب أن يكون نصًا';
    else if (passports.get(passport) > 1 || visas.get(visa) > 1) error = 'رقم الجواز أو التأشيرة مكرر داخل الملف';
    else if (conflictingVisa && conflictingVisa.id !== existing?.id) error = 'رقم التأشيرة مستخدم في سجل آخر';
    else if (existing?.status === 'cancelled') error = 'ملف ملغى يحتاج مراجعة';
    else if ([row.sale, row.cost].some(value => value && (!Number.isFinite(Number(value)) || Number(value) < 0))) error = 'سعر أو تكلفة غير صالحة';
    return { row, existing, error };
  });
}

function storeRows(batch, entries: ReturnType<typeof assessRows>) {
  const travelers = travelerIndex();
  for (const { row, existing, error } of entries) {
    if (error) continue;
    if (existing) {
      const traveler = travelers.get(existing.travelerId);
      if (!traveler) throw new Error('سجل المعتمر المرتبط غير متاح');
      const previous = existing.visaNo || '';
      if (row.visa && identifier(row.visa) !== identifier(previous)) {
        existing.visaNo = row.visa;
        existing.status = 'issued';
        existing.issuedAt ||= today();
        traveler.visaNo = row.visa;
        traveler.visaStatus = 'issued';
        UmrahCore_Bridge.audit('update', 'visaItem', existing.id, 'تم تحديث رقم التأشيرة');
      }
      if (row.mofa) existing.mofaNo = row.mofa;
      if (row.reference) existing.externalRef = row.reference;
      continue;
    }
    const traveler = {
      id: iid(), no: `${batch.no}-T${String(groupMembers(batch.id).length + 1).padStart(2, '0')}`,
      branchId: batch.branchId, nameAr: row.name, passportNo: row.passport,
      visaStatus: row.visa ? 'issued' : 'not_started', visaNo: row.visa, active: true, createdAt: now(),
    };
    UmrahCore_DB.data.travelers.push(traveler);
    UmrahCore_DB.data.visaItems.push({
      id: iid(), travelerId: traveler.id, batchId: batch.id, branchId: batch.branchId,
      status: traveler.visaStatus, visaNo: row.visa, mofaNo: row.mofa, externalRef: row.reference,
      sale: row.sale === '' ? null : Number(row.sale), cost: row.cost === '' ? null : Number(row.cost),
      issuedAt: row.visa ? today() : '', active: true, createdAt: now(),
    });
  }
  const members = groupMembers(batch.id);
  batch.status = members.length && members.every(row => row.status === 'issued') ? 'completed' : 'processing';
  batch.updatedAt = now();
}

export const VisaOnly = {
  create(data: FormData, rows: Row[]) {
    UmrahCore_Bridge.require('umrah.visas', 'add');
    AccessControl.requireCosts();
    const name = String(data.get('name') || '').trim();
    const providerId = String(data.get('providerId') || '');
    const partyKey = String(data.get('party') || '');
    const [partyType, partyId] = partyKey.split('|');
    const parties = partyType === 'agent' ? DB.data.agents : DB.data.customers;
    const withinBranch = record => !record.branchId || !UmrahCore_Bridge.branchId() || record.branchId === UmrahCore_Bridge.branchId();
    if (!name || !DB.data.suppliers.some(x => x.id === providerId && withinBranch(x) && x.active !== false)
      || !parties.some(x => x.id === partyId && withinBranch(x) && x.active !== false)) {
      throw new Error('اسم المجموعة والوكيل وطرف الفاتورة مطلوبة');
    }
    const currency = String(data.get('currency') || '');
    const costCurrency = String(data.get('costCurrency') || '');
    if (![currency, costCurrency].every(code => Currency.active().some(c => c.code === code))) throw new Error('حدد عملة بيع وتكلفة متاحة');
    return UmrahCore_DB.atomic('createStandaloneVisaBatch', () => {
      const checked = assessRows(rows);
      if (!checked.some(row => !row.error)) throw new Error('لا توجد سجلات صالحة للحفظ');
      const batch = {
        id: iid(), no: UmrahCore_DB.next('visa'), kind: 'visaOnly', programId: '',
        name, providerId, partyId, partyType, currency, costCurrency, branchId: UmrahCore_Bridge.branchId(),
        seasonId: String(data.get('seasonId') || ''), externalRef: String(data.get('externalRef') || '').trim(),
        submittedAt: String(data.get('submittedAt') || ''), deadline: '', createdAt: now(), status: 'draft',
      };
      UmrahCore_DB.data.visaBatches.unshift(batch);
      storeRows(batch, checked);
      UmrahCore_Bridge.audit('create', 'visaBatch', batch.id, batch.no);
      return batch;
    });
  },

  update(id: string, rows: Row[]) {
    UmrahCore_Bridge.require('umrah.visas', 'edit');
    AccessControl.requireCosts();
    return UmrahCore_DB.atomic('updateStandaloneVisaBatch', () => {
      const batch = batchFor(id);
      if (batch.status === 'cancelled') throw new Error('المجموعة ملغاة');
      const checked = assessRows(rows, id);
      if (!checked.some(row => !row.error)) throw new Error('لا توجد سجلات صالحة للحفظ');
      if (DB.data.invoices.some(invoice => [batch.salesInvoiceId,batch.supplierInvoiceId].includes(invoice.id) && live(invoice)) && checked.some(row => !row.error && !row.existing)) {
        throw new Error('المجموعة مرتبطة بفاتورة. سجّل الأفراد الجدد في مجموعة مستقلة');
      }
      storeRows(batch, checked);
      UmrahCore_Bridge.audit('update', 'visaBatch', batch.id, batch.no);
      return batch;
    });
  },

  draftInvoice(id: string, supplier = false) {
    UmrahCore_Bridge.require('umrah.visas', 'edit');
    AccessControl.require('invoices', 'add');
    if (supplier) AccessControl.requireCosts();
    return UmrahCore_DB.atomic('draftStandaloneVisaInvoice', () => {
      const batch = batchFor(id);
      if (batch.status === 'cancelled') throw new Error('المجموعة ملغاة');
      const kind = supplier ? 'supplier' : 'customer';
      if (DB.data.invoices.some(invoice => live(invoice) && invoice.kind === kind && invoice.sourceType === 'visa-batch' && invoice.sourceId === id)) {
        throw new Error('المجموعة مرتبطة بالفعل بفاتورة من هذا النوع');
      }
      const travelers = travelerIndex();
      const members = groupMembers(id).filter(x => x.status !== 'cancelled' && x.status !== 'rejected');
      if (!members.length || members.some(row => !((supplier ? row.cost : row.sale) > 0))) throw new Error('حدد مبلغًا موجبًا لكل تأشيرة في الفاتورة');
      const invoice = Invoices.create({
        kind, partyId: supplier ? batch.providerId : batch.partyId, partyType: supplier ? 'supplier' : batch.partyType,
        currency: supplier ? batch.costCurrency : batch.currency,
        date: today(), sourceType: 'visa-batch', sourceId: batch.id, status: 'draft',
        description: `تأشيرات المجموعة ${batch.no}`,
        lines: members.map(row => ({
          description: `تأشيرة عمرة — ${travelers.get(row.travelerId)?.nameAr || row.travelerId}`,
          qty: 1, price: supplier ? row.cost : row.sale, discount: 0, taxId: 'TAX0', accountId: supplier ? '5100' : '4200',
        })),
      });
      if (supplier) {
        batch.supplierInvoiceId = invoice.id;
        members.forEach(row => { row.supplierInvoiceId = invoice.id; });
      } else {
        batch.salesInvoiceId = invoice.id;
        members.forEach((row, index) => {
          row.salesInvoiceId = invoice.id;
          row.salesLineId = invoice.lines[index].id;
        });
      }
      UmrahCore_Bridge.audit('update', 'visaBatch', batch.id, `مسودة فاتورة ${invoice.no}`);
      return invoice;
    });
  },

  setStatus(id: string, memberId: string, status: string) {
    UmrahCore_Bridge.require('umrah.visas', 'edit');
    if (!['not_started', 'processing', 'issued', 'rejected', 'cancelled'].includes(status)) throw new Error('حالة التأشيرة غير صالحة');
    return UmrahCore_DB.atomic('standaloneVisaStatus', () => {
      const batch = batchFor(id);
      const item = groupMembers(id).find(row => row.id === memberId);
      if (!item || batch.status === 'cancelled') throw new Error('ملف التأشيرة غير متاح');
      if (status === 'issued' && !item.visaNo) throw new Error('استورد رقم التأشيرة أولًا');
      if (item.status === 'cancelled') throw new Error('التأشيرة ملغاة');
      if (item.status === 'issued' && !['issued', 'cancelled'].includes(status)) throw new Error('اختر إلغاء التأشيرة الصادرة عند الحاجة');
      const previous = item.status;
      item.status = status;
      const traveler = travelerIndex().get(item.travelerId);
      if (traveler) traveler.visaStatus = status;
      const members = groupMembers(id);
      batch.status = members.every(row => row.status === 'issued') ? 'completed' : 'processing';
      UmrahCore_Bridge.audit('status', 'visaItem', item.id, `${UmrahCore_visaStatusLabel(previous)} ← ${UmrahCore_visaStatusLabel(status)}`);
      return item;
    });
  },

  downloadTemplate() {
    const headers = Object.values(fieldNames).map(names => names[0]);
    const bytes = reportWorkbook({ title: 'نموذج مجموعة التأشيرات', summary: {title:'البيانات', headers, rows: []} });
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Visa-Group-Template.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },

  open(id = '') {
    UmrahCore_Bridge.require('umrah.visas', id ? 'edit' : 'add');
    AccessControl.requireCosts();
    const branch = UmrahCore_Bridge.branchId();
    const options = (rows, type = '') => rows.filter(row => (!branch || !row.branchId || row.branchId === branch) && row.active !== false)
      .map(row => `<option value="${esc((type ? type + '|' : '') + row.id)}">${esc(row.name)}</option>`).join('');
    const currencies = Currency.active().map(row => `<option value="${esc(row.code)}">${esc(row.code)}</option>`).join('');
    let mapped: Row[] = [];
    const fields = id ? '' : `<label class="field">اسم المجموعة<input name="name" required></label>
      <label class="field">الرقم المرجعي<input name="externalRef"></label>
      <label class="field">الموسم<select name="seasonId"><option value="">اختياري</option>${options(UmrahCore_Ops.scoped('seasons'))}</select></label>
      <label class="field">الوكيل السعودي<select name="providerId" required><option value="">اختر</option>${options(DB.data.suppliers)}</select></label>
      <label class="field">الشركة المصرية أو المندوب<select name="party" required><option value="">اختر</option>
      <optgroup label="العملاء">${options(DB.data.customers, 'customer')}</optgroup><optgroup label="المندوبون">${options(DB.data.agents, 'agent')}</optgroup></select></label>
      <label class="field">عملة البيع<select name="currency">${currencies}</select></label>
      <label class="field">عملة التكلفة<select name="costCurrency">${currencies}</select></label>
      <label class="field">تاريخ الإرسال<input name="submittedAt" type="date"></label>`;
    UmrahCore_Forms.open(id ? 'استيراد إلى مجموعة تأشيرات' : 'مجموعة تأشيرات فقط', 'اختر ملف Excel وراجع مطابقة الأعمدة قبل الحفظ.', `<div class="form-grid">
      ${fields}<label class="field full">ملف Excel<input type="file" data-visa-only-file accept=".xlsx"></label>
      <button type="button" class="btn ghost" data-visa-only-template>تنزيل نموذج Excel</button>
      <div class="field full" data-visa-only-map></div><div class="field full" data-visa-only-preview aria-live="polite"></div></div>`, data => {
      if (!mapped.length) throw new Error('اختر ملف Excel وراجع البيانات');
      return id ? this.update(id, mapped) : this.create(data, mapped);
    });
    document.querySelector<HTMLButtonElement>('[data-visa-only-template]').onclick = () => this.downloadTemplate();
    document.querySelector<HTMLInputElement>('[data-visa-only-file]').onchange = async event => {
      mapped = [];
      const file = (event.currentTarget as HTMLInputElement).files?.[0];
      const map = document.querySelector<HTMLElement>('[data-visa-only-map]');
      const preview = document.querySelector<HTMLElement>('[data-visa-only-preview]');
      map.replaceChildren();
      preview.replaceChildren();
      if (!file) return;
      try {
        if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 10 * 1024 * 1024) throw new Error('اختر ملف XLSX بحجم لا يتجاوز 10 ميجابايت');
        const [headers, ...rows] = await CommercialData.xlsx(file);
        if (!headers?.length || !rows.length) throw new Error('ملف Excel لا يحتوي على سجلات');
        map.innerHTML = Object.entries(fieldNames).map(([key, aliases]) => {
          const selected = byField(headers, aliases);
          return `<label>${aliases[0]} <select data-map-field="${key}"><option value="-1">بدون عمود</option>${headers.map((header, index) =>
            `<option value="${index}"${index === selected ? ' selected' : ''}>${esc(header)}</option>`).join('')}</select></label>`;
        }).join(' ');
        const refresh = () => {
          const mapping = Object.fromEntries([...map.querySelectorAll('select')].map(select => [select.dataset.mapField, Number(select.value)])) as Mapping;
          mapped = mappedRows(rows, mapping).filter(row => Object.values(row).some(Boolean));
          const reviewed = assessRows(mapped, id);
          const accepted = reviewed.filter(entry => !entry.error);
          const updated = accepted.filter(entry => entry.existing).length;
          preview.innerHTML = `<p>جديد ${accepted.length - updated} · تحديث ${updated} · مستبعد ${reviewed.length - accepted.length}</p>
          <div class="executive-table-scroll"><table class="print-table"><thead><tr><th>الاسم</th><th>الجواز</th><th>المراجعة</th></tr></thead><tbody>
          ${reviewed.map(({row, error, existing}) => `<tr><td>${esc(row.name)}</td><td>${esc(row.passport)}</td><td>${esc(error || (existing ? 'تحديث المراجع' : 'جديد'))}</td></tr>`).join('')}</tbody></table></div>`;
        };
        map.onchange = refresh;
        refresh();
      } catch (error) { preview.textContent = error.message; }
    };
  },

  overview(id: string) {
    UmrahCore_Bridge.require('umrah.visas', 'view');
    const batch = batchFor(id);
    const travelers = travelerIndex();
    const members = groupMembers(id);
    const permitted = UmrahCore_Bridge.can('umrah.visas', 'edit') && AccessControl.canViewCosts();
    const canInvoice = permitted && AccessControl.can('invoices', 'add');
    const salesInvoice = DB.data.invoices.find(invoice => invoice.id === batch.salesInvoiceId && live(invoice));
    const canPrintSale = salesInvoice && AccessControl.can('invoices','print');
    const statusControl = (item: VisaMember) => permitted && item.status !== 'cancelled'
      ? `<select aria-label="حالة التأشيرة" data-visa-only-status="${esc(item.id)}">${['not_started','processing','issued','rejected','cancelled'].map(status =>
        `<option value="${status}"${status === item.status ? ' selected' : ''}>${esc(UmrahCore_visaStatusLabel(status))}</option>`).join('')}</select>`
      : esc(UmrahCore_visaStatusLabel(item.status));
    UmrahCore_Forms.view(batch.name, batch.no, `<div class="quick-actions">
      ${permitted ? '<button type="button" class="btn ghost" data-visa-only-import>استيراد وتحديث</button>' : ''}
      ${canInvoice ? '<button type="button" class="btn ghost" data-visa-only-invoice>مسودة فاتورة بيع</button><button type="button" class="btn ghost" data-visa-only-cost>مسودة فاتورة تكلفة</button>' : ''}
      ${canPrintSale ? '<button type="button" class="btn ghost" data-visa-only-print-invoice="full">فاتورة تفصيلية</button><button type="button" class="btn ghost" data-visa-only-print-invoice="compact">فاتورة مختصرة</button>' : ''}
      <button type="button" class="btn ghost" data-visa-only-print>كشف المجموعة / الملحق</button></div>
      <div class="executive-table-scroll"><table class="print-table"><thead><tr><th>المعتمر</th><th>الجواز</th><th>التأشيرة</th><th>الموفا</th><th>الحالة</th>${AccessControl.canViewCosts() ? '<th>البيع</th><th>التكلفة</th>' : ''}</tr></thead><tbody>
      ${members.map(item => {
        const traveler = travelers.get(item.travelerId);
        return `<tr><td>${esc(traveler?.nameAr || '—')}</td><td>${esc(traveler?.passportNo || '—')}</td><td>${esc(item.visaNo || '—')}</td><td>${esc(item.mofaNo || '—')}</td><td>${statusControl(item)}</td>
          ${AccessControl.canViewCosts() ? `<td>${item.sale == null ? 'غير متوفر' : money(item.sale,batch.currency)}</td><td>${item.cost == null ? 'غير متوفر' : money(item.cost,batch.costCurrency)}</td>` : ''}</tr>`;
      }).join('')}</tbody></table></div>`);
    for (const select of document.querySelectorAll<HTMLSelectElement>('[data-visa-only-status]')) {
      select.onchange = async () => {
        select.disabled = true;
        try {
          const status = select.value;
          await DB.atomicAsync('saveStandaloneVisaStatus', async () => this.setStatus(id, select.dataset.visaOnlyStatus, status), {waitForSave:true});
          if (status === 'cancelled') toast('تم تسجيل الإلغاء. راجع الفواتير المرتبطة لإصدار التسوية اللازمة');
        } catch (error) { toast(error.message, 'error'); }
        this.overview(id);
      };
    }
    const importButton = document.querySelector<HTMLButtonElement>('[data-visa-only-import]');
    if (importButton) importButton.onclick = () => this.open(id);
    for (const selector of ['[data-visa-only-invoice]', '[data-visa-only-cost]']) {
      const invoice = document.querySelector<HTMLButtonElement>(selector);
      if (!invoice) continue;
      invoice.onclick = async () => {
        invoice.disabled = true;
        try {
          const draft = await DB.atomicAsync('saveVisaBatchInvoice', async () => this.draftInvoice(id, selector === '[data-visa-only-cost]'), {waitForSave:true});
          toast(`تم تجهيز المسودة ${draft.no}`);
        } catch (error) { toast(error.message, 'error'); }
        finally { invoice.disabled = false; }
      };
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-visa-only-print-invoice]')) {
      button.onclick = () => {
        try { Print.invoice(salesInvoice.id, button.dataset.visaOnlyPrintInvoice === 'compact'); }
        catch (error) { toast(error.message, 'error'); }
      };
    }
    document.querySelector<HTMLButtonElement>('[data-visa-only-print]').onclick = () => {
      UmrahCore_Bridge.require('umrah.visas', 'print');
      Print.moduleDocument(`كشف ${batch.name}`, `<div class="meta">${esc(batch.no)} · ${esc(batch.externalRef || '')}${canPrintSale ? ' · فاتورة ' + esc(salesInvoice.no) : ''}</div>
        <table><thead><tr><th>المعتمر</th><th>رقم التأشيرة</th><th>الموفا</th><th>الحالة</th></tr></thead><tbody>
        ${members.map(item => `<tr><td>${esc(travelers.get(item.travelerId)?.nameAr || '—')}</td><td>${esc(item.visaNo || '—')}</td><td>${esc(item.mofaNo || '—')}</td><td>${esc(UmrahCore_visaStatusLabel(item.status))}</td></tr>`).join('')}</tbody></table>`);
    };
  },
};
