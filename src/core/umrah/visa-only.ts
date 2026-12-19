import { UmrahCore_Ops, UmrahCore_visaStatusLabel } from '../late-bindings';
import { Invoices } from '../../accounting/invoices';
import { Currency } from '../../accounting/currency-periods';
import { AccessControl } from '../../security/access-control';
import { DB } from '../../persistence/browser-store';
import { iid, live, now, today } from '../runtime';
import { UmrahCore_Bridge, UmrahCore_DB } from './data';

export type Row = { name: string; passport: string; visa: string; mofa: string; sale: string; cost: string; reference: string };
export type VisaMember = {
  id: string; travelerId: string; batchId: string; active?: boolean; status: string;
  visaNo?: string; issuedAt?: string; mofaNo?: string; externalRef?: string;
  sale?: number; cost?: number; salesInvoiceId?: string; salesLineId?: string; supplierInvoiceId?: string;
};
type VisaTraveler = { id: string; nameAr?: string; passportNo?: string; visaStatus?: string; visaNo?: string };
export function travelerIndex() {
  return new Map<string, VisaTraveler>((UmrahCore_Ops.scoped('travelers') as VisaTraveler[]).map(row => [row.id, row]));
}

const identifier = (value: unknown) => String(value ?? '').normalize('NFKC').trim().toUpperCase();
export function batchFor(id: string) {
  const batch = UmrahCore_Ops.scoped('visaBatches').find(row => row.id === id && row.kind === 'visaOnly');
  if (!batch) throw new Error('مجموعة التأشيرات غير متاحة');
  return batch;
}

export function groupMembers(id: string): VisaMember[] {
  return (UmrahCore_Ops.scoped('visaItems') as VisaMember[]).filter(row => row.batchId === id && row.active !== false);
}

export function assessRows(rows: Row[], batchId = '') {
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

};
