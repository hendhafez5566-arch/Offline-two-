import { Print, UmrahCore_Forms, UmrahCore_Ops, UmrahCore_visaStatusLabel } from '../late-bindings';
import { Currency } from '../../accounting/currency-periods';
import { CommercialData } from '../../commercial/data-exchange';
import { reportWorkbook } from '../../reports/report-workbook';
import { AccessControl } from '../../security/access-control';
import { Store } from '../../ui/store-view';
import { esc, live, money, toast } from '../runtime';
import { UmrahCore_Bridge } from './data';
import { VisaOnly, assessRows, batchFor, groupMembers, travelerIndex } from './visa-only';
import type { Row, VisaMember } from './visa-only';

const fieldNames = {
  name: ['الاسم', 'اسم المعتمر', 'name', 'traveler name'],
  passport: ['رقم الجواز', 'جواز السفر', 'passport', 'passport number'],
  visa: ['رقم التأشيرة', 'تأشيرة', 'visa', 'visa number'],
  mofa: ['الموفا', 'رقم الموفا', 'mofa', 'mofa number'],
  sale: ['سعر البيع', 'sale', 'sale price'],
  cost: ['التكلفة', 'cost', 'cost price'],
  reference: ['المرجع الخارجي', 'reference', 'external reference'],
} as const;

type Mapping = Record<keyof Row, number>;
const byField = (headers: string[], aliases: readonly string[]) => headers.findIndex(header => aliases.some(alias => CommercialData.norm(header) === CommercialData.norm(alias)));

function mappedRows(input: unknown[][], mapping: Mapping) {
  return input.map(row => Object.fromEntries(Object.entries(mapping).map(([key, index]) => [key, String(row[index] ?? '').trim()])) as Row);
}

export const VisaOnlyView = {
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
      <label class="field">الوكيل السعودي<select name="providerId" required><option value="">اختر</option>${options(Store.get('suppliers'))}</select></label>
      <label class="field">الشركة المصرية أو المندوب<select name="party" required><option value="">اختر</option>
      <optgroup label="العملاء">${options(Store.get('customers'), 'customer')}</optgroup><optgroup label="المندوبون">${options(Store.get('agents'), 'agent')}</optgroup></select></label>
      <label class="field">عملة البيع<select name="currency">${currencies}</select></label>
      <label class="field">عملة التكلفة<select name="costCurrency">${currencies}</select></label>
      <label class="field">تاريخ الإرسال<input name="submittedAt" type="date"></label>`;
    UmrahCore_Forms.open(id ? 'استيراد إلى مجموعة تأشيرات' : 'مجموعة تأشيرات فقط', 'اختر ملف Excel وراجع مطابقة الأعمدة قبل الحفظ.', `<div class="form-grid">
      ${fields}<label class="field full">ملف Excel<input type="file" data-visa-only-file accept=".xlsx"></label>
      <button type="button" class="btn ghost" data-visa-only-template>تنزيل نموذج Excel</button>
      <div class="field full" data-visa-only-map></div><div class="field full" data-visa-only-preview aria-live="polite"></div></div>`, data => {
      if (!mapped.length) throw new Error('اختر ملف Excel وراجع البيانات');
      return id ? VisaOnly.update(id, mapped) : VisaOnly.create(data, mapped);
    });
    document.querySelector<HTMLButtonElement>('[data-visa-only-template]').addEventListener('click', () => this.downloadTemplate());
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
    const salesInvoice = Store.get('invoices').find(invoice => invoice.id === batch.salesInvoiceId && live(invoice));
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
          await Store.atomicAsync('saveStandaloneVisaStatus', async () => VisaOnly.setStatus(id, select.dataset.visaOnlyStatus, status), {waitForSave:true});
          if (status === 'cancelled') toast('تم تسجيل الإلغاء. راجع الفواتير المرتبطة لإصدار التسوية اللازمة');
        } catch (error) { toast(error.message, 'error'); }
        this.overview(id);
      };
    }
    const importButton = document.querySelector<HTMLButtonElement>('[data-visa-only-import]');
    if (importButton) importButton.addEventListener('click', () => this.open(id));
    for (const selector of ['[data-visa-only-invoice]', '[data-visa-only-cost]']) {
      const invoice = document.querySelector<HTMLButtonElement>(selector);
      if (!invoice) continue;
      invoice.addEventListener('click', async () => {
        invoice.disabled = true;
        try {
          const draft = await Store.atomicAsync('saveVisaBatchInvoice', async () => VisaOnly.draftInvoice(id, selector === '[data-visa-only-cost]'), {waitForSave:true});
          toast(`تم تجهيز المسودة ${draft.no}`);
        } catch (error) { toast(error.message, 'error'); }
        finally { invoice.disabled = false; }
      });
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-visa-only-print-invoice]')) {
      button.addEventListener('click', () => {
        try { Print.invoice(salesInvoice.id, button.dataset.visaOnlyPrintInvoice === 'compact'); }
        catch (error) { toast(error.message, 'error'); }
      });
    }
    document.querySelector<HTMLButtonElement>('[data-visa-only-print]').addEventListener('click', () => {
      UmrahCore_Bridge.require('umrah.visas', 'print');
      Print.moduleDocument(`كشف ${batch.name}`, `<div class="meta">${esc(batch.no)} · ${esc(batch.externalRef || '')}${canPrintSale ? ' · فاتورة ' + esc(salesInvoice.no) : ''}</div>
        <table><thead><tr><th>المعتمر</th><th>رقم التأشيرة</th><th>الموفا</th><th>الحالة</th></tr></thead><tbody>
        ${members.map(item => `<tr><td>${esc(travelers.get(item.travelerId)?.nameAr || '—')}</td><td>${esc(item.visaNo || '—')}</td><td>${esc(item.mofaNo || '—')}</td><td>${esc(UmrahCore_visaStatusLabel(item.status))}</td></tr>`).join('')}</tbody></table>`);
    });
  },
};
