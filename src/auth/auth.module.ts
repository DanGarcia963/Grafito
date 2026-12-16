import { PrismaService } from '../prisma.service';
import { randomBytes, scryptSync, createHash } from 'node:crypto';
import { Global, Module, Controller, Post, Body, Req, UseGuards, Get, ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
@Controller('api/auth')
class AuthController {
 constructor(private auth:AuthService, private db:PrismaService){}
 @Post('operador/activar') async activar(@Body() b:any){
  if(!/^[a-f0-9]{40}$/.test(String(b?.codigo)) || typeof b.password!=='string'||b.password.length<12||b.password.length>128)throw new ForbiddenException('Revisa el código y usa entre 12 y 128 caracteres.');
  const token=createHash('sha256').update(String(b.codigo)).digest('hex');
  return this.db.$transaction(async tx=>{
   const [row]=await tx.$queryRaw<{persona_id:number}[]>`select persona_id from operador_accesos where invitacion=${token} and vence>now() and hash is null for update`;
   if(!row)throw new ForbiddenException('Invitación vencida o utilizada.');
   const salt=randomBytes(16).toString('hex'), hash=scryptSync(b.password,salt,64).toString('hex');
   await tx.$executeRaw`update operador_accesos set salt=${salt},hash=${hash},invitacion=null,vence=null where persona_id=${row.persona_id}`;
   return {usuario:'op-'+row.persona_id};
  });
 }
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
