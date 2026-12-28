-- Registro por lote: nuevos registros exclusivamente. No renumera ni borra datos históricos.
BEGIN;
CREATE TABLE public.irfm_siglas_cliente (
  marca varchar(4) NOT NULL CHECK (marca IN ('UST','IRFM')),
  cliente_id integer NOT NULL REFERENCES public.personas("id_Persona") ON DELETE RESTRICT ON UPDATE NO ACTION,
  sigla varchar(3) NOT NULL,
  PRIMARY KEY (marca,cliente_id),
  UNIQUE (marca,sigla),
  CHECK ((marca='UST' AND sigla ~ '^[A-Z]{2}$') OR (marca='IRFM' AND sigla ~ '^[A-Z]{3}$'))
);
CREATE TABLE public.irfm_lotes (
  id serial PRIMARY KEY,
  marca varchar(4) NOT NULL CHECK (marca IN ('UST','IRFM')),
  anio integer NOT NULL CHECK (anio BETWEEN 2000 AND 9999),
  cliente_id integer NOT NULL REFERENCES public.personas("id_Persona") ON DELETE RESTRICT ON UPDATE NO ACTION,
  sigla varchar(3) NOT NULL,
  consecutivo_cliente integer NOT NULL CHECK (consecutivo_cliente > 0),
  consecutivo_ust integer CHECK (consecutivo_ust > 0),
  folio varchar(100) NOT NULL,
  total_muestras integer NOT NULL CHECK (total_muestras BETWEEN 1 AND 100),
  registrado_en timestamptz NOT NULL DEFAULT now(),
  CHECK ((marca='UST') = (consecutivo_ust IS NOT NULL)),
  UNIQUE (marca,anio,cliente_id,consecutivo_cliente),
  UNIQUE (marca,anio,folio),
  UNIQUE (anio,consecutivo_ust)
);
ALTER TABLE public.irfm_muestras
  ALTER COLUMN lote DROP NOT NULL,
  ADD COLUMN lote_registro_id integer REFERENCES public.irfm_lotes(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD COLUMN numero_muestra_lote integer,
  ADD CONSTRAINT irfm_muestras_lote_numero_uq UNIQUE (lote_registro_id,numero_muestra_lote),
  ADD CONSTRAINT irfm_muestras_lote_coherente CHECK (
    (lote_registro_id IS NULL AND numero_muestra_lote IS NULL)
    OR (lote_registro_id IS NOT NULL AND numero_muestra_lote IS NOT NULL
        AND numero_muestra_lote BETWEEN 1 AND 100 AND lote IS NOT NULL AND id_laboratorio IS NOT NULL AND origen<>'ID')
  );
-- UST reinicia cada año: la identidad de una muestra generada es año + ID laboratorio.
-- La unicidad histórica de los identificadores manuales se conserva.
DROP INDEX public.irfm_id_laboratorio_uq;
CREATE UNIQUE INDEX irfm_id_laboratorio_uq ON public.irfm_muestras(lower(id_laboratorio))
  WHERE id_laboratorio IS NOT NULL AND lote_registro_id IS NULL;
CREATE UNIQUE INDEX irfm_id_laboratorio_anio_uq ON public.irfm_muestras(
  (extract(year from registrado_en AT TIME ZONE 'America/Mexico_City')),lower(id_laboratorio))
  WHERE id_laboratorio IS NOT NULL;
ALTER TABLE public.irfm_siglas_cliente ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.irfm_lotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.irfm_siglas_cliente,public.irfm_lotes FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.irfm_lotes_id_seq FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE VIEW public.laboratorio_cola WITH (security_invoker=true) AS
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
  NULL::integer AS analisis_terminados,
  NULL::numeric(12,3) AS cantidad_muestra, NULL::varchar(3) AS unidad_muestra, NULL::varchar(100) AS id_laboratorio, NULL::integer AS anio_lote, NULL::integer AS numero_muestra_lote, NULL::integer AS total_muestras_lote
FROM public.muestras m JOIN public.productos_materiales prod ON prod."id_Produc_Mater"=m.producto_id
LEFT JOIN public.personas p ON p."id_Persona"=m.cliente_id
LEFT JOIN public.lotes_produccion l ON l."id_Lote_Produccion"=m.lote_id
LEFT JOIN public.lotes_inventario li ON li.id=m.lote_inventario_id
LEFT JOIN LATERAL (SELECT etapa,inicio FROM public.proceso_tramos
 WHERE entidad='MUESTRA' AND entidad_id=m."id_Muestra" AND fin IS NULL ORDER BY id DESC LIMIT 1) t ON true
WHERE m."area_Muestra"='CALIDAD' AND m."estado_Muestra" IN ('PENDIENTE','EN_ANALISIS')
UNION ALL
SELECT CASE WHEN m.marca='UST' THEN 'UST_SOLICITUD' ELSE 'IRFM' END, m.id,m.no_muestra::text,m.prioridad::text,m.estado::text,
 m.registrado_en,m.cliente_nombre::text,m.tipo_aceite::text,COALESCE(m.lote,'Sin lote')::text,
 m.origen::text,t.etapa::text,t.inicio AT TIME ZONE 'UTC',m.recibido_en,m.muestra_id_origen,
 COALESCE((SELECT array_agg(e.nombre::text ORDER BY e.orden) FROM public.irfm_ejecuciones e WHERE e.muestra_id=m.id AND e.fin IS NULL),ARRAY[]::text[]),
 (SELECT count(*)::integer FROM public.irfm_ejecuciones e WHERE e.muestra_id=m.id AND e.fin IS NOT NULL),
 m.cantidad_muestra,m.unidad_muestra,m.id_laboratorio,lote.anio,m.numero_muestra_lote,lote.total_muestras
FROM public.irfm_muestras m
LEFT JOIN public.irfm_lotes lote ON lote.id=m.lote_registro_id
LEFT JOIN LATERAL (SELECT etapa,inicio FROM public.proceso_tramos
 WHERE entidad='MUESTRA_IRFM' AND entidad_id=m.id AND fin IS NULL ORDER BY id DESC LIMIT 1) t ON true
WHERE m.estado NOT IN ('LIBERADA','CANCELADA');
REVOKE ALL ON public.laboratorio_cola FROM PUBLIC,anon,authenticated;


COMMIT;
