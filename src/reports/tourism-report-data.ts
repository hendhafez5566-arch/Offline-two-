import { Accounting } from '../accounting/engine';
import { invoiceBalancesAt } from './invoice-balances-at';
import { Actions } from '../core/late-bindings';
import { BranchScope } from '../commercial/product';
import { sl } from '../core/runtime';
import { DB } from '../persistence/browser-store';
import { AccessControl } from '../security/access-control';
import type { ReportCell, ReportFilters, ReportResult } from './professional-data';

export const tourismReports = {
  visaReconciliation: 'مطابقة التأشيرات والفواتير',
  visaGroups: 'كشف مجموعات التأشيرات',
  visaGroupFinance: 'الموقف المالي لمجموعات التأشيرات',
  egyptianPartners: 'الشركات المصرية والمندوبون',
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
  if (type === 'visaGroupFinance' || type === 'egyptianPartners') {
    AccessControl.requireCosts();
    AccessControl.require('invoices','view');
    const available = selected.filter(batch => batch.kind === 'visaOnly');
    const invoiceIds = new Set(available.flatMap(batch => [batch.salesInvoiceId,batch.supplierInvoiceId]).filter(Boolean));
    const metrics = invoiceBalancesAt(filters.to,branch);
    const invoices = DB.data.invoices.filter(invoice => scope(invoice) && invoiceIds.has(invoice.id) && metrics.has(invoice.id));
    const index = new Map(invoices.map(invoice => [invoice.id, invoice]));
    const noteOwners = new Map(DB.data.invoiceAdjustments.map(note => [note.id,note.invoiceId]));
    const accounts = new Map(DB.data.accounts.map(account => [account.id,account]));
    const ledger = new Map<string,number>();
    const journals = new Map(DB.data.journals.map(row => [row.id,row]));
    for (const line of Accounting.lines('',filters.to,{branchId:branch})) {
      const source = line.refType === 'reversal' ? journals.get(line.refId) : line;
      const owner = source?.refType === 'invoice' ? source.refId : source?.refType === 'invoice-adjustment' ? noteOwners.get(source.refId) : '';
      if (!index.has(owner) || !['expense','revenue'].includes(accounts.get(line.accountId)?.type)) continue;
      ledger.set(owner,(ledger.get(owner)||0) + line.baseCredit - line.baseDebit);
    }
    const details: ReportCell[][] = [];
    const links: string[] = [];
    const parties = new Map<string,{party:string;currency:string;groups:number;travelers:number;issued:number;net:number;paid:number;due:number}>();
    const base = DB.data.settings.baseCurrency;
    for (const batch of available) {
      const members = groups.get(batch.id) || [];
      const sale = index.get(batch.salesInvoiceId);
      const purchase = index.get(batch.supplierInvoiceId);
      const sold = sale ? metrics.get(sale.id) : null;
      const bought = purchase ? metrics.get(purchase.id) : null;
      const name = Actions.partyName(batch.partyType,batch.partyId);
      const issued = members.filter(item => item.status === 'issued').length;
      const key = [batch.partyType,batch.partyId,batch.currency].join('|');
      const group = parties.get(key) || {party:name,currency:batch.currency,groups:0,travelers:0,issued:0,net:0,paid:0,due:0};
      group.groups++;
      group.travelers += members.length;
      group.issued += issued;
      group.net += sold?.net || 0;
      group.paid += sold?.allocated || 0;
      group.due += sold?.remaining || 0;
      parties.set(key,group);
      details.push([sale?.no || '—', batch.no,name,members.length,issued,batch.currency,sold?.net ?? 'غير مثبت',sold?.allocated ?? '—',sold?.remaining ?? '—',
        batch.costCurrency,bought?.net ?? 'غير مثبت',bought?.allocated ?? '—',bought?.remaining ?? '—',
        sale && purchase ? (ledger.get(sale.id)||0) + (ledger.get(purchase.id)||0) : 'غير متوفر']);
      links.push(sale?.id || '');
    }
    const table = {title:'المجموعات المستقلة وحركة فواتيرها حتى ' + filters.to,
      headers:['فاتورة البيع','المجموعة','الطرف','الأفراد','صادرة','عملة البيع','البيع الصافي','المحصل','متبقي العملاء','عملة التكلفة','التكلفة المفوترة','المسدد للوكيل','متبقي الوكيل','مجمل الربح ' + base],
      rows:details, links};
    return type === 'visaGroupFinance' ? {title:tourismReports.visaGroupFinance,summary:table} : {
      title:tourismReports.egyptianPartners,
      summary:{title:'الشركات والمندوبون حسب عملة التعامل',headers:['الطرف','العملة','المجموعات','المعتمرون','صادرة','البيع الصافي','المحصل','المتبقي'],
        rows:Array.from(parties.values(),group=>[group.party,group.currency,group.groups,group.travelers,group.issued,group.net,group.paid,group.due])},
      detail:table,
    };
  }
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
  const postedInvoices = invoiceBalancesAt(filters.to,branch);
  const invoices = new Map(DB.data.invoices.filter(invoice => scope(invoice) && postedInvoices.has(invoice.id)).map(x => [x.id, x]));
  const supplierBookings = new Set((DB.data.umrahSupplierCommitments || []).filter(scope)
    .filter(c => c.category === 'visa' && invoices.get(c.hostInvoiceId)?.kind === 'supplier').map(c => c.bookingId));
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  let issued = 0, invoiced = 0, missingInvoice = 0, missingCost = 0, unissuedInvoiced = 0, duplicate = 0, cancelled = 0, quantityMismatch = 0, unverifiableQuantity = 0;
  for (const batch of selected) {
    const members = groups.get(batch.id) || [];
    const dedicatedSale = invoices.get(batch.salesInvoiceId);
    if (dedicatedSale?.kind === 'customer' && dedicatedSale.sourceType === 'visa-batch' && dedicatedSale.sourceId === batch.id) {
      const lineIds = new Set(dedicatedSale.lines.map((line: {id:string}) => line.id));
      const linkedMembers = members.filter(member => member.salesInvoiceId === dedicatedSale.id);
      const validLineIds = new Set(linkedMembers.filter(member => lineIds.has(member.salesLineId)).map(member => member.salesLineId));
      const quantity = dedicatedSale.lines.reduce((sum: number,line: {qty:number}) => sum + (Number(line.qty) || 0),0);
      const unknownLinks = linkedMembers.length !== validLineIds.size;
      if (unknownLinks || linkedMembers.length !== quantity) {
        quantityMismatch++;
        rows.push([dedicatedSale.no, batch.no, '—', '—', sl(batch.status),
          `كمية فاتورة المجموعة: ${quantity}؛ الأفراد المرتبطون: ${linkedMembers.length}؛ البنود المرتبطة دون تكرار: ${validLineIds.size}`]);
        links.push(dedicatedSale.id);
      }
    } else if (members.some(member => invoices.get(member.salesInvoiceId || bookings.get(member.bookingId)?.hostInvoiceId)?.kind === 'customer')) {
      // A package invoice can include lodging and flights; its total quantity is not a visa count.
      unverifiableQuantity++;
    }
    for (const item of members) {
      const booking = bookings.get(item.bookingId);
      const sale = invoices.get(item.salesInvoiceId || booking?.hostInvoiceId);
      const posted = sale?.kind === 'customer';
      const costInvoice = invoices.get(item.supplierInvoiceId);
      const costRecorded = supplierBookings.has(item.bookingId) || costInvoice?.kind === 'supplier';
      const number = String(item.visaNo || '').trim();
      const exceptions: string[] = [];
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
      headers: ['صادرة', 'مرتبطة بفواتير', 'تحتاج إثبات بيع', 'التكلفة غير مثبتة', 'مفوترة قبل الإصدار', 'أرقام مكررة', 'إلغاءات للمراجعة', 'اختلاف كمية الفاتورة المستقلة', 'مجموعات تتطلب تحقق كمية يدويًا'],
      rows: [[issued, invoiced, missingInvoice, missingCost, unissuedInvoiced, duplicate, cancelled, quantityMismatch, unverifiableQuantity]],
    },
    detail: { title: 'الحالات التي تحتاج مراجعة', headers: ['الفاتورة', 'المجموعة', 'المعتمر', 'رقم التأشيرة', 'الحالة', 'المراجعة'], rows, links },
  };
}
