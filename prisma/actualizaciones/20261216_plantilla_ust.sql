alter table public.manifiestos add column formato_ust jsonb not null default '{}'::jsonb check(jsonb_typeof(formato_ust)='object');
create table public.manifiesto_versiones_ust(
 id serial primary key, manifiesto_id int not null references public.manifiestos(id),
 creado timestamptz not null default now(), motivo text not null, pdf bytea not null, huella text not null, version text not null, evidencia jsonb not null
);
alter table public.manifiesto_versiones_ust enable row level security;
revoke all on public.manifiesto_versiones_ust from public,anon,authenticated;