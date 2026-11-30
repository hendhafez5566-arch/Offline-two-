import { BusinessValues } from '../core/business-values';
import { TourismRules } from '../core/tourism-rules';
import type { BusinessInvoice, TourismWorkflowDeps } from './business-contracts';
const TourismWorkflows = {
    reopenBooking(d: TourismWorkflowDeps, id: string, reason: string) {
        const b = BusinessValues.find(d.repository.bookings, id);
        TourismRules.reopen(b, reason, 'booking');
        d.persistence.log('reopen', 'booking', id, reason);
    },
    completeBooking(d: TourismWorkflowDeps, id: string) {
        const b = BusinessValues.find(d.repository.bookings, id);
        TourismRules.complete(b, 'booking');
        d.persistence.log('complete', 'booking', id, b.no);
    },
    confirmService(d: TourismWorkflowDeps, id: string) {
        return d.transactions.atomic('confirmService', () => {
            const s = BusinessValues.find(d.repository.services, id);
            if (!s) throw new Error('الخدمة غير موجودة');
            TourismRules.confirmable(s);
            const c = BusinessValues.find(d.repository.customers, s.customerId);
            if (!c) throw new Error('العميل غير موجود');
            const agent = s.agentId ? BusinessValues.find(d.repository.agents, s.agentId) : undefined;
            if (s.billTo === 'agent' && !agent)
                throw new Error('المندوب مطلوب');
            const debtorType = s.billTo === 'agent' ? 'agent' : 'customer', debtorId = s.billTo === 'agent' && agent ? agent.id : c.id;
            const intermediary = s.accountingRole === 'intermediary';
            const remittance = BusinessValues.number(s.externalCost);
            const clearingAccount = '2760';
            const remittanceCurrency = s.externalCostCurrency || s.costCurrency;
            let remittanceInSaleCurrency = remittance;
            if (intermediary) {
                if (!(remittance > 0) || !s.supplierId || (s.costTaxId || 'TAX0') !== 'TAX0') {
                    throw new Error('اختر مقدم الخدمة وأدخل إجمالي المبلغ المستحق له دون فصل ضريبة مشتريات باسم الشركة');
                }
                if (remittanceCurrency !== s.saleCurrency) {
                    const supplierBase = d.money.round(d.money.toBase(remittance,remittanceCurrency,s.date),d.baseCurrency());
                    const saleRate = d.money.rate(s.saleCurrency,s.date);
                    if (!(saleRate > 0)) throw new Error('سعر صرف عملة البيع غير متاح');
                    remittanceInSaleCurrency = d.money.round(supplierBase/saleRate,s.saleCurrency);
                    if (d.money.round(remittanceInSaleCurrency*saleRate,d.baseCurrency()) !== supplierBase) {
                        throw new Error('تعذرت مطابقة المبلغ المستحق للمورد بعد التقريب بعملة التحصيل');
                    }
                }
                if (!(s.sale > remittanceInSaleCurrency)) {
                    throw new Error('إجمالي التحصيل قبل ضريبة العمولة يجب أن يتجاوز حصة مقدم الخدمة');
                }
                s.remittanceInSaleCurrency = remittanceInSaleCurrency;
            }
            if (s.sale > 0) {
                const lines = [{
                    description: intermediary ? 'إيراد عمولة الوساطة' : s.description || s.type,
                    qty: 1, price: intermediary ? d.money.round(s.sale - remittanceInSaleCurrency,s.saleCurrency) : s.sale,
                    discount: 0, taxId: s.saleTaxId || 'TAX0', accountId: '4200', costCenterId: s.costCenterId
                }];
                if (intermediary) lines.push({
                    description: 'مبلغ لحساب مقدم الخدمة', qty: 1, price: remittanceInSaleCurrency,
                    discount: 0, taxId: 'TAX0', accountId: clearingAccount, costCenterId: s.costCenterId
                });
                const inv: BusinessInvoice = d.invoices.create({
                    kind: 'customer', partyId: debtorId, partyType: debtorType, currency: s.saleCurrency,
                    date: s.date, dueDate: s.dueDate, description: `${s.type} — ${c.name}`,
                    sourceType: 'service', sourceId: s.id, costCenterId: s.costCenterId, lines, status: 'draft'
                });
                inv.revenueAccountId = '4200';
                d.invoices.post(inv);
                s.customerInvoiceId = inv.id;
                s.billingStatus = inv.status;
            }
            if (BusinessValues.number(s.externalCost) > 0) {
                const sp = BusinessValues.find(d.repository.suppliers, s.supplierId || '');
                if (!sp)
                    throw new Error('المورد الخارجي غير موجود');
                const inv: BusinessInvoice = d.invoices.create({
                    kind: 'supplier', partyId: sp.id, partyType: 'supplier', currency: s.externalCostCurrency || s.costCurrency, date: s.date, dueDate: s.supplierDueDate, description: intermediary ? 'مستحق مقدم الخدمة عن الوساطة' : `تكلفة خارجية ${s.type}`, sourceType: 'service', sourceId: s.id, costCenterId: s.costCenterId, lines: [{
                            description: intermediary ? 'مبلغ مستحق لمقدم الخدمة' : `الجزء الخارجي — ${s.type}`, qty: 1, price: s.externalCost, discount: 0, taxId: s.costTaxId || 'TAX0', accountId: intermediary ? clearingAccount : '5100', costCenterId: s.costCenterId
                        }], status: 'draft'
                });
                inv.expenseAccountId = intermediary ? clearingAccount : '5100';
                d.invoices.post(inv);
                s.supplierInvoiceId = inv.id;
                s.supplierBillingStatus = inv.status;
            }
            s.status = 'confirmed';
            if (!intermediary) d.ensureServiceCommission(s);
            return s;
        });
    },
    completeService(d: TourismWorkflowDeps, id: string) {
        const s = BusinessValues.find(d.repository.services, id);
        TourismRules.complete(s, 'service');
        d.persistence.log('complete', 'service', id, s.no);
    },
    reopenService(d: TourismWorkflowDeps, id: string, reason: string) {
        const s = BusinessValues.find(d.repository.services, id);
        TourismRules.reopen(s, reason, 'service');
        d.persistence.log('reopen', 'service', id, reason);
    }
};
export { TourismWorkflows };
