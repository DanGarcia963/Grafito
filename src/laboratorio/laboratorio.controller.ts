import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Areas, AuthGuard } from '../auth/auth.guard';
import { LaboratorioService } from './laboratorio.service';
@Controller('api/laboratorio')
@UseGuards(AuthGuard)
@Areas('calidad','irfm')
export class LaboratorioController {
 constructor(private service:LaboratorioService){}
 @Get('cola') cola(@Query() q:any,@Req() req:any){return this.service.cola(q,req.usuario);}
 @Post(':origen/:id/prioridad') prioridad(@Param('origen') origen:string,@Param('id',ParseIntPipe) id:number,@Body() b:any,@Req() req:any){return this.service.prioridad(origen,id,b,req.usuario);}
 @Get(':origen/:id/tiempos') tiempos(@Param('origen') origen:string,@Param('id',ParseIntPipe) id:number,@Req() req:any){return this.service.tiemposMuestra(origen,id,req.usuario);}
}
