# Laboratorio integrado UST / IRFM

## Cuenta y permisos
- Las cuentas internas siguen en UST_USUARIOS_JSON. Para Yesenia, conservar su misma cuenta/personaId y asignar areas: ["calidad","irfm"]. No se comparten ni se escriben contraseñas en el repositorio.
- El login devuelve las áreas autorizadas por el servidor. POST /api/auth/cambiar-area valida la lista de áreas, mantiene la caducidad original y rota el token; no permite convertir una cuenta interna en cliente ni omitir la validación de operador activo.
- /laboratorio requiere las dos áreas y permite abrir el trabajo en su módulo original. Las autorizaciones de cada flujo se conservan.

## Datos y tiempos
- La migración 20261223143000_laboratorio_integrado.sql agrega prioridad B por defecto y fecha de registro a muestras, y una vista de trabajos activos. No crea copias de muestras UST.
- AA/A/B/C y orden por registro ascendente; AA automática por cobro en UST independiente y por recargo de urgencia en nuevas solicitudes IRFM (ordinaria A), sin modificar Calidad de producción ni I+D; origen/id rompen empates. Ventas consulta únicamente la posición global de sus propias solicitudes activas (incluidas las pendientes de recepción); los filtros y la paginación no recalculan el orden. No se almacena una posición fija. Se conservan los folios de Calidad, y la prioridad IRFM conserva el comportamiento de su folio.
- Las duraciones vienen de proceso_tramos; prioridad se audita en proceso_eventos. Calidad mantiene sus dictámenes, especificaciones, certificados y KPI.
- La cola distingue Calidad UST (producción, origen técnico UST), solicitudes independientes UST (UST_SOLICITUD) e IRFM. Los dos últimos flujos se gestionan desde el módulo de laboratorio y no requieren órdenes de producción. I+D conserva su muestra de origen y queda sin lote. Los indicadores se separan por marca; Calidad conserva sus propios indicadores.
- Los parámetros de Calidad de producción son las especificaciones vigentes del producto; la elección y captura real se hace en Calidad. Las solicitudes independientes UST e IRFM comparten el catálogo de laboratorio.

## Reportes
- Los PDF de IRFM se guardan como bytes privados en Supabase PostgreSQL, siguiendo el patrón de certificados de Calidad. No requieren un bucket público ni introducir una clave Storage. Máximo 10 MiB; firma PDF, marcador EOF, hash SHA-256, versión y actor.
- Descarga mediante la API autenticada; IRFM carga documentos, y Ventas/I+D consultan los reportes correspondientes a sus solicitudes cuando están liberadas. Cada versión se preserva. Al concluir todos los análisis, cargar un PDF válido libera automáticamente esa muestra, incluida una solicitud de I+D.
- RLS y revocación de acceso anon/authenticated en la tabla de documentos y vista security_invoker; no se entrega contenido por el Data API.

## Despliegue
1. Aplicar migraciones del módulo IRFM y del laboratorio en orden.
2. Ejecutar npm ci, npx prisma generate y npm run build en el backend; npm ci y npm run build en el frontend.
3. Reiniciar sesión. Una cuenta que no tenga ambas áreas asignadas no verá Mi laboratorio.
4. npm run test:irfm valida en PostgreSQL en memoria la cola, permisos, prioridades, PDF y flujos existentes. No se escribe en producción desde las pruebas.

## Registro por lote y cálculos de Calidad
- Aplicar `20261228194001_laboratorio_lotes_anuales.sql` para las nuevas solicitudes; no modifica los registros históricos. Véase IRFM.md.
- Se captura el número de muestras (no el tamaño físico). Las columnas anteriores se conservan solo para trazabilidad histórica, sin captura ni edición.
- Humedad inicial de Grafito: lectura ×10. Humedad tras evaporación/desmetalización: lectura ×4. Gravedad específica: (peso capturado del picnómetro lleno − peso vacío)/97.4729. La suma de muestra + picnómetro vacío es solo referencia. Se conserva el cálculo aplicado histórico; los nuevos llevan versión 2.
