# Investigación y Desarrollo

## Instalación

1. Verifica que SIU tenga las migraciones de UST e IRFM hasta la prioridad AA (20261229152005). La instalación añade nueve tablas con RLS, amplía tres tablas existentes y carga cinco paquetes editables. No importa las filas de la referencia ni modifica los folios históricos.
2. Ejecuta una sola vez la migración 20261230180000_id_laboratorio.sql en el SQL Editor de la base correcta. Si ya utilizaste el script de instalación 02 entregado con el cambio, omite este paso. No uses reset ni db push.
3. Regenera Prisma en backend con `npx prisma generate`, compila con `npm run build` y despliega el backend antes del frontend. Ante una reversión de código conserva el esquema y los datos. Si ya hay solicitudes nuevas, detén la captura mientras se realiza la reversión.
4. En Railway, verifica el campo `correo` de cada vendedor de `UST_USUARIOS_JSON` y las variables privadas `MAILJET_API_KEY`, `MAILJET_API_SECRET` y `MAILJET_SENDER`. Las cuentas necesitan el área de sesión correspondiente, `ventas`, `id` o `irfm`. La lista de asignación incluye las personas activas de tipo LABORATORISTA. La cuenta que inicia también puede tomar una tarea sin asignar.
5. En Investigación configura instrumentos, compatibilidad y capacidad simultánea. Revisa los tiempos estándar y los pasos de cada paquete con el responsable del laboratorio. Los procesos nuevos no tienen un estándar inventado.

## Operación

- Desde la oportunidad de Ventas registra una solicitud de filtración, regeneración o contratipo. Desde I+D y servicio técnico registra el diagnóstico para un cliente activo sin modificar la conversión comercial. El proyecto interno se inicia en Investigación sin vendedor.
- La serie SID corresponde a solicitudes. Cada muestra recibe un ID independiente, con año civil de Ciudad de México y consecutivo anual de al menos cuatro dígitos. Las primeras N cobrables de cada grupo tienen prioridad AA. La cantidad física y el volumen comercial se registran por separado.
- En I+D recibe cada muestra, elige un paquete o prepara un plan y asigna responsables. Pueden coincidir ejecuciones de una etapa. Al finalizar todas se habilita la etapa siguiente. El resultado numérico es opcional. La comparación beta utiliza el mismo proceso y unidad dentro del ciclo.
- Pausar libera el equipo y abre una espera. Dejar el equipo trabajando solo cierra la intervención humana y conserva la ocupación hasta reanudar o terminar. El estado de calibración o mantenimiento registra indisponibilidad.
- Registra pruebas de formulación durante el procesamiento. En contratipos se conserva cada propuesta. La aprobación de la última propuesta de ajuste o desarrollo crea el producto. Para equivalencias se reutiliza el producto seleccionado. La fórmula enviada a Costos se puede preparar desde una prueba.
- Para un trabajo conjunto, solicita el complemento desde el detalle de cada muestra de I+D. Al adjuntar el PDF se cierra el trabajo de cada laboratorio. La liberación a Ventas requiere todos los dictámenes de la solicitud y todos los informes solicitados. Para CRM se conserva el informe consolidado por oportunidad. Una cancelación de IRFM sin reemplazo no basta para liberar.
- El vendedor autorizado ve los PDF en la ficha al liberarse. La cola de correo se consulta cada 30 segundos. Los errores de correo no revierten la liberación. Se reintenta con espera progresiva de hasta una hora. Con adjuntos de más de 10 MB en conjunto se envía un aviso para consultarlos en SIU. El envío del vendedor al cliente se confirma de forma independiente.
- El panel toma la fecha de liberación en SIU como entrega a Ventas. Las versiones posteriores de los informes conservan la primera liberación del ciclo. Las ventas confirmadas permanecen protegidas.

## Indicadores y exportación

Se calculan sobre las nuevas solicitudes. El rango incluye ambos días y se limita a 366 días. Se consideran las solicitudes activas durante el periodo y los pendientes. Los pendientes muestran el estado actual. El detalle exportado incluye el historial de las solicitudes seleccionadas. Excel contiene Muestras, Solicitudes, Ejecuciones, Recursos e Indicadores, con la identidad de UST. Las horas de atención son calendario. No se descuentan fines de semana de forma automática.

La productividad divide ejecuciones terminadas entre horas efectivas. La carga estimada divide las horas estándar asignadas entre las horas disponibles por persona indicadas al consultar. Si faltan estándares o el denominador, se muestra un guion. La utilización mide horas ocupadas sobre horas calendario disponibles desde el alta, descontando paros. Por cada persona o instrumento se unen intervalos superpuestos. IRFM conserva sus propios tiempos. El panel anterior queda reservado a los registros históricos.

## Pruebas

En backend, `npm run test:id` ejecuta PostgreSQL temporal con la migración incremental y un doble de correo. `npm run test:crm` y `npm run test:irfm` cubren los flujos existentes. En frontend, `npm run build` y `node --test test/*.mjs` verifican compilación y pruebas. No se necesitan credenciales productivas.
