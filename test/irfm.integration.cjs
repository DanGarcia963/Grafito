// PostgreSQL en memoria: nunca usa la base productiva.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { PrismaPGlite } = require('pglite-prisma-adapter');
const { PrismaClient } = require('@prisma/client');
const { IrfmService } = require('../dist/irfm/irfm.service');
const { TrazabilidadService } = require('../dist/trazabilidad/trazabilidad.service');
const { AuthService } = require('../dist/auth/auth.service');
const { LaboratorioService } = require('../dist/laboratorio/laboratorio.service');
const { randomBytes, scryptSync } = require('node:crypto');
test('IRFM: migración, FIFO, folios, acceso, catálogo, I+D, tiempos y liberación', async () => {
 const sql=process.env.IRFM_TEST_BASE?readFileSync(process.env.IRFM_TEST_BASE,'utf8'):execFileSync(process.execPath,['node_modules/prisma/build/index.js','migrate','diff','--from-empty','--to-schema-datamodel','prisma/schema.prisma','--script'],{encoding:'utf8',env:{...process.env,DIRECT_URL:'postgresql://test:test@localhost/test',DATABASE_URL:'postgresql://test:test@localhost/test'},maxBuffer:5*1024*1024});
 const pg=new PGlite();
 await pg.exec("SET TIME ZONE 'UTC'");
 await pg.exec(sql);
 // Si se generó el esquema actual, sustituir exclusivamente las tablas IRFM de esta BD temporal por la migración real.
 await pg.exec('DROP TABLE IF EXISTS irfm_ejecuciones,irfm_muestras,irfm_catalogo_analisis,irfm_consecutivos; CREATE ROLE anon; CREATE ROLE authenticated;');
 await pg.exec(readFileSync('supabase/migrations/20261222163000_modulo_irfm.sql','utf8'));
 await pg.exec('ALTER TABLE muestras DROP COLUMN IF EXISTS prioridad_laboratorio, DROP COLUMN IF EXISTS registrado_laboratorio_en');
 await pg.exec(readFileSync('supabase/migrations/20261223143000_laboratorio_integrado.sql','utf8'));
 await pg.exec(readFileSync('supabase/migrations/20261223171500_irfm_cantidad_muestra.sql','utf8'));
 // PGlite adapter returns PostgreSQL timestamptz text, normalize to RFC3339
 // at test-driver boundary; production Prisma uses the native connector.
 const factory=new PrismaPGlite(pg), connect=factory.connect.bind(factory);
 const wrap=a=>{const raw=a.queryRaw.bind(a);a.queryRaw=async q=>{
   const r=await raw(q);
   r.rows=r.rows.map(row=>row.map(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:\d{2})?$/.test(v)?new Date(v.replace(/([+-]\d{2})$/,'$1:00')).toISOString():v));return r;
 };if(a.startTransaction){const start=a.startTransaction.bind(a);a.startTransaction=async(...args)=>wrap(await start(...args));}return a;};
 factory.connect=async()=>wrap(await connect());
 const p=new PrismaClient({adapter:factory});
 const service=new IrfmService(p,new TrazabilidadService(p),{notificar(){}});
 const integrado=new LaboratorioService(p,new TrazabilidadService(p),{notificar(){}},service);
 try{
  const [elena,mauricio,lab,idi,kim,gkn]=await (async()=>{const arr=[];for(const [nombre,tipo_persona] of [['Elena','VENDEDOR'],['Mauricio','VENDEDOR'],['Laboratorio','LABORATORISTA'],['Investigacion','LABORATORISTA'],['KIMEX','CLIENTE'],['GKN','CLIENTE']])arr.push(await p.personas.create({data:{nombre,tipo_persona}}));return arr;})();
  const u=(persona,area)=>({usuario:persona.nombre,personaId:persona.id_Persona,area});
  const e=u(elena,'ventas'),m=u(mauricio,'ventas'),l=u(lab,'irfm'),i=u(idi,'id');
  const cat=(await service.catalogos(l)).analisis[0];
  const body=(cliente,prioridad,token,analisis=[cat.id])=>({cliente_id:cliente.id_Persona,tipo_aceite:'HIDRAULICO ISO 46',lote:'L001',prioridad,solicitud_token:token,analisis,cobrable:false,marca:'UST'});
  const submit=async(u,b)=>(await service.crear(b,u)).data;
  const a=await submit(e,{...body(kim,'C','1'),cantidad_muestra:'500.125',unidad_muestra:'mL'}), b=await submit(e,body(kim,'C','2')), c=await submit(m,{...body(gkn,'A','3'),cantidad_muestra:'1.5',unidad_muestra:'L'}), d=await submit(m,body(gkn,'A','4')), f=await submit(m,body(gkn,'C','5'));
  assert.deepEqual((await service.listar(l,{})).data.map(x=>x.no_muestra),['001-GKN-MAU-A','002-GKN-MAU-A','001-KIM-ELE-C','002-KIM-ELE-C','003-GKN-MAU-C']);
  assert.equal((await submit(e,body(kim,'C','1'))).id,a.id);
  assert.equal(a.cantidad_muestra.toString(),'500.125');assert.equal(a.unidad_muestra,'mL');
  assert.equal(b.cantidad_muestra,null);assert.equal(b.unidad_muestra,null);
  for(const parcial of [{cantidad_muestra:0,unidad_muestra:'mL'},{cantidad_muestra:'-2',unidad_muestra:'L'},{cantidad_muestra:'1.0001',unidad_muestra:'kg'},{cantidad_muestra:'1',unidad_muestra:'gal'},{cantidad_muestra:'1'},{unidad_muestra:'mL'},{cantidad_muestra:'1000000000',unidad_muestra:'L'}])
   await assert.rejects(service.crear({...body(kim,'B','invalid-qty'),...parcial},e));
  await assert.rejects(service.actualizar(a.id,'cantidad',{cantidad_muestra:300,unidad_muestra:'mL',motivo:'No autorizado'},e));
  await assert.rejects(service.actualizar(a.id,'cantidad',{cantidad_muestra:'400.5',unidad_muestra:'mL'},l));
  const actualizada=(await service.actualizar(a.id,'cantidad',{cantidad_muestra:'400.5',unidad_muestra:'mL',motivo:'Medición en recepción'},l)).data;
  assert.equal(actualizada.cantidad_muestra.toString(),'400.5');
  const ev=(await service.detalle(a.id,e)).data.eventos.find(x=>x.accion==='CANTIDAD_MUESTRA_ACTUALIZADA');
  assert.equal(JSON.parse(ev.detalle).anterior.cantidad_muestra,'500.125');assert.equal(JSON.parse(ev.detalle).actual.cantidad_muestra,'400.5');
  await assert.rejects(pg.query("UPDATE public.irfm_muestras SET unidad_muestra=NULL WHERE id=$1",[a.id]));

  assert.equal((await service.listar(e,{})).data.length,2);
  await assert.rejects(service.detalle(c.id,e));
  await assert.rejects(service.crear({...body(kim,'D','invalid')},e));
  await assert.rejects(service.crear({...body(kim,'B','invalid'),cobrable:true,importe:0,moneda:'MXN'},e));
  await assert.rejects(service.ejecutar(c.id,c.ejecuciones[0].id,'iniciar',{},l));
  const nuevo=(await service.guardarCatalogo({nombre:'ASTM D445',activo:true,estandar_segundos:1200},l)).data;
  const producto=await p.productos_materiales.create({data:{nombre_Producto:'Aceite prueba',UM:'Kilogramos'}});
  const origen=await p.muestras.create({data:{producto_id:producto.id_Produc_Mater,cliente_id:kim.id_Persona,vendedor_id:elena.id_Persona,fecha_Toma:new Date(),area_Muestra:'INVESTIGACION_DESARROLLO',no_Muestra:'ID-ORIGINAL'}});
  const interna=await submit(i,{muestra_id_origen:origen.id_Muestra,lote:'SIN LOTE IDENTIFICADO',prioridad:'B',solicitud_token:'int',analisis:[nuevo.id,cat.id],cobrable:false,cantidad_muestra:'25',unidad_muestra:'g'});
  assert.equal(interna.cantidad_muestra.toString(),'25');assert.equal(interna.unidad_muestra,'g');
  assert.equal(interna.no_muestra,'003-KIM-IDI-B'); assert.equal(interna.vendedor_id,elena.id_Persona);
  assert.equal((await service.detalle(interna.id,i)).data.muestra_origen.no_Muestra,'ID-ORIGINAL');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:origen.id_Muestra}})).estado_Muestra,'PENDIENTE');
  const calidad=await p.muestras.create({data:{producto_id:producto.id_Produc_Mater,fecha_Toma:new Date(),area_Muestra:'CALIDAD',no_Muestra:'UST-ORIGINAL',prioridad_laboratorio:'A',registrado_laboratorio_en:new Date('2020-01-01T00:00:00Z')}});
  const dual={...l,areas:['calidad','irfm']};
  await assert.rejects(integrado.cola({},l));await assert.rejects(integrado.cola({},e));
  const cola=await integrado.cola({},dual);
  assert.equal(cola.data[0].folio,'UST-ORIGINAL');assert.equal(cola.data[0].cantidad_muestra,null);const fila=cola.data.find(x=>x.origen==='IRFM'&&x.id===a.id);assert.equal(Number(fila.cantidad_muestra),400.5);assert.equal(fila.unidad_muestra,'mL');assert.equal(cola.data.filter(x=>x.origen==='UST').length,1);
  assert(!cola.data.some(x=>x.origen==='UST'&&x.id===origen.id_Muestra));
  await integrado.prioridad('UST',calidad.id_Muestra,{prioridad:'C',motivo:'Ajuste de carga'},dual);
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:calidad.id_Muestra}})).prioridad_laboratorio,'C');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:calidad.id_Muestra}})).estado_Muestra,'PENDIENTE');
  assert.equal((await integrado.cola({origen:'UST',prioridad:'C'},dual)).total,1);
  assert.equal((await integrado.tiemposMuestra('UST',calidad.id_Muestra,dual)).eventos[0].accion,'PRIORIDAD_CAMBIADA');
  const doc={buffer:Buffer.from('%PDF-1.4\n%%EOF'),originalname:'reporte.pdf',mimetype:'application/pdf'};
  await assert.rejects(service.subirReportePdf(c.id,doc,e));
  const pdf1=(await service.subirReportePdf(c.id,doc,l)).data;
  const pdf2=(await service.subirReportePdf(c.id,{...doc,buffer:Buffer.from('%PDF-1.4\nVERSION 2\n%%EOF')},l)).data;
  assert.equal(pdf2.version,2);assert.equal((await service.subirReportePdf(c.id,{...doc,buffer:Buffer.from('%PDF-1.4\nVERSION 2\n%%EOF')},l)).data.id,pdf2.id);
  assert.equal((await service.reportesPdf(c.id,m)).data.length,0);
  await assert.rejects(service.descargarReportePdf(c.id,pdf1.id,m));
  await assert.rejects(service.descargarReportePdf(c.id,pdf1.id,e));
  await service.actualizar(c.id,'recibir',{id_laboratorio:'LAB-001'},l);
  await assert.rejects(service.actualizar(d.id,'recibir',{id_laboratorio:'lab-001'},l));
  await assert.rejects(service.actualizar(c.id,'liberar',{},l));
  await service.ejecutar(c.id,c.ejecuciones[0].id,'iniciar',{},l);
  await service.ejecutar(c.id,c.ejecuciones[0].id,'terminar',{},l);
  assert.equal((await service.detalle(c.id,l)).data.estado,'LISTA_LIBERACION');
  await service.actualizar(c.id,'liberar',{observaciones:'Listo'},l);
  const fin=(await service.detalle(c.id,l)).data;
  assert.equal(fin.estado,'LIBERADA');await assert.rejects(service.actualizar(c.id,'cantidad',{cantidad_muestra:'2',unidad_muestra:'L',motivo:'Cerrada'},l));assert.equal((await service.reportesPdf(c.id,m)).data.length,2);assert.deepEqual((await service.descargarReportePdf(c.id,pdf1.id,m)).buffer,doc.buffer);await assert.rejects(service.descargarReportePdf(c.id,pdf1.id,e));assert(fin.liberado_en);assert(fin.tramos.every(t=>t.fin));
  assert.deepEqual(fin.tramos.map(t=>t.etapa),['SOLICITADA','RECIBIDA','EN_ANALISIS','LISTA_LIBERACION']);
  assert.equal((await service.listar(l,{historial:'true'})).data[0].id,c.id);
  await service.actualizar(a.id,'prioridad',{prioridad:'A',motivo:'Cambio de criticidad'},l);
  assert.equal((await service.listar(l,{})).data[0].no_muestra,'001-KIM-ELE-A');
  await service.actualizar(a.id,'cobro',{cobrable:true,importe:'123.45',moneda:'MXN'},l);
  assert.equal((await service.detalle(a.id,e)).data.importe.toString(),'123.45');
  await service.actualizar(b.id,'cancelar',{motivo:'Cancelada por laboratorio'},l);
  assert.equal((await service.detalle(b.id,e)).data.estado,'CANCELADA');
  const [sec]=await pg.query("select relrowsecurity, has_table_privilege('anon','public.irfm_muestras','SELECT') as anon_lee from pg_class where relname='irfm_muestras'").then(x=>x.rows);
  assert(sec.relrowsecurity);assert.equal(sec.anon_lee,false);
  const salt=randomBytes(16).toString('hex'), password='test-secret-not-real';const old=process.env.UST_USUARIOS_JSON;
  try{process.env.UST_USUARIOS_JSON=JSON.stringify([{usuario:'lab',personaId:lab.id_Persona,areas:['irfm','calidad'],salt,hash:scryptSync(password,salt,64).toString('hex')}]);const auth=new AuthService();const sesion=auth.login({usuario:'lab',password,area:'irfm'},'test');assert.deepEqual(sesion.areas,['calidad','irfm']);await assert.rejects(auth.cambiarArea(sesion.token,'ventas',async()=>true));const nueva=await auth.cambiarArea(sesion.token,'calidad',async()=>false);assert.equal(nueva.area,'calidad');assert.equal(nueva.expira,sesion.expira);assert.throws(()=>auth.verificar(sesion.token));assert.equal(auth.verificar(nueva.token).area,'calidad');}
  finally{if(old===undefined)delete process.env.UST_USUARIOS_JSON;else process.env.UST_USUARIOS_JSON=old;}
 }finally{await p.$disconnect();await pg.close();}
});

