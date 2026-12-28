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
const { fechaLote,folioLote,siglasCandidatas }=require('../dist/irfm/irfm.logic');
test('Nomenclatura anual y fecha civil de México',()=>{
 assert.deepEqual(fechaLote(new Date('2027-01-01T05:59:59Z')),{anio:2026,fecha:'311226'});
 assert.deepEqual(fechaLote(new Date('2027-01-01T06:00:00Z')),{anio:2027,fecha:'010127'});
 assert.equal(folioLote('IRFM','050127','BMX',1,null),'050127-BMX01');
 assert.equal(folioLote('UST','050127','BM',2,3),'UST03/BM02');
 assert.equal(folioLote('UST','050127','BM',100,101),'UST101/BM100');
 assert.equal(siglasCandidatas('BMX','UST')[0],'BM');
 assert.equal(siglasCandidatas('BMX','IRFM')[0],'BMX');
});
test('IRFM: migración, FIFO, folios, acceso, catálogo, I+D, tiempos y liberación', async () => {
 const sql=process.env.IRFM_TEST_BASE?readFileSync(process.env.IRFM_TEST_BASE,'utf8'):execFileSync(process.execPath,['node_modules/prisma/build/index.js','migrate','diff','--from-empty','--to-schema-datamodel','prisma/schema.prisma','--script'],{encoding:'utf8',env:{...process.env,DIRECT_URL:'postgresql://test:test@localhost/test',DATABASE_URL:'postgresql://test:test@localhost/test'},maxBuffer:5*1024*1024});
 const pg=new PGlite();
 await pg.exec("SET TIME ZONE 'UTC'");
 await pg.exec(sql);
 // Si se generó el esquema actual, sustituir exclusivamente las tablas IRFM de esta BD temporal por la migración real.
 await pg.exec('DROP TABLE IF EXISTS irfm_ejecuciones,irfm_muestras,irfm_catalogo_analisis,irfm_consecutivos,irfm_lotes,irfm_siglas_cliente; CREATE ROLE anon; CREATE ROLE authenticated;');
 await pg.exec(readFileSync('supabase/migrations/20261222163000_modulo_irfm.sql','utf8'));
 await pg.exec('ALTER TABLE muestras DROP COLUMN IF EXISTS prioridad_laboratorio, DROP COLUMN IF EXISTS registrado_laboratorio_en');
 await pg.exec(readFileSync('supabase/migrations/20261223143000_laboratorio_integrado.sql','utf8'));
 await pg.exec(readFileSync('supabase/migrations/20261223171500_irfm_cantidad_muestra.sql','utf8'));
 const legacy=await pg.query(`INSERT INTO personas(nombre,tipo_persona) VALUES('Histórico','CLIENTE') RETURNING "id_Persona"`);
 const legId=legacy.rows[0].id_Persona;
 await pg.query(`INSERT INTO irfm_muestras(no_muestra,consecutivo,codigo_cliente,codigo_solicitante,cliente_id,cliente_nombre,solicitante_id,solicitante_usuario,origen,marca,tipo_aceite,lote,prioridad,estado,id_laboratorio,registrado_en,cantidad_muestra,unidad_muestra)
 VALUES ('001-HIS-IRF-B',1,'HIS','IRF',$1,'Histórico',$1,'hist','IRFM','IRFM','aceite','LOTE-HIST','B','CANCELADA','ID-HIST','2025-01-01',500,'mL')`,[legId]);
 await pg.exec(readFileSync('supabase/migrations/20261228194001_laboratorio_lotes_anuales.sql','utf8'));
 const historico=(await pg.query("SELECT lote,id_laboratorio,cantidad_muestra::text,unidad_muestra,lote_registro_id FROM irfm_muestras WHERE no_muestra='001-HIS-IRF-B'")).rows[0];
 assert.deepEqual(historico,{lote:'LOTE-HIST',id_laboratorio:'ID-HIST',cantidad_muestra:'500.000',unidad_muestra:'mL',lote_registro_id:null});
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
  const body=(cliente,prioridad,token,analisis=[cat.id])=>({cliente_id:cliente.id_Persona,tipo_aceite:'HIDRAULICO ISO 46',prioridad,solicitud_token:token,analisis,cobrable:false,marca:cliente===kim?'UST':'IRFM',numero_muestras:1});
  const submit=async(u,b)=>(await service.crear(b,u)).data;
  const a=await submit(e,body(kim,'C','1')), b=await submit(e,body(kim,'C','2')), c=await submit(m,body(gkn,'A','3')), d=await submit(m,body(gkn,'A','4')), f=await submit(m,body(gkn,'C','5'));
  assert.deepEqual((await service.listar(l,{})).data.map(x=>x.no_muestra),['001-GKN-MAU-A','002-GKN-MAU-A','001-KIM-ELE-C','002-KIM-ELE-C','003-GKN-MAU-C']);
  assert.equal((await submit(e,body(kim,'C','1'))).id,a.id);
  assert.equal(a.marca,'UST');assert.equal(a.lote,'UST01/KI01');assert.equal(a.id_laboratorio,'UST01/KI01-01');
  assert.equal(b.lote,'UST02/KI02');
  assert.equal(c.marca,'IRFM');assert.match(c.lote,/^\d{6}-GKN01$/);
  assert.equal(c.id_laboratorio,c.lote+'-01');assert.equal(d.lote.slice(-5),'GKN02');
  assert.equal(a.cantidad_muestra,null);assert.equal(a.unidad_muestra,null);
  for(const numero_muestras of [0,-2,1.5,101,'abc'])await assert.rejects(service.crear({...body(kim,'B','invalid-qty'),numero_muestras},e));
  await assert.rejects(service.crear({...body(kim,'B','invalid-marca'),marca:'X'},e));
  await assert.rejects(service.crear({...body(kim,'B','invalid-append'),lote_registro_id:a.lote_registro_id},e));
  await assert.rejects(service.actualizar(a.id,'cantidad',{cantidad_muestra:400,unidad_muestra:'mL',motivo:'No permitido'},l));

  assert.equal((await service.listar(e,{})).data.length,2);
  await assert.rejects(service.detalle(c.id,e));
  await assert.rejects(service.crear({...body(kim,'D','invalid')},e));
  await assert.rejects(service.crear({...body(kim,'B','invalid'),cobrable:true,importe:0,moneda:'MXN'},e));
  await assert.rejects(service.ejecutar(c.id,c.ejecuciones[0].id,'iniciar',{},l));
  const nuevo=(await service.guardarCatalogo({nombre:'ASTM D445',activo:true,estandar_segundos:1200},l)).data;
  const producto=await p.productos_materiales.create({data:{nombre_Producto:'Aceite prueba',UM:'Kilogramos'}});
  const origen=await p.muestras.create({data:{producto_id:producto.id_Produc_Mater,cliente_id:kim.id_Persona,vendedor_id:elena.id_Persona,fecha_Toma:new Date(),area_Muestra:'INVESTIGACION_DESARROLLO',no_Muestra:'ID-ORIGINAL'}});
  const interna=await submit(i,{muestra_id_origen:origen.id_Muestra,prioridad:'B',solicitud_token:'int',analisis:[nuevo.id,cat.id],cobrable:false});
  assert.equal(interna.lote,null);assert.equal(interna.lote_registro_id,null);assert.equal(interna.id_laboratorio,null);
  assert.equal(interna.no_muestra,'003-KIM-IDI-B'); assert.equal(interna.vendedor_id,elena.id_Persona);
  assert.equal((await service.detalle(interna.id,i)).data.muestra_origen.no_Muestra,'ID-ORIGINAL');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:origen.id_Muestra}})).estado_Muestra,'PENDIENTE');
  const calidad=await p.muestras.create({data:{producto_id:producto.id_Produc_Mater,fecha_Toma:new Date(),area_Muestra:'CALIDAD',no_Muestra:'UST-ORIGINAL',prioridad_laboratorio:'A',registrado_laboratorio_en:new Date('2020-01-01T00:00:00Z')}});
  const dual={...l,areas:['calidad','irfm']};
  await assert.rejects(integrado.cola({},l));await assert.rejects(integrado.cola({},e));
  const cola=await integrado.cola({},dual);
  assert.equal(cola.data[0].folio,'UST-ORIGINAL');assert.equal(cola.data[0].cantidad_muestra,null);const fila=cola.data.find(x=>x.origen==='UST_SOLICITUD'&&x.id===a.id);assert.equal(fila.id_laboratorio,a.id_laboratorio);assert.equal(fila.total_muestras_lote,1);assert.equal(cola.data.filter(x=>x.origen==='UST').length,1);
  assert(!cola.data.some(x=>x.origen==='UST'&&x.id===origen.id_Muestra));
  await integrado.prioridad('UST',calidad.id_Muestra,{prioridad:'C',motivo:'Ajuste de carga'},dual);
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:calidad.id_Muestra}})).prioridad_laboratorio,'C');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:calidad.id_Muestra}})).estado_Muestra,'PENDIENTE');
  assert.equal((await integrado.cola({origen:'UST',prioridad:'C'},dual)).total,1);
  assert.equal((await integrado.cola({origen:'UST_SOLICITUD'},dual)).total,2);
  assert.equal((await integrado.tiemposMuestra('UST_SOLICITUD',a.id,dual)).eventos[0].accion,'REGISTRADA');
  assert.equal((await integrado.tiemposMuestra('UST',calidad.id_Muestra,dual)).eventos[0].accion,'PRIORIDAD_CAMBIADA');
  const doc={buffer:Buffer.from('%PDF-1.4\n%%EOF'),originalname:'reporte.pdf',mimetype:'application/pdf'};
  await assert.rejects(service.subirReportePdf(c.id,doc,e));
  const pdf1=(await service.subirReportePdf(c.id,doc,l)).data;
  const pdf2=(await service.subirReportePdf(c.id,{...doc,buffer:Buffer.from('%PDF-1.4\nVERSION 2\n%%EOF')},l)).data;
  assert.equal(pdf2.version,2);assert.equal((await service.subirReportePdf(c.id,{...doc,buffer:Buffer.from('%PDF-1.4\nVERSION 2\n%%EOF')},l)).data.id,pdf2.id);
  assert.equal((await service.reportesPdf(c.id,m)).data.length,0);
  await assert.rejects(service.descargarReportePdf(c.id,pdf1.id,m));
  await assert.rejects(service.descargarReportePdf(c.id,pdf1.id,e));
  await service.actualizar(c.id,'recibir',{},l);
  await assert.rejects(service.actualizar(d.id,'recibir',{id_laboratorio:c.id_laboratorio},l));
  assert.equal((await service.detalle(c.id,l)).data.id_laboratorio,c.id_laboratorio);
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
  // Mismo cliente, contadores separados por marca. Una solicitud genera un solo lote
  // con cinco folios comerciales, cinco ejecuciones independientes e ID inmutables.
  const bulk={...body(kim,'B','bulk'),marca:'IRFM',numero_muestras:5};
  const {muestras:grupo}=await service.crear(bulk,e);
  assert.equal(grupo.length,5);assert.equal(grupo[0].lote.slice(-5),'KIM01');
  assert.deepEqual(grupo.map(x=>x.id_laboratorio),Array.from({length:5},(_,k)=>grupo[0].lote+'-0'+(k+1)));
  assert.equal(new Set(grupo.map(x=>x.no_muestra)).size,5);
  assert.equal(new Set(grupo.map(x=>x.lote_registro_id)).size,1);
  assert.deepEqual((await service.crear(bulk,e)).muestras.map(x=>x.id),grupo.map(x=>x.id));
  await service.actualizar(grupo[0].id,'recibir',{},l);
  assert.equal((await service.detalle(grupo[1].id,e)).data.estado,'SOLICITADA');
  assert.equal((await service.detalle(grupo[0].id,e)).data.estado,'RECIBIDA');
  await service.actualizar(grupo[0].id,'prioridad',{prioridad:'A',motivo:'Urgente'},l);
  assert.equal((await service.detalle(grupo[0].id,e)).data.id_laboratorio,grupo[0].id_laboratorio);
  assert.equal((await service.listar(e,{marca:'IRFM'})).data.filter(x=>x.lote_registro_id===grupo[0].lote_registro_id).length,5);
  const nuevoUST=await submit(m,{...body(gkn,'B','ust-otro'),marca:'UST'});
  assert.equal(nuevoUST.lote,'UST03/GK01');
  // Año anterior, mismo folio UST: las dos identidades quedan separadas por el año.
  const actual=fechaLote(new Date()).anio;
  const anterior=await p.irfm_lotes.create({data:{marca:'UST',anio:actual-1,cliente_id:kim.id_Persona,sigla:'KI',consecutivo_cliente:1,consecutivo_ust:1,folio:a.lote,total_muestras:1,registrado_en:new Date(Date.UTC(actual-1,5,1))}});
  await p.irfm_muestras.create({data:{no_muestra:'999-HIS-IRF-B',consecutivo:999,codigo_cliente:'HIS',codigo_solicitante:'IRF',cliente_id:kim.id_Persona,cliente_nombre:'KIMEX',solicitante_id:lab.id_Persona,solicitante_usuario:'lab',origen:'IRFM',marca:'UST',tipo_aceite:'aceite',lote:a.lote,lote_registro_id:anterior.id,numero_muestra_lote:1,id_laboratorio:a.id_laboratorio,prioridad:'B',registrado_en:new Date(Date.UTC(actual-1,5,1)),estado:'CANCELADA'}});
  assert.equal(await p.irfm_muestras.count({where:{id_laboratorio:a.id_laboratorio}}),2);
  // Siglas en colisión: cada cliente obtiene un espacio de numeración propio.
  const kim2=await p.personas.create({data:{nombre:'KIMEX SEGUNDO',tipo_persona:'CLIENTE'}});
  const otro=await submit(e,{...body(kim2,'B','colision'),marca:'UST'});
  assert.notEqual(otro.lote_registro.sigla,a.lote_registro.sigla);
  assert.match(otro.lote,/^UST04\/[A-Z]{2}01$/);
  const report=(await service.reporte(l,{desde:new Date(Date.UTC(actual,0,1)).toISOString(),hasta:new Date(Date.UTC(actual+1,0,1)).toISOString(),marca:'UST'})).data;
  assert(report.length>0&&report.every(x=>x.marca==='UST'));
  const [sec]=await pg.query("select relrowsecurity, has_table_privilege('anon','public.irfm_muestras','SELECT') as anon_lee from pg_class where relname='irfm_muestras'").then(x=>x.rows);
  assert(sec.relrowsecurity);assert.equal(sec.anon_lee,false);
  assert((await pg.query("select relrowsecurity from pg_class where relname in ('irfm_lotes','irfm_siglas_cliente')")).rows.every(x=>x.relrowsecurity));
  const salt=randomBytes(16).toString('hex'), password='test-secret-not-real';const old=process.env.UST_USUARIOS_JSON;
  try{process.env.UST_USUARIOS_JSON=JSON.stringify([{usuario:'lab',personaId:lab.id_Persona,areas:['irfm','calidad'],salt,hash:scryptSync(password,salt,64).toString('hex')}]);const auth=new AuthService();const sesion=auth.login({usuario:'lab',password,area:'irfm'},'test');assert.deepEqual(sesion.areas,['calidad','irfm']);await assert.rejects(auth.cambiarArea(sesion.token,'ventas',async()=>true));const nueva=await auth.cambiarArea(sesion.token,'calidad',async()=>false);assert.equal(nueva.area,'calidad');assert.equal(nueva.expira,sesion.expira);assert.throws(()=>auth.verificar(sesion.token));assert.equal(auth.verificar(nueva.token).area,'calidad');}
  finally{if(old===undefined)delete process.env.UST_USUARIOS_JSON;else process.env.UST_USUARIOS_JSON=old;}
 }finally{await p.$disconnect();await pg.close();}
});

