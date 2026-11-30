import { allowedBranches, hasPermission, mayViewCosts } from './authz.js';
import { isDeepStrictEqual } from 'node:util';

type StateRecord = Record<string, unknown>;
interface StatePayload extends StateRecord {
    company?: StateRecord;
    meta?: StateRecord;
    settings?: StateRecord;
    license?: StateRecord;
    sequences?: StateRecord;
    customers?: StateRecord[];
    invoices?: StateRecord[];
    invoiceAdjustments?: StateRecord[];
    receipts?: StateRecord[];
    branches?: StateRecord[];
    users?: StateRecord[];
}
const records = (value: unknown): StateRecord[] => Array.isArray(value) ? value : [];

const fields = (row: StateRecord | undefined, names: string) =>
    Object.fromEntries(names.split(' ').filter(key => Object.hasOwn(row || {}, key)).map(key => [key, row?.[key]]));

const contact = 'id no name type phone mobile whatsapp email address city country taxNo taxId active branchId agentId partyGroupId creditLimit note notes createdAt updatedAt';
const lead = 'id no name phone source service value currency status agentId notes customerId createdAt updatedAt active branchId';
const followup = 'id leadId date type result nextDate userId createdAt updatedAt branchId';
const booking = 'id no date customerId programId status adults persons counts primaryRoomType total discount currency active branchId hostInvoiceId hostInvoiceNo createdAt';
const rules = {
    customers: ['customers', contact],
    leads: ['crm', lead],
    followups: ['crm', followup],
    agents: ['agents', 'id no name phone email active branchId'],
    programs: ['programs', 'id no name type status departureDate returnDate capacity currency active branchId'],
    umrahPrograms: ['programs', 'id no name programType status departureDate returnDate capacity currency pricing salesCloseDate seasonId active branchId requirements'],
    bookings: ['bookings', booking],
    umrahBookings: ['bookings', booking],
    umrahTravelers: ['bookings', 'id no nameAr nameEn bookingId programId branchId active seq'],
    services: ['services', 'id no date type customerId agentId billTo sale saleCurrency status customerInvoiceId billingStatus description branchId active'],
    invoices: ['invoices', 'id no date kind partyType partyId currency dueDate baseRate status branchId sourceType sourceId programId bookingId description'],
    receipts: ['receipts', 'id no date partyType partyId amount currency status branchId paymentMethod'],
} as const;

function visibleRows(payload: StatePayload, user: StateRecord, key: keyof typeof rules): StateRecord[] {
    const [page, names] = rules[key];
    if (!hasPermission(user, page)) return [];
    const rows = records(payload[key]);
    return rows.filter((row: StateRecord) => key !== 'invoices' || row.kind === 'customer')
        .filter((row: StateRecord) => key !== 'receipts' || ['customer','agent'].includes(String(row.partyType)))
        .map((row: StateRecord) => {
            const visible = fields(row, names);
            if (key === 'invoices') {
                visible.lines = (Array.isArray(row.lines) ? row.lines : []).map((line: StateRecord) =>
                    fields(line, 'id description qty price discount taxId'));
            }
            return visible;
        });
}

export function projectCostRestrictedState(payload: StatePayload, user: StateRecord) {
    if (mayViewCosts(user)) return payload;
    const projected: StatePayload = {
        company: fields(payload.company, 'companyId name phone email address logo taxNo taxNumber'),
        meta: fields(payload.meta, 'schema version setupComplete updatedAt createdAt'),
        settings: fields(payload.settings, 'baseCurrency productName productEdition loginTagline loginHeadline loginDescription loginButton sidebarSubtitle sidebarEdition'),
        license: fields(payload.license, 'companyId status expiresAt modules edition maxUsers maxBranches'),
        branches: (payload.branches || []).map((row: StateRecord) => fields(row, 'id code name active')),
        users: (payload.users || []).filter((row: StateRecord) => row.id === user.id).map((row: StateRecord) =>
            fields(row, 'id no name username role permissions customPermissions viewCosts active branchId allowedBranchIds mustChangePassword onboardingSeen')),
        sequences: fields(payload.sequences, 'customer lead'),
    };
    for (const key of Object.keys(rules) as (keyof typeof rules)[]) projected[key] = visibleRows(payload, user, key);
    const leadIds = new Set(records(projected.leads).map(row => row.id));
    projected.followups = records(projected.followups).filter(row => leadIds.has(row.leadId));
    const invoiceIds = new Set((projected.invoices || []).map((row: StateRecord) => row.id));
    const sourceReceipts = new Map<unknown, StateRecord>((payload.receipts || []).map((row: StateRecord) => [row.id,row]));
    for (const receipt of projected.receipts || []) {
        const allocations = records(sourceReceipts.get(receipt.id)?.allocations);
        receipt.allocations = allocations.filter((row: StateRecord) => invoiceIds.has(row.invoiceId)).map((row: StateRecord) =>
            fields(row,'invoiceId amount invoiceAmount invoiceCurrency invoiceBase paymentBase amountBase currency'));
    }
    projected.invoiceAdjustments = (payload.invoiceAdjustments || []).filter((row: StateRecord) => invoiceIds.has(row.invoiceId))
        .map((row: StateRecord) => fields(row,'id no date invoiceId type amount status effect advanceEffect currency branchId'));
    return projected;
}

export function mergeCostRestrictedState(server: StatePayload, visible: StatePayload, submitted: StatePayload, user: StateRecord) {
    if (mayViewCosts(user)) return submitted;
    // Financial mutations need a server-owned posting workflow when the client lacks the full ledger.
    const financialCollections = [
        'services','invoices','invoiceAdjustments','journals','receipts','payments','expenses','transfers',
        'purchaseOrders','umrahProgramCosts','umrahSupplierCommitments','commissionRules','commissions',
        'deferredRevenueSchedules','deferredCostSchedules','approvals','partyNettings','cashCounts','fxRevaluations',
        'quotations','documents','attachments',
    ];
    for (const key of financialCollections) {
        if (!Array.isArray(submitted[key])) continue;
        if (!isDeepStrictEqual(submitted[key],visible[key] || [])) {
            throw Object.assign(new Error('الحساب الحالي لا يستطيع حفظ حالة مالية جزئية'), {statusCode:403});
        }
    }
    const result = structuredClone(server);
    const allowed = allowedBranches(user,server);
    for (const [key, page, names] of [
        ['customers','customers',contact], ['leads','crm',lead], ['followups','crm',followup],
    ] as const) {
        const incoming = submitted[key];
        if (!Array.isArray(incoming)) continue;
        const old = new Map(records(server[key]).map(row => [String(row.id),row]));
        const visibleIds = new Set(records(visible[key]).map(row => String(row.id)));
        const next = new Map<string, StateRecord>();
        for (const row of records(incoming)) {
            const id = String(row?.id || '');
            const before = old.get(id);
            if (!id || next.has(id) || (before && !visibleIds.has(id))) {
                throw Object.assign(new Error('معرّف السجل غير متاح'), {statusCode:403});
            }
            const patch = fields(row,names);
            if ((!before && !hasPermission(user,page,'add')) ||
                (before && !isDeepStrictEqual(fields(before,names),patch) && !hasPermission(user,page,'edit'))) {
                throw Object.assign(new Error('لا توجد صلاحية حفظ هذا السجل'), {statusCode:403});
            }
            if (allowed && patch.branchId && !allowed.has(String(patch.branchId))) {
                throw Object.assign(new Error('لا توجد صلاحية لهذا الفرع'), {statusCode:403});
            }
            if (before?.branchId && patch.branchId !== undefined && patch.branchId !== before.branchId && allowed) {
                throw Object.assign(new Error('لا يمكن نقل السجل بين الفروع من هذا الحساب'), {statusCode:403});
            }
            if ((key === 'leads' || key === 'customers') && !before && allowed) {
                const branch = user.branchId;
                patch.branchId = branch && allowed.has(String(branch)) ? branch : allowed.values().next().value;
            }
            if (key === 'followups') {
                const parent = records(result.leads).find(lead => lead.id === patch.leadId);
                if (!parent || (allowed && parent.branchId && !allowed.has(String(parent.branchId)))) {
                    throw Object.assign(new Error('العميل المحتمل غير متاح'), {statusCode:403});
                }
                patch.branchId = parent.branchId;
                patch.userId = before?.userId || user.id;
            }
            next.set(id,{...before,...patch});
        }
        if ([...visibleIds].some(id => !next.has(id)) && !hasPermission(user,page,'delete')) {
            throw Object.assign(new Error('لا توجد صلاحية حذف هذا السجل'), {statusCode:403});
        }
        for (const [id,row] of old) if (!visibleIds.has(id)) next.set(id,row);
        result[key] = [...next.values()];
        const sequenceKey = key === 'customers' ? 'customer' : key === 'leads' ? 'lead' : '';
        if (sequenceKey && [...next.keys()].some(id => !old.has(id))) {
            const sequence = Number(submitted.sequences?.[sequenceKey]);
            if (Number.isSafeInteger(sequence) && sequence > Number(result.sequences?.[sequenceKey] || 0)) {
                result.sequences = {...result.sequences,[sequenceKey]:sequence};
            }
        }
    }
    for (const key of Object.keys(rules) as (keyof typeof rules)[]) {
        if (!['customers','leads','followups'].includes(key) && Array.isArray(submitted[key]) &&
            !financialCollections.includes(key) && !isDeepStrictEqual(submitted[key],visible[key] || [])) {
            throw Object.assign(new Error('لا يمكن حفظ تعديلات على السجلات المعروضة للقراءة فقط'), {statusCode:403});
        }
    }
    return result;
}
