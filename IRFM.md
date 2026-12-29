# IRFM — control de solicitudes de análisis

## Instalación y acceso

1. Aplicar las migraciones del módulo en orden; sobre SIU ya actualizado hasta 20261223171500, aplicar únicamente `supabase/migrations/20261228194001_laboratorio_lotes_anuales.sql`. No ejecutar `db push` ni reset.
2. Generar el cliente Prisma y compilar el backend. Publicar frontend con la ruta `/irfm`.
3. Añadir el área `irfm` al arreglo `areas` de la cuenta autorizada en la variable de entorno privada `UST_USUARIOS_JSON` (Railway). Preservar el resto de las cuentas y sus hashes. Para una cuenta nueva: `node scripts/crear-cuenta.cjs usuario personaId irfm`. No guardar las credenciales en el repositorio.

## Flujo

- Ventas: pestaña Muestras UST / IRFM, selección de empresa, cliente activo (propio o aún sin vendedor asignado en CRM), grupos de tipo de aceite/residuo y cantidad por grupo (1–100 muestras totales), análisis, observaciones, prioridad y cobro por muestra. El lote se genera en el servidor. Solo consulta solicitudes asociadas a su persona. La lista devuelve `posicion_cola_laboratorio` calculada sobre toda la cola integrada (incluye pendientes de recepción), antes de filtrar o paginar, sin devolver datos ajenos. Se recalcula por cambios en Calidad/IRFM y al actualizar; liberadas y canceladas quedan fuera de cola.
- I+D: desde el detalle de una muestra solicita uno o varios análisis complementarios; el backend copia cliente, producto y vendedor de origen, y conserva el FK a la muestra original. No modifica el estado técnico ni la oportunidad de I+D.
- Laboratorio: puede registrar solicitudes directas, recibir y confirmar el ID de laboratorio automático (manual únicamente para I+D e históricos sin ID), ejecutar cada análisis, cargar el PDF cuando todos terminan (liberación automática en la misma transacción), cancelar con motivo, actualizar prioridad/cobro, gestionar catálogo y consultar/exportar reportes. No se requiere capturar resultados analíticos.
- Estados: SOLICITADA → RECIBIDA → EN_ANALISIS → LISTA_LIBERACION → LIBERADA; CANCELADA es terminal. Los análisis pueden ejecutarse en paralelo.
- La cola ordena AA, A, B, C y después fecha de registro ascendente + ID ascendente; no utiliza la última edición como criterio. El historial es separado.
- Folio: consecutivo de al menos tres dígitos, sigla del cliente, sigla del vendedor (IDI para I+D, IRF para alta directa IRFM), prioridad. El contador se bloquea atómicamente por sigla para evitar folios duplicados; si dos clientes tienen las mismas tres letras, comparten el espacio de numeración. El ID interno es inmutable; un cambio de prioridad modifica solo el sufijo y registra folio anterior/nuevo y motivo.
- Dos solicitudes de I+D para una misma muestra original son dos órdenes de análisis trazables; no duplican la muestra de I+D. Cada orden nueva queda sin lote y recibe su ID manual al confirmar recepción.
- El catálogo inicial es editable; estándares no definidos hasta que IRFM confirme sus tiempos. Las ejecuciones conservan nombre, método, versión y estándar solicitado.
- Importes capturan el precio por muestra cobrable, no una conciliación de pagos. Desde la migración `20261229152005_laboratorio_prioridad_aa.sql`, los nuevos lotes UST independientes/IRFM conservan su prioridad general A/B/C en `prioridad_base_lote`; las primeras N muestras cobrables reciben AA automáticamente (N no supera el total). Las demás conservan la prioridad general. AA es exclusiva de cobro; al retirar cobro, se restaura la prioridad original. El laboratorio modifica únicamente la muestra seleccionada, sin cambiar las demás. I+D e históricos mantienen las reglas anteriores. Las colas ordenan AA, A, B, C y antigüedad. Para altas nuevas IRFM independientes, todas las muestras son cobrables y la prioridad inicial ordinaria es A. Las primeras N con recargo de urgencia reciben AA y su importe es la suma exacta de precio ordinario y recargo (se guarda sólo el importe total existente). La bitácora REGISTRADA identifica la regla nueva; los lotes anteriores, UST e I+D conservan su lógica de cobro. Quitar urgencia retorna A; el laboratorio puede editar individualmente A/B/C. No requiere migración de base de datos.
- `proceso_eventos` y `proceso_tramos` registran acciones y tiempos bajo la entidad `MUESTRA_IRFM`. Las tablas nuevas tienen RLS y no conceden acceso a anon/authenticated; el backend aplica autorización por rol y alcance.
- Reportes por fecha de registro y por marca UST/IRFM (IRFM por defecto), con vendedor, exportación Excel con fórmulas de horas y resumen mensual. Tiempo calendario; las fechas de Excel se exportan en UTC y la vista usa America/Mexico_City. No se importan datos históricos de Excel/PDF automáticamente.

## Lotes e identificadores

- IRFM: `DDMMAA-CCCNN`; UST: `USTNN/CCNN` (primer consecutivo global UST, segundo consecutivo del cliente UST).
- Fecha de registro en America/Mexico_City; los consecutivos de lotes se reinician por año civil. Las marcas y los clientes tienen secuencias independientes. La sigla de dos/tres letras se reserva por cliente y marca; ante coincidencias se asigna una combinación disponible, sin compartir su contador. La sigla queda estable de año a año.
- Cada lote se crea junto con todas las muestras, en una única transacción: ID laboral = folio del lote + `-01`, `-02`, etc. No existe operación para agregar muestras al lote. Un token de alta repetido devuelve el mismo grupo. Cada muestra tiene folio comercial, tipo de aceite, resultados PDF, estado, tiempos y análisis individuales; el lote comparte los análisis solicitados. Los tipos se asignan en orden de los grupos. El folio comercial conserva su contador anterior (no anual) para mantener su unicidad.
- El año se almacena y muestra por separado: un ID textual UST puede repetirse entre años, nunca dentro del mismo año. Se conservan los lotes e identificadores manuales históricos. Los consecutivos no se reutilizan por cancelación.
- Las cantidades físicas y sus unidades ya no se capturan ni se editan. Los valores históricos permanecen en la base de datos.
- El tipo de aceite/residuo de cada grupo se selecciona del catálogo compartido `productos_materiales` por ID. El servidor valida el producto y guarda su nombre canónico como fotografía histórica en `tipo_aceite`, además del ID de catálogo en el evento de registro. Los formularios anteriores solo pueden enviar nombres coincidentes de forma inequívoca. I+D conserva el producto de la muestra de origen. No requiere cambios de esquema ni altera muestras anteriores.
- El catálogo de análisis es común a UST independiente e IRFM, no al flujo de Calidad de producción.

El PDF se acepta únicamente tras terminar todos los análisis e inicia la liberación individual atómica, también en solicitudes complementarias I+D. Las nuevas versiones de una muestra liberada no cambian su fecha de liberación.

## Verificación local

`npm run test:irfm` ejecuta el flujo con PostgreSQL temporal PGlite, incluyendo la migración real, orden de cola, reintento idempotente, permisos por vendedor, enlace I+D, recepción, duplicado de ID laboratorio, análisis, liberación, prioridad, cobro, cancelación y RLS. No usa producción.
