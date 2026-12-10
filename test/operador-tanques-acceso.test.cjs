const {test} = require('node:test');
const assert = require('node:assert/strict');
const {scryptSync} = require('node:crypto');
const {AuthService} = require('../dist/auth/auth.service');
const {AuthGuard} = require('../dist/auth/auth.guard');
const {ProductionController} = require('../dist/production/production.controller');
const {CalidadController} = require('../dist/calidad/calidad.controller');
const {ProductionService} = require('../dist/production/production.service');
const {CalidadService} = require('../dist/calidad/calidad.service');

const autorizado = (m, controller, role='operador_tanques') =>
  (Reflect.getMetadata('areas_ust',controller.prototype[m]) ??
   Reflect.getMetadata('areas_ust',controller) ?? []).includes(role);

test('autenticación distingue Producción general de Operador de tanques',()=>{
  const pass='contraseña-local-segura-123';
  const salt='abcd'.repeat(8);
  const cuentas=[
    {usuario:'operador-prueba',areas:['operador_tanques'],personaId:42,salt,
      hash:scryptSync(pass,salt,64).toString('hex')},
    {usuario:'supervisor-prueba',areas:['produccion'],personaId:43,salt,
      hash:scryptSync(pass,salt,64).toString('hex')},
  ];
  const before=process.env.UST_USUARIOS_JSON;
  process.env.UST_USUARIOS_JSON=JSON.stringify(cuentas);
  try {
    const svc=new AuthService();
    const op=svc.login({usuario:'operador-prueba',area:'operador_tanques',password:pass},'op');
    const sup=svc.login({usuario:'supervisor-prueba',area:'produccion',password:pass},'sup');
    assert.equal(op.area,'operador_tanques');
    assert.equal(sup.area,'produccion');
    assert.throws(()=>svc.login({usuario:'operador-prueba',area:'produccion',password:pass},'wrong'));
  } finally {
    if(before===undefined) delete process.env.UST_USUARIOS_JSON;
    else process.env.UST_USUARIOS_JSON=before;
  }
});

test('operador de tanques está denegado por defecto en endpoints no anotados',()=>{
  const auth={verificar:()=>({area:'operador_tanques'})};
  let areas;
  const reflector={getAllAndOverride:()=>areas};
  const guard=new AuthGuard(auth,reflector);
  const ctx={switchToHttp:()=>({getRequest:()=>({headers:{authorization:'Bearer token'}})}),
    getHandler:()=>function(){},getClass:()=>class{}};
  assert.throws(()=>guard.canActivate(ctx),e=>e?.status===403);
  areas=['produccion','calidad'];
  assert.throws(()=>guard.canActivate(ctx),e=>e?.status===403);
  areas=['produccion','operador_tanques'];
  assert.equal(guard.canActivate(ctx),true);
});

test('API: operador solo obtiene tanques, lotes y muestras, no inventario, ventas ni certificados',()=>{
  for(const op of ['test','getTanques','lotesPendientes','iniciar',
      'descargar','actualizar','actualizarEstatusTanque','guardarBitacora']){
    assert.equal(autorizado(op,ProductionController),true,op);
  }
  for(const op of ['crearOrden','stock','asignarProductoTerminadoOV','recibirMaterial',
    'apertura','ubicacion','vincular','cerrar','rezagado','auditoriaCadena']){
    assert.equal(autorizado(op,ProductionController),false,op);
  }
  assert.equal(autorizado('obtenerMuestras',CalidadController),true);
  assert.equal(autorizado('segundoCiclo',CalidadController),true);
  for(const op of ['finalizar','subirCertificado','actualizarEstatusMuestra','crearAnalista',
    'crearLoteConChecklist']){
    assert.equal(autorizado(op,CalidadController),false,op);
  }
});

test('alcance del operador no deja mutar LP o tanque ajeno a Grafito',async()=>{
  const calls=[];
  const prisma={
    equipos_tanques:{count:async ({where})=>{calls.push(where);return where.id_Equipos_Tanques===1?1:0}},
    lotes_produccion:{count:async ({where})=>{calls.push(where);return where.id_Lote_Produccion===5?1:0}},
  };
  const svc=new ProductionService(prisma,{}, {notificar(){}});
  const op={area:'operador_tanques'};
  await svc.exigirAlcanceTanques(op,'TANQUE',1);
  await svc.exigirAlcanceTanques(op,'LP',5);
  await assert.rejects(()=>svc.exigirAlcanceTanques(op,'TANQUE',2),e=>e?.status===403);
  await assert.rejects(()=>svc.exigirAlcanceTanques(op,'LP',6),e=>e?.status===403);
  assert.equal(calls[0].tipo,'GRAFITO');
  assert.equal(calls[1].ordenes_produccion.is.linea_Produccion.equals,'GRAFITO');
  const count=calls.length;
  await svc.exigirAlcanceTanques({area:'produccion'},'LP',6);
  assert.equal(calls.length,count,'Supervisor mantiene acceso sin filtro extra');
});

test('las muestras devueltas al operador están filtradas a LPs de Grafito',async()=>{
  let where;
  const prisma={muestras:{findMany:async args=>{where=args.where;return []}}};
  const calidad=new CalidadService(prisma,{},{});
  const result=await calidad.obtenerTodasLasMuestras(true);
  assert.equal(result.success,true);
  assert.equal(where.area_Muestra,'CALIDAD');
  assert.equal(where.lotes_produccion.is.ordenes_produccion.is.linea_Produccion.equals,'GRAFITO');
  await calidad.obtenerTodasLasMuestras(false);
  assert.equal(where.lotes_produccion,undefined,'Calidad general mantiene visibilidad completa');
});

test('LPs pendientes del operador se filtran por OP de línea Grafito',async()=>{
  let where;
  const prisma={lotes_produccion:{findMany:async args=>{where=args.where;return []}}};
  const svc=new ProductionService(prisma,{}, {notificar(){}});
  await svc.lotesPendientes(true);
  assert.equal(where.ordenes_produccion.is.linea_Produccion.equals,'GRAFITO');
  await svc.lotesPendientes(false);
  assert.equal(where.ordenes_produccion,undefined);
});
