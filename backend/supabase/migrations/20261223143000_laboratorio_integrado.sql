-- Atributos operativos de Calidad; no se duplican muestras ni se cambia su dictamen.
ALTER TABLE public.muestras ADD COLUMN prioridad_laboratorio varchar(1) NOT NULL DEFAULT 'B'
  CHECK (prioridad_laboratorio IN ('A','B','C'));
ALTER TABLE public.muestras ADD COLUMN registrado_laboratorio_en timestamptz;
-- Conservar la antigüedad histórica; usar la toma solo si no existe un evento previo.
UPDATE public.muestras m SET registrado_laboratorio_en =
  COALESCE((SELECT min(e.fecha) AT TIME ZONE 'UTC' FROM public.proceso_eventos e
    WHERE e.entidad='MUESTRA' AND e.entidad_id=m."id_Muestra"),
    (m."fecha_Toma" + COALESCE(m."Hora_Toma",time '00:00')) AT TIME ZONE 'America/Mexico_City');
ALTER TABLE public.muestras ALTER COLUMN registrado_laboratorio_en SET DEFAULT now(),
  ALTER COLUMN registrado_laboratorio_en SET NOT NULL;
CREATE INDEX muestras_cola_laboratorio_idx ON public.muestras
  (prioridad_laboratorio, registrado_laboratorio_en, "id_Muestra")
  WHERE "area_Muestra"='CALIDAD' AND "estado_Muestra" IN ('PENDIENTE','EN_ANALISIS');

-- Una fila por trabajo, no por análisis individual. Los detalles siguen siendo de sus módulos.
CREATE VIEW public.laboratorio_cola WITH (security_invoker=true) AS
SELECT 'UST'::text AS origen, m."id_Muestra" AS id,
  COALESCE(m."no_Muestra",'M-'||m."id_Muestra")::text AS folio,
  m.prioridad_laboratorio::text AS prioridad, m."estado_Muestra"::text AS estado,
  m.registrado_laboratorio_en AS registrado_en, COALESCE(p.nombre,'UST')::text AS cliente,
  prod."nombre_Producto"::text AS producto,
  COALESCE(l."no_Lote",li.lote_externo,CASE WHEN m.lote_inventario_id IS NOT NULL THEN 'INV-'||m.lote_inventario_id END,'Sin lote')::text AS lote,
  m."categoria_Muestra"::text AS categoria,
  t.etapa::text AS etapa, (t.inicio AT TIME ZONE 'UTC') AS etapa_inicio,
  (SELECT min(x.inicio) AT TIME ZONE 'UTC' FROM public.proceso_tramos x
    WHERE x.entidad='MUESTRA' AND x.entidad_id=m."id_Muestra" AND x.etapa='ESPERA_ANALISIS') AS recibido_en,
  NULL::integer AS muestra_id_origen,
  COALESCE((SELECT array_agg(DISTINCT pl."nombre_Parametro"::text ORDER BY pl."nombre_Parametro"::text)
    FROM public.especificaciones_producto ep JOIN public.parametros_laboratorio pl ON pl."id_Parametro"=ep.parametro_id
    WHERE ep.producto_id=m.producto_id),ARRAY[]::text[]) AS analisis,
  NULL::integer AS analisis_terminados
FROM public.muestras m JOIN public.productos_materiales prod ON prod."id_Produc_Mater"=m.producto_id
LEFT JOIN public.personas p ON p."id_Persona"=m.cliente_id
LEFT JOIN public.lotes_produccion l ON l."id_Lote_Produccion"=m.lote_id
LEFT JOIN public.lotes_inventario li ON li.id=m.lote_inventario_id
LEFT JOIN LATERAL (SELECT etapa,inicio FROM public.proceso_tramos
 WHERE entidad='MUESTRA' AND entidad_id=m."id_Muestra" AND fin IS NULL ORDER BY id DESC LIMIT 1) t ON true
WHERE m."area_Muestra"='CALIDAD' AND m."estado_Muestra" IN ('PENDIENTE','EN_ANALISIS')
UNION ALL
SELECT 'IRFM', m.id,m.no_muestra::text,m.prioridad::text,m.estado::text,
 m.registrado_en,m.cliente_nombre::text,m.tipo_aceite::text,m.lote::text,
 m.origen::text,t.etapa::text,t.inicio AT TIME ZONE 'UTC',m.recibido_en,m.muestra_id_origen,
 COALESCE((SELECT array_agg(e.nombre::text ORDER BY e.orden) FROM public.irfm_ejecuciones e WHERE e.muestra_id=m.id AND e.fin IS NULL),ARRAY[]::text[]),
 (SELECT count(*)::integer FROM public.irfm_ejecuciones e WHERE e.muestra_id=m.id AND e.fin IS NOT NULL)
FROM public.irfm_muestras m
LEFT JOIN LATERAL (SELECT etapa,inicio FROM public.proceso_tramos
 WHERE entidad='MUESTRA_IRFM' AND entidad_id=m.id AND fin IS NULL ORDER BY id DESC LIMIT 1) t ON true
WHERE m.estado NOT IN ('LIBERADA','CANCELADA');
REVOKE ALL ON public.laboratorio_cola FROM PUBLIC,anon,authenticated;

-- PDF privados en PostgreSQL, como los certificados existentes; versiones inmutables.
CREATE TABLE public.irfm_reportes_pdf (
 id serial PRIMARY KEY,
 muestra_id integer NOT NULL REFERENCES public.irfm_muestras(id) ON DELETE RESTRICT,
 version integer NOT NULL CHECK (version>0),
 nombre varchar(200) NOT NULL,
 contenido bytea NOT NULL CHECK (octet_length(contenido) BETWEEN 5 AND 10485760),
 sha256 varchar(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
 tamano integer NOT NULL CHECK (tamano=octet_length(contenido)),
 subido_en timestamptz NOT NULL DEFAULT now(),
 subido_por varchar(150) NOT NULL,
 persona_id integer NOT NULL REFERENCES public.personas("id_Persona") ON DELETE RESTRICT,
 UNIQUE(muestra_id,version)
);
ALTER TABLE public.irfm_reportes_pdf ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.irfm_reportes_pdf FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.irfm_reportes_pdf_id_seq FROM PUBLIC,anon,authenticated;
