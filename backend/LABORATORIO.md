# Laboratorio integrado UST / IRFM

## Cuenta y permisos
- Las cuentas internas siguen en UST_USUARIOS_JSON. Para Yesenia, conservar su misma cuenta/personaId y asignar areas: ["calidad","irfm"]. No se comparten ni se escriben contraseñas en el repositorio.
- El login devuelve las áreas autorizadas por el servidor. POST /api/auth/cambiar-area valida la lista de áreas, mantiene la caducidad original y rota el token; no permite convertir una cuenta interna en cliente ni omitir la validación de operador activo.
- /laboratorio requiere las dos áreas y permite abrir el trabajo en su módulo original. Las autorizaciones de cada flujo se conservan.

## Datos y tiempos
- La migración 20261223143000_laboratorio_integrado.sql agrega prioridad B por defecto y fecha de registro a muestras, y una vista de trabajos activos. No crea copias de muestras UST.
- A/B/C y orden por registro ascendente; origen/id rompen empates. Se conservan los folios de Calidad, y la prioridad IRFM conserva el comportamiento de su folio.
- Las duraciones vienen de proceso_tramos; prioridad se audita en proceso_eventos. Calidad mantiene sus dictámenes, especificaciones, certificados y KPI.
- Los trabajos de IRFM (Ventas, I+D y directos) son IRFM, independientemente de la marca heredada. I+D conserva su muestra de origen y los análisis adicionales. La cola cuenta trabajos, no muestras físicas únicas. Los indicadores de Calidad e IRFM no se mezclan.
- Los parámetros UST en la cola son las especificaciones vigentes del producto; la elección y captura real de análisis se hace en Calidad, no en un catálogo duplicado.

## Reportes
- Los PDF de IRFM se guardan como bytes privados en Supabase PostgreSQL, siguiendo el patrón de certificados de Calidad. No requieren un bucket público ni introducir una clave Storage. Máximo 10 MiB; firma PDF, marcador EOF, hash SHA-256, versión y actor.
- Descarga mediante la API autenticada; IRFM carga documentos, y Ventas/I+D consultan los reportes correspondientes a sus solicitudes cuando están liberadas. Cada versión se preserva.
- RLS y revocación de acceso anon/authenticated en la tabla de documentos y vista security_invoker; no se entrega contenido por el Data API.

## Despliegue
1. Aplicar migraciones del módulo IRFM y del laboratorio en orden.
2. Ejecutar npm ci, npx prisma generate y npm run build en el backend; npm ci y npm run build en el frontend.
3. Reiniciar sesión. Una cuenta que no tenga ambas áreas asignadas no verá Mi laboratorio.
4. npm run test:irfm valida en PostgreSQL en memoria la cola, permisos, prioridades, PDF y flujos existentes. No se escribe en producción desde las pruebas.

## Cantidad física de las muestras IRFM
- El formulario de Ventas, I+D e IRFM captura cantidad positiva con hasta tres decimales y unidad mL, L, g o kg; se incluye en lista, detalle, cola y Excel.
- Las solicitudes anteriores y clientes API anteriores pueden conservar ambos datos vacíos (sin dato). Una vez registrada, IRFM puede actualizar la cantidad y unidad en solicitudes activas con motivo obligatorio; el evento conserva valores anteriores y nuevos.
- No se imputan cantidades históricas ni se modifica el modelo de muestras/calidad de UST.
