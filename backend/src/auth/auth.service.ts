import { Injectable, UnauthorizedException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
export type Area = 'operador' | 'produccion' | 'operador_tanques' | 'calidad' | 'irfm' | 'id' | 'ventas' | 'crm_admin' | 'seguridad' | 'costos' | 'logistica' | 'almacen' | 'contaduria' | 'cliente';
export const AREAS: readonly Area[] = ['operador','calidad','irfm','id','ventas','crm_admin','produccion','operador_tanques','seguridad','costos','logistica','almacen','contaduria','cliente'];
export type Usuario = { usuario: string; area: Area; personaId: number; expira: number; areas?: Area[] };

@Injectable()
export class AuthService {
 private readonly sesiones = new Map<string, Usuario>();
 private readonly intentos = new Map<string, { n: number; hasta: number }>();
 login(body:any, origen:string){
  if(body?.area==='operador')throw new UnauthorizedException('Se requiere validar al operador.');
  return this.crearSesion(this.autenticar(body,origen),origen);
 }
 async loginOperador(body:any,origen:string,activo:(id:number)=>Promise<boolean>){
  const sesion=this.autenticar({...body,area:'operador'},origen);
  if(!await activo(sesion.personaId))throw new UnauthorizedException('Operador no disponible o inactivo.');
  return this.crearSesion(sesion,origen);
 }
 private autenticar(body:any,origen:string):Usuario {
  let cuentas: any[];
  // Aislar cuentas externas: nunca leerlas desde UST_USUARIOS_JSON.
  const variable = body?.area === 'cliente' ? 'UST_CLIENTES_JSON' : 'UST_USUARIOS_JSON';
  try { cuentas = JSON.parse(process.env[variable] || '[]'); if (!Array.isArray(cuentas) || !cuentas.length) throw new Error(); }
  catch { throw new ServiceUnavailableException('Configura las cuentas del servidor antes de iniciar sesión.'); }
  const ahora=Date.now();
  for (const [k,v] of this.sesiones) if(v.expira<=ahora)this.sesiones.delete(k);
  for (const [k,v] of this.intentos) if(v.hasta<=ahora)this.intentos.delete(k);
  const clave=String(origen);
  const intento=this.intentos.get(clave) || {n:0,hasta:ahora+60000};
  if(intento.n>=10)throw new UnauthorizedException('Demasiados intentos. Espera un minuto.');
  intento.n++;this.intentos.set(clave,intento);
  const cuenta=cuentas.find(c=>c.usuario===String(body?.usuario??'').trim() && Array.isArray(c.areas) && c.areas.includes(body?.area) &&
    (body?.area !== 'cliente' || (c.areas.length === 1 && c.areas[0] === 'cliente')));
  if(!cuenta || typeof body?.password!=='string' || body.password.length>256 || !['operador','calidad','irfm','id','ventas','crm_admin','produccion','operador_tanques','seguridad','costos','logistica','almacen','contaduria','cliente'].includes(body?.area))throw new UnauthorizedException('Usuario, área o contraseña incorrectos.');
  const esperado=Buffer.from(String(cuenta.hash),'hex');
  const actual=scryptSync(body.password,String(cuenta.salt),64);
  if(esperado.length!==actual.length || !timingSafeEqual(actual,esperado))throw new UnauthorizedException('Usuario, área o contraseña incorrectos.');
  if(!Number.isSafeInteger(cuenta.personaId)||cuenta.personaId<=0)throw new ServiceUnavailableException('La cuenta no tiene una persona asignada.');
  // El área de cliente se asocia exclusivamente con su personaId de CLIENTE.
  // Nunca aceptar el cliente desde el navegador como límite de autorización.
  const sesion:Usuario={usuario:cuenta.usuario,area:body.area,personaId:cuenta.personaId,expira:ahora+8*60*60*1000,areas:AREAS.filter(a=>cuenta.areas.includes(a)&&(body.area==='cliente'?a==='cliente':a!=='cliente'))};
  return sesion;
 }
 private crearSesion(sesion:Usuario,clave:string){
  const token=randomBytes(32).toString('hex');this.sesiones.set(token,sesion);this.intentos.delete(clave);
  return {success:true,token,...sesion};
 }
 verificar(token: unknown): Usuario {
  const sesion=typeof token==='string'?this.sesiones.get(token):undefined;
  if(!sesion || sesion.expira<=Date.now())throw new UnauthorizedException('Inicia sesión nuevamente.');
  return sesion;
 }
 async cambiarArea(token:string, destino:unknown, operadorActivo:(id:number)=>Promise<boolean>){
  const actual=this.verificar(token);
  const area=AREAS.find(a=>a===destino);
  if(!area||area==='cliente'||actual.area==='cliente'||!actual.areas?.includes(area))
   throw new ForbiddenException('Área no autorizada para esta cuenta.');
  if(area==='operador'&&!await operadorActivo(actual.personaId))
   throw new ForbiddenException('Operador no disponible o inactivo.');
  // Comprobar de nuevo tras la consulta asíncrona y rotar el token sin ampliar su vigencia.
  this.verificar(token);
  const nuevo=randomBytes(32).toString('hex');
  const sesion={...actual,area};
  this.sesiones.set(nuevo,sesion);
  this.sesiones.delete(token);
  return {success:true,token:nuevo,...sesion};
 }
 salir(token:string){this.sesiones.delete(token);return {success:true};}
}

