import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards, UploadedFile, UseInterceptors, Res, StreamableFile, Header } from '@nestjs/common';
import { Areas, AuthGuard } from '../auth/auth.guard';
import { IrfmService } from './irfm.service';
@Controller('api/irfm')
@UseGuards(AuthGuard)
@Areas('irfm','ventas','id')
export class IrfmController {
 constructor(private service:IrfmService){}
 @Get('catalogos') catalogos(@Req() req:any){return this.service.catalogos(req.usuario);}
 @Areas('irfm') @Put('catalogo') guardar(@Body() body:any,@Req() req:any){return this.service.guardarCatalogo(body,req.usuario);}
 @Get('muestras') @Header('Cache-Control','private, no-store') listar(@Query() q:any,@Req() req:any){return this.service.listar(req.usuario,q);}
 @Post('muestras') crear(@Body() body:any,@Req() req:any){return this.service.crear(body,req.usuario);}
 @Get('muestras/:id') @Header('Cache-Control','private, no-store') detalle(@Param('id',ParseIntPipe) id:number,@Req() req:any){return this.service.detalle(id,req.usuario);}
 @Get('muestras/:id/reportes') @Header('Cache-Control','private, no-store')
 reportes(@Param('id',ParseIntPipe) id:number,@Req() req:any){return this.service.reportesPdf(id,req.usuario);}
 @Areas('irfm') @Post('muestras/:id/reportes')
 @UseInterceptors(FileInterceptor('documento',{limits:{fileSize:10*1024*1024,files:1}}))
 subir(@Param('id',ParseIntPipe) id:number,@UploadedFile() archivo:Express.Multer.File|undefined,@Body() body:any,@Req() req:any){return this.service.subirReportePdf(id,archivo,req.usuario,body??{});}
 @Get('muestras/:id/reportes/:documentoId') @Header('Cache-Control','private, no-store') @Header('X-Content-Type-Options','nosniff')
 async descargar(@Param('id',ParseIntPipe) id:number,@Param('documentoId',ParseIntPipe) documentoId:number,@Req() req:any,@Res({passthrough:true}) res:Response){
  const doc=await this.service.descargarReportePdf(id,documentoId,req.usuario);
  res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(doc.nombre));
  return new StreamableFile(doc.buffer,{type:'application/pdf',length:doc.buffer.length});
 }
 @Areas('irfm') @Post('muestras/:id/:accion') actualizar(@Param('id',ParseIntPipe) id:number,@Param('accion') accion:string,@Body() body:any,@Req() req:any){return this.service.actualizar(id,accion,body??{},req.usuario);}
 @Areas('irfm') @Post('muestras/:id/analisis/:eid/:accion') ejecutar(@Param('id',ParseIntPipe) id:number,@Param('eid',ParseIntPipe) eid:number,@Param('accion') accion:string,@Body() body:any,@Req() req:any){return this.service.ejecutar(id,eid,accion,body??{},req.usuario);}
 @Areas('irfm') @Get('reporte') reporte(@Query() q:any,@Req() req:any){return this.service.reporte(req.usuario,q);}
}

