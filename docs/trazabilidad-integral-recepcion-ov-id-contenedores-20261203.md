# Grafito — trazabilidad integral de recepción, OV/OP, I+D y envases
**Revisión:** 2026-12-03. **Alcance:** cambios de aplicación en GitHub; no se modificaron saldos ni tablas de Supabase.

## 1. Reglas de recepción
- `lotes_llegada` crea `lotes_inventario` (origen `RECEPCION`, condición física original `SUCIO`, estado `CUARENTENA`), movimientos `ENTRADA_RECEPCION` y registros `inventario_contenedores` `POR_VERIFICAR`.
- Ya no se genera una `muestras` de tipo inicial en ese paso. Las muestras existentes se preservan con sus resultados; los ensayos productivos se capturan en sus propios LP.
- `crearLoteConChecklist`: `COMPLETADO` + sin incidencias pasa a `LIBERADO` y los envases a `VERIFICADO`. `CON_INCIDENCIAS` mantiene cuarentena y envases en incidencia. No revierte bloqueos/rechazos explícitos.
- El origen **no** pasa a `APERTURA`; la recepción sigue siendo la fuente trazable.
- `aptitudMaterial`: una recepción sucia es apta para regenerar solo con checklist terminado y `estado_calidad_recepcion=LIBERADO`. El saldo disponible se calcula desde entradas, salidas y reservas.

## 2. Reservas de material asociado a OV
- Producción permite seleccionar OV `CONFIRMADA` al crear la OP.
- `GET /api/produccion/existencias?ovId=<id>` filtra material propio y de cliente correspondiente al servicio de regeneración.
- `POST /api/produccion/ordenes` recibe el `orden_venta_id` elegido, usa la misma OV para validaciones de propiedad, material y reservas, y crea `crm_ordenes_venta_produccion`.
- Sin elegir OV, el material ya comprometido a otra venta se rechaza (no se permite apropiación cruzada).

## 3. I+D comercial
- Las muestras con `id_flujo_estructurado=true` usan el orden:
  1. Caracterización preliminar (`id_analisis_preliminar`).
  2. Procesamiento (`id_procesamiento`).
  3. Caracterización final (`id_analisis_final`).
- Para estos registros no se crea ni se exige otro plan paralelo de `id_ejecuciones`. Los registros y reportes legados permanecen disponibles sin borrado.
- El dictamen comercial requiere los tres datos; el nuevo ciclo de reanálisis y el tratamiento de tiempos por etapa requieren pruebas de regresión adicionales antes de migrar históricos.

## 4. Identidad física: dos objetos diferentes
- **Material:** `lotes_inventario` + `movimientos_inventario` + `inventario_reservas`. Su masa se consume y se transforma.
- **Envase / ocupación:** `inventario_contenedores` + `contenedor_movimientos`. Cada registro indica cuántos kg quedan en ese envase para un lote.
- **Identidad reutilizable del envase:** código físico y una cadena de ocupaciones guardada en el JSON de `especificaciones.contenedores[]` al descargar:
  - `origen_contenedor_id`: registro anterior de `inventario_contenedores`.
  - `contenedor_fisico_raiz_id`: primera ocupación conocida de la cadena.
  - En `contenedor_movimientos.observaciones` se deja constancia del envase reutilizado.
- El código físico no es un nuevo kilogramo: al vaciar por `SALIDA_CONSUMO` se reduce el saldo del envase original; al descargar, se crea una **nueva ocupación de material** para ese mismo envase identificado.
- Calidad registra `limpieza` y `revision_relleno` en el expediente JSON del envase para esa ocupación, con evento de auditoría.
- Antes de rellenar, Producción verifica de manera transaccional: código conocido, ninguna ocupación con saldo positivo, última salida física por `CONSUMO` (no `DESPACHO`), código vacío `AGOTADO`, limpieza `LIMPIO`, inspección `APROBADO` y propietario compatible. Se bloquea la operación por código físico para evitar asignaciones simultáneas.
- Las recepciones nuevas no pueden duplicar códigos de envases con material activo. La reutilización tras una entrega fuera de planta solo puede iniciar una nueva recepción.

## 5. Conteos de envases
El módulo Calidad compara el historial con el saldo real de `inventario_contenedores` y con sus movimientos individuales:
- `LLENO`: saldo igual al peso de esa ocupación.
- `PARCIAL`: saldo mayor que cero, menor al peso.
- `VACIO_SUCIO`: saldo cero, última salida por consumo, aún sin limpieza.
- `VACIO_LIMPIO`: saldo cero, limpieza documentada, inspección pendiente.
- `LISTO_PARA_RELLENAR`: saldo cero, limpieza e inspección aprobadas.
- `FUERA_DE_PLANTA`: última salida por despacho.
- `PENDIENTE_CONCILIACION`: lote histórico sin registro de contenedor físico verificable.
Los contadores `OCUPADOS_TOTAL` y `VACIOS_TOTAL` se calculan sobre códigos activos deduplicados.

## 6. Prueba de aceptación sugerida (base de pruebas)
1. Llegan 10 envases físicos de 900 kg: inventario sucio 9,000 kg, 10 LLENOS, muestra inicial automática **0**.
2. Checklist sin incidencias: 10 VERIFICADOS y lotes `LIBERADO`.
3. Crear OV y luego OP desde Producción seleccionando esa OV: reserva 9,000 kg, sin salida física inmediata.
4. Iniciar 2 LP y consumir los 10 envases indicando código y kg: `SALIDA_CONSUMO` 9,000 kg, 10 VACIO_SUCIO.
5. Intentar descargar 3,600 kg sin limpiar: **rechazo**, inventario inalterado.
6. Limpiar e inspeccionar 4 de los 10 envases: 4 LISTO_PARA_RELLENAR, 6 VACIO_SUCIO.
7. Aprobar Calidad final, emitir certificados y descargar 3,600 kg en los mismos 4 códigos (900 kg por código): 4 LLENO, 6 VACIO_SUCIO, producto de inventario `PRODUCCION` 3,600 kg, cadena anterior preservada.
8. Preparar/cargar/despachar los 4 envases: `SALIDA_ENTREGA` 3,600 kg, 4 FUERA_DE_PLANTA, 6 VACIO_SUCIO; recepción del cliente con acuse y conciliación.
9. Reintentar relleno con un código ya cargado, un código sin inspección, un código de otro cliente o dos solicitudes concurrentes: **rechazo**.
10. Consultar un lote histórico sin ocupaciones físicas: marcar `PENDIENTE_CONCILIACION` sin inventar contenedores.

## 7. Límites pendientes de validación de datos reales
- La correspondencia por código es válida **solo si el código físico es realmente único y estable** en planta. Los códigos provisionales tipo `C1` o `S/R` requieren conciliación; no se les puede adjudicar una identidad física sin evidencia.
- Históricos con asignaciones FIFO agregadas no se reconstruyen como consumos individuales verificables.
- Para escalar el ciclo por múltiples lotes/ubicaciones y evitar ambigüedad histórica, se recomienda una tabla canónica independiente `contenedores_fisicos` (identidad única) y `contenedor_ocupaciones` (historial de llenados), con migración gradual y no destructiva. **No se crea todavía esta migración ni se asumen duplicados históricos sin inspección.**
- Pruebas de compilación, integración, permisos por área y verificación en la base de datos de staging son requisitos antes de declarar completado el despliegue.
