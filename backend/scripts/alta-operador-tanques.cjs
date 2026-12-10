// Genera un registro adicional SIN reemplazar cuentas internas.
// Ejecutar solo en un equipo de administración, nunca en el servidor público.
// Requiere UST_USUARIOS_JSON existente, UST_OPERADOR_USUARIO,
// UST_OPERADOR_PASSWORD y UST_OPERADOR_PERSONA_ID en variables de entorno.
// El resultado contiene hashes y salts; tratar como secreto de despliegue.
const {randomBytes,scryptSync} = require('node:crypto');
const usuario = String(process.env.UST_OPERADOR_USUARIO ?? '').trim();
const password = String(process.env.UST_OPERADOR_PASSWORD ?? '');
const personaId = Number(process.env.UST_OPERADOR_PERSONA_ID ?? '');
let cuentas;
try { cuentas = JSON.parse(process.env.UST_USUARIOS_JSON ?? ''); }
catch { throw new Error('Primero proporciona el UST_USUARIOS_JSON actual de Railway. No se recrearán cuentas antiguas.'); }
if (!Array.isArray(cuentas) || !cuentas.length)
  throw new Error('UST_USUARIOS_JSON debe ser un array no vacío; se requiere conservar los usuarios existentes.');
if (!/^[a-zA-Z0-9_.-]{3,60}$/.test(usuario))
  throw new Error('UST_OPERADOR_USUARIO debe tener entre 3 y 60 caracteres alfanuméricos, guion, punto o _.');
if (password.length < 14 || password.length > 256)
  throw new Error('UST_OPERADOR_PASSWORD debe tener entre 14 y 256 caracteres.');
if (!Number.isSafeInteger(personaId) || personaId < 1)
  throw new Error('UST_OPERADOR_PERSONA_ID debe ser un ID de empleado existente en personas.');
if (cuentas.some(c => c.usuario?.toLowerCase() === usuario.toLowerCase()))
  throw new Error('La cuenta ya existe; no sobreescribir ni ampliar permisos sin aprobación.');
const salt=randomBytes(16).toString('hex');
const hash=scryptSync(password,salt,64).toString('hex');
cuentas.push({usuario,areas:['operador_tanques'],personaId,salt,hash});
process.stdout.write('UST_USUARIOS_JSON='+JSON.stringify(cuentas)+'\n');
// No registrar la contraseña en logs ni repositorios.
