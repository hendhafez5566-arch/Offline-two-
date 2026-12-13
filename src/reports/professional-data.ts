import { tourismReport, tourismReports } from './tourism-report-data';
import { Accounting } from '../accounting/engine';
import { Invoices } from '../accounting/invoices';
import { BranchScope } from '../commercial/product';
import { Actions } from '../core/late-bindings';
import { EPS, Money, sl } from '../core/runtime';
import { DB } from '../persistence/browser-store';
import { AccessControl } from '../security/access-control';

export type ReportCell = string | number;
export type ReportTable = { title: string; headers: string[]; rows: ReportCell[][]; links?: string[] };
export type ReportResult = { title: string; summary: ReportTable; detail?: ReportTable };
export type ReportFilters = { from: string; to: string; currency: string };

export const professionalReports = {
  ...tourismReports,
  executive: 'الموقف المالي للشركة',
  dailyClosing: 'الإغلاق اليومي',
  staffActivity: 'رقابة الموظفين',
  serviceLedger: 'أداء الخدمات السياحية',
  managerExceptions: 'المتابعة الإدارية والاستثناءات',
  arAging: 'أعمار مديونيات العملاء والمندوبين',
  apAging: 'أعمار مستحقات الموردين',
  trial: 'ميزان المراجعة',
};

export function shiftReportDate(date: string, days: number) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function movements(from: string, to: string) {
  return Accounting.lines(from, to, { branchId: BranchScope.currentId() });
}

function originalReferences(lines: ReturnType<typeof movements>) {
  const journals = new Map(DB.data.journals.map(j => [j.id, j]));
  return lines.map(line => {
    const original = line.refType === 'reversal' ? journals.get(line.refId) : undefined;
    return { ...line, sourceType: original?.refType || line.refType, sourceId: original?.refId || line.refId };
  });
}

function trial({ from, to }: ReportFilters): ReportResult {
  AccessControl.require('trial', 'print');
  AccessControl.requireCosts();
  const totals = new Map<string, [number, number, number]>();
  for (const line of movements('', to)) {
    const amounts = totals.get(line.accountId) || [0, 0, 0];
    if (from && line.date < from) amounts[0] += line.baseDebit - line.baseCredit;
    else {
      amounts[1] += line.baseDebit;
      amounts[2] += line.baseCredit;
    }
    totals.set(line.accountId, amounts);
  }
  const rows = DB.data.accounts.filter(a => a.posting !== false).map(account => {
    const [opening, debit, credit] = totals.get(account.id) || [0, 0, 0];
    const close = opening + debit - credit;
    return [account.id, account.name, Math.max(0, opening), Math.max(0, -opening), debit, credit, Math.max(0, close), Math.max(0, -close)];
  });
  const sums = Array.from({ length: 6 }, (_, index) => rows.reduce((sum, row) => sum + Number(row[index + 2]), 0));
  const headers = ['افتتاحي مدين', 'افتتاحي دائن', 'حركة مدين', 'حركة دائن', 'ختامي مدين', 'ختامي دائن'];
  return {
    title: professionalReports.trial,
    summary: { title: 'الإجماليات — ' + DB.data.settings.baseCurrency, headers, rows: [sums] },
    detail: { title: 'أرصدة الحسابات', headers: ['الكود', 'الحساب', ...headers], rows },
  };
}

function aging(kind: 'customer' | 'supplier', { to, currency }: ReportFilters): ReportResult {
  if (kind === 'supplier') AccessControl.requireCosts();
  const title = kind === 'supplier' ? professionalReports.apAging : professionalReports.arAging;
  const activeReferences = new Map<string, number>();
  const visited = new Set<string>();
  for (const line of originalReferences(movements('', to))) {
    if (visited.has(line.journalId)) continue;
    visited.add(line.journalId);
    const key = line.sourceType + '|' + line.sourceId;
    const factor = line.refType === 'reversal' ? -1 : 1;
    activeReferences.set(key, (activeReferences.get(key) || 0) + factor);
  }
  const adjustments = new Map<string, number>();
  const applied = new Map<string, number>();
  const add = (map: Map<string, number>, id: string, amount: number) => map.set(id, (map.get(id) || 0) + amount);
  const effective = (type: string, id: string) => (activeReferences.get(type + '|' + id) || 0) > 0;
  for (const [type, records, field] of [
    ['receipt', DB.data.receipts, 'allocations'],
    ['payment', DB.data.payments, 'allocations'],
    ['party-netting', DB.data.partyNettings, 'invoiceAllocations'],
    ['customer-settlement', DB.data.customerSettlements, 'invoiceAllocations'],
  ] as const) {
    for (const record of records || []) {
      if (record.date > to) continue;
      // Advances attached to an older voucher are posted as a separate settlement.
      for (const allocation of record[field] || []) {
        const appliedType = type === 'payment' ? 'payment-advance-apply' : 'receipt-advance-apply';
        const active = allocation.source === 'advance'
          ? (!allocation.appliedAt || allocation.appliedAt <= to) && effective(appliedType, record.id)
          : effective(type, record.id);
        if (active) add(applied, allocation.invoiceId, Number(allocation.invoiceAmount) || 0);
      }
    }
  }
  for (const adjustment of DB.data.invoiceAdjustments) {
    if (adjustment.date > to || !effective('invoice-adjustment', adjustment.id)) continue;
    add(adjustments, adjustment.invoiceId, Number(adjustment.effect) || 0);
    add(applied, adjustment.invoiceId, -(Number(adjustment.advanceEffect) || 0));
  }
  const groups = new Map<string, number[]>();
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  for (const invoice of DB.data.invoices) {
    if (invoice.kind !== kind || invoice.date > to || (currency && currency !== invoice.currency) || !effective('invoice', invoice.id)) continue;
    const net = Money.round(Math.max(0, Invoices.total(invoice) + (adjustments.get(invoice.id) || 0)), invoice.currency);
    const paid = Money.round(Math.max(0, applied.get(invoice.id) || 0), invoice.currency);
    const outstanding = Money.round(Math.max(0, net - paid), invoice.currency);
    const due = invoice.dueDate || invoice.date;
    const days = Math.round((Date.parse(to) - Date.parse(due)) / 86400000);
    const band = days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
    const totals = groups.get(invoice.currency) || Array<number>(9).fill(0);
    totals[0] += net;
    totals[1] += paid;
    totals[2] += outstanding;
    totals[3 + band] += outstanding;
    if (days >= -7 && days <= 0) totals[8] += outstanding;
    groups.set(invoice.currency, totals);
    if (outstanding > EPS) {
      rows.push([invoice.no, Actions.partyName(kind === 'supplier' ? 'supplier' : invoice.partyType || 'customer', invoice.partyId), due, invoice.currency, net, paid, outstanding, Math.max(0, days)]);
      links.push(invoice.id);
    }
  }
  return {
    title,
    summary: {
      title: 'المبالغ بحسب عملة الفاتورة',
      headers: ['العملة', 'صافي الفواتير', 'المسدد', 'المستحق', 'غير متأخر', '1–30', '31–60', '61–90', 'أكثر من 90', 'مستحق خلال 7 أيام'],
      rows: Array.from(groups, ([code, values]) => [code, ...values.map(value => Money.round(value, code))]),
    },
    detail: { title: 'الفواتير ذات الرصيد المستحق', headers: ['الفاتورة', 'الطرف', 'تاريخ الاستحقاق', 'العملة', 'الصافي', 'المسدد', 'المتبقي', 'أيام التأخير'], rows, links },
  };
}

function dailyClosing({ to, currency }: ReportFilters): ReportResult {
  AccessControl.require('treasury', 'view');
  AccessControl.requireCosts();
  const lines = originalReferences(movements('', to));
  const rows = DB.data.treasuries.filter(t => !currency || t.currency === currency).map(t => {
    const journal = lines.filter(line => line.accountId === Accounting.treasuryAccountId(t.id) && !line.baseOnly);
    const opening = journal.filter(line => line.date < to).reduce((sum, line) => sum + line.debit - line.credit, 0);
    const current = journal.filter(line => line.date === to);
    const net = (type: string, sign: number) => current.filter(line => line.sourceType === type).reduce((sum, line) => sum + sign * (line.debit - line.credit), 0);
    const change = current.reduce((sum, line) => sum + line.debit - line.credit, 0);
    const count = DB.data.cashCounts.find(c => c.date === to && c.treasuryId === t.id);
    return [t.name, t.currency, opening, net('receipt', 1), net('payment', -1), net('transfer', 1), opening + change, count?.actual ?? 'لم يتم الجرد', count?.diff ?? '—'];
  });
  return { title: professionalReports.dailyClosing, summary: { title: 'أرصدة الخزن والبنوك', headers: ['الخزنة / البنك', 'العملة', 'أول اليوم', 'التحصيلات', 'المدفوعات', 'صافي التحويلات', 'آخر اليوم', 'الجرد الفعلي', 'فرق الجرد'], rows } };
}

function executive({ from, to }: ReportFilters): ReportResult {
  AccessControl.requireCosts();
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  const costIds = new Set(['5100', ...Accounting.descendants('5100')]);
  const compute = (start: string, end: string) => {
    let revenue = 0, sales = 0, cost = 0, expenses = 0, collections = 0, payments = 0;
    const activity = new Map<string, [number, number]>();
    for (const line of originalReferences(movements(start, end))) {
      if (['year-close', 'year-reopen'].includes(line.sourceType)) continue;
      const account = accounts.get(line.accountId);
      const net = line.baseDebit - line.baseCredit;
      if (account?.type === 'revenue' || account?.type === 'expense') {
        const key = line.costCenterId || '';
        const row = activity.get(key) || [0, 0];
        if (account.type === 'revenue') {
          revenue -= net;
          row[0] -= net;
          if (['invoice', 'invoice-adjustment'].includes(line.sourceType)) sales -= net;
        } else {
          if (costIds.has(line.accountId)) cost += net;
          else expenses += net;
          row[1] += net;
        }
        activity.set(key, row);
      }
      if (account?.treasuryId && !line.baseOnly) {
        if (line.sourceType === 'receipt') collections += net;
        if (line.sourceType === 'payment') payments -= net;
      }
    }
    return { values: [revenue, sales, cost, revenue - cost, expenses, revenue - cost - expenses, revenue ? (revenue - cost - expenses) / revenue * 100 : '—', collections, payments], activity };
  };
  const current = compute(from, to);
  const previousEnd = from ? shiftReportDate(from, -1) : '';
  const duration = from ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) : 0;
  const previous = previousEnd ? compute(shiftReportDate(previousEnd, -duration), previousEnd) : undefined;
  const currency = DB.data.settings.baseCurrency;
  const labels = ['الإيرادات المثبتة', 'الإيراد المثبت من المبيعات', 'تكاليف الخدمات', 'مجمل الربح', 'المصروفات التشغيلية', 'صافي الربح', 'هامش صافي الربح %', 'التحصيلات', 'المدفوعات'];
  const rows = labels.map((label, i) => [label, current.values[i], previous?.values[i] ?? '—']);
  const balance = new Map<string, number>();
  for (const line of movements('', to)) balance.set(line.accountId, (balance.get(line.accountId) || 0) + line.baseDebit - line.baseCredit);
  const at = (id: string) => balance.get(id) || 0;
  const focus: [string, number][] = [
    ['أرصدة الخزن والبنوك', DB.data.treasuries.reduce((sum, t) => sum + at(Accounting.treasuryAccountId(t.id)), 0)],
    ['مستحقات العملاء والمندوبين', at('1200') + at('1210')],
    ['مستحقات الموردين', -at('2100')],
    ['مقدمات العملاء والمندوبين', -at('2400') - at('2410')],
    ['مقدمات الموردين', at('1400')],
  ];
  rows.push(...focus.map(([label, value]) => [label + ' حتى ' + to, value, '—']));
  return {
    title: professionalReports.executive,
    summary: { title: 'الملخص التنفيذي — ' + currency, headers: ['المؤشر', 'الفترة الحالية / رصيد الإقفال', 'الفترة السابقة'], rows },
    detail: {
      title: 'الإيرادات والنتيجة حسب مركز التكلفة',
      headers: ['مركز التكلفة', 'الإيراد', 'التكاليف والمصروفات', 'النتيجة'],
      rows: Array.from(current.activity, ([id, [revenue, expense]]) => [DB.data.costCenters.find(x => x.id === id)?.name || 'بدون مركز تكلفة', revenue, expense, revenue - expense]),
    },
  };
}

function serviceLedger({ from, to }: ReportFilters): ReportResult {
  AccessControl.require('services', 'view');
  AccessControl.requireCosts();
  const branch = BranchScope.currentId();
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  const serviceByInvoice = new Map(DB.data.invoices.filter(inv => inv.sourceType === 'service').map(inv => [inv.id, inv.sourceId]));
  const adjustments = new Map(DB.data.invoiceAdjustments.map(adjustment => [adjustment.id, adjustment.invoiceId]));
  const sums = new Map<string, { revenue: number; cost: number; remittance: number }>();
  for (const line of originalReferences(movements(from, to))) {
    const invoiceId = line.sourceType === 'invoice' ? line.sourceId : line.sourceType === 'invoice-adjustment' ? adjustments.get(line.sourceId) : '';
    const serviceId = serviceByInvoice.get(invoiceId);
    if (!serviceId) continue;
    const entry = sums.get(serviceId) || { revenue: 0, cost: 0, remittance: 0 };
    const type = accounts.get(line.accountId)?.type;
    const balance = line.baseCredit - line.baseDebit;
    if (type === 'revenue') entry.revenue += balance;
    if (type === 'expense') entry.cost -= balance;
    if (line.accountId === '2760' && line.sourceType === 'invoice' && DB.data.invoices.find(inv => inv.id === invoiceId)?.kind === 'customer') entry.remittance += balance;
    sums.set(serviceId, entry);
  }
  const groups = new Map<string, ReportCell[]>();
  const rows = [];
  const links = [];
  for (const service of DB.data.services) {
    if (branch && service.branchId && branch !== service.branchId) continue;
    const entry = sums.get(service.id);
    if (!entry) continue;
    const intermediary = service.accountingRole === 'intermediary';
    const mode = intermediary ? 'وساطة' : 'بيع مباشر';
    const label = sl(service.type);
    const groupKey = mode + '|' + label;
    const summary = groups.get(groupKey) || [label, mode, 0, 0, 0, 0, 0];
    const profit = entry.revenue - entry.cost;
    [1, entry.revenue, entry.remittance, entry.cost, profit].forEach((value, index) => {
      summary[index + 2] = Number(summary[index + 2]) + value;
    });
    groups.set(groupKey, summary);
    const invoice = DB.data.invoices.find(row => row.id === service.customerInvoiceId);
    rows.push([invoice?.no || '—', service.no, label, mode, Actions.partyName('customer', service.customerId),
      service.supplierId ? Actions.partyName('supplier', service.supplierId) : '—', entry.revenue, entry.remittance, entry.cost, profit]);
    links.push(invoice?.id || '');
  }
  const metrics = ['إيراد مثبت', 'لحساب مقدم الخدمة', 'تكلفة مثبتة', 'مجمل الربح'];
  return {
    title: professionalReports.serviceLedger,
    summary: { title: 'الخدمات بحسب النشاط ونوع البيع — ' + DB.data.settings.baseCurrency, headers: ['النشاط', 'نوع البيع', 'الخدمات', ...metrics], rows: [...groups.values()] },
    detail: { title: 'الحركات المثبتة عن الفترة', headers: ['الفاتورة', 'الخدمة', 'النشاط', 'نوع البيع', 'العميل', 'المورد', ...metrics], rows, links },
  };
}

function managerExceptions(filters: ReportFilters): ReportResult {
  AccessControl.requireCosts();
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  for (const kind of ['customer', 'supplier'] as const) {
    const report = aging(kind, { ...filters, currency: '' });
    report.detail.rows.forEach((row, index) => {
      const [invoice, party, due, currency, , , outstanding, days] = row;
      if (kind === 'customer' && Number(days) <= 0) return;
      if (kind === 'supplier' && (String(due) < filters.to || String(due) > shiftReportDate(filters.to, 7))) return;
      rows.push([invoice, kind === 'customer' ? 'مديونية متأخرة' : 'استحقاق مورد قريب', party, due, currency, outstanding]);
      links.push(report.detail.links[index]);
    });
  }
  const branch = BranchScope.currentId();
  for (const invoice of DB.data.invoices) {
    if (invoice.status !== 'draft' || (branch && invoice.branchId && invoice.branchId !== branch)) continue;
    if ((filters.from && invoice.date < filters.from) || invoice.date > filters.to) continue;
    rows.push([invoice.no, 'فاتورة غير مرحلة', Actions.partyName(invoice.partyType || invoice.kind,invoice.partyId), invoice.date, invoice.currency, Invoices.total(invoice)]);
    links.push(invoice.id);
  }
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(String(row[1]), (counts.get(String(row[1])) || 0) + 1);
  return {
    title: professionalReports.managerExceptions,
    summary: { title: 'المراجعات المطلوبة', headers: ['الحالة', 'العدد'], rows: [...counts] },
    detail: { title: 'المستندات التي تحتاج متابعة', headers: ['الفاتورة', 'الحالة', 'الطرف', 'التاريخ', 'العملة', 'المبلغ'], rows, links },
  };
}

function staffActivity({ from, to }: ReportFilters): ReportResult {
  AccessControl.require('activity', 'view');
  AccessControl.requireCosts();
  const branch = BranchScope.currentId();
  const rows = [];
  const summary = new Map<string, number>();
  for (const event of DB.data.auditLog || []) {
    if (branch && event.branchId && event.branchId !== branch) continue;
    const timestamp = String(event.at || event.createdAt || event.date || '');
    const date = timestamp.slice(0, 10);
    if (!date || (from && date < from) || date > to) continue;
    const user = event.userName || event.user || event.userId || 'غير محدد';
    const type = event.entityType || event.entity || event.type || '';
    const action = event.action || '';
    summary.set(user, (summary.get(user) || 0) + 1);
    rows.push([timestamp, user, sl(action), sl(type), event.entityNo || event.targetNo || event.entityId || '—', (event.changes || []).map(change => `${change.label}: ${change.before ?? '—'} ← ${change.after ?? '—'}`).join('، ') || '—']);
  }
  return {
    title: professionalReports.staffActivity,
    summary: { title: 'نشاط الموظفين', headers: ['الموظف', 'العمليات المسجلة'], rows: [...summary] },
    detail: { title: 'سجل العمليات', headers: ['التاريخ والتوقيت', 'الموظف', 'العملية', 'النوع', 'المرجع', 'التغييرات'], rows },
  };
}

export function professionalReport(type: string, filters: ReportFilters): ReportResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.to) || (filters.from && (!/^\d{4}-\d{2}-\d{2}$/.test(filters.from) || filters.from > filters.to))) {
    throw new Error('تحقق من تاريخ بداية الفترة ونهايتها');
  }
  switch (type) {
    case 'trial': return trial(filters);
    case 'arAging': return aging('customer', filters);
    case 'apAging': return aging('supplier', filters);
    case 'dailyClosing': return dailyClosing(filters);
    case 'executive': return executive(filters);
    case 'staffActivity': return staffActivity(filters);
    case 'serviceLedger': return serviceLedger(filters);
    case 'managerExceptions': return managerExceptions(filters);
    case 'visaGroups':
    case 'visaReconciliation': return tourismReport(type, filters);
    default: throw new Error('التقرير غير متاح');
  }
}
