import { Controller, Get, Post, Body, Req, Param, ParseIntPipe, UseGuards, Header, StreamableFile, BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma, manifiestos } from '@prisma/client';
import { AuthGuard, Areas } from './auth/auth.guard';
import type { Usuario } from './auth/auth.service';
import { PrismaService } from './prisma.service';
import { EventsGateway } from './events.gateway';
import { camposUST, pdfRecoleccion, type Firma, type Datos } from './recoleccion.pdf';
import { DESTINO_UST, FORMATO_FIJO_UST } from './manifiestos.emision';
import { manifiestoVigente } from './manifiestos.logic';
import { declararResiduos } from './manifiestos.residuos';

type R = {usuario:Usuario};
type Viaje = manifiestos & {operador:{nombre:string}|null};
type Registro = {manifiesto_id:number;operador_id:number;version:string;datos:Datos;operador:Firma|null;generador:(Firma & {versionOrigen?:string})|null;confirmado:Date|null};
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
// Los pedidos anteriores al cambio también deben mostrar los valores fijos.
// Desde la primera firma se usa exclusivamente la copia guardada del viaje.
const visiblesOperador: Prisma.manifiestosWhereInput = {
 OR: [
  {estado:{in:['RECOLECCION','EN_TRANSITO']}},
  ...['CONTADURIA','VERIFICAR_DATOS'].map(destino=>({
   estado:'CORRECCION_DATOS' as const, formato_ust:{path:['destino_firmas'],equals:destino},
  })),
 ],
};

function borradorUST(m: Viaje, tieneFirmas: boolean) {
 if (m.estado !== 'PEDIDO' && (m.estado !== 'RECOLECCION' || tieneFirmas)) return m;
 return { ...m, ...DESTINO_UST, formato_ust: { ...(m.formato_ust as Datos), ...FORMATO_FIJO_UST } };
}
export function ficha(m:Viaje){
 const datos:Datos={
  'Folio':m.no_Manifiesto||'', 'Expedición':m.fecha_Expedicion?.toISOString().slice(0,10)||'',
  'Generador':m.razon_social_generadora||'', 'Residuo':m.nombre_residuo||'',
  'Peso previsto (kg)':m.peso_pedido?.toString()||'', 'Transportista':m.transportista||'',
  'SEMARNAT transporte':m.transportista_autorizacion||'', 'Placas':m.transportista_placas||'',
  'Registro SCT':m.transportista_registro_sct||'', 'Operador':m.operador?.nombre||'',
  'Destino':m.destino_razon_social||'', 'SEMARNAT destino':m.destino_autorizacion||'',
  'Línea de producción':m.linea_Produccion||'', 'Número de compra':m.numero_compra||''
 };
 const extra=(m.formato_ust||{}) as Datos;
 for(const [k,label] of Object.entries(camposUST))datos[label]=extra[k]||'';
 const version=sha(JSON.stringify([m.id,m.operador_id,datos,extra.revision||'']));
 datos['Peso recibido (kg)']=m.peso_llegada?.toString()||'';
 datos['Fecha de recepción']=m.fecha_recepcion_almacen?.toLocaleDateString('es-MX',{timeZone:'America/Mexico_City'})||'';
 datos.Observaciones=extra.observaciones||'';
 return {id:m.id,estado:m.estado,datos,version,rectificacion:!!extra.revision};
}
export function trazo(v:unknown){
 if(typeof v!=='string'||v.length!==11520||!/^[A-Za-z0-9+/]+$/.test(v))throw new BadRequestException('Trazo incorrecto.');
 const bytes=Buffer.from(v,'base64');
 if(bytes.filter(x=>x!==0).length<12||bytes.filter(x=>x===255).length>7000)throw new BadRequestException('Revisa el trazo de la firma.');
 return v;
}
const include={operador:{select:{nombre:true}}};
@Controller('api/operador')
@UseGuards(AuthGuard)
@Areas('operador')
export class OperadorController {
 constructor(private db:PrismaService,private eventos:EventsGateway){}
 private async cuenta(u:Usuario){
  const [c]=await this.db.$queryRaw<{firma:string|null;nombre:string}[]>`select a.firma,p.nombre from personas p left join operador_accesos a on a.persona_id=p."id_Persona" where p."id_Persona"=${u.personaId} and p.estatus='ACTIVO' and upper(p.tipo_persona) in ('OPERADOR','CHOFER','CONDUCTOR','TRANSPORTISTA','OPERADOR_TRANSPORTE')`;
  if(!c)throw new ForbiddenException();
  return c;
 }
 @Get() @Header('Cache-Control','no-store')
 async lista(@Req() req:R){
  const u=req.usuario,c=await this.cuenta(u);
  const viajes=await this.db.manifiestos.findMany({where:{operador_id:u.personaId,...visiblesOperador,es_gkn:false},include,orderBy:{id:'desc'}});
  const firmas=await this.db.$queryRaw<Registro[]>`select r.manifiesto_id,r.version,r.operador,r.generador,r.confirmado from manifiesto_recolecciones r join manifiestos m on m.id=r.manifiesto_id where r.operador_id=${u.personaId} and m.operador_id=r.operador_id and not m.es_gkn and m.estado in ('RECOLECCION','EN_TRANSITO','CORRECCION_DATOS')`;
  // El dispositivo conserva solo nombres para el selector sin conexión.
  const productos=viajes.some(v=>v.estado!=='EN_TRANSITO') ? await this.db.productos_materiales.findMany({
   select:{nombre_Producto:true},orderBy:{nombre_Producto:'asc'},distinct:['nombre_Producto'],
  }) : [];
  return {...c,productos:productos.map(p=>p.nombre_Producto),viajes:viajes.map(m=>{
   const r=firmas.find(x=>x.manifiesto_id===m.id);
   const f=ficha(borradorUST(m,!!r));
   return {...f,operador:r?.operador,generador:r?.generador,conflicto:!!r&&r.version!==f.version};
  })};
 }
 @Post('perfil')
 async perfil(@Req() req:R,@Body() b:any){
  await this.cuenta(req.usuario);
  const firma=b.imagen===null?null:trazo(b.imagen);
  await this.db.$executeRaw`insert into operador_accesos(persona_id,invitado_por,firma) values(${req.usuario.personaId},${req.usuario.personaId},${firma}) on conflict(persona_id) do update set firma=excluded.firma`;
  return {ok:true};
 }
 @Get(':id/pdf') @Areas('operador','logistica','almacen','seguridad','contaduria') @Header('Cache-Control','no-store')
 async pdf(@Req() req:R,@Param('id',ParseIntPipe) id:number){
  const u=req.usuario;
  if(u.area==='operador')await this.cuenta(u);
  const m=await this.db.manifiestos.findFirst({where:{id,...manifiestoVigente,...(u.area==='operador'?{operador_id:u.personaId,es_gkn:false,...visiblesOperador}:{})},include});
  if(!m)throw new NotFoundException();
  const [r]=await this.db.$queryRaw<(Registro&{pdf:Uint8Array|null})[]>`select * from manifiesto_recolecciones where manifiesto_id=${id}`;
  if(u.area==='operador' && r && r.operador_id!==u.personaId)throw new ForbiddenException();
  const f=ficha(borradorUST(m,!!r));
  if(m.es_gkn)throw new NotFoundException('Este viaje usa el formato externo.');
  const copia=m.estado==='RESGUARDO'&&m.documento_manifiesto_contenido?Buffer.from(m.documento_manifiesto_contenido):
   r?.pdf&&m.estado==='EN_TRANSITO'?Buffer.from(r.pdf):
   pdfRecoleccion(f.datos,f.version,r?.operador||undefined,r?.generador||undefined);
  return new StreamableFile(copia,{type:'application/pdf',disposition:'inline; filename="recoleccion-'+id+'.pdf"'});
 }
 @Get(':id/version/:versionId') @Areas('seguridad','logistica','contaduria','almacen') @Header('Cache-Control','no-store')
 async anterior(@Param('id',ParseIntPipe) id:number,@Param('versionId',ParseIntPipe) vid:number){
  const [r]=await this.db.$queryRaw<{pdf:Uint8Array}[]>`select pdf from manifiesto_versiones_ust where id=${vid} and manifiesto_id=${id}`;
  if(!r)throw new NotFoundException();
  return new StreamableFile(Buffer.from(r.pdf),{type:'application/pdf'});
 }
 @Post(':id/guardar')
 async guardar(@Req() req:R,@Param('id',ParseIntPipe) id:number,@Body() b:any){
  const u=req.usuario,c=await this.cuenta(u);
  await this.db.$transaction(async(tx:Prisma.TransactionClient)=>{
   await tx.$queryRaw`select id from manifiestos where id=${id} for update`;
   const m=await tx.manifiestos.findFirst({where:{id,operador_id:u.personaId,es_gkn:false},include});
   if(!m)throw new NotFoundException('Viaje no asignado.');
   const [prev]=await tx.$queryRaw<Registro[]>`select manifiesto_id,operador_id,version,operador,generador,confirmado from manifiesto_recolecciones where manifiesto_id=${id}`;
   const borrador=borradorUST(m,!!prev);
   const base=ficha(borrador);
   if(prev && (prev.operador_id!==u.personaId || prev.version!==base.version))
    throw new ConflictException('Cambió la asignación o el documento. Consulta a Logística.');
   if(b.residuos!==undefined && !b.generador)
    throw new BadRequestException('Solo el generador puede declarar residuos al firmar.');
   const declaracion=b.residuos===undefined?null:declararResiduos(b.residuos,borrador.formato_ust as Datos);
   const f=declaracion?ficha({...borrador,...declaracion}):base;
   // Si se perdió la respuesta al sincronizar, aceptar solo el mismo documento y firma.
   const reenvio=!!(prev?.generador && declaracion && prev.generador.versionOrigen &&
    b.version===prev.generador.versionOrigen && prev.version===f.version &&
    prev.generador.fecha===b.generador.fecha && prev.generador.imagen===b.generador.imagen);
   if((b.version!==base.version && !reenvio) || (prev && declaracion && !reenvio))
    throw new ConflictException('El documento ya cambió o fue firmado. Sincroniza antes de continuar.');
   if(prev?.confirmado&&b.confirmar===true)return;
   const destino=(m.formato_ust as Datos)?.destino_firmas;
   const rectificando=m.estado==='CORRECCION_DATOS' && (destino==='VERIFICAR_DATOS'||destino==='CONTADURIA');
   if(!rectificando && m.estado!=='RECOLECCION')throw new ConflictException('El viaje ya no está en Recolección.');
   // Los viajes de la versión anterior pueden tener una firma o una captura pendiente en el dispositivo.
   if(!prev && !declaracion && !m.nombre_residuo)
    throw new BadRequestException('El generador debe registrar los residuos y firmar antes que el operador.');
   if(!prev && declaracion && declaracion.nombre_residuo!==m.nombre_residuo){
    const producto=await tx.productos_materiales.findFirst({
     where:{nombre_Producto:declaracion.nombre_residuo},select:{id_Produc_Mater:true},
    });
    if(!producto)throw new BadRequestException('Selecciona el primer residuo del catálogo vigente.');
   }
   const firmas={operador:prev?.operador||null,generador:prev?.generador||null};
   const nuevas:string[]=[];
   for(const rol of ['operador','generador'] as const){
    const v=b[rol];if(!v)continue;
    const nombre=rol==='operador'?c.nombre:String(v.nombre||'').trim(),cargo=rol==='operador'?'Operador':String(v.cargo||'').trim();
    if(!nombre||nombre.length>150||!cargo||cargo.length>100||!['PNG','TRAZO','PERFIL'].includes(v.metodo)||v.acepto!==true||!Number.isFinite(Date.parse(v.fecha)))throw new BadRequestException('Faltan datos de firma.');
    const imagen=trazo(v.imagen);
    if(firmas[rol]){
     if(firmas[rol]?.imagen!==imagen||firmas[rol]?.fecha!==v.fecha)throw new ConflictException('Ya existe otra firma registrada.');
     continue;
    }
    if(v.metodo==='PERFIL'&&(rol!=='operador'||imagen!==c.firma))throw new ConflictException('La firma guardada cambió.');
    firmas[rol]={nombre,cargo,imagen,metodo:v.metodo,fecha:new Date(v.fecha).toISOString(),recibido:new Date().toISOString(),
     ...(rol==='generador' && declaracion ? {versionOrigen:base.version} : {})};
    nuevas.push(rol);
   }
   const {operador,generador}=firmas,fin=b.confirmar===true;
   if(!operador&&!generador||fin&&(!operador||!generador))throw new BadRequestException('Se requieren ambas firmas para salir.');
   if(operador&&generador&&operador.imagen===generador.imagen)throw new BadRequestException('Se requieren firmas independientes.');
   const pdf=fin?pdfRecoleccion(f.datos,f.version,operador!,generador!):null;
   const huella=pdf?sha(pdf):null;
   await tx.$executeRaw`insert into manifiesto_recolecciones(manifiesto_id,operador_id,version,datos,operador,generador,confirmado,pdf,huella)
    values(${id},${u.personaId},${f.version},${JSON.stringify(f.datos)}::jsonb,${operador?JSON.stringify(operador):null}::jsonb,${generador?JSON.stringify(generador):null}::jsonb,${fin?new Date():null},${pdf},${huella})
    on conflict(manifiesto_id) do update set operador=excluded.operador,generador=excluded.generador,confirmado=excluded.confirmado,pdf=excluded.pdf,huella=excluded.huella`;
   const formatoFinal={...((declaracion?.formato_ust ?? borrador.formato_ust) as Datos)};
   delete formatoFinal.destino_firmas;
   const siguiente=rectificando?destino:f.rectificacion?'VERIFICAR_DATOS':'EN_TRANSITO';
   if(fin||!prev)await tx.manifiestos.update({where:{id},data:{
    ...(!prev ? { ...DESTINO_UST, formato_ust:borrador.formato_ust as Datos, ...declaracion } : {}),
    ...(fin ? { estado:siguiente } : {}),
    ...(fin && rectificando ? {formato_ust:formatoFinal,motivo_correccion:null} : {}),
   }});
   if(fin||nuevas.length)await tx.manifiesto_eventos.create({data:{manifiesto_id:id,estado_anterior:m.estado,estado_nuevo:fin?siguiente:m.estado,accion:fin?'RECOLECCION_CONFIRMADA':'FIRMA_RECOLECCION',actor_persona_id:u.personaId,actor_usuario:u.usuario,datos:{version:f.version,nuevas,huella,
    ...(!prev && declaracion?{residuos_declarados:b.residuos.length}:{})}}});
  });
  this.eventos.notificar('MANIFIESTO_ACTUALIZADO',{id});
  return {ok:true};
 }
}
