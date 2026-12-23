import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma.service';
import { Usuario } from '../auth/auth.service';
import { TrazabilidadService } from '../trazabilidad/trazabilidad.service';
import { EventsGateway } from '../events.gateway';
import { cantidadMuestra, cobro, estadosFinales, folio, idValido, prefijo, prioridadValida, texto } from './irfm.logic';

const incluir = { ejecuciones: { orderBy:{orden:'asc' as const} }, muestra_origen:{select:{id_Muestra:true,no_Muestra:true}} } satisfies Prisma.irfm_muestrasInclude;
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
  return {success:true,analisis,clientes};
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
 async crear(body:any,u:Usuario){
  const prioridad=prioridadValida(body.prioridad),precio=cobro(body);
  if(!Array.isArray(body.analisis)||body.analisis.length<1||body.analisis.length>100)throw new BadRequestException('Selecciona al menos un análisis.');
  const ids=body.analisis.map(idValido) as number[];
  if(new Set(ids).size!==ids.length)throw new BadRequestException('Hay análisis duplicados.');
  const origen=u.area==='id'?'ID':u.area==='ventas'?'VENTAS':'IRFM';
  const token=texto(body.solicitud_token,64,true)!;
  // UST significa exclusivamente muestras de Calidad; toda solicitud de este módulo es IRFM.
  const marca='IRFM';
  const row=await this.prisma.$transaction(async tx=>{
   // Reintentos del mismo formulario no crean dobles folios.
   await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'irfm:'+u.personaId+':'+token}))::text`;
   const existente=await tx.irfm_muestras.findFirst({where:{solicitante_id:u.personaId,solicitud_token:token,...this.scope(u)},include:incluir});
   if(existente)return existente;
   // Compatibilidad con clientes anteriores: ausencia de ambos campos se registra como sin dato.
   const cantidad=cantidadMuestra(body);
   const solicitante=await tx.personas.findFirst({where:{id_Persona:u.personaId,estatus:'ACTIVO'},select:{nombre:true}});
   if(!solicitante)throw new BadRequestException('Solicitante no activo.');
   let clienteId:number, vendedorId:number|null=null, vendedorNombre:string|null=null, tipoAceite:string, origenId:number|null=null;
   if(origen==='ID'){
    origenId=idValido(body.muestra_id_origen);
    const m=await tx.muestras.findFirst({where:{id_Muestra:origenId,area_Muestra:'INVESTIGACION_DESARROLLO'},select:{cliente_id:true,vendedor_id:true,productos_materiales:{select:{nombre_Producto:true}},personas_muestras_vendedor_idTopersonas:{select:{nombre:true}}}});
    if(!m||!m.cliente_id)throw new NotFoundException('Muestra de I+D sin cliente o no encontrada.');
    clienteId=m.cliente_id; vendedorId=m.vendedor_id; vendedorNombre=m.personas_muestras_vendedor_idTopersonas?.nombre??null;
    tipoAceite=m.productos_materiales.nombre_Producto;
   }else{
    clienteId=idValido(body.cliente_id);tipoAceite=texto(body.tipo_aceite,200,true)!;
    if(origen==='VENTAS'){vendedorId=u.personaId;vendedorNombre=solicitante.nombre;}
   }
   const cliente=await tx.personas.findFirst({where:{id_Persona:clienteId,...this.clientesScope(u)},select:{nombre:true}});
   if(!cliente)throw new BadRequestException('Cliente no disponible para tu perfil.');
   const analisis=await tx.irfm_catalogo_analisis.findMany({where:{id:{in:ids},activo:true}});
   if(analisis.length!==ids.length)throw new BadRequestException('Algún análisis no está disponible.');
   const codigo_cliente=prefijo(cliente.nombre),codigo_solicitante=origen==='ID'?'IDI':origen==='IRFM'?'IRF':prefijo(solicitante.nombre);
   // Contador por sigla: evita folios iguales si dos cuentas empiezan con las mismas 3 letras.
   const [contador]=await tx.$queryRaw<{ultimo:number}[]>`INSERT INTO public.irfm_consecutivos(codigo_cliente,ultimo) VALUES(${codigo_cliente},1) ON CONFLICT(codigo_cliente) DO UPDATE SET ultimo=irfm_consecutivos.ultimo+1 RETURNING ultimo`;
   const m=await tx.irfm_muestras.create({data:{
    no_muestra:folio(contador.ultimo,codigo_cliente,codigo_solicitante,prioridad),consecutivo:contador.ultimo,codigo_cliente,codigo_solicitante,
    cliente_id:clienteId,cliente_nombre:cliente.nombre,vendedor_id:vendedorId,vendedor_nombre:vendedorNombre,solicitante_id:u.personaId,solicitante_usuario:u.usuario,
    origen,muestra_id_origen:origenId,marca,tipo_aceite:tipoAceite,lote:texto(body.lote,100,true)!,
    unidad_operativa:texto(body.unidad_operativa,150),oilview:texto(body.oilview,100),prioridad,...cantidad,...precio,observaciones:texto(body.observaciones,4000),
    solicitud_token:token, ejecuciones:{create:ids.map((id,i)=>{const p=analisis.find(x=>x.id===id)!;return {analisis_id:id,nombre:p.nombre,metodo:p.metodo,estandar_segundos:p.estandar_segundos,estandar_version:p.version,orden:i+1};})}
   },include:incluir});
   await this.tiempos.transicion(tx,this.ctx(m.id),'SOLICITADA');
   await this.evento(tx,m.id,u,'REGISTRADA',{origen,folio:m.no_muestra,prioridad,analisis:ids,muestra_id_origen:origenId,...cantidad});
   return m;
  });this.avisar();return {success:true,data:row};
 }
 async listar(u:Usuario,q:any){
  const pagina=q.pagina?idValido(q.pagina):1;
  const base:Prisma.irfm_muestrasWhereInput={...this.scope(u)};
  if(q.muestra_id_origen)base.muestra_id_origen=idValido(q.muestra_id_origen);
  const buscar=texto(q.q,150);
  if(buscar)base.OR=['no_muestra','cliente_nombre','tipo_aceite','lote','id_laboratorio','vendedor_nombre'].map(c=>({[c]:{contains:buscar,mode:'insensitive'}}));
  if(q.prioridad)base.prioridad=prioridadValida(q.prioridad);
  if(q.marca){if(!['UST','IRFM'].includes(q.marca))throw new BadRequestException('Marca inválida.');base.marca=q.marca;}
  const where:Prisma.irfm_muestrasWhereInput={...base, estado:q.historial==='true'?{in:estadosFinales}:{notIn:estadosFinales}};
  const [data,total,conteos]=await this.prisma.$transaction([
   this.prisma.irfm_muestras.findMany({where,include:incluir,orderBy:q.historial==='true'?[{registrado_en:'desc'},{id:'desc'}]:[{prioridad:'asc'},{registrado_en:'asc'},{id:'asc'}],skip:(pagina-1)*50,take:50}),
   this.prisma.irfm_muestras.count({where}),
   this.prisma.irfm_muestras.groupBy({by:['estado','prioridad'],where:base,_count:{_all:true}})
  ]);
  return {success:true,data,total,pagina,conteos};
 }
 async detalle(id:number,u:Usuario){
  const m=await this.muestra(this.prisma,id,u);
  const [tramos,eventos]=await Promise.all([
   this.prisma.proceso_tramos.findMany({where:{entidad:'MUESTRA_IRFM',entidad_id:id},orderBy:{id:'asc'}}),
   this.prisma.proceso_eventos.findMany({where:{entidad:'MUESTRA_IRFM',entidad_id:id},orderBy:{id:'asc'}})
  ]);
  return {success:true,data:{...m,tramos,eventos}};
 }
 async reportesPdf(id:number,u:Usuario){
  const m=await this.muestra(this.prisma,id,u);
  if(u.area!=='irfm'&&m.estado!=='LIBERADA')return {success:true,data:[]};
  const data=await this.prisma.$queryRaw<any[]>`SELECT id,version,nombre,tamano,sha256,subido_en,subido_por FROM public.irfm_reportes_pdf WHERE muestra_id=${id} ORDER BY version DESC`;
  return {success:true,data};
 }
 async subirReportePdf(id:number,archivo:{buffer:Buffer;originalname:string;mimetype:string}|undefined,u:Usuario){
  if(u.area!=='irfm')throw new NotFoundException('Solicitud no encontrada.');
  const b=archivo?.buffer;
  if(!archivo||!b||archivo.mimetype!=='application/pdf'||b.length>10*1024*1024||b.subarray(0,5).toString()!=='%PDF-'||!b.subarray(Math.max(0,b.length-2048)).includes(Buffer.from('%%EOF')))throw new BadRequestException('Adjunta un PDF válido de hasta 10 MB.');
  const nombre=(archivo.originalname.split(/[\\/]/).pop()||'resultados.pdf').replace(/[\x00-\x1f\x7f]/g,'').slice(0,200);
  const sha256=createHash('sha256').update(b).digest('hex');
  const data=await this.prisma.$transaction(async tx=>{
   const m=await this.bloquear(tx,id,u);
   if(m.estado==='CANCELADA')throw new ConflictException('La solicitud está cancelada.');
   const [previo]=await tx.$queryRaw<any[]>`SELECT id,version,nombre,tamano,sha256,subido_en,subido_por FROM public.irfm_reportes_pdf WHERE muestra_id=${id} ORDER BY version DESC LIMIT 1`;
   if(previo?.sha256===sha256)return previo;
   const version=(previo?.version??0)+1;
   const [creado]=await tx.$queryRaw<any[]>`INSERT INTO public.irfm_reportes_pdf(muestra_id,version,nombre,contenido,sha256,tamano,subido_por,persona_id)
    VALUES (${id},${version},${nombre},${b},${sha256},${b.length},${u.usuario},${u.personaId})
    RETURNING id,version,nombre,tamano,sha256,subido_en,subido_por`;
   await this.evento(tx,id,u,'REPORTE_PDF_CARGADO',{documento_id:creado.id,version,nombre,sha256});
   return creado;
  });this.avisar();return {success:true,data};
 }
 async descargarReportePdf(id:number,documentoId:number,u:Usuario){
  const m=await this.muestra(this.prisma,id,u);
  if(u.area!=='irfm'&&m.estado!=='LIBERADA')throw new NotFoundException('Reporte no disponible.');
  const [doc]=await this.prisma.$queryRaw<{nombre:string;contenido:Uint8Array}[]>`SELECT nombre,contenido FROM public.irfm_reportes_pdf WHERE muestra_id=${id} AND id=${documentoId}`;
  if(!doc)throw new NotFoundException('Reporte no encontrado.');
  return {nombre:doc.nombre,buffer:Buffer.from(doc.contenido)};
 }
 async actualizar(id:number,accion:string,body:any,u:Usuario){
  try{
   const data=await this.prisma.$transaction(async tx=>{
    const m=await this.bloquear(tx,id,u);
    if(estadosFinales.includes(m.estado))throw new ConflictException('La muestra ya está cerrada.');
    const ahora=new Date();
    if(accion==='recibir'){
     if(m.estado!=='SOLICITADA')throw new ConflictException('La muestra ya fue recibida.');
     const lab=texto(body.id_laboratorio,100,true)!;
     await this.cambiar(tx,m,u,'RECIBIDA',{id_laboratorio:lab,recibido_en:ahora,oilview:texto(body.oilview,100)??m.oilview},{id_laboratorio:lab});
    }else if(accion==='prioridad'){
     const p=prioridadValida(body.prioridad),motivo=texto(body.motivo,1000,true);
     const nuevo=folio(m.consecutivo,m.codigo_cliente,m.codigo_solicitante,p);
     await tx.irfm_muestras.update({where:{id},data:{prioridad:p,no_muestra:nuevo}});
     await this.evento(tx,id,u,'PRIORIDAD_CAMBIADA',{anterior:m.prioridad,actual:p,folio_anterior:m.no_muestra,folio_nuevo:nuevo,motivo});
    }else if(accion==='cantidad'){
     if(u.area!=='irfm')throw new ForbiddenException('Solo IRFM puede modificar la cantidad.');
     const cantidad=cantidadMuestra(body,true),motivo=texto(body.motivo,1000,true);
     await tx.irfm_muestras.update({where:{id},data:cantidad});
     await this.evento(tx,id,u,'CANTIDAD_MUESTRA_ACTUALIZADA',{anterior:{cantidad_muestra:m.cantidad_muestra?.toString()??null,unidad_muestra:m.unidad_muestra},actual:cantidad,motivo});
    }else if(accion==='cobro'){
     const precio=cobro(body);
     await tx.irfm_muestras.update({where:{id},data:precio});
     await this.evento(tx,id,u,'COBRO_ACTUALIZADO',{anterior:{cobrable:m.cobrable,importe:m.importe?.toString(),moneda:m.moneda},actual:precio});
    }else if(accion==='liberar'){
     if(m.estado!=='LISTA_LIBERACION'||!m.ejecuciones.length||m.ejecuciones.some(e=>!e.fin))throw new ConflictException('Termina todos los análisis solicitados antes de liberar.');
     await this.cambiar(tx,m,u,'LIBERADA',{liberado_en:ahora,observaciones_irfm:texto(body.observaciones,4000),disposicion:texto(body.disposicion,150)});
    }else if(accion==='cancelar'){
     const motivo=texto(body.motivo,2000,true)!;
     await this.cambiar(tx,m,u,'CANCELADA',{cancelado_en:ahora,motivo_cancelacion:motivo},{motivo});
    }else throw new BadRequestException('Acción no válida.');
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
  const [data,total]=await this.prisma.$transaction([this.prisma.irfm_muestras.findMany({where,include:incluir,orderBy:[{registrado_en:'asc'},{id:'asc'}],take:200,skip:(pagina-1)*200}),this.prisma.irfm_muestras.count({where})]);
  return {success:true,data,total,pagina};
 }
}

