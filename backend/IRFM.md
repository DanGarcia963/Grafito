# IRFM — control de solicitudes de análisis

## Instalación y acceso

1. Aplicar únicamente la migración incremental `supabase/migrations/20261222163000_modulo_irfm.sql` al proyecto SIU. No ejecutar `db push` ni reset.
2. Generar el cliente Prisma y compilar el backend. Publicar frontend con la ruta `/irfm`.
3. Añadir el área `irfm` al arreglo `areas` de la cuenta autorizada en la variable de entorno privada `UST_USUARIOS_JSON` (Railway). Preservar el resto de las cuentas y sus hashes. Para una cuenta nueva: `node scripts/crear-cuenta.cjs usuario personaId irfm`. No guardar las credenciales en el repositorio.

## Flujo

- Ventas: pestaña Muestras IRFM, alta por cliente activo (propio o aún sin vendedor asignado en CRM), tipo de aceite/residuo, lote, análisis seleccionados, observaciones, prioridad, marca y cobro. Solo consulta solicitudes asociadas a su persona.
- I+D: desde el detalle de una muestra solicita uno o varios análisis complementarios; el backend copia cliente, producto y vendedor de origen, y conserva el FK a la muestra original. No modifica el estado técnico ni la oportunidad de I+D.
- IRFM: puede registrar solicitudes directas, recibir/asignar ID de laboratorio, ejecutar cada análisis, liberar cuando todos terminan, cancelar con motivo, actualizar prioridad/cobro, gestionar catálogo y consultar/exportar reportes. No se requiere capturar resultados analíticos.
- Estados: SOLICITADA → RECIBIDA → EN_ANALISIS → LISTA_LIBERACION → LIBERADA; CANCELADA es terminal. Los análisis pueden ejecutarse en paralelo.
- La cola ordena A, B, C y después fecha de registro ascendente + ID ascendente; no utiliza la última edición como criterio. El historial es separado.
- Folio: consecutivo de al menos tres dígitos, sigla del cliente, sigla del vendedor (IDI para I+D, IRF para alta directa IRFM), prioridad. El contador se bloquea atómicamente por sigla para evitar folios duplicados; si dos clientes tienen las mismas tres letras, comparten el espacio de numeración. El ID interno es inmutable; un cambio de prioridad modifica solo el sufijo y registra folio anterior/nuevo y motivo.
- Dos solicitudes de I+D para una misma muestra original son dos órdenes de análisis trazables; no duplican la muestra de I+D. Cada orden recibe su identificador de laboratorio.
- El catálogo inicial es editable; estándares no definidos hasta que IRFM confirme sus tiempos. Las ejecuciones conservan nombre, método, versión y estándar solicitado.
- Importes capturan el precio de la solicitud, no una conciliación de pagos; prioridad manual por ahora.
- `proceso_eventos` y `proceso_tramos` registran acciones y tiempos bajo la entidad `MUESTRA_IRFM`. Las tablas nuevas tienen RLS y no conceden acceso a anon/authenticated; el backend aplica autorización por rol y alcance.
- Reportes por fecha de registro, con marca UST/IRFM y vendedor, exportación Excel con fórmulas de horas y resumen mensual. Tiempo calendario; las fechas de Excel se exportan en UTC y la vista usa America/Mexico_City. No se importan datos históricos de Excel/PDF automáticamente.

## Verificación local

`npm run test:irfm` ejecuta el flujo con PostgreSQL temporal PGlite, incluyendo la migración real, orden de cola, reintento idempotente, permisos por vendedor, enlace I+D, recepción, duplicado de ID laboratorio, análisis, liberación, prioridad, cobro, cancelación y RLS. No usa producción.
