# Grafito — Integridad de procesos, avisos de duplicados y selectores por rol
Fecha: 2026-12-09. Revisión del esquema Prisma, CRM, Recepción, Producción, Calidad, Inventario y Logística en la rama `main`.

## 1. Qué representa cada registro

| Entidad | Papel | Relación | Campos que pueden ser nulos legítimamente |
| --- | --- | --- | --- |
| `crm_oportunidades` | Negociación / proyecto comercial | 1:N hacia `crm_ordenes_venta` | Orden cuando todavía no se acepta la venta |
| `crm_ordenes_venta` | Cantidad contractual y condiciones comerciales | N:M con OP a través de `crm_ordenes_venta_produccion`; recepción MP puede vincularse a OV | `oportunidad_id` y `cotizacion_id` en OVs de otros orígenes, `orden_cliente` solo hasta confirmar |
| `lotes_llegada` | Recepción física de MP + checklist | 1:N hacia `lotes_inventario` | `fecha_Revision` mientras el checklist esté pendiente |
| `lotes_inventario` | Identidad de partida física (MP, PT, apertura, reproceso). **No es una única fila que cambia de MP a PT.** | `recepcion_id` para MP recibida, `lote_produccion_id` para PT, `orden_venta_id` opcional para MP del cliente | Los orígenes son excluyentes; `recepcion_id` no debe estar lleno en PT |
| `inventario_reservas` | MP separada para trabajar en una OP | `lote_inventario_id` + `orden_produccion_id` | Ninguna de sus 2 FK |
| `movimientos_inventario` | Kardex único de kg, consumo, entrada PT y despacho | En consumo vincula MP + reserva + LP; en PT vincula su inventario + LP | `lote_produccion_id` nulo en una simple entrada de recepción |
| `ordenes_produccion` (OP) | Planificación y ejecución técnica | 1:N hacia LP, N:M con OV | Fechas de ejecución/término mientras está `PLANIFICADA` |
| `lotes_produccion` (LP) | Una ejecución o corrida física en tanque | Cada LP iniciado pertenece a una OP y produce un registro PT/F.E. | OP, tanque y carga pueden estar nulos al estar `PENDIENTE`; el tanque queda nulo después de descargar |
| `inventario_contenedores` | **Ocupación material** del contenedor por lote y ciclo | Vinculada con lote de inventario físico (por `lote_inventario_id`) | Un código físico puede aparecer históricamente en varias ocupaciones, pero solo una con saldo positivo |
| `crm_ov_contenedores` | Reserva comercial del producto terminado físico | Un contenedor activo únicamente para una OV | `desasignado_en` mientras sigue `ACTIVA` |
| `entregas_logistica` + `entrega_contenedores` | Embarque real y conciliación por OV | Un viaje admite varias entregas, cada entrega una OV | Comprobante y fecha cliente antes de recepción |

**El vínculo MP → LP no se debe duplicar como una nueva FK en `lotes_inventario`:** MP → `inventario_reservas` → OP; la materia realmente consumida queda en `movimientos_inventario` con `lote_produccion_id` y `reserva_id`. LP → PT se identifica por `lotes_inventario.origen='PRODUCCION'` + `lote_produccion_id`, con `ENTRADA_PRODUCCION` en el kardex. OV → OP está en `crm_ordenes_venta_produccion`; el PT entregable se asigna por `crm_ov_contenedores`.

## 2. Resultados y acciones implementadas
1. **Tolerancia de OV:** min(2% de cantidad solicitada, 50 kg). La referencia de compra se guarda como texto y no se compara con un PDF; si se solicita tolerancia positiva, se exige una justificación comercial que queda en observaciones de la OV. Si el número de compra ya está usado en otra OV del mismo cliente, se avisa el folio y se requiere confirmación expresa de que se trata de una referencia compartida.
2. **Registros existentes:** un mismo folio de recepción, apertura de inventario, OP, LP pendiente, LP ya iniciado o salida PT existente devuelve un mensaje de conflicto con identificador, en lugar de crear/aparentar otro registro. Se añadieron avisos de productos, catálogos I+D y cuentas CRM previamente registrados.
3. **Selectores:** el catálogo de Producción proporciona `clientes`, `remitentes`, `responsables_produccion` y `laboratoristas` (activos); la interfaz los utiliza en su campo correspondiente. Calidad selecciona un laboratorista preexistente por `id_Persona`; el dictamen ya no crea una nueva persona al interpretar texto libre. Para personal nuevo de laboratorio se dispone de `POST /api/calidad/analistas`, con alta explícita controlada y aviso de nombre duplicado. Los operadores de manifiestos son de transporte o personas ya vinculadas como operadores históricos.
4. **Cierre de OP Grafito:** no puede pasar a `FINALIZADA` si le falta LP, consumo MP vinculado a sus reservas, carga/fechas del LP, un solo inventario PT/F.E. por LP o un movimiento de entrada PT. La operación es transaccional; no modifica órdenes que queden incompletas.
5. **Auditoría read-only por OP:** `GET /api/produccion/ordenes/:id/auditoria-cadena` requiere sesión de Producción/Calidad. La pestaña Órdenes y lotes tiene botón «Validar MP → OP → LP → PT → OV», con errores, avisos, MP consumida, PT/envases y kg comerciales. No cambia material ni crea lotes.
6. **SQL de diagnóstico, sin escrituras:** `backend/prisma/consultas/auditoria_cadena_grafito_20261209.sql` devuelve inconsistencias por cada etapa, incluye LP pendientes como información y contempla asignaciones legacy.

## 3. Diferencia entre incompleto, válido y duplicado

- **Legítimamente parcial:** oportunidad sin OV, OP planificada sin fecha real, LP pendiente sin OP/tanque/carga, lote en proceso sin PT, OV sin contenedores antes de liberación, PT despachado con saldo cero, contenedor histórico agotado con el mismo código de otra ocupación posterior.
- **Inconsistente:** LP FINALIZADO sin salida PT/F.E., MP consumida sin referencia correcta de reserva y OP/LP, PT sin ENTRADA_PRODUCCION, masa inicial de envases diferente de kg producidos, OP FINALIZADA sin datos completos.
- **Duplicado real:** dos ingresos con el mismo folio, dos PT para una sola descarga LP, dos ocupaciones físicas **simultáneas con saldo positivo** del mismo código o dos reservas activas de una misma ocupación física en OV diferentes.

Los registros históricos no deben completarse con valores ficticios para hacer que el reporte salga «verde». Si faltan datos reales se debe usar conciliación documentada, aprobación del área correspondiente y bitácora.

## 4. Consultas para auditoría DBA

Abrir el archivo `backend/prisma/consultas/auditoria_cadena_grafito_20261209.sql`, que incluye:
- Identidad/origen inválidos de MP/PT.
- OP finalizadas sin LP/fechas.
- LP en proceso/finalizado sin OP, kg cargados, consumo o fecha.
- Movimiento SALIDA_CONSUMO con reserva que no corresponde al LP y su OP.
- LP finalizado con cero o varios PT.
- PT sin ENTRADA_PRODUCCION o con suma de peso inicial de contenedores incompatible.
- Contenedores con el mismo código y saldo positivo simultáneo.
- Reservas activas de OP cerradas.
- LP PENDIENTES informativos, **no** defectos.
- Asignación kg OP-OV versus contenedores reservados y duplicidad activa (consultas J/K requieren migración de 2026-12-04).

Ninguna consulta hace UPDATE/DELETE/INSERT. **Antes de corregir datos:** respaldo, IDs afectados, comprobación de kardex/fechas, evidencia física y responsables.

## 5. Pruebas sugeridas, sin tocar producción
1. Crear MP recibida con 4 envases y completar checklist. La llegada crea MP, no muestra, todos en CUARENTENA hasta la aprobación.
2. Crear OV y OP, reservar MP, iniciar LP: comprobar un SALIDA_CONSUMO por reserva/LP y contenedores vaciados identificados.
3. Emitir muestra final y certificado, descargar PT con envases identificados: inventario PT de origen PRODUCCION y un movimiento ENTRADA_PRODUCCION.
4. Ejecutar la auditoría por OP: **0 ERROR** para flujo finalizado, sin fallos de kg/envases; los avisos de preproducción no cuentan como errores.
5. Intentar repetir folios de recepción, OP, LP, PT y producto: mostrar «ya existe» con folio/ID y no crear duplicados.
6. Intentar seleccionar un cliente o proveedor como responsable de OP y persona no registrada como laboratorista: rechazo; los selectores deben ofrecer solo personas compatibles.
7. Completar OV con tolerancia 0 y con 20 kg: con tolerancia positiva se exige justificación; OC compartida muestra aviso y requiere confirmación.
8. Ejecutar SQL read-only y conciliar movimientos vs contenedores; confirmar que no se alteró la cantidad de inventario al analizarla.
9. Buscar un laboratorista existente, seleccionarlo por ID, e intentar registrar un nombre duplicado; el formulario informa el ID original y no crea una segunda persona.
10. Seleccionar operadores en Manifiestos: no deben incluir clientes o personal de laboratorio, salvo que la persona cuente con un historial válido como operador.

## 6. Consideraciones de despliegue
No hay nuevas tablas en esta revisión. El esquema actual que contiene `crm_ov_contenedores` sigue siendo requisito del flujo anterior: si la migración de 2026-12-04 no se ejecutó en Supabase, el backend desplegado anteriormente y este código seguirán fallando al consultar esas asignaciones. No afirmar despliegue en Railway/Netlify solo por actualizar GitHub. Valida en staging, revisa los tests automáticos y luego promueve a despliegue.

El formulario de OV no verifica un documento PDF de compra: la validación documental exige un flujo explícito de adjuntos/aprobaciones si el área comercial lo requiere. La justificación de tolerancia no sustituye la autorización contractual.
