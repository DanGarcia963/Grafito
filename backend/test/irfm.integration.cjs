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
const { EventsGateway } = require('../dist/events.gateway');
const { randomBytes, scryptSync } = require('node:crypto');
const { fechaLote,folioLote,siglasCandidatas,precioIrfm,aceitesLote,resolverAceites }=require('../dist/irfm/irfm.logic');
test('Nomenclatura anual y fecha civil de México',()=>{
 assert.deepEqual(fechaLote(new Date('2027-01-01T05:59:59Z')),{anio:2026,fecha:'311226'});
 assert.deepEqual(fechaLote(new Date('2027-01-01T06:00:00Z')),{anio:2027,fecha:'010127'});
 assert.equal(folioLote('IRFM','050127','BMX',1,null),'050127-BMX01');
 assert.equal(folioLote('UST','050127','BM',2,3),'UST03/BM02');
 assert.equal(folioLote('UST','050127','BM',100,101),'UST101/BM100');
 assert.equal(siglasCandidatas('BMX','UST')[0],'BM');
 assert.equal(siglasCandidatas('BMX','IRFM')[0],'BMX');
});
test('Cálculo exacto del importe IRFM y validación de los grupos de aceite',()=>{
 const base={importe_ordinario:'0.1',importe_urgencia:'0.2',numero_muestras_urgentes:'1',moneda:'MXN'};
 assert.equal(precioIrfm(base,2).urgente.importe,'0.30');
 assert.equal(precioIrfm(base,2).ordinario.importe,'0.10');
 for(const x of [-1,1.1,3,'x',null,undefined])assert.throws(()=>precioIrfm({...base,numero_muestras_urgentes:x},2));
 assert.throws(()=>precioIrfm({...base,importe_ordinario:'999999999999.99',importe_urgencia:'0.01'},2));
 assert.throws(()=>precioIrfm({...base,importe_urgencia:'0'},2));
 const productos=[{id_Produc_Mater:1,nombre_Producto:'Aceite A'},{id_Produc_Mater:2,nombre_Producto:'Aceite B'}];
 const referencias=aceitesLote({grupos_aceite:[{producto_id:'1',cantidad:'2'},{producto_id:2,cantidad:1}]},3);
 assert.deepEqual(resolverAceites(referencias,productos),[productos[0],productos[0],productos[1]]);
 assert.deepEqual(resolverAceites(aceitesLote({tipo_aceite:' ÁCEITE  A '},1),productos),[productos[0]]);
 assert.throws(()=>resolverAceites(aceitesLote({tipo_aceite:'otro'},1),productos));
 assert.throws(()=>resolverAceites(aceitesLote({producto_id:999,tipo_aceite:'Aceite A'},1),productos));
 assert.throws(()=>resolverAceites(aceitesLote({tipo_aceite:'Aceite A'},1),[...productos,{id_Produc_Mater:3,nombre_Producto:'ACEITE A'}]));
 assert.throws(()=>aceitesLote({grupos_aceite:[{tipo_aceite:'Aceite A',cantidad:2}]},3));
 assert.throws(()=>aceitesLote({grupos_aceite:[{tipo_aceite:'',cantidad:3}]},3));
});
test('Calidad notifica a ventas el cambio de cola sin datos de otras muestras',()=>{
 const enviados=[], gateway=new EventsGateway({});
 gateway.server={to:destino=>({emit:(evento,data)=>enviados.push({destino,evento,data})})};
 for(const evento of ['MUESTRA_CREADA','MUESTRA_ACTUALIZADA']){
  gateway.notificar(evento,{id_Muestra:123,privado:'NO COMPARTIR'});
 }
 assert.deepEqual(enviados.filter(e=>e.destino==='ventas'),[
  {destino:'ventas',evento:'LABORATORIO_COLA_ACTUALIZADA',data:{}},
  {destino:'ventas',evento:'LABORATORIO_COLA_ACTUALIZADA',data:{}}
 ]);
 assert.equal(enviados.filter(x=>Array.isArray(x.destino)&&x.destino.includes('calidad')).length,4);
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
 const snapshot=(await pg.query("SELECT to_jsonb(m) AS fila FROM irfm_muestras m WHERE no_muestra='001-HIS-IRF-B'")).rows[0].fila;
 await pg.exec(readFileSync('supabase/migrations/20261229152005_laboratorio_prioridad_aa.sql','utf8'));
 const after=(await pg.query("SELECT to_jsonb(m)-'prioridad_base_lote'-'prioridad_orden' AS fila FROM irfm_muestras m WHERE no_muestra='001-HIS-IRF-B'")).rows[0].fila;
 assert.deepEqual(after,snapshot);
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
  const prodH=await p.productos_materiales.create({data:{nombre_Producto:'HIDRAULICO',UM:'Litros'}});
  const prodE=await p.productos_materiales.create({data:{nombre_Producto:'ENGRANAJES',UM:'Litros'}});
  const catalogos=await service.catalogos(e);
  assert.deepEqual(catalogos.productos,[{id_Produc_Mater:prodE.id_Produc_Mater,nombre_Producto:'ENGRANAJES'},{id_Produc_Mater:prodH.id_Produc_Mater,nombre_Producto:'HIDRAULICO'}]);
  const cat=catalogos.analisis[0];
  const body=(cliente,prioridad,token,analisis=[cat.id])=>({cliente_id:cliente.id_Persona,producto_id:prodH.id_Produc_Mater,prioridad,solicitud_token:token,analisis,cobrable:false,marca:cliente===kim?'UST':'IRFM',numero_muestras:1,numero_muestras_urgentes:0,importe_ordinario:'100',moneda:'MXN'});
  const submit=async(u,b)=>(await service.crear(b,u)).data;
  const a=await submit(e,body(kim,'C','1')), b=await submit(e,body(kim,'C','2')), c=await submit(m,body(gkn,'A','3')), d=await submit(m,body(gkn,'A','4')), f=await submit(m,body(gkn,'C','5'));
  assert.equal(f.prioridad,'A');assert.equal(f.cobrable,true);assert.equal(f.importe.toString(),'100');
  await service.actualizar(f.id,'prioridad',{prioridad:'C',motivo:'Ajuste individual permitido'},l);
  assert.deepEqual((await service.listar(l,{})).data.map(x=>x.no_muestra),['001-GKN-MAU-A','002-GKN-MAU-A','001-KIM-ELE-C','002-KIM-ELE-C','003-GKN-MAU-C']);
  assert.equal((await submit(e,body(kim,'C','1'))).id,a.id);
  assert.equal(a.tipo_aceite,'HIDRAULICO');
  await assert.rejects(service.crear({...body(kim,'C','unknown-product'),producto_id:999999},e),/catálogo de productos/);
  await assert.rejects(service.crear({...body(kim,'C','unknown-name'),producto_id:undefined,tipo_aceite:'No existe'},e),/catálogo de productos/);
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
  assert.equal(interna.tipo_aceite,'Aceite prueba');assert.equal(interna.lote,null);assert.equal(interna.lote_registro_id,null);assert.equal(interna.id_laboratorio,null);
  assert.equal(interna.no_muestra,'003-KIM-IDI-B'); assert.equal(interna.vendedor_id,elena.id_Persona);
  assert.equal((await service.detalle(interna.id,i)).data.muestra_origen.no_Muestra,'ID-ORIGINAL');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:origen.id_Muestra}})).estado_Muestra,'PENDIENTE');
  const calidad=await p.muestras.create({data:{producto_id:producto.id_Produc_Mater,fecha_Toma:new Date(),area_Muestra:'CALIDAD',no_Muestra:'UST-ORIGINAL',prioridad_laboratorio:'A',registrado_laboratorio_en:new Date('2020-01-01T00:00:00Z')}});
  const dual={...l,areas:['calidad','irfm']};
  await assert.rejects(integrado.cola({},l));await assert.rejects(integrado.cola({},e));
  const cola=await integrado.cola({},dual);
  assert.equal(cola.data[0].folio,'UST-ORIGINAL');assert.equal(cola.data[0].cantidad_muestra,null);const fila=cola.data.find(x=>x.origen==='UST_SOLICITUD'&&x.id===a.id);assert.equal(fila.id_laboratorio,a.id_laboratorio);assert.equal(fila.total_muestras_lote,1);assert.equal(cola.data.filter(x=>x.origen==='UST').length,1);
  assert(!cola.data.some(x=>x.origen==='UST'&&x.id===origen.id_Muestra));
  const clave=m=>(m.marca==='UST'?'UST_SOLICITUD':'IRFM')+':'+m.id;
  // Comparación directa con la cola integrada, incluidos otros vendedores, IDs
  // coincidentes entre tablas y los trabajos pendientes de recepción.
  const posicionesGlobales=async()=>{
   const primero=await integrado.cola({},dual);
   const all=[...primero.data];
   for(let pagina=2;all.length<primero.total;pagina++)all.push(...(await integrado.cola({pagina},dual)).data);
   return new Map(all.map((x,k)=>[x.origen+':'+x.id,k+1]));
  };
  const verificarPosiciones=async(usuario,q={})=>{
   const [ranking,res]=await Promise.all([posicionesGlobales(),service.listar(usuario,q)]);
   assert(res.data.every(x=>x.vendedor_id===usuario.personaId));
   for(const x of res.data)assert.equal(x.posicion_cola_laboratorio,ranking.get(clave(x))??null);
   return res.data;
  };
  const iniciales=await verificarPosiciones(e);
  assert(iniciales.every(x=>x.estado==='SOLICITADA'&&x.recibido_en===null&&x.posicion_cola_laboratorio>1));
  assert(!iniciales.some(x=>x.id===c.id||x.id===d.id));
  const rankA=iniciales.find(x=>x.id===a.id).posicion_cola_laboratorio;
  assert.equal((await verificarPosiciones(e,{marca:'UST',prioridad:'C',q:a.id_laboratorio}))[0].posicion_cola_laboratorio,rankA);
  assert.deepEqual((await service.listar(e,{q:c.id_laboratorio})).data,[]);
  assert.equal((await verificarPosiciones(m)).find(x=>x.id===c.id).posicion_cola_laboratorio,2);
  const rankInterna=iniciales.find(x=>x.id===interna.id).posicion_cola_laboratorio;
  await integrado.prioridad('UST',calidad.id_Muestra,{prioridad:'C',motivo:'Ajuste de carga'},dual);
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:calidad.id_Muestra}})).prioridad_laboratorio,'C');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:calidad.id_Muestra}})).estado_Muestra,'PENDIENTE');
  assert.equal((await integrado.cola({origen:'UST',prioridad:'C'},dual)).total,1);
  assert.equal((await verificarPosiciones(e)).find(x=>x.id===interna.id).posicion_cola_laboratorio,rankInterna-1);
  assert.equal((await integrado.cola({origen:'UST_SOLICITUD'},dual)).total,2);
  assert.equal((await integrado.tiemposMuestra('UST_SOLICITUD',a.id,dual)).eventos[0].accion,'REGISTRADA');
  assert.equal((await integrado.tiemposMuestra('UST',calidad.id_Muestra,dual)).eventos[0].accion,'PRIORIDAD_CAMBIADA');
  const doc={buffer:Buffer.from('%PDF-1.4\n%%EOF'),originalname:'reporte.pdf',mimetype:'application/pdf'};
  await assert.rejects(service.subirReportePdf(c.id,doc,e));
  await assert.rejects(service.subirReportePdf(c.id,doc,l));
  assert.equal((await service.reportesPdf(c.id,m)).data.length,0);
  assert.equal((await service.reportesPdf(c.id,l)).data.length,0);
  await service.actualizar(c.id,'recibir',{},l);
  await assert.rejects(service.actualizar(d.id,'recibir',{id_laboratorio:c.id_laboratorio},l));
  assert.equal((await service.detalle(c.id,l)).data.id_laboratorio,c.id_laboratorio);
  await assert.rejects(service.actualizar(c.id,'liberar',{},l));
  await service.ejecutar(c.id,c.ejecuciones[0].id,'iniciar',{},l);
  await service.ejecutar(c.id,c.ejecuciones[0].id,'terminar',{},l);
  assert.equal((await service.detalle(c.id,l)).data.estado,'LISTA_LIBERACION');
  const antesLiberar=(await verificarPosiciones(e)).find(x=>x.id===a.id).posicion_cola_laboratorio;
  await assert.rejects(service.actualizar(c.id,'liberar',{},l));
  const pdf1=(await service.subirReportePdf(c.id,doc,l,{observaciones:'Listo',disposicion:'Entregado'})).data;
  const primeraLiberacion=(await service.detalle(c.id,l)).data;
  assert.equal(primeraLiberacion.estado,'LIBERADA');assert.equal(primeraLiberacion.observaciones_irfm,'Listo');assert.equal(primeraLiberacion.disposicion,'Entregado');
  const pdf2=(await service.subirReportePdf(c.id,{...doc,buffer:Buffer.from('%PDF-1.4\nVERSION 2\n%%EOF')},l)).data;
  assert.equal(pdf2.version,2);assert.equal((await service.subirReportePdf(c.id,{...doc,buffer:Buffer.from('%PDF-1.4\nVERSION 2\n%%EOF')},l)).data.id,pdf2.id);
  assert.equal((await service.detalle(c.id,l)).data.liberado_en.getTime(),primeraLiberacion.liberado_en.getTime());
  assert.equal((await service.detalle(c.id,l)).data.eventos.filter(x=>x.accion==='LIBERADA').length,1);
  assert.equal((await verificarPosiciones(e)).find(x=>x.id===a.id).posicion_cola_laboratorio,antesLiberar-1);
  assert.equal((await verificarPosiciones(m,{historial:'true'})).find(x=>x.id===c.id).posicion_cola_laboratorio,null);
  const fin=(await service.detalle(c.id,l)).data;
  assert.equal(fin.estado,'LIBERADA');await assert.rejects(service.actualizar(c.id,'cantidad',{cantidad_muestra:'2',unidad_muestra:'L',motivo:'Cerrada'},l));assert.equal((await service.reportesPdf(c.id,m)).data.length,2);assert.deepEqual((await service.descargarReportePdf(c.id,pdf1.id,m)).buffer,doc.buffer);await assert.rejects(service.descargarReportePdf(c.id,pdf1.id,e));assert(fin.liberado_en);assert(fin.tramos.every(t=>t.fin));
  assert.deepEqual(fin.tramos.map(t=>t.etapa),['SOLICITADA','RECIBIDA','EN_ANALISIS','LISTA_LIBERACION']);
  assert.equal((await service.listar(l,{historial:'true'})).data[0].id,c.id);
  await service.actualizar(a.id,'prioridad',{prioridad:'A',motivo:'Cambio de criticidad'},l);
  assert.equal((await service.listar(l,{})).data[0].no_muestra,'001-KIM-ELE-A');
  await service.actualizar(a.id,'cobro',{cobrable:true,importe:'123.45',moneda:'MXN'},l);
  assert.equal((await service.detalle(a.id,e)).data.importe.toString(),'123.45');
  assert.equal((await service.detalle(a.id,e)).data.prioridad,'AA');
  assert.equal((await service.listar(l,{})).data[0].id,a.id);
  assert.equal((await service.actualizar(a.id,'cobro',{cobrable:false},l)).data.prioridad,'C');
  assert.equal((await service.detalle(a.id,e)).data.id_laboratorio,a.id_laboratorio);
  await service.actualizar(b.id,'cancelar',{motivo:'Cancelada por laboratorio'},l);
  assert.equal((await service.detalle(b.id,e)).data.estado,'CANCELADA');
  assert.equal((await verificarPosiciones(e,{historial:'true'})).find(x=>x.id===b.id).posicion_cola_laboratorio,null);
  // Mismo cliente, contadores separados por marca. Una solicitud genera un solo lote
  // con cinco folios comerciales, cinco ejecuciones independientes e ID inmutables.
  const bulk={...body(kim,'A','bulk'),marca:'IRFM',numero_muestras:5,cobrable:true,numero_muestras_urgentes:2,importe_ordinario:'100',importe_urgencia:'50',moneda:'MXN',grupos_aceite:[{producto_id:prodH.id_Produc_Mater,tipo_aceite:'IGNORAR TEXTO',cantidad:3},{producto_id:prodE.id_Produc_Mater,cantidad:2}]};
  const {muestras:grupo}=await service.crear(bulk,e);
  assert.deepEqual(grupo.map(x=>x.prioridad),['AA','AA','A','A','A']);
  assert.deepEqual(grupo.map(x=>x.prioridad_base_lote),['A','A',null,null,null]);
  assert.deepEqual(grupo.map(x=>x.cobrable),[true,true,true,true,true]);
  assert.deepEqual(grupo.map(x=>x.tipo_aceite),['HIDRAULICO','HIDRAULICO','HIDRAULICO','ENGRANAJES','ENGRANAJES']);
  assert(grupo.every(x=>x.ejecuciones.length===1&&x.ejecuciones[0].analisis_id===cat.id));
  assert((await service.detalle(grupo[4].id,l)).data.regla_urgencia_irfm);
  assert(grupo.slice(0,2).every(x=>x.no_muestra.endsWith('-AA')&&x.importe.toString()==='150'));
  assert(grupo.slice(2).every(x=>x.no_muestra.endsWith('-A')&&x.importe.toString()==='100'&&x.moneda==='MXN'));
  const idsAA=grupo.slice(0,2).map(x=>x.id);
  assert.deepEqual((await service.listar(l,{prioridad:'AA'})).data.map(x=>x.id),idsAA);
  assert.deepEqual((await service.listar(l,{})).data.slice(0,2).map(x=>x.id),idsAA);
  assert.deepEqual((await integrado.cola({},dual)).data.slice(0,2).map(x=>x.id),idsAA);
  assert.equal((await integrado.cola({prioridad:'AA'},dual)).total,2);
  assert.deepEqual((await verificarPosiciones(e,{prioridad:'AA'})).map(x=>x.posicion_cola_laboratorio),[1,2]);
  assert.equal((await verificarPosiciones(e,{q:grupo[1].id_laboratorio}))[0].posicion_cola_laboratorio,2);
  await assert.rejects(integrado.prioridad('UST',calidad.id_Muestra,{prioridad:'AA',motivo:'No permitido'},dual));
  await assert.rejects(service.actualizar(grupo[0].id,'prioridad',{prioridad:'A',motivo:'No permitido mientras cobrable'},l));
  await assert.rejects(service.actualizar(grupo[2].id,'prioridad',{prioridad:'AA',motivo:'No asignación manual'},l));
  await assert.rejects(service.crear({...bulk,prioridad:'AA',solicitud_token:'invalid-aa'},e));
  for(const n of [0,-1,1.5,6,'abc',null])await assert.rejects(service.crear({...bulk,numero_muestras_urgentes:n,solicitud_token:'invalid-cobro'},e));
  await assert.rejects(service.crear({...bulk,grupos_aceite:[{producto_id:prodH.id_Produc_Mater,cantidad:2}],solicitud_token:'invalid-grupos'},e));
  await assert.rejects(pg.query("UPDATE irfm_muestras SET prioridad='AA' WHERE id=$1",[grupo[2].id]));
  assert.equal(grupo.length,5);assert.equal(grupo[0].lote.slice(-5),'KIM01');
  assert.deepEqual(grupo.map(x=>x.id_laboratorio),Array.from({length:5},(_,k)=>grupo[0].lote+'-0'+(k+1)));
  assert.equal(new Set(grupo.map(x=>x.no_muestra)).size,5);
  assert.equal(new Set(grupo.map(x=>x.lote_registro_id)).size,1);
  assert.deepEqual((await service.crear(bulk,e)).muestras.map(x=>x.id),grupo.map(x=>x.id));
  await service.actualizar(grupo[0].id,'recibir',{},l);
  assert.equal((await service.detalle(grupo[1].id,e)).data.estado,'SOLICITADA');
  assert.equal((await service.detalle(grupo[0].id,e)).data.estado,'RECIBIDA');
  await service.actualizar(grupo[2].id,'prioridad',{prioridad:'B',motivo:'Ajuste manual'},l);
  const leerGrupo=()=>Promise.all(grupo.map(async x=>(await service.detalle(x.id,l)).data));
  assert.deepEqual((await leerGrupo()).map(x=>x.prioridad),['AA','AA','B','A','A']);
  await service.actualizar(grupo[0].id,'cobro',{urgencia:false,importe_ordinario:'100',moneda:'MXN'},l);
  assert.deepEqual((await leerGrupo()).map(x=>x.prioridad),['A','AA','B','A','A']);
  assert.equal((await verificarPosiciones(e)).find(x=>x.id===grupo[1].id).posicion_cola_laboratorio,1);
  await service.actualizar(grupo[2].id,'cobro',{urgencia:true,importe_ordinario:'100',importe_urgencia:'50',moneda:'MXN'},l);
  await service.actualizar(grupo[2].id,'cobro',{urgencia:false,importe_ordinario:'100',moneda:'MXN'},l);
  assert.deepEqual((await leerGrupo()).map(x=>x.prioridad),['A','AA','A','A','A']);
  assert.deepEqual((await leerGrupo()).map(x=>x.id_laboratorio),grupo.map(x=>x.id_laboratorio));
  assert.equal((await service.detalle(grupo[0].id,l)).data.importe.toString(),'100');
  assert((await service.detalle(grupo[0].id,l)).data.eventos.some(x=>x.accion==='PRIORIDAD_CAMBIADA'));
  assert.equal((await service.detalle(grupo[0].id,e)).data.id_laboratorio,grupo[0].id_laboratorio);
  assert.equal((await service.listar(e,{marca:'IRFM'})).data.filter(x=>x.lote_registro_id===grupo[0].lote_registro_id).length,5);
  const nuevoUST=await submit(m,{...body(gkn,'B','ust-otro'),marca:'UST',cobrable:true,importe:'100',moneda:'MXN',numero_muestras_cobrables:1});
  assert.equal(nuevoUST.prioridad,'AA');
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
  const all=await service.crear({...body(kim2,'A','all'),marca:'UST',numero_muestras:3,cobrable:true,numero_muestras_cobrables:3,importe:'10',moneda:'MXN'},e);
  assert.deepEqual(all.muestras.map(x=>x.prioridad),['AA','AA','AA']);
  const none=await service.crear({...body(kim2,'C','none'),marca:'IRFM',numero_muestras:3,numero_muestras_cobrables:0},e);
  assert.deepEqual(none.muestras.map(x=>x.prioridad),['A','A','A']);assert(none.muestras.every(x=>x.cobrable&&x.importe.toString()==='100'));
  assert.equal((await service.actualizar(interna.id,'cobro',{cobrable:true,importe:'10',moneda:'MXN'},l)).data.prioridad,'B');
  // Un histórico cobrable no se reclasifica ni después de cambiar su importe.
  await pg.query("UPDATE irfm_muestras SET estado='SOLICITADA',cobrable=true,importe=10,moneda='MXN' WHERE no_muestra='001-HIS-IRF-B'");
  const hist=(await p.irfm_muestras.findUnique({where:{no_muestra:'001-HIS-IRF-B'}}));
  assert.equal(hist.prioridad_base_lote,null);
  assert.equal((await service.actualizar(hist.id,'cobro',{cobrable:true,importe:'20',moneda:'MXN'},l)).data.prioridad,'B');
  const ustMixto=await service.crear({...body(kim2,'B','ust-mixto'),marca:'UST',numero_muestras:3,cobrable:true,numero_muestras_cobrables:1,importe:'40',moneda:'MXN',grupos_aceite:[{producto_id:prodH.id_Produc_Mater,cantidad:1},{tipo_aceite:' engranajes ',cantidad:2}]},e);
  assert.deepEqual(ustMixto.muestras.map(x=>x.prioridad),['AA','B','B']);
  assert.deepEqual(ustMixto.muestras.map(x=>x.cobrable),[true,false,false]);
  assert.deepEqual(ustMixto.muestras.map(x=>x.tipo_aceite),['HIDRAULICO','ENGRANAJES','ENGRANAJES']);
  const muestraUST=ustMixto.muestras[0];
  await service.actualizar(muestraUST.id,'recibir',{},l);
  await service.ejecutar(muestraUST.id,muestraUST.ejecuciones[0].id,'iniciar',{},l);
  await service.ejecutar(muestraUST.id,muestraUST.ejecuciones[0].id,'terminar',{},l);
  await service.subirReportePdf(muestraUST.id,doc,l);
  assert.equal((await service.detalle(muestraUST.id,e)).data.estado,'LIBERADA');
  assert.equal((await service.detalle(ustMixto.muestras[1].id,e)).data.estado,'SOLICITADA');
  await service.actualizar(interna.id,'recibir',{id_laboratorio:'ID-COMPLEMENTARIO'},l);
  for(const ej of interna.ejecuciones){await service.ejecutar(interna.id,ej.id,'iniciar',{},l);await service.ejecutar(interna.id,ej.id,'terminar',{},l);}
  await service.subirReportePdf(interna.id,doc,l);
  assert.equal((await service.detalle(interna.id,i)).data.estado,'LIBERADA');
  assert.equal((await p.muestras.findUnique({where:{id_Muestra:origen.id_Muestra}})).estado_Muestra,'PENDIENTE');
  assert.equal((await service.reportesPdf(interna.id,i)).data.length,1);
  const report=(await service.reporte(l,{desde:new Date(Date.UTC(actual,0,1)).toISOString(),hasta:new Date(Date.UTC(actual+1,0,1)).toISOString(),marca:'UST'})).data;
  assert(report.length>0&&report.every(x=>x.marca==='UST'));
  const [sec]=await pg.query("select relrowsecurity, has_table_privilege('anon','public.irfm_muestras','SELECT') as anon_lee from pg_class where relname='irfm_muestras'").then(x=>x.rows);
  assert(sec.relrowsecurity);assert.equal(sec.anon_lee,false);
  assert((await pg.query("select relrowsecurity from pg_class where relname in ('irfm_lotes','irfm_siglas_cliente')")).rows.every(x=>x.relrowsecurity));
  // Más de una página real de solicitudes: la posición no se reinicia en 1
  // ni al buscar exclusivamente una muestra que se encuentra en página 2.
  const lotePaginado=await service.crear({...body(kim2,'C','cola-paginada'),marca:'IRFM',numero_muestras:52,cobrable:false},e);
  const pagina2=await verificarPosiciones(e,{pagina:'2'});
  assert(pagina2.length>0&&pagina2.every(x=>x.posicion_cola_laboratorio>50));
  const ultima=lotePaginado.muestras.at(-1);
  const posicionUltima=pagina2.find(x=>x.id===ultima.id).posicion_cola_laboratorio;
  assert.equal((await verificarPosiciones(e,{q:ultima.id_laboratorio}))[0].posicion_cola_laboratorio,posicionUltima);
  const salt=randomBytes(16).toString('hex'), password='test-secret-not-real';const old=process.env.UST_USUARIOS_JSON;
  try{process.env.UST_USUARIOS_JSON=JSON.stringify([{usuario:'lab',personaId:lab.id_Persona,areas:['irfm','calidad'],salt,hash:scryptSync(password,salt,64).toString('hex')}]);const auth=new AuthService();const sesion=auth.login({usuario:'lab',password,area:'irfm'},'test');assert.deepEqual(sesion.areas,['calidad','irfm']);await assert.rejects(auth.cambiarArea(sesion.token,'ventas',async()=>true));const nueva=await auth.cambiarArea(sesion.token,'calidad',async()=>false);assert.equal(nueva.area,'calidad');assert.equal(nueva.expira,sesion.expira);assert.throws(()=>auth.verificar(sesion.token));assert.equal(auth.verificar(nueva.token).area,'calidad');}
  finally{if(old===undefined)delete process.env.UST_USUARIOS_JSON;else process.env.UST_USUARIOS_JSON=old;}
 }finally{await p.$disconnect();await pg.close();}
});

