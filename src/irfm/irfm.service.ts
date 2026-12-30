import { bloquearGrupo, concluirDesdeIrfm } from '../investigacion/liberacion';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma.service';
import { Usuario } from '../auth/auth.service';
import { TrazabilidadService } from '../trazabilidad/trazabilidad.service';
import { EventsGateway } from '../events.gateway';
import { ordenColaLaboratorio } from '../laboratorio/laboratorio.logic';
import { cobro, estadosFinales, folio, idValido, prefijo, prioridadValida, prioridadConsultaValida, numeroCobrables, precioIrfm, reglaUrgenciaIrfm, usaUrgenciaIrfm, aceitesLote, resolverAceites, texto, marcaValida, numeroMuestras, fechaLote, folioLote, dosDigitos, siglasCandidatas, type MarcaLaboratorio } from './irfm.logic';

const incluir = { lote_registro:{select:{id:true,anio:true,sigla:true,total_muestras:true}}, ejecuciones: { orderBy:{orden:'asc' as const} }, muestra_origen:{select:{id_Muestra:true,no_Muestra:true,solicitud_id:true,solicitud_id_lab:{select:{liberada_en:true}}}} } satisfies Prisma.irfm_muestrasInclude;
type Row = Prisma.irfm_muestrasGetPayload<{include:typeof incluir}>;
type Tx = Prisma.TransactionClient;
@Injectable()
export class IrfmService {
 constructor(private prisma:PrismaService,private tiempos:TrazabilidadService,private eventos:EventsGateway){}
 private ctx(id:number){return {entidad:'MUESTRA_IRFM' as const,entidad_id:id};}
 private avisar(){this.eventos.notificar('IRFM_ACTUALIZADO',{});}
 private scope(u:Usuario):Prisma.irfm_muestrasWhereInput{
  return u.area==='ventas'?{vendedor_id:u.personaId}:u.area==='id'?{origen:'ID'}:{};
 }
 private clientesScope(u:Usuario):Prisma.personasWhereInput {
  return {estatus:'ACTIVO',tipo_persona:{in:['CLIENTE','PROSPECTO'],mode:'insensitive'},...(u.area==='ventas'?{OR:[
   {crm_perfil_comercial:{is:null}}, {crm_perfil_comercial:{is:{vendedor_responsable_id:null}}},
   {crm_perfil_comercial:{is:{vendedor_responsable_id:u.personaId}}}
  ]}:{})};
 }
 private paraVentas(m:Row){
  if(!m.muestra_origen?.solicitud_id||m.muestra_origen.solicitud_id_lab?.liberada_en)return m;
  return {...m,observaciones_irfm:null,disposicion:null,ejecuciones:m.ejecuciones.map(e=>({...e,observaciones:null}))};
 }
 private async muestra(tx:Tx,id:number,u:Usuario){
  const row=await tx.irfm_muestras.findFirst({where:{id,...this.scope(u)},include:incluir});
  if(!row)throw new NotFoundException('Solicitud IRFM no encontrada.'); return row;
 }
 private async bloquear(tx:Tx,id:number,u:Usuario){
  await tx.$queryRaw`SELECT id FROM public.irfm_muestras WHERE id=${id} FOR UPDATE`;
  return this.muestra(tx,id,u);
 }
 private async evento(tx:Tx,id:number,u:Usuario,accion:string,detalle:object={}){
  await this.tiempos.evento(tx,this.ctx(id),1,accion,{usuario:u.usuario,persona_id:u.personaId,...detalle});
 }
 private async cambiar(tx:Tx,m:Row,u:Usuario,estado:string, data:Prisma.irfm_muestrasUpdateInput={},detalle:object={}){
  await tx.irfm_muestras.update({where:{id:m.id},data:{...data,estado}});
  await this.tiempos.transicion(tx,this.ctx(m.id),estadosFinales.includes(estado)?null:estado);
  await this.evento(tx,m.id,u,estado,{anterior:m.estado,...detalle});
 }
 async catalogos(u:Usuario){
  const analisis=await this.prisma.irfm_catalogo_analisis.findMany({where:u.area==='irfm'?{}:{activo:true},orderBy:{nombre:'asc'}});
  const clientes=await this.prisma.personas.findMany({where:this.clientesScope(u),select:{id_Persona:true,nombre:true},orderBy:{nombre:'asc'}});
  const productos=await this.prisma.productos_materiales.findMany({select:{id_Produc_Mater:true,nombre_Producto:true},orderBy:[{nombre_Producto:'asc'},{id_Produc_Mater:'asc'}]});
  return {success:true,analisis,clientes,productos};
 }
 async guardarCatalogo(body:any,u:Usuario){
  const nombre=texto(body.nombre,180,true)!,metodo=texto(body.metodo,100);
  const estandar_segundos=body.estandar_segundos==null||body.estandar_segundos===''?null:idValido(body.estandar_segundos);
  if(typeof body.activo!=='boolean')throw new BadRequestException('Indica si el análisis está activo.');
  const id=body.id==null?null:idValido(body.id);
  try{
   const data=await this.prisma.$transaction(async tx=>{
    if(id&&!await tx.irfm_catalogo_analisis.findUnique({where:{id}}))throw new NotFoundException('Análisis no encontrado.');
    const item=id?await tx.irfm_catalogo_analisis.update({where:{id},data:{nombre,metodo,estandar_segundos,activo:body.activo,version:{increment:1}}}):await tx.irfm_catalogo_analisis.create({data:{nombre,metodo,estandar_segundos,activo:body.activo}});
    await this.evento(tx,0,u,'CATALOGO_IRFM',{analisis_id:item.id,nombre,activo:item.activo,version:item.version});return item;
   });this.avisar();return {success:true,data};
  }catch(e){if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')throw new ConflictException('Ya existe un análisis con ese nombre.');throw e;}
 }
 // El bloqueo de marca serializa la asignación de siglas y consecutivos de lotes.
 // MAX opera exclusivamente sobre lotes registrados: cancelar muestras no reutiliza folios.
 private async crearLote(tx:Tx,marca:MarcaLaboratorio,clienteId:number,nombre:string,total:number,registrado_en:Date){
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'irfm-lotes:'+marca}))::text`;
  let asignacion=await tx.irfm_siglas_cliente.findUnique({where:{marca_cliente_id:{marca,cliente_id:clienteId}}});
  if(!asignacion){
   const ocupadas=new Set((await tx.irfm_siglas_cliente.findMany({where:{marca},select:{sigla:true}})).map(x=>x.sigla));
   const sigla=siglasCandidatas(nombre,marca).find(s=>!ocupadas.has(s));
   if(!sigla)throw new ConflictException('No quedan siglas disponibles para esta marca.');
   asignacion=await tx.irfm_siglas_cliente.create({data:{marca,cliente_id:clienteId,sigla}});
  }
  const {anio,fecha}=fechaLote(registrado_en);
  const consecutivo_cliente=((await tx.irfm_lotes.aggregate({where:{marca,anio,cliente_id:clienteId},_max:{consecutivo_cliente:true}}))._max.consecutivo_cliente??0)+1;
  const consecutivo_ust=marca==='UST'?((await tx.irfm_lotes.aggregate({where:{marca,anio},_max:{consecutivo_ust:true}}))._max.consecutivo_ust??0)+1:null;
  const lote=folioLote(marca,fecha,asignacion.sigla,consecutivo_cliente,consecutivo_ust);
  return tx.irfm_lotes.create({data:{marca,anio,cliente_id:clienteId,sigla:asignacion.sigla,consecutivo_cliente,consecutivo_ust,folio:lote,total_muestras:total,registrado_en}});
 }
 async crear(body:any,u:Usuario){
  const rows=await this.prisma.$transaction(tx=>this.crearEnTx(tx,body,u),{timeout:60000});
  this.avisar();return {success:true,data:rows[0],muestras:rows};
 }
 // Sólo el alta transaccional de I+D puede originar un complemento desde Ventas.
 async crearEnTx(tx:Tx,body:any,u:Usuario,desdeSolicitud=false){
  if(!Array.isArray(body.analisis)||body.analisis.length<1||body.analisis.length>100)throw new BadRequestException('Selecciona al menos un análisis.');
  const ids=body.analisis.map(idValido) as number[];
  if(new Set(ids).size!==ids.length)throw new BadRequestException('Hay análisis duplicados.');
  const origen=desdeSolicitud||u.area==='id'?'ID':u.area==='ventas'?'VENTAS':'IRFM';
  const token=texto(body.solicitud_token,64,true)!;
  const marca=marcaValida(body.marca??'IRFM');
  const total=origen==='ID'?1:numeroMuestras(body.numero_muestras??1);
  const irfmUrgencia=origen!=='ID'&&marca==='IRFM';
  if(irfmUrgencia&&body.prioridad==='AA')throw new BadRequestException('AA sólo se asigna automáticamente por urgencia.');
  const prioridadBase=irfmUrgencia?'A':prioridadValida(body.prioridad);
  const preciosIrfm=irfmUrgencia?precioIrfm(body,total):null;
  const precio=irfmUrgencia?null:cobro(body);
  const nCobrables=irfmUrgencia?0:numeroCobrables(body,total);
  const referencias=origen==='ID'?null:aceitesLote(body,total);
  if(body.lote_registro_id!=null||body.agregar_a_lote!=null)throw new BadRequestException('Los lotes registrados están cerrados a nuevas muestras.');
   // El token identifica la solicitud completa; repetirla devuelve todas sus muestras.
   await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'irfm:'+u.personaId+':'+token}))::text`;
   const existente=await tx.irfm_muestras.findFirst({where:{solicitante_id:u.personaId,solicitud_token:token,...this.scope(u)},include:incluir});
   if(existente)return existente.lote_registro_id?tx.irfm_muestras.findMany({where:{lote_registro_id:existente.lote_registro_id,...this.scope(u)},include:incluir,orderBy:{numero_muestra_lote:'asc'}}):[existente];
   const aceites=referencias?resolverAceites(referencias,await tx.productos_materiales.findMany({select:{id_Produc_Mater:true,nombre_Producto:true}})):null;
   const solicitante=await tx.personas.findFirst({where:{id_Persona:u.personaId,estatus:'ACTIVO'},select:{nombre:true}});
   if(!solicitante)throw new BadRequestException('Solicitante no activo.');
   let clienteId:number|null, vendedorId:number|null=null, vendedorNombre:string|null=null, tipoAceite:string, origenId:number|null=null;
   if(origen==='ID'){
    origenId=idValido(body.muestra_id_origen);
    const grupo=await bloquearGrupo(tx,origenId,u);
    if(grupo?.solicitud_id){
     const solicitud=await tx.id_solicitudes.findUniqueOrThrow({where:{id:grupo.solicitud_id}});
     if(solicitud.liberada_en)throw new ConflictException('El reporte de I+D ya fue cargado. Abre otro ciclo antes de solicitar análisis.');
    }
    const m=await tx.muestras.findFirst({where:{id_Muestra:origenId,area_Muestra:'INVESTIGACION_DESARROLLO'},select:{cliente_id:true,vendedor_id:true,productos_materiales:{select:{nombre_Producto:true}},personas_muestras_vendedor_idTopersonas:{select:{nombre:true}}}});
    if(!m||(!m.cliente_id&&(!grupo?.solicitud_id||m.vendedor_id)))throw new NotFoundException('Muestra de I+D sin cliente o no encontrada.');
    clienteId=m.cliente_id; vendedorId=m.vendedor_id; vendedorNombre=m.personas_muestras_vendedor_idTopersonas?.nombre??null;
    tipoAceite=m.productos_materiales.nombre_Producto;
   }else{
    clienteId=idValido(body.cliente_id);tipoAceite=aceites![0].nombre_Producto;
    if(origen==='VENTAS'){vendedorId=u.personaId;vendedorNombre=solicitante.nombre;}
   }
   const cliente=clienteId===null?{nombre:'UST · Proyecto interno'}:await tx.personas.findFirst({where:{id_Persona:clienteId,...this.clientesScope(u)},select:{nombre:true}});
   if(!cliente)throw new BadRequestException('Cliente no disponible para tu perfil.');
   const analisis=await tx.irfm_catalogo_analisis.findMany({where:{id:{in:ids},activo:true}});
   if(analisis.length!==ids.length)throw new BadRequestException('Algún análisis no está disponible.');
   const registrado_en=new Date();
   const lote=origen==='ID'?null:await this.crearLote(tx,marca,clienteId!,cliente.nombre,total,registrado_en);
   const codigo_cliente=prefijo(cliente.nombre),codigo_solicitante=origen==='ID'?'IDI':origen==='IRFM'?'IRF':prefijo(solicitante.nombre);
   // Se conserva sin reiniciar el espacio de folios comerciales para no duplicar los históricos.
   const [contador]=await tx.$queryRaw<{ultimo:number}[]>`INSERT INTO public.irfm_consecutivos(codigo_cliente,ultimo) VALUES(${codigo_cliente},${total}) ON CONFLICT(codigo_cliente) DO UPDATE SET ultimo=irfm_consecutivos.ultimo+${total} RETURNING ultimo`;
   const muestras:Row[]=[];
   for(let n=1;n<=total;n++){
    const consecutivo=contador.ultimo-total+n;
    const urgente=preciosIrfm!==null&&n<=preciosIrfm.n;
    const precioMuestra=preciosIrfm?(urgente?preciosIrfm.urgente:preciosIrfm.ordinario):n<=nCobrables?precio!:{cobrable:false,importe:null,moneda:null};
    const prioridad=preciosIrfm?(urgente?'AA':'A'):lote&&precioMuestra.cobrable?'AA':prioridadBase;
    // El CHECK vigente exige que las filas con prioridad_base_lote no nula
    // sean AA si tienen cobro. IRFM ordinaria usa NULL y se identifica por el
    // evento REGISTRADA; AA usa A. No se cambia ni se reinterpreta el esquema.
    const baseGuardada=preciosIrfm?(urgente?'A':null):lote?prioridadBase:null;
    const m=await tx.irfm_muestras.create({data:{
     no_muestra:folio(consecutivo,codigo_cliente,codigo_solicitante,prioridad),consecutivo,codigo_cliente,codigo_solicitante,
     cliente_id:clienteId,cliente_nombre:cliente.nombre,vendedor_id:vendedorId,vendedor_nombre:vendedorNombre,solicitante_id:u.personaId,solicitante_usuario:u.usuario,
     origen,muestra_id_origen:origenId,marca,tipo_aceite:aceites?aceites[n-1].nombre_Producto:tipoAceite,lote:lote?.folio??null,
     lote_registro_id:lote?.id??null,numero_muestra_lote:lote?n:null,id_laboratorio:lote?lote.folio+'-'+dosDigitos(n):null,registrado_en,
     unidad_operativa:texto(body.unidad_operativa,150),oilview:texto(body.oilview,100),prioridad,prioridad_base_lote:baseGuardada,...precioMuestra,observaciones:texto(body.observaciones,4000),
     solicitud_token:n===1?token:null, ejecuciones:{create:ids.map((id,i)=>{const p=analisis.find(x=>x.id===id)!;return {analisis_id:id,nombre:p.nombre,metodo:p.metodo,estandar_segundos:p.estandar_segundos,estandar_version:p.version,orden:i+1};})}
    },include:incluir});
    await this.tiempos.transicion(tx,this.ctx(m.id),'SOLICITADA');
    await this.evento(tx,m.id,u,'REGISTRADA',{origen,marca,folio:m.no_muestra,prioridad,prioridad_base_lote:prioridadBase,cobrable:m.cobrable,...(irfmUrgencia?{regla_cobro:reglaUrgenciaIrfm}:{}),analisis:ids,...(aceites?{producto_id:aceites[n-1].id_Produc_Mater}:{}),muestra_id_origen:origenId,lote:m.lote,anio_lote:lote?.anio??null,id_laboratorio:m.id_laboratorio,numero_muestra_lote:m.numero_muestra_lote,total_muestras:total});
    muestras.push(m);
   }
   return muestras;
 }
 async listar(u:Usuario,q:any){
  const pagina=q.pagina?idValido(q.pagina):1;
  const base:Prisma.irfm_muestrasWhereInput={...this.scope(u)};
  if(q.muestra_id_origen)base.muestra_id_origen=idValido(q.muestra_id_origen);
  const buscar=texto(q.q,150);
  if(buscar)base.OR=['no_muestra','cliente_nombre','tipo_aceite','lote','id_laboratorio','vendedor_nombre'].map(c=>({[c]:{contains:buscar,mode:'insensitive'}}));
  if(q.prioridad)base.prioridad=prioridadConsultaValida(q.prioridad);
  if(q.marca){if(!['UST','IRFM'].includes(q.marca))throw new BadRequestException('Marca inválida.');base.marca=q.marca;}
  const where:Prisma.irfm_muestrasWhereInput={...base, estado:q.historial==='true'?{in:estadosFinales}:{notIn:estadosFinales}};
  return this.prisma.$transaction(async tx=>{
   const [data,total,conteos]=await Promise.all([
    tx.irfm_muestras.findMany({where,include:incluir,orderBy:q.historial==='true'?[{registrado_en:'desc'},{id:'desc'}]:[{prioridad_orden:'asc'},{registrado_en:'asc'},...(u.area==='ventas'?[{marca:'asc' as const}]:[]),{id:'asc'}],skip:(pagina-1)*50,take:50}),
    tx.irfm_muestras.count({where}),
    tx.irfm_muestras.groupBy({by:['estado','prioridad'],where:base,_count:{_all:true}})
   ]);
   if(u.area!=='ventas')return {success:true,data,total,pagina,conteos};
   // Numerar primero todos los trabajos activos, incluidos los de Calidad y los
   // aún no recibidos. Sólo después limitar a los IDs de la página del vendedor.
   // El origen distingue los IDs independientes de los de Calidad de producción.
   const posiciones=data.length&&q.historial!=='true'
    ?await tx.$queryRaw<{id:number;posicion:number}[]>`
      WITH cola AS (
       SELECT origen,id,(row_number() OVER (ORDER BY ${ordenColaLaboratorio}))::integer AS posicion
       FROM public.laboratorio_cola
      )
      SELECT c.id,c.posicion FROM cola c
      JOIN public.irfm_muestras m ON m.id=c.id AND m.vendedor_id=${u.personaId}
       AND c.origen=CASE WHEN m.marca='UST' THEN 'UST_SOLICITUD' ELSE 'IRFM' END
      WHERE c.id IN (${Prisma.join(data.map(m=>m.id))})`
    :[];
   const mapa=new Map(posiciones.map(p=>[p.id,p.posicion]));
   return {success:true,data:data.map(m=>({...this.paraVentas(m),posicion_cola_laboratorio:mapa.get(m.id)??null})),total,pagina,conteos};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
 }
 async detalle(id:number,u:Usuario){
  const m=await this.muestra(this.prisma,id,u);
  const [tramos,eventos]=await Promise.all([
   this.prisma.proceso_tramos.findMany({where:{entidad:'MUESTRA_IRFM',entidad_id:id},orderBy:{id:'asc'}}),
   this.prisma.proceso_eventos.findMany({where:{entidad:'MUESTRA_IRFM',entidad_id:id},orderBy:{id:'asc'}})
  ]);
  const reservado=u.area==='ventas'&&m.muestra_origen?.solicitud_id&&!m.muestra_origen.solicitud_id_lab?.liberada_en;
  return {success:true,data:{...(reservado?this.paraVentas(m):m),tramos,eventos:reservado?[]:eventos,regla_urgencia_irfm:m.marca==='IRFM'&&m.origen!=='ID'&&usaUrgenciaIrfm(eventos.find(e=>e.accion==='REGISTRADA')?.detalle)}};
 }
 private async visible(m:Row,u:Usuario){
  if(u.area!=='ventas'||!m.muestra_id_origen)return true;
  const origen=await this.prisma.muestras.findUnique({where:{id_Muestra:m.muestra_id_origen},select:{solicitud_id:true,solicitud_id_lab:{select:{liberada_en:true}}}});
  return !origen?.solicitud_id||!!origen.solicitud_id_lab?.liberada_en;
 }
 async reportesPdf(id:number,u:Usuario){
  const m=await this.muestra(this.prisma,id,u);
  if(u.area==='ventas'&&(m.estado!=='LIBERADA'||!await this.visible(m,u)))return {success:true,data:[]};
  const data=await this.prisma.$queryRaw<any[]>`SELECT id,version,nombre,tamano,sha256,subido_en,subido_por FROM public.irfm_reportes_pdf WHERE muestra_id=${id} ORDER BY version DESC`;
  return {success:true,data};
 }
 async subirReportePdf(id:number,archivo:{buffer:Buffer;originalname:string;mimetype:string}|undefined,u:Usuario,body:any={}){
  if(u.area!=='irfm')throw new NotFoundException('Solicitud no encontrada.');
  const b=archivo?.buffer;
  if(!archivo||!b||archivo.mimetype!=='application/pdf'||b.length>10*1024*1024||b.subarray(0,5).toString()!=='%PDF-'||!b.subarray(Math.max(0,b.length-2048)).includes(Buffer.from('%%EOF')))throw new BadRequestException('Adjunta un PDF válido de hasta 10 MB.');
  const nombre=(archivo.originalname.split(/[\\/]/).pop()||'resultados.pdf').replace(/[\x00-\x1f\x7f]/g,'').slice(0,200);
  const sha256=createHash('sha256').update(b).digest('hex');
  const data=await this.prisma.$transaction(async tx=>{
   const ref=await tx.irfm_muestras.findUnique({where:{id},select:{muestra_id_origen:true}});
   const grupo=ref?.muestra_id_origen?await bloquearGrupo(tx,ref.muestra_id_origen,u):null;
   const m=await this.bloquear(tx,id,u);
   if(m.estado==='CANCELADA')throw new ConflictException('La solicitud está cancelada.');
   const liberar=m.estado!=='LIBERADA';
   if(liberar&&(m.estado!=='LISTA_LIBERACION'||!m.ejecuciones.length||m.ejecuciones.some(e=>!e.fin)))throw new ConflictException('Termina todos los análisis solicitados antes de cargar el reporte.');
   const [previo]=await tx.$queryRaw<any[]>`SELECT id,version,nombre,tamano,sha256,subido_en,subido_por FROM public.irfm_reportes_pdf WHERE muestra_id=${id} ORDER BY version DESC LIMIT 1`;
   let doc=previo;
   if(previo?.sha256!==sha256){
    const version=(previo?.version??0)+1;
    const [creado]=await tx.$queryRaw<any[]>`INSERT INTO public.irfm_reportes_pdf(muestra_id,version,nombre,contenido,sha256,tamano,subido_por,persona_id)
     VALUES (${id},${version},${nombre},${b},${sha256},${b.length},${u.usuario},${u.personaId})
     RETURNING id,version,nombre,tamano,sha256,subido_en,subido_por`;
    doc=creado;
    await this.evento(tx,id,u,'REPORTE_PDF_CARGADO',{documento_id:doc.id,version,nombre,sha256});
   }
   if(grupo?.solicitud_id&&liberar){
    await tx.irfm_muestras.update({where:{id},data:{observaciones_irfm:texto(body.observaciones,4000),disposicion:texto(body.disposicion,150)}});
    await concluirDesdeIrfm(tx,m.muestra_id_origen,u);
    const s=await tx.id_solicitudes.findUniqueOrThrow({where:{id:grupo.solicitud_id}});
    return {...doc,espera_conjunta:!s.liberada_en};
   }
   if(liberar)await this.cambiar(tx,m,u,'LIBERADA',{liberado_en:new Date(),observaciones_irfm:texto(body.observaciones,4000),disposicion:texto(body.disposicion,150)},{documento_id:doc.id,version:doc.version,automatica:true});
   if(liberar)await concluirDesdeIrfm(tx,m.muestra_id_origen,u);
   return doc;
  },{timeout:60000});this.avisar();
  if(data.espera_conjunta!==undefined){this.eventos.notificar('ID_MUESTRA_ACTUALIZADA',{});this.eventos.notificar('CRM_OPORTUNIDAD_ACTUALIZADA',{});}
  return {success:true,data};
 }
 async descargarReportePdf(id:number,documentoId:number,u:Usuario){
  const m=await this.muestra(this.prisma,id,u);
  if(u.area==='ventas'&&(m.estado!=='LIBERADA'||!await this.visible(m,u)))throw new NotFoundException('Reporte no disponible.');
  const [doc]=await this.prisma.$queryRaw<{nombre:string;contenido:Uint8Array}[]>`SELECT nombre,contenido FROM public.irfm_reportes_pdf WHERE muestra_id=${id} AND id=${documentoId}`;
  if(!doc)throw new NotFoundException('Reporte no encontrado.');
  return {nombre:doc.nombre,buffer:Buffer.from(doc.contenido)};
 }
 async actualizar(id:number,accion:string,body:any,u:Usuario){
  try{
   const data=await this.prisma.$transaction(async tx=>{
    if(['cancelar','liberar'].includes(accion)){
     const ref=await tx.irfm_muestras.findUnique({where:{id},select:{muestra_id_origen:true}});
     if(ref?.muestra_id_origen&&await bloquearGrupo(tx,ref.muestra_id_origen,u)&&accion==='liberar')throw new ConflictException('La liberación conjunta es automática al completar ambas áreas.');
    }
    const m=await this.bloquear(tx,id,u);
    if(estadosFinales.includes(m.estado))throw new ConflictException('La muestra ya está cerrada.');
    const ahora=new Date();
    if(accion==='recibir'){
     if(m.estado!=='SOLICITADA')throw new ConflictException('La muestra ya fue recibida.');
     const lab=m.lote_registro_id?m.id_laboratorio!:texto(body.id_laboratorio,100,true)!;
     if(m.lote_registro_id&&body.id_laboratorio!=null&&body.id_laboratorio!==lab)throw new BadRequestException('El ID de laboratorio generado es inmutable.');
     await this.cambiar(tx,m,u,'RECIBIDA',{id_laboratorio:lab,recibido_en:ahora,oilview:texto(body.oilview,100)??m.oilview},{id_laboratorio:lab});
    }else if(accion==='prioridad'){
     const p=prioridadValida(body.prioridad),motivo=texto(body.motivo,1000,true);
     if(m.prioridad==='AA')throw new ConflictException('AA es automática por cobro o urgencia. Actualiza el cobro de esta muestra para retirar AA.');
     const nuevo=folio(m.consecutivo,m.codigo_cliente,m.codigo_solicitante,p);
     await tx.irfm_muestras.update({where:{id},data:{prioridad:p,no_muestra:nuevo}});
     await this.evento(tx,id,u,'PRIORIDAD_CAMBIADA',{anterior:m.prioridad,actual:p,folio_anterior:m.no_muestra,folio_nuevo:nuevo,motivo});
    }else if(accion==='cobro'){
     const registro=m.marca==='IRFM'&&m.origen!=='ID'?await tx.proceso_eventos.findFirst({where:{entidad:'MUESTRA_IRFM',entidad_id:id,accion:'REGISTRADA'},orderBy:{id:'asc'},select:{detalle:true}}):null;
     const nuevaRegla=usaUrgenciaIrfm(registro?.detalle);
     if(nuevaRegla&&typeof body.urgencia!=='boolean')throw new BadRequestException('Indica si requiere el servicio urgente. Actualiza la página.');
     const precios=nuevaRegla?precioIrfm({...body,numero_muestras_urgentes:body.urgencia?1:0},1):null;
     const precio=precios?(precios.n?precios.urgente:precios.ordinario):cobro(body);
     // IRFM nueva: todas cobrables; AA sólo por urgencia. Al retirar la urgencia
     // vuelve a A. Una edición de precio ordinario no altera una prioridad manual.
     const p=precios?(precios.n?'AA':m.prioridad==='AA'?'A':m.prioridad):m.prioridad_base_lote?(precio.cobrable?'AA':m.cobrable?m.prioridad_base_lote:m.prioridad):m.prioridad;
     const nuevo=p===m.prioridad?m.no_muestra:folio(m.consecutivo,m.codigo_cliente,m.codigo_solicitante,p);
     await tx.irfm_muestras.update({where:{id},data:{...precio,prioridad:p,no_muestra:nuevo,...(nuevaRegla?{prioridad_base_lote:p==='AA'?'A':null}:{})}});
     await this.evento(tx,id,u,'COBRO_ACTUALIZADO',{anterior:{cobrable:m.cobrable,importe:m.importe?.toString(),moneda:m.moneda},actual:precio,...(nuevaRegla?{urgencia:!!precios?.n}:{})});
     if(p!==m.prioridad)await this.evento(tx,id,u,'PRIORIDAD_CAMBIADA',{anterior:m.prioridad,actual:p,folio_anterior:m.no_muestra,folio_nuevo:nuevo,motivo:nuevaRegla?(precios?.n?'Servicio urgente asignado':'Urgencia retirada; se restaura A'):(precio.cobrable?'Cobro asignado':'Cobro retirado; se restaura la prioridad original del lote')});
    }else if(accion==='liberar'){
     if(m.estado!=='LISTA_LIBERACION'||!m.ejecuciones.length||m.ejecuciones.some(e=>!e.fin))throw new ConflictException('Termina todos los análisis solicitados antes de liberar.');
     const [reporte]=await tx.$queryRaw<{id:number}[]>`SELECT id FROM public.irfm_reportes_pdf WHERE muestra_id=${id} ORDER BY version DESC LIMIT 1`;
     if(!reporte)throw new ConflictException('Carga el reporte PDF para liberar la muestra automáticamente.');
     await this.cambiar(tx,m,u,'LIBERADA',{liberado_en:ahora,observaciones_irfm:texto(body.observaciones,4000),disposicion:texto(body.disposicion,150)});
    }else if(accion==='cancelar'){
     const motivo=texto(body.motivo,2000,true)!;
     await this.cambiar(tx,m,u,'CANCELADA',{cancelado_en:ahora,motivo_cancelacion:motivo},{motivo});
    }else throw new BadRequestException('Acción no válida.');
    if(accion==='liberar')await concluirDesdeIrfm(tx,m.muestra_id_origen,u);
    return this.muestra(tx,id,u);
   });this.avisar();return {success:true,data};
  }catch(e){if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')throw new ConflictException('El ID de laboratorio ya está asignado a otra muestra.');throw e;}
 }
 async ejecutar(id:number,eid:number,accion:string,body:any,u:Usuario){
  const data=await this.prisma.$transaction(async tx=>{
   const m=await this.bloquear(tx,id,u);
   if(!['RECIBIDA','EN_ANALISIS'].includes(m.estado))throw new ConflictException('Recibe primero la muestra; no se pueden modificar muestras cerradas.');
   const e=m.ejecuciones.find(x=>x.id===eid);
   if(!e)throw new NotFoundException('Análisis no pertenece a esta solicitud.');
   if(accion==='iniciar'){
    if(e.inicio)throw new ConflictException('Análisis ya iniciado.');
    await tx.irfm_ejecuciones.update({where:{id:eid},data:{inicio:new Date(),inicio_por:u.usuario}});
    if(m.estado==='RECIBIDA')await this.cambiar(tx,m,u,'EN_ANALISIS');
    await this.evento(tx,id,u,'ANALISIS_INICIADO',{ejecucion_id:eid,nombre:e.nombre});
   }else if(accion==='terminar'){
    if(!e.inicio||e.fin)throw new ConflictException('Análisis no iniciado o ya terminado.');
    await tx.irfm_ejecuciones.update({where:{id:eid},data:{fin:new Date(),fin_por:u.usuario,observaciones:texto(body.observaciones,4000)}});
    await this.evento(tx,id,u,'ANALISIS_TERMINADO',{ejecucion_id:eid,nombre:e.nombre});
    if(m.ejecuciones.every(x=>x.id===eid||x.fin))await this.cambiar(tx,m,u,'LISTA_LIBERACION');
   }else throw new BadRequestException('Acción inválida.');
   return this.muestra(tx,id,u);
  });this.avisar();return {success:true,data};
 }
 async reporte(u:Usuario,q:any){
  const desde=new Date(String(q.desde)),hasta=new Date(String(q.hasta));
  if(isNaN(+desde)||isNaN(+hasta)||desde>=hasta)throw new BadRequestException('Rango de fechas inválido.');
  const pagina=q.pagina?idValido(q.pagina):1;
  const where:Prisma.irfm_muestrasWhereInput={...this.scope(u),registrado_en:{gte:desde,lt:hasta}};
  where.marca=marcaValida(q.marca??'IRFM');
  const [data,total]=await this.prisma.$transaction([this.prisma.irfm_muestras.findMany({where,include:incluir,orderBy:[{registrado_en:'asc'},{id:'asc'}],take:200,skip:(pagina-1)*200}),this.prisma.irfm_muestras.count({where})]);
  return {success:true,data,total,pagina};
 }
}

