// npm run build && node --test test/manifiestos.residuos.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {PGlite} = require('@electric-sql/pglite');
const {PrismaPGlite} = require('pglite-prisma-adapter');
const {PrismaClient} = require('@prisma/client');
const {ManifiestosService} = require('../dist/manifiestos.service');
const {OperadorController} = require('../dist/operador.controller');
const {declararResiduos} = require('../dist/manifiestos.residuos');
const {camposDocumentoUST} = require('../dist/recoleccion.pdf');

const residuos = [
  {nombre:'Aceite', cretib:'T', capacidad:'200 L', tipo:'Tambor', cantidad:'601.5', unidad:'kg'},
  {nombre:'Emulsión', capacidad:'100 L', tipo:'Bidón', cantidad:'250', unidad:'L'},
  {nombre:'Grasa', cretib:'T', capacidad:'50 L', tipo:'Cubeta', cantidad:'30', unidad:'kg'},
];
test('valida renglones completos, conserva la ruta y limpia conceptos anteriores', () => {
  for (const filas of [null, [], {}, [null], [...residuos, residuos[0]], [...residuos, null],
    ...['','0','-2','0.00001','1e3'].map(cantidad=>[{...residuos[0],cantidad}]),
    ...['nombre','capacidad','tipo','unidad'].map(k=>[residuos[0],{...residuos[1],[k]:' '}])])
    assert.throws(()=>declararResiduos(filas,{}),{status:400});
  const d=declararResiduos(residuos.slice(0,1),{residuo_2:'Anterior',tipo_3:'X',ruta:'A-B'});
  assert.equal(d.nombre_residuo,'Aceite');
  assert.deepEqual(d.formato_ust,{ruta:'A-B',cretib:'T',capacidad_1:'200 L',tipo_1:'Tambor',cantidad_1:'601.5',unidad_1:'kg'});
});

test('el generador y el operador firman la misma declaración en PostgreSQL en memoria',async t=>{
  const url='postgresql://test:test@localhost/test';
  const schema=execFileSync(process.execPath,['node_modules/prisma/build/index.js','migrate','diff',
    '--from-empty','--to-schema-datamodel','prisma/schema.prisma','--script'],
    {encoding:'utf8',env:{...process.env,DIRECT_URL:url,DATABASE_URL:url}});
  const pg=new PGlite(), db=new PrismaClient({adapter:new PrismaPGlite(pg)});
  t.after(async()=>{await db.$disconnect();await pg.close()});
  await pg.exec("SET TIME ZONE 'UTC'");
  await pg.exec(schema);
  await pg.exec(`
    CREATE TABLE operador_accesos(persona_id int PRIMARY KEY, firma text);
    CREATE TABLE manifiesto_recolecciones(manifiesto_id int PRIMARY KEY, operador_id int, version text,
      datos jsonb, operador jsonb, generador jsonb, confirmado timestamptz, pdf bytea, huella text);
    CREATE TABLE manifiesto_versiones_ust(id serial PRIMARY KEY,manifiesto_id int,motivo text,pdf bytea,huella text,version text,evidencia jsonb);
  `);
  await db.personas.createMany({data:[
    {nombre:'QA',tipo_persona:'EMPLEADO'},{nombre:'Chofer',tipo_persona:'OPERADOR'},
    {nombre:'Kimex',tipo_persona:'CLIENTE'},{nombre:'Otro',tipo_persona:'OPERADOR'},
  ]});
  await db.productos_materiales.create({data:{nombre_Producto:'Aceite',UM:'Kilogramos'}});
  const eventos={notificar(){}};
  const servicio=new ManifiestosService(db,eventos,{}), portal=new OperadorController(db,eventos);
  const usuario={usuario:'QA',area:'seguridad',personaId:1};
  const req={usuario:{usuario:'Chofer',area:'operador',personaId:2}};
  const firma=n=>({nombre:'Empresa',cargo:'Encargado',metodo:'TRAZO',acepto:true,
    imagen:Buffer.alloc(8640,n).toString('base64'),fecha:'2026-12-18T10:00:00.000Z'});
  const generador=firma(1),operador=firma(2);
  const asignacion={operador_id:2,fecha_Expedicion:'2026-12-18',ust_ruta:'Planta a UST',linea_Produccion:'Grafito',
    transportista:'Prueba',transportista_registro_sct:'ST',transportista_autorizacion:'QA',transportista_placas:'X-1',
    nombre_residuo:'Ignorar',producto_residuo_id:1,ust_cretib:'T',ust_cantidad_1:'999',ust_residuo_2:'Otro'};
  const crear=async()=>{
    const {data:m}=await servicio.crear({cliente_id:3,razon_social_generadora:'Kimex',peso_pedido:'950'},usuario);
    assert.equal(m.nombre_residuo,null);
    await servicio.asignar(m.id,asignacion,usuario);
    return m.id;
  };
  const leer=async id=>(await portal.lista(req)).viajes.find(v=>v.id===id);
  const id=await crear(), viaje=await leer(id), version=viaje.version;
  const guardar=b=>portal.guardar(req,id,b);
  assert.equal(viaje.datos.Residuo,'');
  assert.equal(viaje.datos.Ruta,'Planta a UST');
  assert.equal(camposDocumentoUST(viaje.datos).cantidad_1,'');
  assert.equal(viaje.datos['Peso previsto (kg)'],'950');
  assert.deepEqual((await portal.lista(req)).productos,['Aceite']);
  for(const b of [{operador},{generador},{operador,residuos},{generador,residuos:[]},
      {generador,residuos:[...residuos,residuos[0]]},{generador,residuos:[{...residuos[0],nombre:'Inventado'}]},
      {generador,residuos,confirmar:true},{generador,residuos,operador:generador}])
    await assert.rejects(guardar({version,...b}),{status:400});
  await assert.rejects(portal.guardar({usuario:{...req.usuario,personaId:4}},id,{version,generador,residuos}),{status:404});
  await assert.rejects(guardar({version:'otra',generador,residuos}),{status:409});
  assert.equal((await leer(id)).version,version);
  await guardar({version,generador,residuos});
  const firmado=await leer(id);
  assert.notEqual(firmado.version,version);
  assert.equal(firmado.conflicto,false);
  assert.equal(firmado.datos['Residuo 3 y CRETIB'],'Grasa · T');
  assert.equal(firmado.datos['Cantidad declarada 1'],'601.5');
  assert.equal(firmado.datos['Unidad 2'],'L');
  assert.equal(firmado.datos['Peso previsto (kg)'],'950');
  await guardar({version,generador,residuos}); // respuesta perdida
  await assert.rejects(guardar({version,generador,residuos:residuos.slice(0,1)}),{status:409});
  await assert.rejects(guardar({version:firmado.version,operador,residuos}),{status:400});
  await guardar({version:firmado.version,operador});
  await guardar({version:firmado.version,confirmar:true});
  assert.equal((await leer(id)).estado,'EN_TRANSITO');
  const [r]=(await pg.query('SELECT * FROM manifiesto_recolecciones WHERE manifiesto_id=$1',[id])).rows;
  assert.equal(r.version,firmado.version);
  assert.equal(r.datos['Cantidad declarada 2'],'250');
  for(const texto of ['Aceite · T','601.5','Emulsión','Grasa · T','Planta a UST'])
    assert.ok(Buffer.from(r.pdf).toString('latin1').includes('('+texto+') Tj'),texto);
  const otro=await crear(), inicial=await leer(otro);
  const carga={version:inicial.version,generador,operador,residuos:residuos.slice(0,2),confirmar:true};
  await portal.guardar(req,otro,carga);
  await portal.guardar(req,otro,carga);
  const segundo=await leer(otro);
  assert.equal(segundo.estado,'EN_TRANSITO');
  assert.equal(segundo.datos['Residuo 3 y CRETIB'],'');
  assert.equal(await db.manifiesto_eventos.count({where:{manifiesto_id:otro,accion:'RECOLECCION_CONFIRMADA'}}),1);
  await servicio.recibir(otro,usuario);
  const pesos={peso_llegada:'950.5',pesaje_kg_1:'700.5',pesaje_kg_2:'250'};
  await assert.rejects(servicio.pesar(otro,{...pesos,pesaje_kg_2:'251'},undefined,usuario),/desglose/);
  await servicio.pesar(otro,pesos,undefined,usuario);
  const pesado=await db.manifiestos.findUniqueOrThrow({where:{id:otro}});
  assert.equal(pesado.formato_ust.pesaje_kg_1,'700.5');
  assert.equal(pesado.formato_ust.cantidad_1,'601.5');
  await db.manifiestos.update({where:{id},data:{estado:'CORRECCION_DATOS',peso_llegada:980,fecha_recepcion_almacen:new Date()}});
  await servicio.corregir(id,{destino:'VERIFICAR_DATOS',revisar_residuos:'on',nombre_residuo:'Ignorar',ust_cantidad_1:'1'},usuario);
  const corregido=await leer(id);
  assert.equal(corregido.estado,'CORRECCION_DATOS');
  await assert.rejects(servicio.corregir(id,{},usuario),{status:409});
  assert.equal(corregido.datos.Residuo,'Aceite');
  assert.equal(corregido.datos['Cantidad declarada 1'],'601.5');
  assert.ok(corregido.rectificacion && !corregido.generador);
  await assert.rejects(guardar({version,generador,residuos}),{status:409});
  await guardar({version:corregido.version,generador,operador,residuos:residuos.slice(0,1),confirmar:true});
  const final=await db.manifiestos.findUniqueOrThrow({where:{id}});
  assert.equal(final.estado,'VERIFICAR_DATOS');
  assert.equal(final.formato_ust.residuo_2,undefined);
  assert.equal(final.peso_llegada.toString(),'980');
  assert.equal((await pg.query('SELECT evidencia FROM manifiesto_versiones_ust')).rows[0].evidencia.datos['Residuo 3 y CRETIB'],'Grasa · T');

  const checklist=Object.fromEntries(Object.keys(require('../dist/manifiestos.logic').ETIQUETAS_CHECKLIST).map(k=>[k,true]));
  await servicio.verificar(id,{checklist},usuario);
  assert.equal(await leer(id),undefined);
  const revision=await servicio.corregir(id,{transportista_placas:'X-2'},usuario);
  assert.equal(revision.data.estado,'CORRECCION_DATOS');
  const nueva=await leer(id);
  await guardar({version:nueva.version,generador,residuos:residuos.slice(0,1)});
  const parcial=await leer(id);
  assert.equal(parcial.estado,'CORRECCION_DATOS');
  await guardar({version:parcial.version,operador,confirmar:true});
  const listo=await db.manifiestos.findUniqueOrThrow({where:{id}});
  assert.equal(listo.estado,'CONTADURIA');
  assert.equal(listo.formato_ust.destino_firmas,undefined);
  assert.equal(listo.no_Manifiesto,final.no_Manifiesto);
  assert.equal(listo.peso_llegada.toString(),'980');
  assert.equal(await leer(id),undefined);
});
