import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Areas, AuthGuard } from '../auth/auth.guard';
import { IrfmService } from './irfm.service';
@Controller('api/irfm')
@UseGuards(AuthGuard)
@Areas('irfm','ventas','id')
export class IrfmController {
 constructor(private service:IrfmService){}
 @Get('catalogos') catalogos(@Req() req:any){return this.service.catalogos(req.usuario);}
 @Areas('irfm') @Put('catalogo') guardar(@Body() body:any,@Req() req:any){return this.service.guardarCatalogo(body,req.usuario);}
 @Get('muestras') listar(@Query() q:any,@Req() req:any){return this.service.listar(req.usuario,q);}
 @Post('muestras') crear(@Body() body:any,@Req() req:any){return this.service.crear(body,req.usuario);}
 @Get('muestras/:id') detalle(@Param('id',ParseIntPipe) id:number,@Req() req:any){return this.service.detalle(id,req.usuario);}
 @Areas('irfm') @Post('muestras/:id/:accion') actualizar(@Param('id',ParseIntPipe) id:number,@Param('accion') accion:string,@Body() body:any,@Req() req:any){return this.service.actualizar(id,accion,body??{},req.usuario);}
 @Areas('irfm') @Post('muestras/:id/analisis/:eid/:accion') ejecutar(@Param('id',ParseIntPipe) id:number,@Param('eid',ParseIntPipe) eid:number,@Param('accion') accion:string,@Body() body:any,@Req() req:any){return this.service.ejecutar(id,eid,accion,body??{},req.usuario);}
 @Areas('irfm') @Get('reporte') reporte(@Query() q:any,@Req() req:any){return this.service.reporte(req.usuario,q);}
}
