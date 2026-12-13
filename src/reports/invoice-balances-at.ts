import { Accounting } from '../accounting/engine';
import { Invoices } from '../accounting/invoices';
import { DB } from '../persistence/browser-store';
import { Money } from '../core/runtime';

export function invoiceBalancesAt(to: string, branchId: string) {
  const journals = new Map(DB.data.journals.map(journal => [journal.id,journal]));
  const activeReferences = new Map<string, number>();
  const visited = new Set<string>();
  for (const line of Accounting.lines('', to,{branchId})) {
    if (visited.has(line.journalId)) continue;
    visited.add(line.journalId);
    const source = line.refType === 'reversal' ? journals.get(line.refId) : line;
    if (!source) continue;
    const key = source.refType + '|' + source.refId;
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
  const balances = new Map<string,{net:number;allocated:number;remaining:number}>();
  for (const invoice of DB.data.invoices) {
    if (invoice.date > to || !effective('invoice',invoice.id)) continue;
    const net = Money.round(Math.max(0, Invoices.total(invoice) + (adjustments.get(invoice.id) || 0)),invoice.currency);
    const allocated = Money.round(Math.max(0,applied.get(invoice.id) || 0),invoice.currency);
    balances.set(invoice.id,{net,allocated,remaining:Money.round(Math.max(0,net-allocated),invoice.currency)});
  }
  return balances;
}
