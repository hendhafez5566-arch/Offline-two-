import { BusinessValues } from '../core/business-values';
import type { BusinessJournalLine, TransferFields, TransferWorkflowDeps } from './business-contracts';
const TransferWorkflows = {
    transfer(d: TransferWorkflowDeps, o: TransferFields) {
        return d.transactions.atomic('transfer', () => {
            const from = BusinessValues.find(d.repository.treasuries, o.from), to = BusinessValues.find(d.repository.treasuries, o.to);
            if (!from || !to || from.id === to.id)
                throw new Error('اختر خزنتين مختلفتين');
            if (from.active === false || to.active === false)
                throw new Error('الخزنة موقوفة');
            const amt = BusinessValues.number(o.amount), date = o.date || d.clock.today();
            if (amt <= 0)
                throw new Error('المبلغ غير صحيح');
            const explicitReceived=o.received!=null&&BusinessValues.text(o.received).trim()!=='';
            const suppliedReceived=explicitReceived?Number(o.received):0;
            if(explicitReceived&&(!Number.isFinite(suppliedReceived)||suppliedReceived<=0))
                throw new Error('قيمة التحويل المستلمة غير صحيحة');
            if(from.currency===to.currency&&explicitReceived&&Math.abs(suppliedReceived-amt)>0.01)
                throw new Error('لا يمكن اختلاف المبلغ المستلم عند التحويل بين خزنتين بنفس العملة');
            const received=from.currency===to.currency?amt:d.money.round(explicitReceived?suppliedReceived:d.money.convert(amt,from.currency,to.currency,date),to.currency);
            if(!(received>0))throw new Error('المبلغ المستلم لا يمكن أن يكون صفرًا');
            if (o.confirmTransfer) {
                const similar=d.repository.transfers.find(item=>BusinessValues.live(item)&&item.date===date&&
                    item.from===from.id&&item.to===to.id&&item.amount===amt&&item.received===received);
                if(similar&&!o.confirmTransfer(`يوجد تحويل مشابه برقم ${similar.no}. هل هذا تحويل مستقل عن التحويل السابق؟`)){
                    throw new Error('تم إيقاف الحفظ. راجع التحويل السابق.');
                }
            }
            d.accounting.validateTreasury(from.id, amt, date);
            const tr = {
                id: d.clock.id(), no: d.clock.next('transfer', date), date, from: from.id, to: to.id, amount: amt, sourceCurrency: from.currency, received, targetCurrency: to.currency, note: o.note || '', status: 'posted'
            }, lines: BusinessJournalLine[] = [{
                    accountId: d.accounting.ensureTreasuryAccount(to), debit: tr.received, currency: to.currency, treasuryId: to.id
                }, {
                    accountId: d.accounting.ensureTreasuryAccount(from), credit: amt, currency: from.currency, rate:d.accounting.carryingRate(from,date), treasuryId: from.id
                }], diff = amt*d.accounting.carryingRate(from,date) - d.money.toBase(tr.received, to.currency, date);
            if (Math.abs(diff) > 1e-9)
                lines.push(diff > 0 ? {
                    accountId: '5500', debit: diff, currency: d.repository.baseCurrency(), baseDebit: diff, baseOnly: true
                } : {
                    accountId: '4500', credit: -diff, currency: d.repository.baseCurrency(), baseCredit: -diff, baseOnly: true
                });
            d.accounting.post({
                date, memo: tr.note || `تحويل ${tr.no}`, refType: 'transfer', refId: tr.id, lines
            });
            d.repository.transfers.unshift(tr);
            d.repository.documents.unshift({
                id: d.clock.id(), no: tr.no, date, type: 'transfer', refId: tr.id, refNo: tr.no, title: `تحويل ${tr.no}`, status: 'posted'
            });
            return tr;
        });
    },
    reverseTransfer(d: TransferWorkflowDeps, id: string, reason: string) {
        return d.transactions.atomic('reverseTransfer', () => {
        const tr = BusinessValues.find(d.repository.transfers, id);
        if (!tr || !BusinessValues.live(tr))
            throw new Error('التحويل غير متاح');
        if (!BusinessValues.text(reason).trim())
            throw new Error('سبب عكس التحويل مطلوب');
        d.accounting.validateTreasury(tr.to, tr.received);
        d.accounting.reverse('transfer', tr.id, reason);
        tr.status = 'void';
        tr.voidReason = reason;
        d.accounting.documentStatus('transfer', tr.id, 'void');
        });
    }
};
export { TransferWorkflows };
