create table public.operador_accesos (
 persona_id integer primary key references public.personas("id_Persona"),
 invitacion text, vence timestamptz, salt text, hash text, firma text,
 invitado_por integer not null, creado timestamptz not null default now()
);
create table public.manifiesto_recolecciones (
 manifiesto_id integer primary key references public.manifiestos(id),
 operador_id integer not null references public.personas("id_Persona"),
 version text not null, datos jsonb not null, operador jsonb, generador jsonb,
 confirmado timestamptz, pdf bytea, huella text,
 check (confirmado is null or (operador is not null and generador is not null and pdf is not null and huella is not null))
);
alter table public.operador_accesos enable row level security;
alter table public.manifiesto_recolecciones enable row level security;
revoke all on public.operador_accesos, public.manifiesto_recolecciones from anon, authenticated, public;
alter table public.manifiestos drop constraint ck_manifiestos_estado,
 add constraint ck_manifiestos_estado check (estado in ('PEDIDO','RECOLECCION','EN_TRANSITO','PESAJE','VERIFICAR_DATOS','CORRECCION_DATOS','CONTADURIA','RESGUARDO'));
create function public.validar_salida_operador() returns trigger language plpgsql set search_path='' as $$
begin
 if new.estado='EN_TRANSITO' or (old.estado='RECOLECCION' and not old.es_gkn and new.estado='PESAJE') then
 if old.estado='RECOLECCION' and new.estado='PESAJE' or new.es_gkn or not exists(select 1 from public.manifiesto_recolecciones r where r.manifiesto_id=new.id and r.operador_id=new.operador_id and r.confirmado is not null) then
 raise exception 'Se requiere confirmar ambas firmas antes del traslado'; end if;
 end if;
 return new;
end $$;
create trigger salida_operador before update of estado on public.manifiestos for each row execute function public.validar_salida_operador();
alter table public.manifiesto_eventos drop constraint ck_manifiesto_eventos_estado_nuevo,
 add constraint ck_manifiesto_eventos_estado_nuevo check(estado_nuevo in ('PEDIDO','RECOLECCION','EN_TRANSITO','PESAJE','VERIFICAR_DATOS','CORRECCION_DATOS','CONTADURIA','RESGUARDO'));