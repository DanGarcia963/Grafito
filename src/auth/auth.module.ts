import { PrismaService } from '../prisma.service';
import { Global, Module, Controller, Post, Body, Req, UseGuards, Get, ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { Areas, AuthGuard } from './auth.guard';
@Controller('api/auth')
class AuthController {
 constructor(private auth:AuthService, private db:PrismaService){}
 @Post('login') async login(@Body() body:any,@Req() req:any){
  if(body?.area==='cliente') throw new ForbiddenException('Utiliza el acceso exclusivo para clientes.');
  if(body?.area==='operador'){
   return this.auth.loginOperador(body,req.ip||'local',async id=>{
    const [p]=await this.db.$queryRaw<{ok:boolean}[]>`select true as ok from personas where "id_Persona"=${id} and estatus='ACTIVO' and upper(tipo_persona) in ('OPERADOR','CHOFER','CONDUCTOR','TRANSPORTISTA','OPERADOR_TRANSPORTE')`;
    return p?.ok===true;
   });
  }
  return this.auth.login(body,req.ip||'local');
 }
 @Post('cliente/login') loginCliente(@Body() body:any,@Req() req:any){
  return this.auth.login({...body,area:'cliente'},req.ip||'local');
 }
 @UseGuards(AuthGuard) @Areas('operador','operador_tanques','calidad','irfm','id','ventas','crm_admin','produccion','seguridad','costos','logistica','almacen','contaduria')
 @Post('cambiar-area') cambiarArea(@Body() body:any,@Req() req:any){
  return this.auth.cambiarArea(String(req.headers.authorization).replace(/^Bearer /,''),body?.area,async id=>{
   const [p]=await this.db.$queryRaw<{ok:boolean}[]>`select true as ok from personas where "id_Persona"=${id} and estatus='ACTIVO' and upper(tipo_persona) in ('OPERADOR','CHOFER','CONDUCTOR','TRANSPORTISTA','OPERADOR_TRANSPORTE')`;
   return p?.ok===true;
  });
 }
 @UseGuards(AuthGuard) @Get('sesion') sesion(@Req() req:any){return req.usuario;}
 @UseGuards(AuthGuard) @Post('salir') salir(@Req() req:any){return this.auth.salir(String(req.headers.authorization).replace(/^Bearer /,''));}
}
@Global()
@Module({providers:[AuthService,AuthGuard],exports:[AuthService,AuthGuard],controllers:[AuthController]})
export class AuthModule {}

