-- Regla AA sólo para los lotes nuevos UST independiente / IRFM.
-- El NULL de prioridad_base_lote identifica históricos e I+D; no se reclasifican.
BEGIN;
DROP VIEW public.laboratorio_cola;
ALTER TABLE public.irfm_muestras
  DROP CONSTRAINT irfm_muestras_prioridad_check,
  ALTER COLUMN prioridad TYPE varchar(2),
  ADD COLUMN prioridad_base_lote varchar(1),
  ADD COLUMN prioridad_orden integer GENERATED ALWAYS AS
    (CASE prioridad WHEN 'AA' THEN 0 WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END) STORED NOT NULL,
  ADD CONSTRAINT irfm_muestras_prioridad_check CHECK (prioridad IN ('AA','A','B','C')),
  ADD CONSTRAINT irfm_muestras_prioridad_cobro_check CHECK (
    (prioridad_base_lote IS NULL AND prioridad IN ('A','B','C'))
    OR (prioridad_base_lote IS NOT NULL AND prioridad_base_lote IN ('A','B','C')
        AND lote_registro_id IS NOT NULL AND origen <> 'ID'
        AND (prioridad = 'AA') = cobrable)
  );

-- Restauramos la vista integrada sin alterar su contrato ni sus permisos.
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
