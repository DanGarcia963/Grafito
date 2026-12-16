import { PrismaService } from '../prisma.service';
import { Global, Module, Controller, Post, Body, Req, UseGuards, Get, ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
@Controller('api/auth')
class AuthController {
 constructor(private auth:AuthService, private db:PrismaService){}
 @Post('login') async login(@Body() body:any,@Req() req:any){
  if(body?.area==='cliente') throw new ForbiddenException('Utiliza el acceso exclusivo para clientes.');
  if(body?.area==='operador'){
   const [cuenta]=await this.db.$queryRaw<{personaId:number;salt:string;hash:string}[]>`select persona_id as "personaId",salt,hash from operador_accesos join personas on "id_Persona"=persona_id where estatus='ACTIVO' and hash is not null and 'op-'||persona_id::text=${String(body.usuario).trim()}`;
   return this.auth.login(body,req.ip||'local',cuenta);
  }
  return this.auth.login(body,req.ip||'local');
 }
 @Post('cliente/login') loginCliente(@Body() body:any,@Req() req:any){
  return this.auth.login({...body,area:'cliente'},req.ip||'local');
 }
 @UseGuards(AuthGuard) @Get('sesion') sesion(@Req() req:any){return req.usuario;}
 @UseGuards(AuthGuard) @Post('salir') salir(@Req() req:any){return this.auth.salir(String(req.headers.authorization).replace(/^Bearer /,''));}
}
@Global()
@Module({providers:[AuthService,AuthGuard],exports:[AuthService,AuthGuard],controllers:[AuthController]})
export class AuthModule {}
