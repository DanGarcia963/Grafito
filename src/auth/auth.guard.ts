import { CanActivate, ExecutionContext, Injectable, ForbiddenException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService, Area } from './auth.service';
export const Areas=(...areas:Area[])=>SetMetadata('areas_ust',areas);
@Injectable()
export class AuthGuard implements CanActivate {
 constructor(private auth:AuthService,private reflector:Reflector){}
 canActivate(ctx:ExecutionContext){
  const req=ctx.switchToHttp().getRequest();
  req.usuario=this.auth.verificar(String(req.headers.authorization||'').replace(/^Bearer /,''));
  const areas=this.reflector.getAllAndOverride<Area[]>('areas_ust',[ctx.getHandler(),ctx.getClass()]);
  if(req.usuario.area==='operador' && !areas?.includes('operador') && !(req.method==='POST' && req.path==='/api/auth/salir'))throw new ForbiddenException('Acceso restringido al operador.');
  // Los usuarios externos solo pueden invocar endpoints que los autoricen de manera explícita.
  // Evita que un endpoint interno protegido pero sin @Areas exponga datos al portal.
  if(req.usuario.area==='cliente' && (!areas || !areas.includes('cliente')))throw new ForbiddenException('Acceso exclusivo para personal interno.');
  // El operador de tanques nunca hereda endpoints internos sin autorización explícita.
  if(req.usuario.area==='operador_tanques' && (!areas || !areas.includes('operador_tanques')))throw new ForbiddenException('El operador de tanques no tiene acceso a este módulo.');
  if(req.usuario.area==='irfm' && !areas?.includes('irfm') && !['/api/auth/salir','/api/auth/sesion'].includes(req.path))throw new ForbiddenException('Acceso exclusivo al módulo IRFM.');
  if(areas&&!areas.includes(req.usuario.area))throw new ForbiddenException('Tu área no tiene acceso a esta operación.');
  return true;
 }
}
