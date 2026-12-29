import { ForbiddenException, Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { Usuario } from '../auth/auth.service';
import { TrazabilidadService } from '../trazabilidad/trazabilidad.service';
import { EventsGateway } from '../events.gateway';
import { idValido, prioridadValida, prioridadConsultaValida, texto } from '../irfm/irfm.logic';
import { IrfmService } from '../irfm/irfm.service';

export function laboratorioAutorizado(u:Usuario) {
 return ['calidad','irfm'].includes(u.area) && u.areas?.includes('calidad') && u.areas.includes('irfm');
}
@Injectable()
export class LaboratorioService {
 constructor(private prisma:PrismaService,private tiempos:TrazabilidadService,private eventos:EventsGateway,private irfm:IrfmService){}
 private exigir(u:Usuario){if(!laboratorioAutorizado(u))throw new ForbiddenException('El panel requiere permisos de Calidad e IRFM.');}
 async cola(q:any,u:Usuario){
  this.exigir(u);
  const pagina=q.pagina?idValido(q.pagina):1;
  if(pagina>100000)throw new BadRequestException('Página inválida.');
  const prioridad=q.prioridad?prioridadConsultaValida(q.prioridad):null;
  const origen=q.origen||null;
  if(origen&&!['UST','UST_SOLICITUD','IRFM'].includes(origen))throw new BadRequestException('Origen inválido.');
  const estado=texto(q.estado,24);
  const buscar=texto(q.q,150);
  const clausula=Prisma.sql`WHERE (${origen}::text IS NULL OR origen=${origen}) AND (${prioridad}::text IS NULL OR prioridad=${prioridad})
    AND (${estado}::text IS NULL OR estado=${estado}) AND (${buscar}::text IS NULL OR strpos(lower(concat_ws(' ',folio,cliente,producto,lote,id_laboratorio,anio_lote)),lower(${buscar}))>0)`;
  const [data,totales,resumen]=await this.prisma.$transaction([
   this.prisma.$queryRaw<any[]>`SELECT * FROM public.laboratorio_cola ${clausula} ORDER BY CASE prioridad WHEN 'AA' THEN 0 WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END,registrado_en,origen,id LIMIT 50 OFFSET ${(pagina-1)*50}`,
   this.prisma.$queryRaw<{total:number}[]>`SELECT count(*)::int AS total FROM public.laboratorio_cola ${clausula}`,
   this.prisma.$queryRaw<{origen:string,total:number}[]>`SELECT origen,count(*)::int AS total FROM public.laboratorio_cola GROUP BY origen`
  ]);
  return {success:true,data,total:totales[0].total,pagina,resumen};
 }
 async prioridad(origen:string,id:number,body:any,u:Usuario){
  this.exigir(u);
  if(origen==='IRFM'||origen==='UST_SOLICITUD')return this.irfm.actualizar(id,'prioridad',body,{...u,area:'irfm'});
  if(origen!=='UST')throw new BadRequestException('Origen inválido.');
  const prioridad=prioridadValida(body.prioridad),motivo=texto(body.motivo,1000,true);
  const data=await this.prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT "id_Muestra" FROM public.muestras WHERE "id_Muestra"=${id} FOR UPDATE`;
   const m=await tx.muestras.findFirst({where:{id_Muestra:id,area_Muestra:'CALIDAD'},select:{id_Muestra:true,estado_Muestra:true,prioridad_laboratorio:true,lote_id:true,tanque_id:true}});
   if(!m)throw new NotFoundException('Muestra de Calidad no encontrada.');
   if(!['PENDIENTE','EN_ANALISIS'].includes(m.estado_Muestra))throw new ConflictException('La muestra ya tiene dictamen.');
   if(m.prioridad_laboratorio===prioridad)return m;
   const ctx={entidad:'MUESTRA' as const,entidad_id:id,lote_id:m.lote_id,tanque_id:m.tanque_id};
   const ultimo=await this.tiempos.ultimo(tx,ctx);
   await tx.muestras.update({where:{id_Muestra:id},data:{prioridad_laboratorio:prioridad}});
   await this.tiempos.evento(tx,ctx,ultimo?.ciclo??1,'PRIORIDAD_CAMBIADA',{anterior:m.prioridad_laboratorio,actual:prioridad,motivo,usuario:u.usuario,persona_id:u.personaId});
   return {...m,prioridad_laboratorio:prioridad};
  });
  this.eventos.notificar('MUESTRA_ACTUALIZADA',{id_Muestra:id});
  return {success:true,data};
 }
 async tiemposMuestra(origen:string,id:number,u:Usuario){
  this.exigir(u);
  if(origen==='IRFM'||origen==='UST_SOLICITUD'){
   const r=await this.irfm.detalle(id,{...u,area:'irfm'});
   return {success:true,tramos:r.data.tramos,eventos:r.data.eventos};
  }
  if(origen!=='UST')throw new BadRequestException('Origen inválido.');
  if(!await this.prisma.muestras.count({where:{id_Muestra:id,area_Muestra:'CALIDAD'}}))throw new NotFoundException('Muestra no encontrada.');
  const where={entidad:'MUESTRA',entidad_id:id};
  const [tramos,eventos]=await Promise.all([this.prisma.proceso_tramos.findMany({where,orderBy:{id:'asc'}}),this.prisma.proceso_eventos.findMany({where,orderBy:{id:'asc'},take:500})]);
  return {success:true,tramos,eventos};
 }
}
