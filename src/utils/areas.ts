import { pedir, sesionActual } from './api';
export const AREAS = {
 produccion:{nombre:'Producción',ruta:'/tanques'},
 operador_tanques:{nombre:'Operador de tanques',ruta:'/tanques'},
 calidad:{nombre:'Calidad',ruta:'/calidad'},
 irfm:{nombre:'IRFM',ruta:'/irfm'},
 id:{nombre:'I+D',ruta:'/investigacion'},
 ventas:{nombre:'Ventas',ruta:'/ventas-muestras'},
 crm_admin:{nombre:'CRM administración',ruta:'/ventas-muestras'},
 costos:{nombre:'Costos',ruta:'/costos'},
 seguridad:{nombre:'SHyMA',ruta:'/matriz'},
 logistica:{nombre:'Logística',ruta:'/logistica-entregas'},
 almacen:{nombre:'Almacén',ruta:'/manifiestos'},
 contaduria:{nombre:'Contaduría',ruta:'/matriz'},
 operador:{nombre:'Operador',ruta:'/operador/index.html'},
 cliente:{nombre:'Portal cliente',ruta:'/portal-cliente'}
} as const;
export type Area = keyof typeof AREAS;
export function areasSesion(s:any):Area[]{
 const areas=Array.isArray(s?.areas)?s.areas:[s?.area];
 return (Object.keys(AREAS) as Area[]).filter(a=>areas.includes(a)&&a!=='cliente');
}
export function tieneLaboratorio(s:any){const a=areasSesion(s);return a.includes('calidad')&&a.includes('irfm')&&['calidad','irfm'].includes(s?.area);}
export async function abrirArea(area:Area,ruta?:string){
 const actual=sesionActual();
 if(!actual?.token||!areasSesion(actual).includes(area))throw new Error('Área no autorizada.');
 if(actual.area!==area){
  const nueva=await pedir('/api/auth/cambiar-area',{area});
  localStorage.setItem('sesion',JSON.stringify(nueva));
 }
 if(area==='operador')localStorage.setItem('operadorApi',(await import('./api')).API_URL);
 window.location.assign(ruta??AREAS[area].ruta);
}
