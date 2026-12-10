# División de acceso a Producción: Responsable general y Operador de tanques Grafito

**Implementación:** 2026-12-09. Cuenta nueva solo se activa después de configurar `UST_USUARIOS_JSON` en Railway; se preserva la cuenta actual de Producción.

## Roles

| Función | `produccion` (responsable general) | `operador_tanques` (operador Grafito) |
|---|---|---|
| Tanques Grafito: consulta, cambios de etapa, traslado | Sí | Sí |
| OP y LP Grafito: consultar, iniciar LP desde OP con reservas | Sí | Sí |
| Descargar PT desde LP de Grafito con controles existentes | Sí | Sí |
| Añadir notas a bitácora de LP | Sí | Sí |
| Consultar muestras y resultados de Calidad de LP Grafito | Sí | Sí (solo Grafito) |
| Solicitar segundo ciclo en muestra ajustada rechazada de Grafito | Sí | Sí (solo Grafito) |
| Historias de tiempos de tanques y muestras Grafito | Sí | Sí (consulta por ID, no exportación global) |
| Crear OP y reservar materia prima | Sí | No |
| Crear LP pendiente sin OP / vincular LP independiente | Sí | No |
| Cerrar OP | Sí | No |
| Existencias, recepción, apertura, rezagados | Sí | No |
| Asociar OV / asignar PT a OV | Sí | No |
| Pedidos de preparación de Ventas | Sí | No |
| Dashboard de cliente / logística / CRM | Según permisos existentes | No |
| Analizar, dictaminar o liberar Calidad / emitir certificado | No (corresponde Calidad) | No |

El nuevo rol se identifica internamente como `operador_tanques`; el área `produccion` se conserva como antes.

## Seguridad

- `AuthService` acepta el área adicional solamente si la cuenta de `UST_USUARIOS_JSON` tiene `areas:['operador_tanques']`, un `personaId` válido y el hash de su contraseña. No se genera ninguna cuenta por acceder al selector.
- `AuthGuard` niega por defecto **cualquier** endpoint sin `@Areas(...'operador_tanques')`; no basta con proteger el menú.
- `ProductionController` solo abre lectura de OP/LP/tanques/catálogos reducidos y las operaciones de tanque y LP Grafito.
- Los métodos de escritura comprueban el ID de tanque o LP en la línea Grafito, para que el operador no pueda editar otras líneas por URL.
- `CalidadController.obtenerMuestras` filtra en base de datos `area_Muestra=CALIDAD` y OP de línea `GRAFITO`; no filtra únicamente en el navegador. No permite dictaminar, modificar resultados ni subir certificados.
- `TrazabilidadController` solo permite historial concreto de tanque o muestra de Grafito, no reportes globales ni exportaciones arbitrarias.
- La interfaz de `/tanques` oculta Existencias, Asignaciones, Bitácora global, avisos de Ventas, nuevo plan de OP y acceso al dashboard del cliente.
- `SessionRouteGate` redirige al operador de `/tanques` si intenta navegar a otro módulo. Este guardado visual es complementario; el backend es la autorización real.

## Alta de un usuario individual sin modificar cuentas antiguas

1. En **Railway → servicio backend → Variables**, copiar **`UST_USUARIOS_JSON` actual** al entorno local seguro. No compartirlo por mensajes ni guardarlo en el repositorio, porque contiene hashes/salts de contraseñas.
2. Confirmar que la persona del nuevo operador existe y está activa en `personas` y determinar su `id_Persona`. No usar el ID de una persona de otro rol.
3. En PowerShell establecer temporalmente variables de entorno:
   - `$env:UST_USUARIOS_JSON = '<JSON existente de Railway>'`
   - `$env:UST_OPERADOR_USUARIO = 'operador_grafito'`
   - `$env:UST_OPERADOR_PASSWORD = Read-Host 'Contraseña segura del operador'`
   - `$env:UST_OPERADOR_PERSONA_ID = '<ID entero de persona ya registrada>'`
4. En la carpeta `backend`, ejecutar `node scripts/alta-operador-tanques.cjs`. El script **agrega un registro, nunca reemplaza** los existentes, valida duplicados y genera salt/hash con scrypt.
5. Pegar todo el nuevo `UST_USUARIOS_JSON` (salida del script) de vuelta en **Railway → Variables**. Resguardar el valor fuera del repositorio y limpiar las variables locales al terminar. Railway reiniciará/redeployará según su configuración; confirmar que el servicio está sano.
6. Iniciar sesión desde la pantalla de Grafito seleccionando **Producción · Operador de tanques Grafito** con el usuario y contraseña creados.
7. Verificar controles de acceso con pruebas de roles: operador puede consultar `/api/produccion/tanques?tipo=GRAFITO` y `/api/calidad/obtenerMuestras`; debe obtener HTTP **403** para inventario, crear OP, vincular OV y cerrar OP. Verificar también que el supervisor original conserva el acceso completo.

**Nota:** PowerShell `Read-Host` normal puede mostrar caracteres de la contraseña en la pantalla; alternativamente introducirla desde un gestor de secretos. Evitar pegar claves en comandos que persistan en el historial del shell. El script no imprime la contraseña; sí imprime un JSON sensible que debe tratarse como un secreto.

## Comprobaciones

`node --test backend/test/operador-tanques-acceso.test.cjs`, tras compilar el backend, comprueba:
- Autenticación y separación de áreas.
- Denegación por defecto del backend.
- Matriz de endpoints permitidos/prohibidos.
- Rechazo de IDs de LP/tanques ajenos a Grafito.
- Muestras de Calidad filtradas por línea en consulta SQL.
- Filtrado de LP pendientes asociado a OP Grafito.

El workflow de GitHub Actions incluye estas comprobaciones y la compilación del frontend.

**No requiere migración de Supabase** porque las cuentas internas se leen de `UST_USUARIOS_JSON` en Railway. La creación del usuario se hace en ese secreto, no como una fila nueva de una tabla de usuarios.

## Limitaciones

Se conservan las capacidades del producto actual de Tanques, Órdenes/LP y Muestras. Los cambios de seguridad no sustituyen un módulo futuro de permisos granulares con roles persistidos en BD, auditoría por usuario y control de turnos.
