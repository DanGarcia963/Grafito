# Grafito — entrega técnica para DBA: varias OV, contenedores asignados y viajes consolidados
**Fecha:** 2026-12-04
**Estado:** cambios en código y SQL versionados; **NO EJECUTAR EN PRODUCCIÓN** hasta aplicar migración, realizar preflight y validar ensayos en staging.
**Repositorio:** DanGarcia963/Grafito
**Migración preparada:** `backend/prisma/actualizaciones/20261204_crm_multi_ov_contenedores_embarque.sql`
**Pull requests preparados (DRAFT, NO FUSIONAR antes de la migración):**
- Backend hacia `backend-deploy`: https://github.com/DanGarcia963/Grafito/pull/22
- Frontend hacia `frontend-deploy`: https://github.com/DanGarcia963/Grafito/pull/23

**Responsable:** persona con permisos de Supabase/PostgreSQL; no se ejecutaron comandos en la BD desde ChatGPT.

## 1. Problema y decisiones de dominio

### CRM
- Antes existía una relación 1 oportunidad → 1 OV, y 1 cotización → 1 OV por restricciones UNIQUE y por `crm.service.confirmar()`.
- Ahora la oportunidad tiene muchas OV; la misma cotización ACEPTADA puede respaldar más de una OV sin repetir I+D. Cada OV tiene su folio, fecha, cantidad, precio, moneda, referencia de compra, estado y condiciones comerciales capturadas como snapshot. Se conserva la fecha original de primera conversión.
- Al solicitar otra OV se debe enviar `nueva_orden=true` con `solicitud_id` UUID. El UUID permite reintentar sin generar pedidos duplicados. Se acepta `cantidad` diferente con precio prorrateado a partir de la cotización aceptada; para un precio o servicio distinto se necesita una cotización revisada, no alterar un pedido pasado.
- `GANADA` permanece como etapa de oportunidad ya convertida; se permite el nuevo pedido sobre una cotización aceptada y vigente aun estando GANADA.
- Las OV históricas y relaciones con documentos, facturas, pagos, recepción, inventario, manifiestos y OP NO se modifican mediante la migración.

### Reserva comercial por contenedor
- `crm_ordenes_venta_produccion` conserva la relación de producción OP↔OV, con kg derivados de la suma de envases reservados, no de una captura arbitraria.
- La tabla nueva `crm_ov_contenedores` guarda una FILA POR OCUPACIÓN de contenedor y su OV: `orden_venta_id`, `orden_produccion_id`, `contenedor_id`, `cantidad_kg` en 4 decimales, `estado`, autor y timestamps.
- El índice UNIQUE parcial `uq_crm_ov_contenedor_activo` prohíbe que un mismo registro de `inventario_contenedores` esté en dos OV activas simultáneamente; las desvinculaciones se registran `LIBERADA`, sin borrar historial.
- La asignación se hace solo con envases del producto/lote liberado de la OP finalizada y verificados físicamente, nunca con cantidades que no puedan conciliarse al saldo físico; la asignación es transaccional con bloqueos de lote/envases.
- Las asignaciones PREVIAS por kg permanecen en `crm_ordenes_venta_produccion`, pero no se inventan IDs físicos. Hasta su conciliación manual, no podrán servir como autorización de embarque.

### Tolerancia
- `crm_ordenes_venta.tolerancia_entrega_kg` permite un margen comercial explícito durante la confirmación, por defecto 0.
- El backend limita la tolerancia a `min(2% de la cantidad solicitada, 50 kg)` y solo acepta kg.
- Los kg de cada envase siguen siendo los registrados realmente en `inventario_contenedores.saldo_kg`; no se alteran balances por una tolerancia comercial.
- La cobertura exige `cantidad_ov - tolerancia <= suma_envases_ov <= cantidad_ov + tolerancia`. Las entregas individuales pueden ser parciales pero la OV debe estar cubierta comercialmente para preparar un embarque.

### Logística
- Se conserva la estructura correcta: **un viaje → varias entregas → cada entrega una OV → varios contenedores individuales**.
- Un Tortón admite hasta 12 contenedores, un Tráiler hasta 22, y ambos respetan también su capacidad en kg. No es necesario meter dos OV dentro de una misma entidad `entregas_logistica`.
- `candidatosEntrega` muestra únicamente los envases previamente asignados físicamente a la OV y aún sin otra entrega activa.
- `prepararEntrega`, `confirmarCarga` y `despacharViaje` vuelven a comprobar las autorizaciones para evitar cambios entre preparar y enviar.
- Requisitos antes del embarque: OV confirmada y cubierta por contenedores; manifiesto vinculado a esa OV en `RESGUARDO` con PDF y `resguardado_en`; OP/LP finalizados, LP Calidad `LIBERADO`, muestra final `MUESTRA_AJUSTADO` `APROBADO`, certificado emitido y aprobado con PDF. Una conciliación histórica `VALIDADA` con evidencia puede sustituir la documentación final solo para casos legacy explícitos; no se supone que todo resultado intermedio debe ser aprobado.
- El inventario continúa descontándose una sola vez mediante `SALIDA_ENTREGA` al despachar. El manifiesto es el documento de recepción ya modelado; cada entrega guarda su propio comprobante posterior.

## 2. Tablas que se modifican (SQL preparado, NO ejecutado)
1. `crm_ordenes_venta`: se quitan UNIQUE sobre `oportunidad_id`, `cotizacion_id` y par `(cotizacion_id,oportunidad_id)`; se conservan las FK. Se agregan `solicitud_id uuid NULL`, `tolerancia_entrega_kg numeric(18,4) NOT NULL DEFAULT 0`, `condiciones_comerciales text NULL`, índices de consulta y un índice parcial UNIQUE de idempotencia.
2. `crm_ov_contenedores`: tabla nueva, relaciones FK hacia OV, OP y ocupación física, más índice parcial UNIQUE para asignaciones ACTIVAS, índices de búsqueda y controles de cantidad/estado.
3. Prisma: `crm_oportunidades.orden_venta` y `crm_cotizaciones.orden_venta` pasan a colecciones; OP y contenedores reciben relaciones inversas.
4. **No se borran ni actualizan retrospectivamente las filas históricas** de `crm_ordenes_venta_produccion`, `entrega_contenedores`, `lotes_inventario`, `movimientos_inventario` o certificados.

## 3. Procedimiento para responsable de BD

### Antes de ejecutar
- Trabajar primero en base de **staging**, nunca directamente en la cuenta productiva.
- Hacer backup completo de PostgreSQL con evidencia verificable y acordar ventana de cambio.
- Ejecutar estas CONSULTAS DE SOLO LECTURA y compartir resultados:
```sql
SELECT c.conname, pg_get_constraintdef(c.oid) AS definicion
FROM pg_constraint c
WHERE c.conrelid = 'public.crm_ordenes_venta'::regclass
ORDER BY c.conname;

SELECT indexname,indexdef FROM pg_indexes
WHERE schemaname='public' AND tablename='crm_ordenes_venta'
ORDER BY indexname;

SELECT v.orden_venta_id, v.orden_produccion_id,
       v.cantidad_producto_terminado AS kg_asignados_legacy
FROM public.crm_ordenes_venta_produccion v
WHERE v.cantidad_producto_terminado > 0
ORDER BY v.orden_venta_id, v.orden_produccion_id;

SELECT ic.codigo, count(*) AS ocupaciones_activas,
       sum(ic.saldo_kg) AS kilos
FROM public.inventario_contenedores ic
WHERE ic.saldo_kg>0
GROUP BY upper(trim(ic.codigo)), ic.codigo
HAVING count(*) > 1
ORDER BY ocupaciones_activas DESC;
```
- Revisar colisiones de códigos físicos, asignaciones legacy y manifiestos que estén aún en PEDIDO. No migrar registros con identificadores supuestos.
- Revisar dependencias de vistas, funciones, triggers, RLS y permisos que referencien las restricciones de unicidad a retirar.

### Aplicación
1. Confirmar que los identificadores de tablas/columnas en el script coinciden con el esquema real del Supabase de la empresa.
2. Abrir `backend/prisma/actualizaciones/20261204_crm_multi_ov_contenedores_embarque.sql`. Revisar el bloque de eliminación de UNIQUE y el `DO` dinámico; no eliminar otras FK/constraints.
3. Ejecutar el script completo en una transacción en staging y guardar evidencia de resultados. El archivo contiene al final consultas de inspección.
4. En la nueva tabla activar RLS/GRANT conforme a la estrategia del proyecto. **El script no define políticas RLS**, porque debe alinearse con las credenciales y permisos reales de la instancia. El backend opera con la identidad de base configurada en Railway; verificar lectura/escritura sin elevar permisos públicamente.
5. Generar/verificar Prisma Client y compilar backend contra el esquema migrado; compilar frontend y ejecutar suite de tests E2E.
6. Conciliar envases de asignaciones legacy con verificación física; registrar solo IDs ciertos y preservar entregas que ya estén en camino/entregadas.
7. Desplegar backend antes del frontend, verificar API real y únicamente entonces exponer la nueva pantalla de asignación.
8. Repetir consultas de post-migración y aprobar el corte en producción.

**Importante:** NO sincronizar aún `backend-deploy` ni `frontend-deploy` con este cambio antes de aplicar la migración. Ambos servicios correrían con Prisma/consultas que esperan columnas y tabla nuevas.

### Consultas de verificación tras migración
```sql
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='crm_ordenes_venta'
AND column_name IN ('solicitud_id','tolerancia_entrega_kg','condiciones_comerciales')
ORDER BY column_name;

SELECT indexname,indexdef FROM pg_indexes
WHERE schemaname='public'
AND tablename IN ('crm_ordenes_venta','crm_ov_contenedores')
ORDER BY tablename,indexname;

SELECT count(*) AS asignaciones_fisicas
FROM public.crm_ov_contenedores;

SELECT v.orden_venta_id, v.orden_produccion_id,
       v.cantidad_producto_terminado,
       coalesce(sum(c.cantidad_kg) FILTER (WHERE c.estado='ACTIVA'),0) AS kg_contenedores
FROM public.crm_ordenes_venta_produccion v
LEFT JOIN public.crm_ov_contenedores c ON c.orden_venta_id=v.orden_venta_id
  AND c.orden_produccion_id=v.orden_produccion_id
GROUP BY v.orden_venta_id,v.orden_produccion_id,v.cantidad_producto_terminado
HAVING v.cantidad_producto_terminado <>
  coalesce(sum(c.cantidad_kg) FILTER (WHERE c.estado='ACTIVA'),0);
```

## 4. Prueba funcional posterior al despliegue (en staging)
- Crear oportunidad con 1 cotización viable ACEPTADA, generar OV-1, registrar compra, generar OV-2 de diferente cantidad bajo la MISMA oportunidad.
- Reintentar la misma solicitud UUID → no aparece OV adicional. Dos UUID distintos → dos OV legítimas.
- Confirmar tolerancia explícita de OV-2 y comprobar snapshot comercial de importe.
- Finalizar OP+LP, aprobar la muestra ajustada y adjuntar PDF del certificado.
- Descargar 7 envases diferentes de 900 kg: asignar 3 físicos a OV-1 y 4 a OV-2; las reservas comerciales suman 2700/3600 kg y se guardan físicamente.
- Intentar asignar el mismo contenedor a dos OV → error y cero duplicaciones.
- Intentar carga con manifiesto pendiente → bloqueada; completar firma, verificación SHyMA, PDF y resguardo → pasa a lista de candidatos.
- Crear 1 viaje Tortón y 2 entregas con las OV distintas; preparar cada entrega con SUS códigos.
- Revalidación antes de cargar/despachar, límite de 12 envases y peso; `SALIDA_ENTREGA` genera una salida por detalle, no al preparar.
- Confirmar entrega y acuse separados para cada OV; conciliar el peso total del viaje, entregas y movimiento físico.
- Caso negativo: muestra final RECHAZADA, LP no liberado, certificado sin PDF, contenedor sin saldo, contenedor asignado a otra OV, cantidad fuera de tolerancia, manifiesto incompleto, viaje sobrecapacidad.
- Con 3,600 kg en los 4 envases, la primera prueba REC-GRF-001 sigue siendo válida y NO se deben crear muestras automáticas de recepción.

## 5. Riesgos operativos y liberación
- Los embarques anteriores no se asignan retroactivamente a `crm_ov_contenedores` sin evidencia física.
- La nueva pantalla/candidatos NO debe habilitar la expedición de una OV con asignación histórica por kg sin envases; primero conciliar manualmente.
- El manifiesto existente se relaciona por OV; si el negocio maneja manifiesto común de recolección para varias OV, verificar la correspondencia documental antes de autorizar.
- Un rollback después de generar múltiples OV por oportunidad **no** puede restaurar `UNIQUE(oportunidad_id)` sin resolver esos registros; conservar backup y un plan explícito de reversión de datos.
- Cambios en `main` no significan despliegue en Railway/Netlify. Mantener ramas de despliegue estables hasta que el DBA confirme migración y pruebas de staging.
