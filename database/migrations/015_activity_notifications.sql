alter table erp_audit_events add column if not exists event_key text;
create unique index if not exists erp_activity_event_key on erp_audit_events(tenant_key,event_key);

create table if not exists erp_manager_alert_settings (
    tenant_key text not null,
    user_id text not null,
    level text not null default 'important' check (level in ('important','all')),
    email_enabled boolean not null default false,
    telegram_enabled boolean not null default false,
    telegram_chat text,
    pairing_hash text unique,
    pairing_expires timestamptz,
    primary key(tenant_key,user_id)
);

create table if not exists erp_activity_outbox (
    id bigserial primary key,
    tenant_key text not null,
    event_id bigint references erp_audit_events(id) on delete restrict,
    user_id text not null,
    channel text not null check (channel in ('email','telegram')),
    status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
    due_at timestamptz not null default now(),
    attempts integer not null default 0,
    unique (tenant_key,event_id,user_id,channel)
);
create index if not exists erp_activity_outbox_due on erp_activity_outbox(status,due_at);

create table if not exists erp_activity_devices (
    id text primary key,
    tenant_key text not null,
    name text not null,
    token_hash text not null unique,
    registered_by text not null,
    last_seen_at timestamptz,
    active boolean not null default true
);
