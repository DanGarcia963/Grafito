-- Grafito: diagnóstico SOLO LECTURA de la cadena MP -> OV -> OP -> LP -> PT.
-- Fecha 2026-12-09. No corrige ni rellena datos automáticamente.
-- EJECUTAR por separado en Supabase SQL Editor de la instancia real,
-- preferentemente primero en staging, y revisar cada resultado antes de un UPDATE.
-- Los registros PENDIENTE/BORRADOR pueden tener relaciones parciales válidas.

-- A. Identidades de MP y PT con origen/FK incongruentes.
SELECT id, folio, origen, recepcion_id, lote_produccion_id,
       orden_venta_id, condicion, estado_calidad_recepcion
FROM public.lotes_inventario
WHERE (origen = 'RECEPCION' AND recepcion_id IS NULL)
   OR (origen = 'PRODUCCION' AND lote_produccion_id IS NULL)
   OR (origen = 'APERTURA' AND (recepcion_id IS NOT NULL OR lote_produccion_id IS NOT NULL))
   OR (origen = 'PRODUCCION' AND recepcion_id IS NOT NULL)
ORDER BY id;

-- B. OP FINALIZADA sin LP/fecha; LP en proceso/finalizado con estado incompatible.
SELECT o."id_Orden_Produc", o."no_Orden_Produc", o."estado_Plan",
       o."fecha_Inicio_Produccion", o."fecha_Termino_Real",
       count(lp."id_Lote_Produccion") AS lotes
FROM public.ordenes_produccion o
LEFT JOIN public.lotes_produccion lp ON lp."orden_Produccion_id" = o."id_Orden_Produc"
WHERE o."estado_Plan" = 'FINALIZADA'
GROUP BY o."id_Orden_Produc", o."no_Orden_Produc", o."estado_Plan",
         o."fecha_Inicio_Produccion", o."fecha_Termino_Real"
HAVING count(lp."id_Lote_Produccion") = 0
    OR o."fecha_Inicio_Produccion" IS NULL
    OR o."fecha_Termino_Real" IS NULL
ORDER BY o."id_Orden_Produc";

-- C. LP INICIADO sin OP, carga, fecha o sin consumo real trazado.
SELECT lp."id_Lote_Produccion", lp."no_Lote", lp.estado,
       lp."orden_Produccion_id", lp."tanque_id",
       lp."cantidad_Cargada", lp.fecha_inicio, lp.fecha_fin,
       count(m."id_Movi_Invent") FILTER (WHERE m.tipo = 'SALIDA_CONSUMO') AS movimientos_consumo
FROM public.lotes_produccion lp
LEFT JOIN public.movimientos_inventario m
  ON m.lote_produccion_id = lp."id_Lote_Produccion"
WHERE lp.estado IN ('EN_PROCESO', 'FINALIZADO')
GROUP BY lp."id_Lote_Produccion", lp."no_Lote", lp.estado,
         lp."orden_Produccion_id", lp."tanque_id", lp."cantidad_Cargada",
         lp.fecha_inicio, lp.fecha_fin
HAVING lp."orden_Produccion_id" IS NULL
    OR lp."cantidad_Cargada" IS NULL OR lp."cantidad_Cargada" <= 0
    OR lp.fecha_inicio IS NULL
    OR (lp.estado = 'FINALIZADO' AND lp.fecha_fin IS NULL)
    OR (lp.estado = 'EN_PROCESO' AND lp.tanque_id IS NULL)
    OR count(m."id_Movi_Invent") FILTER (WHERE m.tipo = 'SALIDA_CONSUMO') = 0
ORDER BY lp."id_Lote_Produccion";

-- D. MP consumida fuera de una reserva perteneciente a la OP del LP.
SELECT m."id_Movi_Invent", m.clave_evento,
       m.lote_produccion_id AS lp_id, lp."orden_Produccion_id" AS op_id,
       m.lote_inventario_id AS mp_id, m.reserva_id, r.orden_produccion_id AS reserva_op,
       r.lote_inventario_id AS reserva_mp, m.cantidad
FROM public.movimientos_inventario m
LEFT JOIN public.lotes_produccion lp ON lp."id_Lote_Produccion" = m.lote_produccion_id
LEFT JOIN public.inventario_reservas r ON r.id = m.reserva_id
WHERE m.tipo = 'SALIDA_CONSUMO'
  AND (m.lote_produccion_id IS NULL OR m.reserva_id IS NULL
       OR lp."orden_Produccion_id" IS DISTINCT FROM r.orden_produccion_id
       OR m.lote_inventario_id IS DISTINCT FROM r.lote_inventario_id)
ORDER BY m."id_Movi_Invent";

-- E. LP FINALIZADO sin un único PT (o salida F.E.). No aplica a LP PENDIENTE.
SELECT lp."id_Lote_Produccion", lp."no_Lote", lp.estado, lp."estado_Calida",
       count(pt.id) AS lotes_salida
FROM public.lotes_produccion lp
LEFT JOIN public.lotes_inventario pt
  ON pt.lote_produccion_id = lp."id_Lote_Produccion" AND pt.origen = 'PRODUCCION'
WHERE lp.estado = 'FINALIZADO'
GROUP BY lp."id_Lote_Produccion", lp."no_Lote", lp.estado, lp."estado_Calida"
HAVING count(pt.id) <> 1
ORDER BY lp."id_Lote_Produccion";

-- F. PT sin entrada registrada o con suma de kg que no concilia con envases
-- (peso_inicial_kg, no saldo_kg: ya puede haberse despachado).
WITH entradas AS (
  SELECT lote_inventario_id, sum(cantidad) AS kg_entradas,
         count(*) AS movimientos,
         count(*) FILTER (WHERE lote_produccion_id IS NULL) AS sin_lp
  FROM public.movimientos_inventario
  WHERE tipo = 'ENTRADA_PRODUCCION'
  GROUP BY lote_inventario_id
), envases AS (
  SELECT lote_inventario_id, sum(peso_inicial_kg) AS kg_envases, count(*) AS cantidad
  FROM public.inventario_contenedores
  GROUP BY lote_inventario_id
)
SELECT pt.id, pt.folio, pt.lote_produccion_id,
       e.movimientos, e.kg_entradas, coalesce(v.cantidad, 0) AS envases,
       coalesce(v.kg_envases, 0) AS kg_envases
FROM public.lotes_inventario pt
LEFT JOIN entradas e ON e.lote_inventario_id=pt.id
LEFT JOIN envases v ON v.lote_inventario_id=pt.id
WHERE pt.origen='PRODUCCION'
  AND (coalesce(e.movimientos,0)<>1 OR coalesce(e.sin_lp,0)>0
       OR (coalesce(v.cantidad,0)>0 AND coalesce(e.kg_entradas,0)<>v.kg_envases))
ORDER BY pt.id;

-- G. El mismo código físico no debe tener dos ocupaciones CON SALDO positivo.
SELECT upper(trim(codigo)) AS codigo, count(*) AS ocupaciones_activas,
       string_agg(id::text, ', ' ORDER BY id) AS ids,
       sum(saldo_kg) AS saldo_kg_total
FROM public.inventario_contenedores
WHERE saldo_kg > 0
GROUP BY upper(trim(codigo))
HAVING count(*) > 1
ORDER BY ocupaciones_activas DESC;

-- H. Reservas de MP aún activas cuando la OP ya está cerrada.
SELECT r.id, r.lote_inventario_id, r.orden_produccion_id, r.cantidad,
       r.estado, o."estado_Plan"
FROM public.inventario_reservas r
JOIN public.ordenes_produccion o ON o."id_Orden_Produc"=r.orden_produccion_id
WHERE r.estado='ACTIVA' AND o."estado_Plan" IN ('FINALIZADA','CANCELADA')
ORDER BY r.id;

-- I. PENDIENTES legítimos: informar, NO tratarlos como duplicados/errores.
SELECT lp."id_Lote_Produccion", lp."no_Lote", lp."orden_Produccion_id", lp.estado,
       lp.tanque_id, lp.fecha_inicio, lp."cantidad_Cargada"
FROM public.lotes_produccion lp
WHERE lp.estado='PENDIENTE'
ORDER BY lp."id_Lote_Produccion";

-- J. Conciliación comercial y física por OP-OV.
-- Requiere la migración 20261204_crm_multi_ov_contenedores_embarque.sql.
WITH asignado AS (
 SELECT orden_venta_id, orden_produccion_id,
        sum(cantidad_kg) AS kg_envases, count(*) AS envases
 FROM public.crm_ov_contenedores WHERE estado='ACTIVA'
 GROUP BY orden_venta_id, orden_produccion_id
)
SELECT a.orden_venta_id, a.orden_produccion_id,
       a.cantidad_producto_terminado AS kg_registrados_op,
       coalesce(c.kg_envases,0) AS kg_envases_reservados,
       coalesce(c.envases,0) AS envases
FROM public.crm_ordenes_venta_produccion a
LEFT JOIN asignado c ON c.orden_venta_id=a.orden_venta_id
 AND c.orden_produccion_id=a.orden_produccion_id
WHERE a.cantidad_producto_terminado <> coalesce(c.kg_envases,0)
ORDER BY a.orden_venta_id,a.orden_produccion_id;

-- K. Verificación de duplicidad de reserva física (índice UNIQUE parcial protege).
SELECT contenedor_id, count(*) AS asignaciones_activas
FROM public.crm_ov_contenedores
WHERE estado='ACTIVA'
GROUP BY contenedor_id
HAVING count(*) > 1;
