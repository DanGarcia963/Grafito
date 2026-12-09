-- Diagnóstico EXCLUSIVAMENTE DE LECTURA del manifiesto 10 y OV 34.
-- Grafito, 2026-12-09. No ejecuta INSERT/UPDATE/DELETE.
-- Ejecutar en Supabase de producción sólo por responsable autorizado.
-- NO asociar automáticamente MP376 a OV34: una recepción puede alimentar
-- OP y PT repartidos en varias OV; la relación física debe conservarse.
-- Verificar que todos los IDs correspondan a la instancia correcta.

-- 1. OV y manifiesto; 3400 kg es PT comercial, no MP de llegada.
SELECT ov.id AS ov_id, ov.folio, ov.persona_id AS cliente_id, ov.producto_id,
       ov.tipo_venta, ov.estado, ov.cantidad AS kg_comerciales,
       m.id AS manifiesto_id, m."no_Manifiesto",
       m.estado AS estado_manifiesto, m.peso_pedido AS referencia_manifiesto_kg,
       m.peso_llegada AS pesaje_manifiesto_kg,
       m.documento_llegada_nombre, m.fecha_recepcion_almacen
FROM public.crm_ordenes_venta ov
LEFT JOIN public.manifiestos m ON m.orden_venta_id=ov.id
WHERE ov.id=34;

-- 2. Recepción 140, lote MP376 y movimientos de entrada de Almacén.
SELECT r.id AS recepcion_id, r.no_lote AS folio_recepcion,
       r.estado_recepcion, r.estado_checklist,
       r.remitente_id, mp.id AS mp_id, mp.folio AS folio_mp,
       mp.origen, mp.propiedad, mp.propietario_id, mp.orden_venta_id,
       mp.estado_calidad_recepcion,
       mov."id_Movi_Invent", mov.tipo, mov.cantidad,
       mov.clave_evento, mov.reversa_de_id
FROM public.lotes_llegada r
JOIN public.lotes_inventario mp ON mp.recepcion_id=r.id
LEFT JOIN public.movimientos_inventario mov
  ON mov.lote_inventario_id=mp.id AND mov.tipo='ENTRADA_RECEPCION'
WHERE r.id=140 OR mp.id=376
ORDER BY mp.id, mov."id_Movi_Invent";

-- 3. Consumo de MP376 por OP79/LP85 y reserva34; cotejar FK de ambos.
SELECT lp."id_Lote_Produccion" AS lp_id, lp."no_Lote",
       lp."orden_Produccion_id" AS op_id, lp.estado, lp."estado_Calida",
       mv."id_Movi_Invent" AS movimiento_id, mv.tipo, mv.cantidad,
       mv.lote_inventario_id AS mp_id, mv.reserva_id,
       res.orden_produccion_id AS op_en_reserva,
       res.lote_inventario_id AS mp_en_reserva
FROM public.lotes_produccion lp
LEFT JOIN public.movimientos_inventario mv
  ON mv.lote_produccion_id=lp."id_Lote_Produccion" AND mv.tipo='SALIDA_CONSUMO'
LEFT JOIN public.inventario_reservas res ON res.id=mv.reserva_id
WHERE lp."id_Lote_Produccion"=85
ORDER BY mv."id_Movi_Invent";

-- 4. Asignación OV34-OP79 y contenedores PT47–50 (IDs de ocupación).
SELECT ovop.orden_venta_id, ovop.orden_produccion_id,
       ovop.cantidad_producto_terminado AS kg_comerciales_asignados,
       a.id AS asignacion_id, a.contenedor_id, a.estado AS asignacion_estado,
       a.cantidad_kg AS kg_contenedor_reservado,
       c.codigo, c.lote_inventario_id AS pt_inventario_id,
       c.peso_inicial_kg, c.saldo_kg,
       pt.lote_produccion_id AS lp_origen_pt,
       pt.producto_id AS producto_pt
FROM public.crm_ordenes_venta_produccion ovop
LEFT JOIN public.crm_ov_contenedores a
  ON a.orden_venta_id=ovop.orden_venta_id
 AND a.orden_produccion_id=ovop.orden_produccion_id
LEFT JOIN public.inventario_contenedores c ON c.id=a.contenedor_id
LEFT JOIN public.lotes_inventario pt ON pt.id=c.lote_inventario_id
WHERE ovop.orden_venta_id=34
ORDER BY ovop.orden_produccion_id, a.contenedor_id;

-- 5. PT377 y movimiento de entrada; merma/rendimiento es separado del pesaje.
SELECT pt.id AS pt_id, pt.folio, pt.origen, pt.lote_produccion_id,
       m."id_Movi_Invent", m.tipo, m.cantidad AS kg_pt
FROM public.lotes_inventario pt
LEFT JOIN public.movimientos_inventario m
  ON m.lote_inventario_id=pt.id AND m.tipo='ENTRADA_PRODUCCION'
WHERE pt.id=377;

-- 6. Otras OV vinculadas a la misma OP79.
-- Si existe otra, NO asignar en bloque MP376.orden_venta_id a una sola OV.
SELECT o.orden_venta_id, v.folio, o.cantidad_producto_terminado
FROM public.crm_ordenes_venta_produccion o
JOIN public.crm_ordenes_venta v ON v.id=o.orden_venta_id
WHERE o.orden_produccion_id=79
ORDER BY o.orden_venta_id;

-- 7. Comparación de pesajes de la recepción 140 vs manifiesto 10.
WITH almacen AS (
  SELECT sum(m.cantidad) AS kg_registrados
  FROM public.lotes_inventario l
  JOIN public.movimientos_inventario m ON m.lote_inventario_id=l.id
  WHERE l.recepcion_id=140 AND m.tipo='ENTRADA_RECEPCION'
    AND NOT EXISTS (
      SELECT 1 FROM public.movimientos_inventario rev
      WHERE rev.reversa_de_id=m."id_Movi_Invent"
    )
)
SELECT almacen.kg_registrados AS kg_mp_almacen,
       mf.peso_llegada AS kg_manifiesto,
       almacen.kg_registrados-mf.peso_llegada AS diferencia_kg,
       ov.cantidad AS kg_pt_comercial,
       mf.documento_llegada_nombre
FROM public.manifiestos mf
JOIN public.crm_ordenes_venta ov ON ov.id=mf.orden_venta_id
CROSS JOIN almacen
WHERE mf.id=10 AND mf.orden_venta_id=34;
