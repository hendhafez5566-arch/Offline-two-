import { travelRegisters } from '../reports/travel-registers';
import { CommercialData } from '../commercial/data-exchange';
import { Store } from './store-view';
import { BranchScope } from '../commercial/product';
import { Currency } from '../accounting/currency-periods';
import { esc, fmt, icon, today, toast } from '../core/runtime';
import { Print } from '../reports/printing';
import { professionalReport, professionalReports, shiftReportDate } from '../reports/professional-data';
import type { ReportTable } from '../reports/professional-data';
import { reportWorkbook } from '../reports/report-workbook';
import { AccessControl } from '../security/access-control';
import { UI } from './ui';

function dateRange(preset: string, date: string) {
  const monthStart = date.slice(0, 7) + '-01';
  const weekStart = shiftReportDate(date, -(new Date(date + 'T00:00:00Z').getUTCDay() + 1) % 7);
  const lastMonthEnd = shiftReportDate(monthStart, -1);
  switch (preset) {
    case 'today': return [date, date];
    case 'yesterday': {
      const yesterday = shiftReportDate(date, -1);
      return [yesterday, yesterday];
    }
    case 'week': return [weekStart, date];
    case 'lastWeek': return [shiftReportDate(weekStart, -7), shiftReportDate(weekStart, -1)];
    case 'lastMonth': return [lastMonthEnd.slice(0, 7) + '-01', lastMonthEnd];
    case 'year': return [date.slice(0, 4) + '-01-01', date];
    case 'all': return ['', date];
    default: return [monthStart, date];
  }
}

const reportDocuments = {
  invoice: { permission:'invoices', rows:() => Store.data().invoices, open:(id:string) => Print.invoice(id) },
  receipt: { permission:'receipts', rows:() => Store.data().receipts, open:(id:string) => Print.voucher('receipt',id) },
  payment: { permission:'payments', rows:() => Store.data().payments, open:(id:string) => Print.voucher('payment',id) },
  expense: { permission:'expenses', rows:() => Store.data().expenses, open:(id:string) => Print.expense(id) },
  quotation: { permission:'quotations', rows:() => Store.data().quotations, open:(id:string) => Print.quotation(id) },
  purchaseOrder: { permission:'purchaseorders', rows:() => Store.data().purchaseOrders, open:(id:string) => Print.purchaseOrder(id) },
  transfer: { permission:'treasury', rows:() => Store.data().transfers, open:(id:string) => Print.transfer(id) },
  journal: { permission:'journal', rows:() => Store.data().journals, open:(id:string) => Print.journal(id) },
};

function reportDocument(reference: string) {
  const separator = reference.indexOf(':');
  const kind = separator < 0 ? 'invoice' : reference.slice(0,separator);
  const id = separator < 0 ? reference : reference.slice(separator + 1);
  if (!id || !Object.prototype.hasOwnProperty.call(reportDocuments,kind)) return;
  const document = reportDocuments[kind as keyof typeof reportDocuments];
  if (!AccessControl.can(document.permission,'print')) return;
  return { document, id };
}

function tableMarkup(table: ReportTable) {
  const rows = table.rows.map((row, index) => `<tr>${row.map((value, column) => {
    const cell = typeof value === 'number' ? `<bdi dir="ltr">${fmt(value)}</bdi>` : esc(value);
    const reference = column === (table.linkColumn ?? 0) ? table.links?.[index] : '';
    const linked = reference && reportDocument(reference);
    return `<td>${linked ? `<span class="report-printed-reference">${cell}</span><button type="button" class="btn small ghost report-screen-only" data-report-invoice="${esc(reference)}">${cell}</button>` : cell}</td>`;
  }).join('')}</tr>`).join('');
  const dense = table.headers.length > 4;
  return `<section class="executive-report-table${dense ? ' executive-report-dense' : ''}"><h3>${esc(table.title)}</h3><div class="executive-table-scroll"${dense ? ` tabindex="0" role="region" aria-label="${esc(table.title)}"` : ''}><table class="print-table"><thead><tr>${table.headers.map(header => `<th scope="col">${/^\d+–\d+$/.test(header) ? `<bdi dir="ltr">${esc(header)}</bdi>` : esc(header)}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${table.headers.length}">لا توجد بيانات للفترة المحددة</td></tr>`}</tbody></table></div></section>`;
}

export function openProfessionalReport(type: string) {
  AccessControl.require('reports', 'print');
  const modal = document.getElementById('modal');
  const form = document.getElementById('modalForm') as HTMLFormElement;
  document.getElementById('modalTitle').textContent = professionalReports[type];
  document.getElementById('modalSubtitle').textContent = 'حدد الفترة وطريقة العرض';
  document.getElementById('modalIcon').innerHTML = icon('reports');
  document.getElementById('modalSubmitText').textContent = 'عرض التقرير';
  const day = today();
  const singleDay = ['arAging', 'apAging', 'dailyClosing','balance','exposure'].includes(type);
  const hasCurrency = (singleDay && type !== 'balance') || ['expenses','commissions','collections','payments','taxDetail','saudiAgent','treasuryDaily'].includes(type);
  const branch = BranchScope.currentId();
  const recordOptions = (records, prefix='') => records.filter(row => !branch || !row.branchId || row.branchId === branch)
    .map(row => `<option value="${esc(prefix + row.id)}">${esc(row.name || row.no)}</option>`).join('');
  const options = [
    ['today', 'اليوم'], ['yesterday', 'أمس'], ['week', 'هذا الأسبوع'], ['lastWeek', 'الأسبوع السابق'],
    ['month', 'هذا الشهر'], ['lastMonth', 'الشهر السابق'], ['year', 'هذا العام'], ['all', 'من البداية'], ['custom', 'فترة مخصصة'],
  ];
  document.getElementById('modalBody').innerHTML = `<div class="form-grid">
    ${singleDay ? '' : `<label class="field full">الفترة<select name="preset">${options.map(([value, label]) => `<option value="${value}"${value === 'month' ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    <label class="field">من<input type="date" name="from" value="${dateRange('month', day)[0]}"></label>`}
    <label class="field">${type === 'dailyClosing' ? 'يوم الإغلاق' : 'حتى تاريخ'}<input type="date" name="to" required value="${day}"></label>
    ${hasCurrency ? `<label class="field">العملة<select name="currency"><option value="">كل العملات</option>${Currency.active().map(c => `<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('')}</select></label>` : ''}
    ${type === 'apAging' ? `<label class="field">المورد<select name="party"><option value="">كل الموردين</option>${recordOptions(Store.get('suppliers'),'supplier|')}</select></label>` : ''}
    ${type === 'arAging' ? `<label class="field">العميل أو المندوب<select name="party"><option value="">كل الأطراف</option>
      <optgroup label="العملاء">${recordOptions(Store.get('customers'),'customer|')}</optgroup><optgroup label="المندوبون">${recordOptions(Store.get('agents'),'agent|')}</optgroup></select></label>` : ''}
    ${type === 'saudiAgent' ? `<label class="field full">الوكيل السعودي<select name="providerId" required><option value="">اختر الوكيل من الموردين</option>${recordOptions(Store.get('suppliers'))}</select></label><label class="field full">كشف خارجي للمطابقة (اختياري)<input type="file" name="externalStatement" accept=".xlsx"><small>المرجع، العملة، مدين، دائن بحسب كشف الوكيل</small></label>` : ''}
    ${['seasonPerformance','programProfitability'].includes(type) ? `<label class="field">الموسم<select name="seasonId"><option value="">كل المواسم</option>${recordOptions(Store.get('umrahSeasons'))}</select></label>
    <label class="field">البرنامج<select name="programId"><option value="">كل البرامج</option>${recordOptions(Store.get('umrahPrograms'))}</select></label>
    <label class="field">الترتيب<select name="sort"><option value="date">تاريخ السفر</option><option value="profit">الأعلى ربحًا</option><option value="debt">الأعلى مديونية</option></select></label>` : ''}
    ${Object.prototype.hasOwnProperty.call(travelRegisters,type) ? `<label class="field">البرنامج<select name="programId"><option value="">كل البرامج</option>${recordOptions(Store.get('umrahPrograms'))}</select></label>` : ''}
    <label class="field">العرض<select name="detail"><option value="yes">الملخص والتفاصيل</option><option value="no">ملخص إداري</option></select></label>
    <label class="field">الطباعة<select name="ink"><option value="color">ملونة</option><option value="economy">اقتصادية</option></select></label>
    <button type="reset" class="btn ghost">إعادة ضبط الفلاتر</button></div>`;
  const from = form.elements.namedItem('from') as HTMLInputElement | null;
  const to = form.elements.namedItem('to') as HTMLInputElement;
  const preset = form.elements.namedItem('preset') as HTMLSelectElement | null;
  if (preset) {
    preset.onchange = () => {
      if (preset.value !== 'custom') [from.value, to.value] = dateRange(preset.value, day);
    };
    for (const input of [from, to]) input.oninput = () => { preset.value = 'custom'; };
  }
  modal.classList.add('show');
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      const data = new FormData(form);
      const filters = { from: from?.value || '', to: to.value, currency: String(data.get('currency') || ''), programId: String(data.get('programId') || ''), seasonId: String(data.get('seasonId') || ''), sort: String(data.get('sort') || ''), providerId: String(data.get('providerId') || ''), party: String(data.get('party') || '') };
      const file = data.get('externalStatement');
      if (type === 'saudiAgent' && file instanceof File && file.size) {
        if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 10 * 1024 * 1024) throw new Error('اختر ملف XLSX بحجم لا يتجاوز 10 ميجابايت');
        const [headers, ...records] = await CommercialData.xlsx(file);
        const columns = [['المرجع','رقم المستند','reference'],['العملة','currency'],['مدين','debit'],['دائن','credit']]
          .map(aliases => headers?.findIndex(header => aliases.some(alias => CommercialData.norm(header) === CommercialData.norm(alias))) ?? -1);
        if (columns.some(index => index < 0) || !records.length) throw new Error('يجب أن يحتوي الكشف على المرجع والعملة والمدين والدائن');
        Object.assign(filters, {externalStatement: records.filter(row => row.some(Boolean)).map((row, index) => {
          const [reference, currency, debit, credit] = columns.map(column => String(row[column] || '').trim());
          if (!reference || !/^[A-Z]{3}$/i.test(currency) || ![debit, credit].every(value => Number.isFinite(Number(value)) && Number(value) >= 0)) {
            throw new Error(`بيانات غير صالحة في السطر ${index + 2}`);
          }
          return {reference,currency:currency.toUpperCase(),debit:Number(debit),credit:Number(credit)};
        })});
      }
      const result = professionalReport(type, filters);
      const actor = AccessControl.currentUser()?.id;
      const validate = () => {
        AccessControl.require('reports', 'print');
        if (actor !== AccessControl.currentUser()?.id || branch !== BranchScope.currentId()) throw new Error('أعد فتح التقرير بعد تغيير المستخدم أو الفرع');
        professionalReport(type, filters);
      };
      const detailed = data.get('detail') === 'yes';
      const economy = data.get('ink') === 'economy';
      const selected = detailed ? result : { ...result, detail: undefined, evidence: undefined };
      const period = singleDay ? filters.to : `${filters.from || 'البداية'} — ${filters.to}`;
      const render = () => {
        const tools = AccessControl.can('reports','export')
          ? '<div class="report-screen-only report-preview-actions"><button type="button" class="btn ghost" data-report-xlsx>تصدير Excel</button></div>' : '';
        Print.show(Print.wrap(result.title, `<div class="print-meta"><b>الفترة</b> <bdi>${esc(period)}</bdi></div>`, `${tools}<div class="${economy ? 'executive-economy' : ''}">${tableMarkup(selected.summary)}${selected.detail ? tableMarkup(selected.detail) : ''}${selected.evidence ? tableMarkup(selected.evidence) : ''}</div>`), {
          type:'professionalReport', validate, supplierShare: type === 'saudiAgent' && !(file instanceof File && file.size) ? filters.providerId : '',
          orientation: Math.max(selected.summary.headers.length, selected.detail?.headers.length || 0) > 10 ? 'landscape' : undefined,
        });
        const preview = document.getElementById('printBody');
        preview.querySelector('[data-report-xlsx]')?.addEventListener('click', () => {
          try {
            validate();
            AccessControl.require('reports','export');
            const bytes = reportWorkbook(selected);
            const path = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
            const anchor = document.createElement('a');
            anchor.href = path;
            anchor.download = `${result.title}-${filters.to}.xlsx`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(path), 5000);
          } catch (error) { toast(error.message, 'error'); }
        });
        for (const button of preview.querySelectorAll<HTMLButtonElement>('[data-report-invoice]')) {
          button.addEventListener('click', () => {
            try {
              validate();
              const link = reportDocument(button.dataset.reportInvoice);
              const record = link?.document.rows().find(row => row.id === link.id);
              if (!record || (branch && record.branchId && record.branchId !== branch)) throw new Error('المستند غير متاح في الفرع الحالي');
              link.document.open(link.id);
            }
            catch (error) { toast(error.message, 'error'); }
          });
        }
      };
      UI.closeModal(true);
      render();
    } catch (error) { toast(error.message, 'error'); }
  };
}
