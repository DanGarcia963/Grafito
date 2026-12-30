# Investigación y Desarrollo

## Instalación

1. Verifica que SIU tenga las migraciones de UST e IRFM hasta la prioridad AA (20261229152005). La instalación añade nueve tablas con RLS, amplía tres tablas existentes y carga cinco paquetes editables. No importa las filas de la referencia ni modifica los folios históricos.
2. Aplica en orden las migraciones pendientes `20261230180000_id_laboratorio.sql` y `20261230191700_id_complemento_interno.sql`. Esta última permite complementos sin cliente para proyectos internos vinculados y conserva las versiones y partes enviadas por correo. Si la primera migración ya está instalada, continúa con la segunda. No uses reset ni db push.
3. Regenera Prisma en backend con `npx prisma generate`, compila con `npm run build` y despliega el backend antes del frontend. Ante una reversión de código conserva el esquema y los datos. Si ya hay solicitudes nuevas, detén la captura mientras se realiza la reversión.
4. Verifica el campo `correo` de cada vendedor de `UST_USUARIOS_JSON` o de su perfil comercial y las variables privadas `MAILJET_API_KEY`, `MAILJET_API_SECRET` y `MAILJET_SENDER`. Las cuentas necesitan el área correspondiente de sesión, `ventas`, `id` o `irfm`.
5. En Investigación configura instrumentos, compatibilidad y capacidad simultánea. Revisa los tiempos estándar y los pasos de cada paquete con el responsable del laboratorio. Los procesos nuevos no tienen un estándar inventado.

## Operación

- Desde la oportunidad de Ventas registra una solicitud de filtración, regeneración o contratipo. Desde I+D y servicio técnico registra el diagnóstico para un cliente activo sin modificar la conversión comercial. El proyecto interno se inicia en Investigación sin vendedor.
- Cada solicitud recibe un folio como `SID-2026-0001`. Las muestras tienen una serie anual propia, por ejemplo `ID-2026-0001` e `ID-2026-0002`. El año cambia con la fecha de Ciudad de México. Indica el número de muestras por producto. Las primeras N cobrables de cada grupo tienen prioridad AA. El resto hereda A en CRM o la selección A, B o C en solicitudes independientes. La prioridad comercial se conserva.
- En I+D recibe cada muestra y revisa el paquete inicial o configura uno propio. En regeneración se proponen deshidratación, filtración, ajuste de viscosidad y aditivación. Si un paso no aplica, desmárcalo y justifica la omisión. Pueden coincidir ejecuciones de una etapa. Al finalizar todas se habilita la siguiente. La captura de resultados numéricos y su comparación por proceso, unidad y ciclo están en beta. Puedes terminar sin capturar un valor.
- Cada laboratorista toma su propio trabajo. Elige el equipo si hay varios compatibles. Si hay uno, se selecciona automáticamente. Iniciar, pausar, reanudar y terminar controlan los tiempos del responsable y del equipo juntos. La pausa libera el instrumento y registra la espera. Si todavía no se han configurado equipos, puedes registrar el trabajo sin atribuirlo a una máquina desconocida.
- Registra pruebas de formulación durante el procesamiento. En contratipos se conserva cada propuesta. La aprobación de la última propuesta de ajuste o desarrollo crea el producto. Para equivalencias se reutiliza el producto seleccionado. La fórmula enviada a Costos se puede preparar desde una prueba.
- Al crear una solicitud, indica si todas las muestras requieren también análisis de IRFM o UST. I+D puede añadir complementos por muestra durante el trabajo. Cada laboratorio registra su recepción. Al subir el primer PDF queda en espera si falta otro. SIU libera automáticamente el conjunto al completar todos los dictámenes e informes requeridos, en cualquier orden. Una cancelación necesita un reemplazo de la misma marca para la misma muestra. CRM conserva el informe consolidado por oportunidad.
- Al liberarse, el vendedor puede abrir los PDF en SIU. Cada 30 segundos se revisa la cola de correo. Si los adjuntos juntos superan 10 MiB se agrupan en partes numeradas. Se guardan las versiones liberadas y la última parte aceptada por el proveedor. Si hay un error, se reintenta con espera progresiva de hasta una hora. El envío del vendedor al cliente se confirma por separado.
- La bitácora distingue la liberación en SIU y el envío por correo al vendedor. La fecha de envío se registra una vez aceptadas todas las partes. Las versiones posteriores conservan la primera liberación del ciclo. Las ventas confirmadas permanecen protegidas.

## Indicadores y exportación

Se calculan sobre las nuevas solicitudes. El rango incluye ambos días y se limita a 366 días. Se consideran las solicitudes activas durante el periodo y los pendientes. Los pendientes muestran el estado actual. El detalle exportado incluye el historial de las solicitudes seleccionadas. Excel contiene Muestras, Solicitudes, Ejecuciones, Recursos e Indicadores, con el logotipo de UST. En IRFM, elige un periodo en Bitácora y reporte de muestras y exporta el Excel. La primera hoja reproduce la plantilla FO-12-02 con ambos logotipos y calcula las horas desde la recepción hasta la liberación. Las horas de atención son calendario. No se descuentan fines de semana de forma automática.

La productividad divide ejecuciones terminadas entre horas efectivas. La carga estimada divide las horas estándar asignadas entre las horas disponibles por persona indicadas al consultar. Si faltan estándares o el denominador, se muestra un guion. La utilización mide horas ocupadas sobre horas calendario disponibles desde el alta, descontando paros. Por cada persona o instrumento se unen intervalos superpuestos. IRFM conserva sus propios tiempos. El panel anterior queda reservado a los registros históricos.

## Pruebas

En backend, `npm run test:id` ejecuta PostgreSQL temporal con la migración incremental y un doble de correo. `npm run test:crm` y `npm run test:irfm` cubren los flujos existentes. En frontend, `npm run build` y `node --test test/*.mjs` verifican compilación y pruebas. No se necesitan credenciales productivas.
