import { BranchScope } from '../commercial/product';
import { sl } from '../core/runtime';
import { DB } from '../persistence/browser-store';
import { AccessControl } from '../security/access-control';
import type { ReportCell, ReportFilters, ReportResult } from './professional-data';

export const tourismReports = {
  visaReconciliation: 'مطابقة التأشيرات والفواتير',
  visaGroups: 'كشف مجموعات التأشيرات',
};

export function tourismReport(type: string, filters: ReportFilters): ReportResult {
  AccessControl.require('umrah-visas', 'view');
  const branch = BranchScope.currentId();
  const scope = (record: { branchId?: string }) => !branch || !record.branchId || record.branchId === branch;
  const range = (date: string) => Boolean(date) && (!filters.from || date >= filters.from) && date <= filters.to;
  const programs = new Map(DB.data.umrahPrograms.filter(scope).map(x => [x.id, x]));
  const batches = new Map(DB.data.umrahVisaBatches.filter(scope).map(x => [x.id, x]));
  const travelers = new Map(DB.data.umrahTravelers.filter(scope).map(x => [x.id, x]));
  const bookings = new Map(DB.data.umrahBookings.filter(scope).map(x => [x.id, x]));
  const items = DB.data.umrahVisaItems.filter(item => scope(item) && item.active !== false && batches.has(item.batchId));
  const groups = new Map<string, typeof items>();
  const references = new Map<string, number>();
  for (const item of items) {
    const group = groups.get(item.batchId) || [];
    group.push(item);
    groups.set(item.batchId, group);
    const number = String(item.visaNo || '').trim();
    if (number && item.status !== 'cancelled') references.set(number, (references.get(number) || 0) + 1);
  }
  const selected = [...batches.values()].filter(batch => range(batch.submittedAt || String(batch.createdAt || '').slice(0, 10)));
  if (type === 'visaGroups') {
    const rows = selected.map(batch => {
      const members = groups.get(batch.id) || [];
      const issued = members.filter(x => x.status === 'issued').length;
      const rejected = members.filter(x => x.status === 'rejected').length;
      const cancelled = members.filter(x => x.status === 'cancelled').length;
      return [batch.no, programs.get(batch.programId)?.name || batch.name || 'غير متوفر', batch.submittedAt || '—', members.length, issued, members.length - issued - rejected - cancelled, rejected, cancelled, sl(batch.status)];
    });
    return { title: tourismReports.visaGroups, summary: { title: 'الدفعات بحسب تاريخ الإرسال أو الإنشاء', headers: ['المجموعة', 'البرنامج', 'الإرسال', 'الأفراد', 'صادرة', 'معلقة', 'مرفوضة', 'ملغاة', 'الحالة'], rows } };
  }
  AccessControl.require('invoices', 'view');
  AccessControl.requireCosts();
  const invoices = new Map(DB.data.invoices.filter(scope).map(x => [x.id, x]));
  const supplierBookings = new Set((DB.data.umrahSupplierCommitments || []).filter(scope)
    .filter(c => c.category === 'visa' && c.hostInvoiceId && invoices.has(c.hostInvoiceId))
    .filter(c => {
      const invoice = invoices.get(c.hostInvoiceId);
      return invoice.status !== 'draft' && invoice.status !== 'void' && invoice.status !== 'cancelled';
    }).map(c => c.bookingId));
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  let issued = 0, invoiced = 0, missingInvoice = 0, missingCost = 0, unissuedInvoiced = 0, duplicate = 0, cancelled = 0;
  for (const batch of selected) {
    for (const item of groups.get(batch.id) || []) {
      const booking = bookings.get(item.bookingId);
      const sale = invoices.get(item.salesInvoiceId || booking?.hostInvoiceId);
      const posted = sale?.kind === 'customer' && !['draft', 'void', 'cancelled'].includes(sale.status);
      const costInvoice = invoices.get(item.supplierInvoiceId);
      const costRecorded = supplierBookings.has(item.bookingId) || (costInvoice?.kind === 'supplier' && !['draft', 'void', 'cancelled'].includes(costInvoice.status));
      const number = String(item.visaNo || '').trim();
      const exceptions = [];
      if (item.status === 'cancelled' || batch.status === 'cancelled') {
        if (posted || costRecorded) { cancelled++; exceptions.push('تحتاج مراجعة تسوية الإلغاء'); }
      } else if (item.status === 'issued') {
        issued++;
        if (posted) invoiced++;
        else { missingInvoice++; exceptions.push('تحتاج إثبات بيع'); }
        if (!costRecorded) { missingCost++; exceptions.push('تكلفة التأشيرة غير مثبتة'); }
      } else if (posted) {
        unissuedInvoiced++;
        exceptions.push('الفاتورة مرتبطة بحجز وتأشيرة قيد الإجراء');
      }
      if (number && (references.get(number) || 0) > 1) {
        duplicate++;
        exceptions.push('رقم تأشيرة مكرر');
      }
      if (exceptions.length) {
        rows.push([posted ? sale.no : '—', batch.no, travelers.get(item.travelerId)?.nameAr || 'غير متوفر', number || '—', sl(item.status), exceptions.join('، ')]);
        links.push(posted ? sale.id : '');
      }
    }
  }
  return {
    title: tourismReports.visaReconciliation,
    summary: {
      title: 'ملخص مطابقة الدفعات',
      headers: ['صادرة', 'مرتبطة بفواتير', 'تحتاج إثبات بيع', 'التكلفة غير مثبتة', 'مفوترة قبل الإصدار', 'أرقام مكررة', 'إلغاءات للمراجعة'],
      rows: [[issued, invoiced, missingInvoice, missingCost, unissuedInvoiced, duplicate, cancelled]],
    },
    detail: { title: 'الحالات التي تحتاج مراجعة', headers: ['الفاتورة', 'المجموعة', 'المعتمر', 'رقم التأشيرة', 'الحالة', 'المراجعة'], rows, links },
  };
}
