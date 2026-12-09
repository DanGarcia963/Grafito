# OV 34 / manifiesto 10 — origen del bloqueo de SHyMA y conciliación

Fecha: 2026-12-09. **Estado:** análisis del código de `main`; los IDs y cantidades de esta incidencia proceden del mapeo reportado en la conversación. Se requiere verificar en la instancia de Supabase de Grafito. El backend **no** ha escrito datos históricos en este caso.

## 1. Por qué aparece «El inventario de esta OV todavía no está relacionado»

`ManifiestosService.verificar()` exigía `orden.materiales_recibidos.length > 0`.
Prisma obtenía `materiales_recibidos` solo mediante `lotes_inventario.orden_venta_id = 34`.
El lote MP376 está asociado a la recepción 140, pero `orden_venta_id = NULL`. Esa condición era insuficiente para un ERP con dos flujos:

- Comercial: oportunidad → muestra I+D → cotización → OV.
- Físico: recepción → checklist → inventario MP → reserva OP → consumo LP → PT/calidad → envases asignados a OV → entrega.

Una recepción legítimamente puede ingresar SIN OV y una OP puede iniciar sin OV; posteriormente el PT de esa producción puede asignarse a una o varias OV. El identificador directo en MP no es la única ni siempre la mejor forma de demostrar procedencia.

## 2. Cadena específica a corroborar

| Elemento | ID / folio informado | Lectura |
|---|---|---|
| Cliente | `personas.id_Persona=12` | GKN Driveline Celaya |
| OV | `crm_ordenes_venta.id=34` | Servicio regeneración, 3,400 kg de PT |
| Manifiesto | `manifiestos.id=10`, folio `0912-GKN` | `VERIFICAR_DATOS` |
| Recepción | `lotes_llegada.id=140` | Folio `QA-REC-261209-001`, checklist completo |
| Materia prima | `lotes_inventario.id=376` | MP 4,000 kg, `recepcion_id=140`, `orden_venta_id=NULL` |
| Entrada Almacén | `movimientos_inventario.id_Movi_Invent=877` | `ENTRADA_RECEPCION`, 4,000 kg |
| Reserva a OP | `inventario_reservas.id=34` | MP376 para OP79 |
| OP | `ordenes_produccion.id_Orden_Produc=79` | PROD-GRF-001 |
| LP | `lotes_produccion.id_Lote_Produccion=85` | LP-PROD-GRF-001 |
| Consumo real MP | `movimientos_inventario.id_Movi_Invent=878` | `SALIDA_CONSUMO`, 4,000 kg, MP376, reserva34, LP85 |
| PT | `lotes_inventario.id=377` | PT-LP-PROD-GRF-001, entrada de 3,400 kg (mov. 879) |
| Envases PT | `inventario_contenedores.id IN (47,48,49,50)` | 850 kg por envase, asignados a OV34 en `crm_ov_contenedores` |
| Comercial ↔ OP | `crm_ordenes_venta_produccion` | OV34 → OP79 |
| Logística | Entrega 5 / viaje 3 | Planificados, sin despacho registrado |

No crear una segunda recepción ni una segunda entrada de inventario: la existente debe preservarse.

## 3. Solución de aplicación incorporada en código

Se agregó `backend/src/manifiestos.trazabilidad.ts` y su uso en `verificar()` y `corregir()`. La validación para regeneración acepta **dos alternativas documentadas**:

1. Vínculo directo a OV en una MP de cliente recibida, confirmada, con checklist terminado y estado de recepción de Calidad `LIBERADO`.
2. Cadena comprobable: OV → `crm_ov_contenedores` ACTIVA → envase real de PT → `lotes_inventario` de PRODUCCION → LP finalizado y liberado → `SALIDA_CONSUMO` vigente → `inventario_reservas` de la misma OP → MP de cliente del mismo propietario → recepción confirmada con checklist completo.

La búsqueda exige correlación exacta de OP/LP/reserva/MP/propietario, no basta con mismo cliente, producto, prensa o una relación comercial OP↔OV. **Nunca escribe automáticamente `orden_venta_id` en la MP.**

También se agregó `GET /api/manifiestos/:id/trazabilidad` (requiere sesión de las áreas ya autorizadas para manifiestos), que devuelve `valida`, `directa`, `por_consumo`, `pruebas`, `recepciones`, kg de Almacén y diferencia de pesaje. La pantalla SHyMA consulta esta ruta al abrir el checklist.

La bitácora del manifiesto registra si SHyMA validó la recepción directa o por consumo, con IDs de las MP y recepciones acreditadas. No modifica ni simula un certificado de Calidad de salida; ese documento se valida por separado en Calidad/Logística.

Para `VENTA_PRODUCTO_NUEVO` no se exige inventario de MP de cliente: no hay que forzar el flujo comercial a pasar por recepción de sucio.

## 4. Pesajes: dos comparaciones distintas

- MP recibida real según Almacén: **4,000 kg**.
- Peso de llegada asentado en manifiesto 10: **3,900 kg**.
- PT solicitado/asignado en OV 34: **3,400 kg**.

El diferencial técnico de **600 kg** entre MP y PT requiere análisis de rendimiento/merma, no igualar saldos.
El diferencial **100 kg** entre MP de Almacén y peso del manifiesto necesita revisar ticket de báscula y documentos; podría ser error de captura, básculas distintas, tara o corte distinto. No asumir la causa ni cambiar la cantidad por deducción.

Se corrigió `pesoEsperado()`: para `SERVICIO_REGENERACION` no compara automáticamente el peso de materia prima de llegada contra los kg netos de PT pactados en la OV, ni contra el peso de referencia heredado que coincide exactamente con esa OV. Cuando existe un peso esperado de MP explícito y diferente, se conserva la validación documental. El chequeo de ±500 kg **no acredita por sí solo** la conciliación entre el registro de Almacén y el manifiesto.

La interfaz muestra una advertencia con el diferencial cuando puede localizar una única recepción vinculada; **no altera los pesos ni aprueba automáticamente el ticket**.

## 5. Qué debe hacer el equipo

1. En la instancia de Supabase real, ejecutar el archivo de solo lectura `backend/prisma/consultas/diagnostico_ov34_manifiesto10_20261209.sql` para confirmar TODOS los IDs.
2. Comprobar que `crm_ov_contenedores` 7–10 estén ACTIVAS; que los envases 47–50 pertenezcan a PT377, éste a LP85, y que el consumo878 tenga reserva34 y MP376 de GKN.
3. Verificar que la recepción 140 esté confirmada, su checklist esté `COMPLETADO`, y que MP376 figure `LIBERADO` en recepción de Calidad. Si no, completar el flujo faltante sin falsificar la aprobación.
4. En la app desplegada, abrir manifiesto10 → checklist SHyMA. La sección «Procedencia» debería mostrar recepción140 y la ruta `CONSUMO_PRODUCCION`; marcar confirmación documental correspondiente.
5. Revisar el PDF de llegada y ticket del manifiesto10 contra movimiento877 y contenedores 43–46; documentar y rectificar **solo el registro que tenga el peso equivocado**, por un procedimiento autorizado y auditado. No sobreescribir 3,900 por 4,000 solo porque la BD lo diga.
6. Repetir validación del checklist. Si el resto está completo, debe avanzar a Contaduría.
7. Consultar `GET /api/manifiestos/10/trazabilidad` y verificar `valida=true`, `por_consumo=true`, `recepciones[0].id=140`; si no coincide, revisar las pruebas/IDs devueltos y hacer conciliación de datos, sin crear otra recepción.

**Nota de integridad:** no se recomienda forzar `MP376.orden_venta_id=34` de modo automático. Un mismo lote de materia prima, o una misma OP, puede alimentar varias OV. El campo directo es opcional y de cardinalidad 1:N; no representa por sí solo la trazabilidad N:M. Si un responsable de datos decide completarlo para fines históricos debe constatar exclusividad real y registrar la decisión. La solución de código ya contempla la relación N:M sin hacer esa mutación.

## 6. Pruebas y publicación

- `backend/test/manifiestos.trazabilidad.test.cjs` reproduce la cadena reportada de OV34 y verifica que no se dé por válida una cadena con reserva incorrecta, sin PT asignado o sin recepción confirmada.
- `backend/src/manifiestos.logic.spec.ts` prueba separación de pesos y checklist.
- El workflow de GitHub Actions ejecuta los tests automatizados de trazabilidad.
- Los cambios no requieren migración nueva para su propio funcionamiento, pero sí las tablas existentes de `crm_ov_contenedores` del flujo anterior.

**Si ya existe manifiesto resguardado y se modifica un peso:** se requieren controles de corrección documental, firma y bitácora. No modificar documentos finales firmados de forma silenciosa.
