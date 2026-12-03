import { randomBytes } from 'node:crypto';
import { pool, sha, safeEq } from './context.js';
import { sendMail } from './auth-recovery.js';
const entries = (state, name) => Array.isArray(state[name]) ? state[name] : [];
const text = (value) => typeof value === 'string' ? value.slice(0, 240) : '';
const secrets = () => ({ bot: process.env.ERP_TELEGRAM_BOT_TOKEN || '', botName: process.env.ERP_TELEGRAM_BOT_NAME || '', webhook: process.env.ERP_TELEGRAM_WEBHOOK_SECRET || '' });
const tracked = ['invoices', 'receipts', 'payments', 'invoiceAdjustments', 'customers', 'bookings', 'umrahBookings', 'users', 'journals'];
const labels = { invoices: 'فاتورة', receipts: 'سند قبض', payments: 'سند صرف', invoiceAdjustments: 'تسوية فاتورة', customers: 'عميل', bookings: 'حجز', umrahBookings: 'حجز عمرة', users: 'صلاحيات مستخدم', journals: 'عكس قيد' };
const important = new Set(['invoices', 'receipts', 'payments', 'invoiceAdjustments', 'users', 'journals']);
const admin = (user) => user.role === 'admin' || (user.permissions && typeof user.permissions === 'object' && 'all' in user.permissions && user.permissions.all === true);
const isVerified = (user) => Boolean(user.emailVerifiedAt && text(user.email));
function capabilities(value) {
    if (!value || typeof value !== 'object')
        return [];
    return Object.entries(value).flatMap(([name, grant]) => {
        if (!/^[\w-]{1,60}$/.test(name))
            return [];
        if (grant === true || grant === 1)
            return [name];
        if (!grant || typeof grant !== 'object')
            return [];
        return Object.entries(grant).filter(([action, allowed]) => /^[\w-]{1,60}$/.test(action) && (allowed === true || allowed === 1))
            .map(([action]) => name + '.' + action);
    }).sort().slice(0, 300);
}
function summary(collection, row, state) {
    const fields = collection === 'users' ? ['role', 'active', 'viewCosts', 'allowedBranchIds', 'approvalLimit', 'permissions']
        : collection === 'customers' ? ['name', 'type', 'active']
            : ['status', 'total', 'amount', 'currency', 'reason', 'voidReason', 'cancelReason'];
    const data = Object.fromEntries(fields.filter(key => Object.hasOwn(row, key)).map(key => [key,
        ['permissions', 'allowedBranchIds'].includes(key) ? (key === 'permissions' ? capabilities(row[key]).join(', ') : Array.isArray(row[key]) ? row[key].slice(0, 100).map(text).filter(Boolean) : []) : typeof row[key] === 'string' ? text(row[key]) : typeof row[key] === 'number' || typeof row[key] === 'boolean' ? row[key] : null]));
    if (collection === 'invoices' && Array.isArray(row.lines)) {
        data.billedAmount = row.lines.reduce((sum, item) => {
            const precision = Number(entries(state, 'currencies').find(c => c.code === row.currency)?.decimals ?? 2);
            const scale = 10 ** (Number.isInteger(precision) && precision >= 0 && precision <= 6 ? precision : 2);
            const round = (value) => Math.round((value + Number.EPSILON) * scale) / scale;
            const gross = round(Number(item.qty ?? 1) * Number(item.price || 0));
            const discount = Number(item.discount || 0);
            const net = Math.max(0, round(gross - round(item.discountMode === 'percent' ? gross * discount / 100 : discount)));
            const rate = Number(item.taxRate ?? entries(state, 'taxCodes').find(tax => tax.id === item.taxId)?.rate ?? 0);
            return round(sum + net + round(net * rate / 100));
        }, 0);
    }
    return data;
}
export function activityChanges(before, after, actor) {
    const changes = [];
    for (const collection of tracked) {
        const old = new Map(entries(before, collection).map(row => [row.id, row]));
        const next = new Map(entries(after, collection).map(row => [row.id, row]));
        for (const id of new Set([...old.keys(), ...next.keys()])) {
            const prior = old.get(id), current = next.get(id), row = current || prior;
            if (!row || !id || (collection === 'journals' && row.refType !== 'reversal'))
                continue;
            const previous = prior ? summary(collection, prior, before) : null, updated = current ? summary(collection, current, after) : null;
            const permissionChanged = collection === 'users' && prior && current &&
                JSON.stringify(prior.permissions) !== JSON.stringify(current.permissions);
            if (JSON.stringify(previous) === JSON.stringify(updated) && !permissionChanged)
                continue;
            const partyId = row.partyId || row.customerId;
            const party = entries(after, row.partyType === 'supplier' || row.kind === 'supplier' ? 'suppliers' : 'customers').find(item => item.id === partyId);
            changes.push({ collection, label: labels[collection], recordId: id, documentNo: text(row.no), branchId: text(row.branchId),
                actorName: text(actor.name) || text(actor.username), actorRole: text(actor.role), actorCapabilities: capabilities(actor.permissions), party: text(party?.name),
                important: important.has(collection), operation: collection === 'journals' ? 'reverse' : !prior ? 'create' : !current ? 'remove' : row.status === 'void' || row.status === 'cancelled' ? 'cancel' : 'update',
                source: 'online', previous, updated });
        }
    }
    return changes;
}
export async function recordManagerEvents(c, tenant, revision, before, after, actor) {
    for (const change of activityChanges(before, after, actor)) {
        const key = `${revision}:${change.collection}:${change.recordId}`;
        const event = await c.query(`insert into erp_audit_events(tenant_key,revision,user_id,action,changes,event_key)
          values($1,$2,$3,'manager-activity',$4::jsonb,$5) on conflict(tenant_key,event_key) do nothing returning id`, [tenant, revision, actor.id, JSON.stringify([change]), key]);
        if (!event.rowCount)
            continue;
        await c.query(`insert into erp_activity_outbox(tenant_key,event_id,user_id,channel)
          select s.tenant_key,$2,s.user_id,channels.channel from erp_manager_alert_settings s
          cross join lateral (values ('email',s.email_enabled),('telegram',s.telegram_enabled)) channels(channel,enabled)
          where s.tenant_key=$1 and channels.enabled and ($3 or s.level='all') on conflict do nothing`, [tenant, event.rows[0].id, change.important]);
    }
}
export async function managerAlerts(tenant, actor, method, input) {
    if (!admin(actor) || actor.active === false)
        return { status: 403, body: { error: 'admin_required' } };
    const cfg = secrets();
    const user = String(actor.id);
    if (method === 'GET') {
        const state = await pool.query(`select level,email_enabled,telegram_enabled,(telegram_chat is not null) as linked
            from erp_manager_alert_settings where tenant_key=$1 and user_id=$2`, [tenant, user]);
        return { status: 200, body: { level: 'important', ...state.rows[0], emailVerified: isVerified(actor),
                telegramConfigured: !!(cfg.bot && cfg.botName && cfg.webhook) } };
    }
    if (input.action === 'pair') {
        if (!cfg.bot || !/^[A-Za-z0-9_]{4,64}$/.test(cfg.botName) || !cfg.webhook)
            return { status: 409, body: { error: 'Telegram غير مهيأ على الخادم' } };
        const code = randomBytes(24).toString('base64url');
        await pool.query(`insert into erp_manager_alert_settings(tenant_key,user_id,pairing_hash,pairing_expires)
          values($1,$2,$3,now()+interval '10 minutes') on conflict(tenant_key,user_id) do update set pairing_hash=excluded.pairing_hash,pairing_expires=excluded.pairing_expires`, [tenant, user, sha(code)]);
        return { status: 200, body: { url: `https://t.me/${cfg.botName}?start=${code}` } };
    }
    if (input.action === 'test') {
        const channel = input.channel;
        if (channel !== 'email' && channel !== 'telegram')
            return { status: 400, body: { error: 'القناة غير متاحة' } };
        const result = await pool.query(`insert into erp_activity_outbox(tenant_key,user_id,channel)
          select tenant_key,user_id,$3 from erp_manager_alert_settings where tenant_key=$1 and user_id=$2
          and (($3='email' and email_enabled and $4) or ($3='telegram' and telegram_enabled and telegram_chat is not null))
          and not exists(select 1 from erp_activity_outbox where tenant_key=$1 and user_id=$2 and event_id is null and due_at>now()-interval '30 seconds')`, [tenant, user, channel, isVerified(actor)]);
        return result.rowCount ? { status: 202, body: { queued: true } } : { status: 409, body: { error: 'فعّل القناة وانتظر قبل تكرار الاختبار' } };
    }
    if (input.action !== 'save')
        return { status: 400, body: { error: 'الإجراء غير متاح' } };
    if (input.email === true && !isVerified(actor))
        return { status: 409, body: { error: 'يلزم توثيق بريد المدير' } };
    await pool.query(`insert into erp_manager_alert_settings(tenant_key,user_id,level,email_enabled,telegram_enabled)
      values($1,$2,$3,$4,false) on conflict(tenant_key,user_id) do update set level=excluded.level,
      email_enabled=excluded.email_enabled,telegram_enabled=($5 and erp_manager_alert_settings.telegram_chat is not null)`, [tenant, user, input.level === 'all' ? 'all' : 'important', input.email === true, input.telegram === true]);
    return { status: 200, body: { ok: true } };
}
export async function acceptTelegramWebhook(secret, body) {
    const cfg = secrets();
    if (!cfg.webhook || !safeEq(cfg.webhook, secret))
        return false;
    const message = body.message;
    const token = /^\/start ([\w-]{32})$/.exec(message?.text || '')?.[1];
    if (token && message?.chat?.type === 'private' && message.from?.id === message.chat.id && Number.isSafeInteger(message.chat.id)) {
        await pool.query(`update erp_manager_alert_settings set telegram_chat=$2,pairing_hash=null,pairing_expires=null,telegram_enabled=false
           where pairing_hash=$1 and pairing_expires>now()`, [sha(token), String(message.chat.id)]);
    }
    return true;
}
export async function drainManagerAlerts() {
    await pool.query("update erp_activity_outbox set status='failed' where status='sending' and due_at<now()");
    const claim = await pool.query(`update erp_activity_outbox set status='sending',attempts=attempts+1,due_at=now()+interval '2 minutes'
      where id=(select id from erp_activity_outbox where status='pending' and due_at<=now() order by id limit 1 for update skip locked)
      returning *`);
    const job = claim.rows[0];
    if (!job)
        return;
    try {
        const result = await pool.query(`select u.user_data,s.email_enabled,s.telegram_enabled,s.telegram_chat,e.changes,e.created_at
           from erp_manager_alert_settings s join erp_users u on u.tenant_key=s.tenant_key and u.user_id=s.user_id and u.active
           left join erp_audit_events e on e.id=$3 and e.tenant_key=s.tenant_key where s.tenant_key=$1 and s.user_id=$2`, [job.tenant_key, job.user_id, job.event_id]);
        const settings = result.rows[0];
        if (!settings || !admin(settings.user_data))
            throw new Error('recipient_not_authorized');
        const event = settings.changes?.[0];
        const amount = event?.updated?.amount ?? event?.updated?.billedAmount ?? event?.previous?.amount;
        const message = event ? ['Elhafez — ' + event.label, 'الموظف: ' + event.actorName, 'المستند: ' + (event.documentNo || '—'),
            'الطرف: ' + (event.party || '—'), amount == null ? '' : `المبلغ: ${amount} ${event.updated?.currency || event.previous?.currency || ''}`,
            'التوقيت: ' + new Date(event.occurredAt || settings.created_at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }),
            ...['amount', 'billedAmount', 'status', 'reason', 'voidReason', 'cancelReason'].flatMap(key => event.previous && event.updated && event.previous[key] !== event.updated[key] ? [{ amount: 'المبلغ', billedAmount: 'قيمة الفاتورة', status: 'الحالة', reason: 'السبب', voidReason: 'سبب الإلغاء', cancelReason: 'سبب الإلغاء' }[key] + ': ' + (event.previous[key] ?? '—') + ' ← ' + (event.updated[key] ?? '—')] : []),
            event.source === 'offline' ? 'الحالة: أبلغ عنها جهاز Offline — غير مؤكدة خادميًا' : 'الحالة: محفوظ', 'الإجراء: ' + { create: 'إضافة', cancel: 'إلغاء', update: 'تعديل', remove: 'حذف', reverse: 'عكس', void: 'إلغاء', post: 'ترحيل', confirm: 'تأكيد', approve: 'اعتماد' }[event.operation] || event.operation]
            .filter(Boolean).join('\n') : 'Elhafez — إشعار تجريبي';
        let delivered = false, retry = false;
        if (job.channel === 'email' && settings.email_enabled && isVerified(settings.user_data)) {
            const response = await sendMail(settings.user_data.email, 'Elhafez — سجل النشاط', message, '', 'activity-' + job.id);
            delivered = response.sent;
            retry = !delivered && response.configured;
        }
        else if (job.channel === 'telegram' && settings.telegram_enabled && settings.telegram_chat && secrets().bot) {
            const response = await fetch(`https://api.telegram.org/bot${secrets().bot}/sendMessage`, { method: 'POST',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: settings.telegram_chat, text: message }),
                signal: AbortSignal.timeout(10000) });
            const payload = await response.json().catch(() => null);
            delivered = response.ok && payload?.ok === true;
            retry = response.status === 429 || response.status >= 500;
        }
        await pool.query("update erp_activity_outbox set status=$2,due_at=now()+interval '5 minutes' where id=$1", [job.id, delivered ? 'sent' : retry && job.attempts < 5 ? 'pending' : 'failed']);
    }
    catch {
        await pool.query("update erp_activity_outbox set status='failed' where id=$1", [job.id]);
    }
}
export async function enrollActivityDevice(tenant, actor, name) {
    if (!admin(actor) || !text(name).trim())
        return null;
    const id = randomBytes(18).toString('hex'), token = randomBytes(32).toString('base64url');
    await pool.query('insert into erp_activity_devices(id,tenant_key,name,token_hash,registered_by) values($1,$2,$3,$4,$5)', [id, tenant, text(name).trim(), sha(token), actor.id]);
    return { id, token };
}
export async function importDeviceEvents(c, token, input) {
    if (!/^[\w-]{43}$/.test(token) || !Array.isArray(input) || input.length > 50)
        return null;
    const registered = await c.query('select id,tenant_key,name from erp_activity_devices where token_hash=$1 and active for update', [sha(token)]);
    const device = registered.rows[0];
    if (!device)
        return null;
    const received = [];
    const supported = { invoice: 'فاتورة', receipt: 'سند قبض', payment: 'سند صرف', booking: 'حجز', umrahBooking: 'حجز عمرة', customer: 'عميل', user: 'مستخدم' };
    for (const entry of input) {
        if (!entry || typeof entry !== 'object')
            continue;
        const id = text(entry.id);
        if (!/^[\w-]{8,100}$/.test(id) || !Object.hasOwn(supported, String(entry.entity)))
            continue;
        const operation = text(entry.action);
        if (!['create', 'post', 'update', 'update-nonfinancial', 'cancel', 'void', 'reverse', 'confirm', 'delete', 'approve'].includes(operation))
            continue;
        const changes = [{ source: 'offline', verified: false, deviceId: device.id, deviceName: device.name,
                collection: text(entry.entity), label: supported[entry.entity], actorName: text(entry.userName),
                operation, recordId: text(entry.entityId), documentNo: text(entry.documentNo),
                occurredAt: Number.isFinite(Date.parse(text(entry.date))) ? new Date(entry.date).toISOString() : undefined,
                branchId: text(entry.branchId), party: text(entry.party), updated: { amount: typeof entry.amount === 'number' && Number.isFinite(entry.amount) ? entry.amount : undefined, currency: /^[A-Z]{3}$/.test(text(entry.currency)) ? entry.currency : undefined }, important: !['customer', 'booking', 'umrahBooking'].includes(entry.entity) }];
        const inserted = await c.query(`insert into erp_audit_events(tenant_key,user_id,action,changes,event_key)
            values($1,'','manager-activity',$2::jsonb,$3) on conflict(tenant_key,event_key) do nothing returning id`, [device.tenant_key, JSON.stringify(changes), `offline:${device.id}:${id}`]);
        if (inserted.rowCount)
            await c.query(`insert into erp_activity_outbox(tenant_key,event_id,user_id,channel)
           select s.tenant_key,$2,s.user_id,channels.channel from erp_manager_alert_settings s
           cross join lateral (values ('email',s.email_enabled),('telegram',s.telegram_enabled)) channels(channel,enabled)
           where s.tenant_key=$1 and channels.enabled and ($3 or s.level='all') on conflict do nothing`, [device.tenant_key, inserted.rows[0].id, changes[0].important]);
        received.push(id);
    }
    await c.query('update erp_activity_devices set last_seen_at=now() where id=$1', [device.id]);
    return received;
}
