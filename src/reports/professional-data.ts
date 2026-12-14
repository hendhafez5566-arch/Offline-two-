import { Currency } from '../accounting/currency-periods';
import { invoiceBalancesAt } from './invoice-balances-at';
import { travelRegister, travelRegisters } from './travel-registers';
import { tourismReport, tourismReports } from './tourism-report-data';
import { Accounting } from '../accounting/engine';
import { AdvancedAccounting } from '../accounting/advanced';
import { Invoices } from '../accounting/invoices';
import { BranchScope } from '../commercial/product';
import { Actions } from '../core/late-bindings';
import { UmrahCore_Cost } from '../core/umrah/data';
import { EPS, Money, sl } from '../core/runtime';
import { DB } from '../persistence/browser-store';
import { AccessControl } from '../security/access-control';

export type ReportCell = string | number;
export type ReportTable = { title: string; headers: string[]; rows: ReportCell[][]; links?: string[]; linkColumn?: number; sheetName?: string };
export type ReportResult = { title: string; summary: ReportTable; detail?: ReportTable; evidence?: ReportTable };
export type ReportFilters = { from: string; to: string; currency: string; programId?: string; seasonId?: string; providerId?: string; party?: string; sort?: string; externalStatement?: { reference:string; currency:string; debit:number; credit:number }[] };

export const professionalReports: Record<string,string> = {
  ...tourismReports,
  ...travelRegisters,
  serviceProfit: 'ربحية الخدمات',
  programProfitability: 'مقارنة مالية للبرامج',
  treasuryDaily: 'الحركة اليومية للخزن',
  exposure: 'التعرض للعملات الأجنبية',
  executive: 'الموقف المالي للشركة',
  income: 'قائمة الدخل',
  balance: 'الميزانية',
  cashflow: 'قائمة التدفقات النقدية',
  gl: 'دفتر الأستاذ العام',
  journals: 'القيود المحاسبية',
  tax: 'ملخص الضرائب',
  saudiAgent: 'كشف حساب الوكيل السعودي',
  salesCustomer: 'المبيعات حسب العميل',
  salesAgent: 'المبيعات حسب المندوب',
  supplierCosts: 'تكاليف الموردين',
  expenses: 'تحليل المصروفات',
  commissions: 'عمولات المندوبين',
  collections: 'التحصيلات',
  payments: 'المدفوعات',
  fx: 'فروق العملات',
  taxDetail: 'تفاصيل الضرائب',
  seasonPerformance: 'أداء الموسم وبرامج الحج والعمرة',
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

interface ReportLedgerLine {
  accountId: string;
  journalId: string;
  journalNo: string;
  refId: string;
  refType: string;
  costCenterId: string;
  partyId: string;
  partyType: string;
  date: string;
  memo: string;
  currency: string;
  debit: number;
  credit: number;
  baseDebit: number;
  baseCredit: number;
  baseOnly?: boolean;
  taxId?: string;
  taxDirection?: string;
}

function movements(from: string, to: string): ReportLedgerLine[] {
  return Accounting.lines(from, to, { branchId: BranchScope.currentId() });
}

function originalReferences(lines: ReturnType<typeof movements>) {
  const journals = new Map(DB.data.journals.map(j => [j.id, j]));
  return lines.map(line => {
    const original = line.refType === 'reversal' ? journals.get(line.refId) : undefined;
    return { ...line, sourceType: original?.refType || line.refType, sourceId: original?.refId || line.refId };
  });
}

function exchangeExposure({to,currency}: ReportFilters): ReportResult {
  AccessControl.requireCosts();
  const foreign = new Map<string,[number,number,number,number]>();
  const treasuryAccounts = new Set(DB.data.treasuries.map(t => Accounting.treasuryAccountId(t.id)));
  const base = DB.data.settings.baseCurrency;
  for (const line of movements('',to)) {
    if (!line.currency || line.currency === base || (currency && line.currency !== currency)) continue;
    const column = treasuryAccounts.has(line.accountId) ? 0 : ['1200','1210'].includes(line.accountId) ? 1
      : ['2100','2200'].includes(line.accountId) ? 2 : -1;
    if (column === -1) continue;
    const amount = foreign.get(line.currency) || [0,0,0,0];
    if (!line.baseOnly) amount[column] += (line.debit-line.credit) * (column === 2 ? -1 : 1);
    amount[3] += line.baseDebit-line.baseCredit;
    foreign.set(line.currency,amount);
  }
  const title = professionalReports.exposure;
  return {title,summary:{title:'المراكز النقدية والذمم حتى ' + to,
    headers:['العملة','الخزن والبنوك','مديونيات العملاء','مستحقات الموردين والمندوبين','صافي المركز','القيمة الدفترية '+base],
    rows:[...foreign].map(([code,[cash,receivables,payables,carrying]]) => [
      code,Money.round(cash,code),Money.round(receivables,code),Money.round(payables,code),
      Money.round(cash+receivables-payables,code),Money.round(carrying,base)])}};
}

function treasuryMovements({from,to,currency}: ReportFilters): ReportResult {
  AccessControl.require('treasury','view');
  AccessControl.requireCosts();
  const names = new Map(DB.data.treasuries.map(t => [Accounting.treasuryAccountId(t.id),t.name]));
  const lines = movements(from,to).filter(line => names.has(line.accountId) && !line.baseOnly && (!currency || line.currency === currency));
  const totals = new Map<string,[number,number]>();
  for (const line of lines) {
    const pair = totals.get(line.currency) || [0,0];
    pair[0] += line.debit;
    pair[1] += line.credit;
    totals.set(line.currency,pair);
  }
  const title = professionalReports.treasuryDaily;
  return {title,summary:{title:'إجماليات الحركة',headers:['العملة','وارد','صادر','الصافي'],
    rows:[...totals].map(([code,[debit,credit]]) => [code,debit,credit,Money.round(debit-credit,code)])},
    detail:{title,headers:['التاريخ','القيد','الخزنة / البنك','العملة','وارد','صادر'],
      rows:lines.map(line => [line.date,line.journalNo,names.get(line.accountId) || '—',line.currency,line.debit,line.credit])}};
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

function aging(kind: 'customer' | 'supplier', { to, currency, party }: ReportFilters): ReportResult {
  if (kind === 'supplier') AccessControl.requireCosts();
  const title = kind === 'supplier' ? professionalReports.apAging : professionalReports.arAging;
  const [partyType,partyId] = (party || '').split('|');
  const balances = invoiceBalancesAt(to,BranchScope.currentId());
  const groups = new Map<string, number[]>();
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  for (const invoice of DB.data.invoices) {
    if (partyId && (invoice.partyId !== partyId || (invoice.partyType || kind) !== partyType)) continue;
    const balance = balances.get(invoice.id);
    if (invoice.kind !== kind || (currency && currency !== invoice.currency) || !balance) continue;
    const {net,allocated:paid,remaining:outstanding} = balance;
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
  const branch = BranchScope.currentId();
  const inScope = (record: {branchId?:string}) => !branch || !record.branchId || record.branchId === branch;
  const dayDocuments = <T extends {branchId?:string;date:string;currency?:string}>(records: T[]) => records.filter(record => inScope(record) && record.date === to && (!currency || record.currency === currency));
  const invoices = dayDocuments(DB.data.invoices);
  const receipts = dayDocuments(DB.data.receipts);
  const payments = dayDocuments(DB.data.payments);
  const audit = DB.data.auditLog.filter(event => inScope(event) && String(event.date).slice(0,10) === to &&
    ['invoice','receipt','payment','expense','booking','umrahBooking','transfer'].includes(event.entity));
  const countActions = (actions: string[]) => new Set(audit.filter(event => actions.includes(event.action))
    .map(event => event.entity + '|' + event.entityId)).size;
  const detail = {
    title: 'متابعة المستندات — ' + to,
    headers: ['المؤشر','العدد'],
    rows: [
      ['فواتير بتاريخ اليوم',invoices.length],
      ['سندات القبض بتاريخ اليوم',receipts.length],
      ['سندات الصرف بتاريخ اليوم',payments.length],
      ['فواتير غير مرحلة',invoices.filter(invoice => invoice.status === 'draft').length],
      ['مستندات معدّلة بالسجل',currency ? 'عرضها يتطلب كل العملات' : countActions(['update','edit'])],
      ['مستندات ملغاة أو معكوسة بالسجل',currency ? 'عرضها يتطلب كل العملات' : countActions(['cancel','void','reverse'])],
    ],
  };
  return { title: professionalReports.dailyClosing, summary: { title: 'أرصدة الخزن والبنوك', headers: ['الخزنة / البنك', 'العملة', 'أول اليوم', 'التحصيلات', 'المدفوعات', 'صافي التحويلات', 'آخر اليوم', 'الجرد الفعلي', 'فرق الجرد'], rows }, detail };

}

function executive({ from, to }: ReportFilters): ReportResult {
  AccessControl.requireCosts();
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  const costIds = new Set(['5100', ...Accounting.descendants('5100')]);
  const labels = ['الإيرادات المثبتة', 'صافي المبيعات المفوترة قبل الضريبة', 'تكاليف الخدمات', 'مجمل الربح', 'المصروفات التشغيلية', 'صافي الربح', 'هامش صافي الربح %', 'التحصيلات', 'المدفوعات'];
  const evidence: ReportTable = {
    title: 'القيود المكونة للمؤشرات', sheetName:'القيود',
    headers: ['القيد', 'التاريخ', 'الفترة', 'الحساب', 'مدين', 'دائن', 'المؤشرات'],
    rows: [], links: [],
  };
  const addEvidence = (line: ReportLedgerLine, period: string, indicators: string[]) => {
    if (!indicators.length) return;
    evidence.rows.push([line.journalNo,line.date,period,accounts.get(line.accountId)?.name || line.accountId,line.baseDebit,line.baseCredit,indicators.join('، ')]);
    evidence.links.push('journal:' + line.journalId);
  };
  const compute = (start: string, end: string, period: string) => {
    let revenue = 0, sales = 0, cost = 0, expenses = 0, collections = 0, payments = 0;
    const activity = new Map<string, [number, number]>();
    for (const line of originalReferences(movements(start, end))) {
      if (['year-close', 'year-reopen'].includes(line.sourceType)) continue;
      const account = accounts.get(line.accountId);
      const net = line.baseDebit - line.baseCredit;
      const indicators: string[] = [];
      if (account?.type === 'revenue' || account?.type === 'expense') {
        const key = line.costCenterId || '';
        const row = activity.get(key) || [0, 0];
        if (account.type === 'revenue') {
          indicators.push(labels[0], labels[3], labels[5], labels[6]);
          revenue -= net;
          row[0] -= net;
        } else {
          if (costIds.has(line.accountId)) {
            indicators.push(labels[2], labels[3]);
            cost += net;
          } else {
            indicators.push(labels[4]);
            expenses += net;
          }
          indicators.push(labels[5], labels[6]);
          row[1] += net;
        }
        activity.set(key, row);
      }
      if (['invoice', 'invoice-adjustment'].includes(line.sourceType) && (account?.type === 'revenue' || line.accountId === '2700')) { sales -= net; indicators.push(labels[1]); }
      if (account?.treasuryId && !line.baseOnly) {
        if (line.sourceType === 'receipt') { collections += net; indicators.push(labels[7]); }
        if (line.sourceType === 'payment') { payments -= net; indicators.push(labels[8]); }
      }
      addEvidence(line, period, indicators);
    }
    return { values: [revenue, sales, cost, revenue - cost, expenses, revenue - cost - expenses, revenue ? (revenue - cost - expenses) / revenue * 100 : '—', collections, payments], activity };
  };
  const current = compute(from, to, 'الحالية');
  const previousEnd = from ? shiftReportDate(from, -1) : '';
  const duration = from ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) : 0;
  const previous = previousEnd ? compute(shiftReportDate(previousEnd, -duration), previousEnd, 'السابقة') : undefined;
  const currency = DB.data.settings.baseCurrency;
  const rows = labels.map((label, i) => [label, current.values[i], previous?.values[i] ?? '—']);
  const closingGroups = [
    {label:'أرصدة الخزن والبنوك', accounts:DB.data.treasuries.map(t => Accounting.treasuryAccountId(t.id)), sign:1},
    {label:'مستحقات العملاء والمندوبين', accounts:['1200','1210'], sign:1},
    {label:'مستحقات الموردين', accounts:['2100'], sign:-1},
    {label:'مقدمات العملاء والمندوبين', accounts:['2400','2410'], sign:-1},
    {label:'مقدمات الموردين', accounts:['1400'], sign:1},
  ].map(group => ({...group, amount:0}));
  const closingAccounts = new Map(closingGroups.flatMap(group => group.accounts.map(id => [id,group] as const)));
  for (const line of movements('', to)) {
    const group = closingAccounts.get(line.accountId);
    if (!group) continue;
    group.amount += group.sign * (line.baseDebit - line.baseCredit);
    addEvidence(line,'حتى ' + to,[group.label]);
  }
  rows.push(...closingGroups.map(group => [group.label + ' حتى ' + to, group.amount, '—']));
  return {
    title: professionalReports.executive,
    evidence,
    summary: { title: 'الملخص التنفيذي — ' + currency, headers: ['المؤشر', 'الفترة الحالية / رصيد الإقفال', 'الفترة السابقة'], rows },
    detail: {
      title: 'الإيرادات والنتيجة حسب مركز التكلفة',
      headers: ['مركز التكلفة', 'الإيراد', 'التكاليف والمصروفات', 'النتيجة'],
      rows: Array.from(current.activity, ([id, [revenue, expense]]) => [DB.data.costCenters.find(x => x.id === id)?.name || 'بدون مركز تكلفة', revenue, expense, revenue - expense]),
    },
  };
}

function accountingStatement(type: string, { from, to }: ReportFilters): ReportResult {
  AccessControl.requireCosts();
  const base = DB.data.settings.baseCurrency;
  const title = professionalReports[type];
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  if (type === 'cashflow') {
    const cash = AdvancedAccounting.cashFlow(from,to,{branchId:BranchScope.currentId()});
    return {title,summary:{title:'صافي التدفقات — ' + cash.currency,headers:['تشغيلي','استثماري','تمويلي','صافي التغير'],
      rows:[[cash.operating,cash.investing,cash.financing,cash.total]]}};
  }
  const dated = originalReferences(movements(type === 'balance' ? '' : from,to));
  if (type === 'gl' || type === 'journals') {
    const entries = new Map<string, ReportCell[]>();
    const detail = dated.map(line => {
      const journal = entries.get(line.journalId) || [line.journalNo,line.date,line.memo,0,0];
      journal[3] = Number(journal[3]) + line.baseDebit;
      journal[4] = Number(journal[4]) + line.baseCredit;
      entries.set(line.journalId,journal);
      return [line.journalNo,line.date,line.accountId,accounts.get(line.accountId)?.name || '—',line.memo,line.baseDebit,line.baseCredit];
    });
    const [debit,credit] = dated.reduce<[number,number]>(([d,c],line) => [d + line.baseDebit,c + line.baseCredit],[0,0]);
    return {title,summary:{title:'حركة الفترة — ' + base,headers:['عدد القيود','إجمالي المدين','إجمالي الدائن'],rows:[[entries.size,debit,credit]]},
      detail:{title,headers:type === 'gl' ? ['القيد','التاريخ','الكود','الحساب','البيان','مدين','دائن'] : ['القيد','التاريخ','البيان','مدين','دائن'],
        rows:type === 'gl' ? detail : [...entries.values()]}};
  }
  if (type === 'tax') {
    const totals = new Map<string,[number,number]>();
    for (const line of dated) {
      if (!line.taxId || !line.taxDirection || line.taxId === 'TAX0') continue;
      const amounts = totals.get(line.taxId) || [0,0];
      const input = line.taxDirection === 'input';
      amounts[input ? 1 : 0] += input ? line.baseDebit - line.baseCredit : line.baseCredit - line.baseDebit;
      totals.set(line.taxId,amounts);
    }
    const rows = Array.from(totals, ([id,[output,input]]) => [id,output,input,Money.round(output-input,base)]);
    return {title,summary:{title:'الدفتر الضريبي — ' + base,headers:['كود الضريبة','المخرجات','المدخلات','الصافي'],rows}};
  }
  const totals = new Map<string,number>();
  for (const line of dated) {
    if (type === 'income' && ['year-close','year-reopen'].includes(line.sourceType)) continue;
    totals.set(line.accountId,(totals.get(line.accountId) || 0) + line.baseDebit - line.baseCredit);
  }
  const accountRows = [...accounts.values()].filter(account => account.posting !== false).map(account => ({
    account, net:totals.get(account.id) || 0,
  }));
  const amount = (kind: string, sign: number) => accountRows.filter(row => row.account.type === kind).reduce((sum,row) => sum + sign*row.net,0);
  const revenue = amount('revenue',-1), expenses = amount('expense',1);
  if (type === 'income') {
    const rows = accountRows.filter(row => ['revenue','expense'].includes(row.account.type)).map(({account,net}) => [account.id,account.name,
      account.type === 'revenue' ? 'إيراد' : 'مصروف',account.type === 'revenue' ? -net : net]);
    return {title,summary:{title:'الفترة — ' + base,headers:['الإيرادات','المصروفات','صافي النتيجة'],rows:[[revenue,expenses,revenue-expenses]]},
      detail:{title:'تفاصيل الحسابات',headers:['الكود','الحساب','النوع','القيمة'],rows}};
  }
  const assets = amount('asset',1), liabilities = amount('liability',-1), equity = amount('equity',-1);
  return {title,summary:{title:'أرصدة الإقفال — ' + base,headers:['الأصول','الخصوم','حقوق الملكية','نتيجة النشاط','فرق الميزانية'],
    rows:[[assets,liabilities,equity,revenue-expenses,Money.round(assets-liabilities-equity-revenue+expenses,base)]]},
    detail:{title:'الحسابات',headers:['الكود','الحساب','رصيد مدين','رصيد دائن'],
      rows:accountRows.filter(row => ['asset','liability','equity'].includes(row.account.type)).map(({account,net}) => [account.id,account.name,Math.max(0,net),Math.max(0,-net)])}};
}

function saudiAgent({ from, to, currency, providerId, externalStatement }: ReportFilters): ReportResult {
  AccessControl.require('suppliers', 'view');
  const branch = BranchScope.currentId();
  const supplier = DB.data.suppliers.find(row => row.id === providerId && (!branch || !row.branchId || row.branchId === branch));
  if (!supplier) throw new Error('اختر الوكيل السعودي');
  const rows: ReportCell[][] = [];
  const totals = new Map<string, { opening: number; debit: number; credit: number; advance: number }>();
  const invoices = new Map(DB.data.invoices.filter(row => row.kind === 'supplier' && row.partyId === providerId).map(row => [row.id, row]));
  const payments = new Map(DB.data.payments.filter(row => row.partyId === providerId).map(row => [row.id, row]));
  const journal = originalReferences(movements('', to)).filter(line => line.partyType === 'supplier' && line.partyId === providerId
    && ['1400','2100'].includes(line.accountId) && !line.baseOnly && (!currency || line.currency === currency));
  journal.sort((a,b) => a.date.localeCompare(b.date) || a.journalNo.localeCompare(b.journalNo));
  const referenceLabels: Record<string,string> = {invoice:'فاتورة مورد', payment:'سند صرف', 'invoice-adjustment':'إشعار فاتورة', 'payment-advance-apply':'تسوية مقدم', 'treasury-transfer':'تحويل'};
  for (const line of journal) {
    const state = totals.get(line.currency) || {opening:0,debit:0,credit:0,advance:0};
    const before = from && line.date < from;
    if (line.accountId === '1400') state.advance += line.debit - line.credit;
    else if (before) state.opening += line.credit - line.debit;
    else { state.debit += line.debit; state.credit += line.credit; }
    totals.set(line.currency,state);
    if (before) continue;
    const invoice = line.sourceType === 'invoice' ? invoices.get(line.sourceId) : undefined;
    const payment = ['payment','payment-advance-apply'].includes(line.sourceType) ? payments.get(line.sourceId) : undefined;
    const category = line.accountId === '1400' ? 'دفعات مقدمة' : 'مستحقات الوكيل';
    rows.push([line.date, invoice?.no || payment?.no || line.journalNo, invoice?.externalNo || payment?.reference || '—',
      (line.refType === 'reversal' ? 'عكس ' : '') + (referenceLabels[line.sourceType] || 'تسوية'), category,
      line.currency, line.debit, line.credit]);
  }
  if (externalStatement) {
    const movementsByReference = new Map<string, { ref:string; currency:string; book:number; external:number; bookSeen:boolean; externalSeen:boolean }>();
    const resolve = (reference: string, code: string) => {
      const key = reference.normalize('NFKC').trim().toUpperCase() + '|' + code.toUpperCase();
      const position = movementsByReference.get(key) || {ref:reference,currency:code,book:0,external:0,bookSeen:false,externalSeen:false};
      movementsByReference.set(key,position);
      return position;
    };
    for (const row of rows) {
      const [, document, reference, , account, code, debit, credit] = row;
      if (account !== 'مستحقات الوكيل') continue;
      const entry = resolve(String(reference === '—' ? document : reference),String(code));
      entry.book += Number(credit) - Number(debit);
      entry.bookSeen = true;
    }
    for (const row of externalStatement) {
      if (currency && currency !== row.currency) continue;
      const entry = resolve(row.reference,row.currency);
      // The supplier statement uses receivable orientation, the local ledger uses payable orientation.
      entry.external += row.debit - row.credit;
      entry.externalSeen = true;
    }
    const comparison = [...movementsByReference.values()].map(entry => {
      const difference = Money.round(entry.book - entry.external,entry.currency);
      const status = !entry.bookSeen ? 'خارجي فقط' : !entry.externalSeen ? 'مسجل محليًا فقط' : difference ? 'فرق للمراجعة' : 'متطابق';
      return [entry.ref,entry.currency,entry.book,entry.external,difference,status];
    });
    const matched = comparison.filter(row => row[5] === 'متطابق').length;
    return {
      title: 'مطابقة كشف الوكيل السعودي — ' + supplier.name,
      summary: {title:'مطابقة المستحقات حسب المرجع والعملة', headers:['المراجع','متطابق','للمراجعة'],rows:[[comparison.length,matched,comparison.length-matched]]},
      detail: {title:'تفاصيل المطابقة',headers:['المرجع','العملة','المحلي','الخارجي','الفرق','الحالة'],rows:comparison},
    };
  }
  const batches = DB.data.umrahVisaBatches.filter(batch => batch.providerId === providerId && (!branch || !batch.branchId || batch.branchId === branch)
    && batch.status !== 'cancelled' && (batch.submittedAt || String(batch.createdAt).slice(0,10)) <= to
    && (!from || (batch.submittedAt || String(batch.createdAt).slice(0,10)) >= from));
  const ids = new Set(batches.map(batch => batch.id));
  const people = DB.data.umrahVisaItems.filter(row => row.active !== false && ids.has(row.batchId));
  return {
    title: professionalReports.saudiAgent + ' — ' + supplier.name,
    summary: {
      title: `الحساب بعملة التعامل · ${batches.length} مجموعة · ${people.length} معتمر · ${people.filter(row => row.status === 'issued').length} تأشيرة صادرة`,
      headers: ['العملة','افتتاحي مستحق','مدين','دائن','ختامي مستحق','رصيد الدفعات المقدمة'],
      rows: Array.from(totals, ([code, value]) => [code,value.opening,value.debit,value.credit,
        Money.round(value.opening + value.credit - value.debit,code),Money.round(value.advance,code)]),
    },
    detail: {title:'الفواتير والسداد والتسويات',headers:['التاريخ','المستند','المرجع الخارجي','الحركة','الحساب','العملة','مدين','دائن'],rows},
  };
}

function invoiceActivity(type: string, { from, to }: ReportFilters): ReportResult {
  const supplier = type === 'supplierCosts';
  if (supplier) AccessControl.requireCosts();
  AccessControl.require('invoices', 'view');
  const partyType = supplier ? 'supplier' : type === 'salesAgent' ? 'agent' : 'customer';
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  const invoices = new Map(DB.data.invoices.filter(invoice => invoice.kind === (supplier ? 'supplier' : 'customer')
    && (supplier || (invoice.partyType || 'customer') === partyType)).map(invoice => [invoice.id, invoice]));
  const notes = new Map(DB.data.invoiceAdjustments.map(note => [note.id, note.invoiceId]));
  const details = new Map<string, { value: number; posted: boolean }>();
  for (const line of originalReferences(movements(from, to))) {
    const invoiceId = line.sourceType === 'invoice' ? line.sourceId : line.sourceType === 'invoice-adjustment' ? notes.get(line.sourceId) : '';
    if (!invoices.has(invoiceId)) continue;
    const type = accounts.get(line.accountId)?.type;
    const deferred = line.accountId === (supplier ? '1300' : '2700');
    if (type !== (supplier ? 'expense' : 'revenue') && !deferred) continue;
    const record = details.get(invoiceId) || { value: 0, posted: false };
    record.value += supplier ? line.baseDebit - line.baseCredit : line.baseCredit - line.baseDebit;
    record.posted ||= line.refType === 'invoice';
    details.set(invoiceId, record);
  }
  const parties = new Map<string, [number, number]>();
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  for (const [id, detail] of details) {
    const invoice = invoices.get(id);
    const total = parties.get(invoice.partyId) || [0, 0];
    total[0] += Number(detail.posted);
    total[1] += detail.value;
    parties.set(invoice.partyId, total);
    rows.push([invoice.no, Actions.partyName(partyType, invoice.partyId), invoice.date, invoice.currency, detail.value]);
    links.push(id);
  }
  const label = supplier ? 'تكلفة مفوترة' : 'صافي البيع قبل الضريبة';
  return {
    title: professionalReports[type],
    summary: { title: 'حركة الفترة — ' + DB.data.settings.baseCurrency, headers: ['الطرف', 'الفواتير المرحلة خلال الفترة', label],
      rows: Array.from(parties, ([id,total]) => [Actions.partyName(partyType,id), ...total]) },
    detail: { title: 'الفواتير والإشعارات المؤثرة في الفترة', headers: ['الفاتورة','الطرف','تاريخ الفاتورة','عملة الفاتورة',label], rows, links },
  };
}

function ledgerActivity(type: string, { from, to, currency }: ReportFilters): ReportResult {
  const access: Record<string,string> = { expenses:'expenses', commissions:'commissions', collections:'receipts', payments:'payments', fx:'reports', taxDetail:'reports' };
  AccessControl.require(access[type], 'view');
  if (['taxDetail','expenses','fx'].includes(type)) AccessControl.requireCosts();
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  const rows: ReportCell[][] = [];
  const totals = new Map<string, [number, number]>();
  const base = DB.data.settings.baseCurrency;
  for (const line of originalReferences(movements(from, to))) {
    const account = accounts.get(line.accountId);
    let debit = line.debit, credit = line.credit, code = line.currency;
    const expense = type === 'expenses' && line.sourceType === 'expense' && account?.type === 'expense';
    const commission = type === 'commissions' && line.sourceType === 'commission' && line.accountId === '2200';
    const collections = type === 'collections' && line.sourceType === 'receipt' && account?.treasuryId && !line.baseOnly;
    const payments = type === 'payments' && line.sourceType === 'payment' && account?.treasuryId && !line.baseOnly;
    const exchange = type === 'fx' && ['4500','4510','5500','5510'].includes(line.accountId);
    const tax = type === 'taxDetail' && line.taxId && line.taxId !== 'TAX0' && line.taxDirection;
    if (!(expense || commission || collections || payments || exchange || tax)) continue;
    if (exchange) { debit = line.baseDebit; credit = line.baseCredit; code = base; }
    if (currency && currency !== code) continue;
    const sum = totals.get(code) || [0, 0];
    sum[0] += debit;
    sum[1] += credit;
    totals.set(code, sum);
    rows.push([line.journalNo, line.date, account?.name || line.accountId, line.partyId ? Actions.partyName(line.partyType, line.partyId) : '—',
      tax ? line.taxId : '—', code, debit, credit]);
  }
  return {
    title: professionalReports[type],
    summary: { title:'الإجماليات بحسب العملة', headers:['العملة','مدين','دائن','الصافي مدين − دائن'],
      rows:Array.from(totals, ([code, [debit, credit]]) => [code,debit,credit,debit-credit]) },
    detail: { title:'القيود المؤثرة خلال الفترة', headers:['القيد','التاريخ','الحساب','الطرف','الضريبة','العملة','مدين','دائن'],rows },
  };
}

function seasonPerformance({ from, to, programId, seasonId, sort }: ReportFilters): ReportResult {
  AccessControl.require('umrah-programs', 'view');
  AccessControl.requireCosts();
  const branch = BranchScope.currentId();
  const accounts = new Map(DB.data.accounts.map(account => [account.id, account]));
  const centers = new Map<string, { revenue: number; cost: number; overhead: number }>();
  const programs = DB.data.umrahPrograms.filter(program => (!branch || !program.branchId || branch === program.branchId)
    && (!programId || program.id === programId) && (!seasonId || program.seasonId === seasonId));
  const ids = new Set(programs.map(program => program.id));
  const scoped = (record: {branchId?:string}) => !branch || !record.branchId || record.branchId === branch;
  const costIds = new Set(['5100', ...Accounting.descendants('5100')]);
  const centerIds = new Set(programs.map(program => program.costCenterId).filter(Boolean));
  for (const line of originalReferences(movements(from, to))) {
    if (!centerIds.has(line.costCenterId) || ['year-close','year-reopen'].includes(line.sourceType)) continue;
    const position = centers.get(line.costCenterId) || { revenue: 0, cost: 0, overhead: 0 };
    const type = accounts.get(line.accountId)?.type;
    if (type === 'revenue') position.revenue += line.baseCredit - line.baseDebit;
    if (type === 'expense') {
      if (costIds.has(line.accountId)) position.cost += line.baseDebit - line.baseCredit;
      else position.overhead += line.baseDebit - line.baseCredit;
    }
    centers.set(line.costCenterId, position);
  }
  const occupancy = new Map<string, number>();
  const validBookingStates = ['confirmed','partiallyPaid','fullyPaid','docsPending','ready','checkedIn','traveling','returned','closed'];
  for (const booking of DB.data.umrahBookings) {
    if (scoped(booking) && booking.active !== false && ids.has(booking.programId) && validBookingStates.includes(booking.status)) occupancy.set(booking.programId,
      (occupancy.get(booking.programId) || 0) + Number(booking.persons || 0));
  }
  const batches = new Map<string, number>();
  for (const batch of DB.data.umrahVisaBatches) {
    if (scoped(batch) && ids.has(batch.programId) && batch.active !== false && batch.status !== 'cancelled') batches.set(batch.programId, (batches.get(batch.programId) || 0) + 1);
  }
  const balances = invoiceBalancesAt(to,branch);
  const bookingPrograms = new Map(DB.data.umrahBookings.filter(booking => scoped(booking) && ids.has(booking.programId) && booking.hostInvoiceId)
    .map(booking => [booking.hostInvoiceId,booking.programId]));
  const commitments = DB.data.umrahSupplierCommitments.filter(row => scoped(row) && ids.has(row.programId) && row.active !== false && row.status !== 'cancelled');
  const commitmentPrograms = new Map(commitments.filter(row => row.hostInvoiceId).map(row => [row.hostInvoiceId,row.programId]));
  const invoices = DB.data.invoices.flatMap(invoice => {
    const program = invoice.programId || bookingPrograms.get(invoice.id) || commitmentPrograms.get(invoice.id);
    const balance = balances.get(invoice.id);
    return program && ids.has(program) && balance ? [{ invoice,program,balance }] : [];
  });
  const debt = new Map<string,number>();
  const missingRates = new Set<string>();
  for (const {invoice,program,balance} of invoices) {
    if (invoice.kind !== 'customer' || balance.remaining <= EPS) continue;
    const rate = Currency.rate(invoice.currency,to);
    if (rate > 0) debt.set(program,(debt.get(program) || 0) + balance.remaining * rate);
    else missingRates.add(program);
  }
  const rows = programs.map(program => {
    const actual = centers.get(program.costCenterId);
    const booked = occupancy.get(program.id) || 0;
    const capacity = Number(program.capacity || 0);
    const net = actual && actual.revenue - actual.cost - actual.overhead;
    let expected: ReportCell = 'غير متوفر';
    if (program.costCenterId && capacity > 0) {
      try {
        const plan = UmrahCore_Cost.budget(program.id);
        if (plan.avgSell > 0 && plan.lines.length) expected = plan.avgSell * capacity - plan.totalAtCapacity;
      } catch { /* Invalid or incomplete budgets have no forecast. */ }
    }
    return [program.no, program.name, program.departureDate || '—', program.returnDate || '—', batches.get(program.id) || 0,
      booked, capacity || '—', capacity ? Math.max(0, capacity-booked) : '—', capacity ? booked/capacity*100 : '—',
      actual?.revenue ?? '—', actual?.cost ?? '—', actual ? actual.revenue-actual.cost : '—', actual?.overhead ?? '—', net ?? '—',
      actual?.revenue && net != null ? net/actual.revenue*100 : '—', expected, net == null ? 'غير متوفر' : net < -EPS ? 'خسارة' : net > EPS ? 'ربح' : 'متعادل'];
  });
  rows.forEach((row,index) => {
    const id = programs[index].id;
    row.push(missingRates.has(id) ? 'سعر صرف غير متاح' : Money.round(debt.get(id) || 0,DB.data.settings.baseCurrency));
  });
  rows.sort((a,b) => {
    const column = sort === 'debt' ? 17 : sort === 'profit' ? 13 : -1;
    if (column < 0) return String(a[2]).localeCompare(String(b[2]));
    const av = a[column], bv = b[column];
    return (typeof bv === 'number' ? bv : -Number.MAX_VALUE) - (typeof av === 'number' ? av : -Number.MAX_VALUE);
  });
  const title = professionalReports.seasonPerformance;
  const headers = ['البرنامج','الاسم','السفر','العودة','دفعات التأشيرات','المحجوز','السعة','المتاح','الإشغال %',
    'الإيراد','التكلفة المباشرة','مجمل الربح','مصروفات مرتبطة','صافي الربح','هامش %','الربح المتوقع','الحالة','مديونية العملاء'];
  if (programId) {
    const segments = DB.data.umrahProgramSegments.filter(row => scoped(row) && row.programId === programId && row.active !== false);
    const postedById = new Map(invoices.map(({invoice}) => [invoice.id,invoice]));
    const details = invoices.map(({invoice,balance}) => [invoice.no,invoice.kind==='supplier'?'مورد':'مبيعات',
      Actions.partyName(invoice.kind === 'supplier' ? 'supplier' : invoice.partyType || 'customer',invoice.partyId),
      invoice.date,invoice.currency,balance.net,balance.allocated,balance.remaining]);
    return {title,summary:{title:'نتيجة الفترة وإشغال البرنامج الحالي — ' + DB.data.settings.baseCurrency,headers,rows},
      detail:{title:'الفواتير والتحصيلات والمستحقات حتى '+to,headers:['الفاتورة','النوع','الطرف','التاريخ','العملة','الصافي','المسدد','المتبقي'],
        rows:details,links:invoices.map(({invoice}) => invoice.id)},
      evidence:{
        title:'مكونات البرنامج والتزامات الموردين',
        headers:['مرجع المستند','الخدمة','البيان','المورد','بداية الخدمة','نهاية الخدمة','العملة','قيمة الالتزام','الحالة'],
        rows:[
          ...segments.map(row => ['—',sl(row.type),row.title || '—',row.supplierId ? Actions.partyName('supplier',row.supplierId) : '—',
              row.start || '—',row.end || '—','—','—','مدرج بالبرنامج']),
          ...commitments.map(row => {
            const invoice = postedById.get(row.hostInvoiceId);
            return [invoice?.no || '—',sl(row.category),row.description || '—',Actions.partyName('supplier',row.supplierId),
              '—','—',row.currency || '—',row.total ?? '—',invoice ? 'مفوتر حتى ' + to : 'التزام تشغيلي'];
          }),
        ],
        links:[
          ...segments.map(() => ''),
          ...commitments.map(row => postedById.has(row.hostInvoiceId) ? row.hostInvoiceId : ''),
        ],
      }};
  }
  const sums = [5,9,10,13].map(column => rows.reduce((sum,row) => sum + (typeof row[column] === 'number' ? Number(row[column]) : 0),0));
  return {title,summary:{title:'إجماليات النتائج المثبتة — ' + DB.data.settings.baseCurrency,
    headers:['عدد البرامج','المحجوز','الإيراد','التكلفة المباشرة','صافي الربح'],rows:[[rows.length,...sums]]},
    detail:{title:'النتائج المثبتة والإشغال الحالي — المديونية بأسعار تقرير '+to,headers,rows}};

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
  const rows: ReportCell[][] = [];
  const links: string[] = [];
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
    const detail = report.detail;
    if (!detail) continue;
    detail.rows.forEach((row, index) => {
      const [invoice, party, due, currency, , , outstanding, days] = row;
      if (kind === 'customer' && Number(days) <= 0) return;
      if (kind === 'supplier' && (String(due) < filters.to || String(due) > shiftReportDate(filters.to, 7))) return;
      rows.push([invoice, kind === 'customer' ? 'مديونية متأخرة' : 'استحقاق مورد قريب', party, due, currency, outstanding]);
      links.push(detail.links?.[index] || '');
    });
  }
  const branch = BranchScope.currentId();
  for (const invoice of DB.data.invoices) {
    if (invoice.status !== 'draft' || (branch && invoice.branchId && invoice.branchId !== branch)) continue;
    if ((filters.from && invoice.date < filters.from) || invoice.date > filters.to) continue;
    rows.push([invoice.no, 'فاتورة غير مرحلة', Actions.partyName(invoice.partyType || invoice.kind,invoice.partyId), invoice.date, invoice.currency, Invoices.total(invoice)]);
    links.push(invoice.id);
  }
  if (AccessControl.can('umrah-visas','view') && AccessControl.can('invoices','view')) {
    const visa = tourismReport('visaReconciliation',filters).detail;
    visa?.rows.forEach((row,index) => {
      rows.push([row[0], 'مطابقة التأشيرات', row[1], '—', '—', row[5]]);
      links.push(visa.links?.[index] || '');
    });
  }
  if (AccessControl.can('umrah-programs','view')) {
    const season = seasonPerformance({...filters,programId:''}).detail;
    season?.rows.forEach(row => {
      const [program,name,departure] = row;
      if (row[16] === 'خسارة') {
        rows.push([program, 'برنامج خاسر', name, departure, DB.data.settings.baseCurrency, row[13]]);
        links.push('');
      }
      if (departure >= filters.to && departure <= shiftReportDate(filters.to,7)) {
        rows.push([program, 'رحلة قريبة — المقاعد المتاحة', name, departure, '—', row[7]]);
        links.push('');
      }
    });
  }
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(String(row[1]), (counts.get(String(row[1])) || 0) + 1);
  return {
    title: professionalReports.managerExceptions,
    summary: { title: 'المراجعات المطلوبة', headers: ['الحالة', 'العدد'], rows: [...counts] },
    detail: { title: 'المستندات التي تحتاج متابعة', headers: ['الفاتورة', 'الحالة', 'الطرف', 'التاريخ', 'العملة', 'المبلغ أو الملاحظة'], rows, links },
  };
}

function staffActivity({ from, to }: ReportFilters): ReportResult {
  AccessControl.require('activity', 'view');
  AccessControl.requireCosts();
  const branch = BranchScope.currentId();
  const rows: ReportCell[][] = [];
  const links: string[] = [];
  const summary = new Map<string, number[]>();
  for (const event of DB.data.auditLog || []) {
    if (branch && event.branchId && event.branchId !== branch) continue;
    const timestamp = String(event.at || event.createdAt || event.date || '');
    const date = timestamp.slice(0, 10);
    if (!date || (from && date < from) || date > to) continue;
    const user = event.userName || event.user || event.userId || 'غير محدد';
    const type = event.entityType || event.entity || event.type || '';
    const action = event.action || '';
    const counts = summary.get(user) || Array<number>(7).fill(0);
    counts[0]++;
    if (action === 'create' && type === 'invoice') counts[1]++;
    if (action === 'create' && type === 'receipt') counts[2]++;
    if (action === 'create' && type === 'payment') counts[3]++;
    if (action === 'create' && ['booking','umrahBooking'].includes(type)) counts[4]++;
    if (['update','edit'].includes(action)) counts[5]++;
    if (['cancel','void','reverse'].includes(action)) counts[6]++;
    summary.set(user, counts);
    const documentType = ({ invoice:'invoice', receipt:'receipt', payment:'payment', expense:'expense',
      quotation:'quotation', purchaseOrder:'purchaseOrder', transfer:'transfer', journal:'journal',
    } as Record<string,string>)[type];
    links.push(documentType && event.entityId ? documentType + ':' + event.entityId : '');
    rows.push([timestamp, user, sl(action), sl(type), event.entityNo || event.targetNo || event.entityId || '—', (event.changes || []).map((change: {label:string;before?:unknown;after?:unknown}) => `${change.label}: ${change.before ?? '—'} ← ${change.after ?? '—'}`).join('، ') || '—']);
  }
  return {
    title: professionalReports.staffActivity,
    summary: { title: 'نشاط الموظفين', headers: ['الموظف','الكل','فواتير','سندات قبض','سندات صرف','حجوزات','تعديلات','إلغاءات وعكس'], rows: Array.from(summary, ([user,counts]) => [user,...counts]) },
    detail: { title: 'سجل العمليات', headers: ['التاريخ والتوقيت', 'الموظف', 'العملية', 'النوع', 'المرجع', 'التغييرات'], rows, links, linkColumn:4 },
  };
}

export function professionalReport(type: string, filters: ReportFilters): ReportResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.to) || (filters.from && (!/^\d{4}-\d{2}-\d{2}$/.test(filters.from) || filters.from > filters.to))) {
    throw new Error('تحقق من تاريخ بداية الفترة ونهايتها');
  }
  if (Object.prototype.hasOwnProperty.call(travelRegisters,type)) return travelRegister(type as keyof typeof travelRegisters,filters);
  switch (type) {
    case 'trial': return trial(filters);
    case 'arAging': return aging('customer', filters);
    case 'apAging': return aging('supplier', filters);
    case 'dailyClosing': return dailyClosing(filters);
    case 'income':
    case 'balance':
    case 'cashflow':
    case 'gl':
    case 'journals':
    case 'tax': return accountingStatement(type, filters);
    case 'saudiAgent': return saudiAgent(filters);
    case 'executive': return executive(filters);
    case 'staffActivity': return staffActivity(filters);
    case 'salesCustomer':
    case 'salesAgent':
    case 'supplierCosts': return invoiceActivity(type, filters);
    case 'expenses':
    case 'collections':
    case 'payments':
    case 'commissions':
    case 'fx':
    case 'taxDetail': return ledgerActivity(type, filters);
    case 'exposure': return exchangeExposure(filters);
    case 'treasuryDaily': return treasuryMovements(filters);
    case 'programProfitability':
    case 'seasonPerformance': return seasonPerformance(filters);
    case 'serviceProfit':
    case 'serviceLedger': return serviceLedger(filters);
    case 'managerExceptions': return managerExceptions(filters);
    case 'visaGroupFinance':
    case 'egyptianPartners':
    case 'visaGroups':
    case 'visaReconciliation': return tourismReport(type, filters);
    default: throw new Error('التقرير غير متاح');
  }
}
