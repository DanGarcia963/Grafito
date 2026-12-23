import { BadRequestException } from '@nestjs/common';
export const estadosFinales = ['LIBERADA','CANCELADA'];
export function prefijo(nombre: string) {
  return nombre.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,3).padEnd(3,'X');
}
export function prioridadValida(v: unknown) {
  if (v !== 'A' && v !== 'B' && v !== 'C') throw new BadRequestException('Prioridad A, B o C requerida.');
  return v;
}
export function folio(consecutivo:number, cliente:string, solicitante:string, prioridad:string) {
  return `${String(consecutivo).padStart(3,'0')}-${cliente}-${solicitante}-${prioridad}`;
}
export function cobro(body:any) {
  if (typeof body.cobrable !== 'boolean') throw new BadRequestException('Indica si se cobra la muestra.');
  if (!body.cobrable) return {cobrable:false,importe:null,moneda:null};
  const importe=String(body.importe??'');
  if(!/^\d{1,12}(\.\d{1,2})?$/.test(importe)||Number(importe)<=0||!['MXN','USD','EUR'].includes(body.moneda)) throw new BadRequestException('Indica un importe positivo y una moneda válida.');
  return {cobrable:true,importe,moneda:String(body.moneda)};
}
export function texto(v:unknown,max:number,required=false):string|null {
  if(v==null||v===''){if(required)throw new BadRequestException('Falta un dato requerido.');return null;}
  if(typeof v!=='string'||v.trim().length>max||(!v.trim()&&required))throw new BadRequestException('Texto inválido o demasiado largo.');
  return v.trim()||null;
}
export function idValido(v:unknown):number {
  const n=typeof v==='number'?v:typeof v==='string'&&/^\d+$/.test(v)?Number(v):NaN;
  if(!Number.isSafeInteger(n)||n<=0||n>2147483647)throw new BadRequestException('ID inválido.');
  return n;
}


export function cantidadMuestra(body:any,obligatoria=false):{cantidad_muestra:string|null;unidad_muestra:string|null} {
  const valor=body?.cantidad_muestra;
  const unidad=body?.unidad_muestra;
  const sinCantidad=valor==null||valor==='';
  const sinUnidad=unidad==null||unidad==='';
  if(!obligatoria&&sinCantidad&&sinUnidad)return {cantidad_muestra:null,unidad_muestra:null};
  const cantidad=typeof valor==='number'||typeof valor==='string'?String(valor).trim():'';
  if(!/^\d{1,9}(\.\d{1,3})?$/.test(cantidad)||Number(cantidad)<=0||!['mL','L','g','kg'].includes(unidad))
   throw new BadRequestException('Indica una cantidad positiva (hasta 3 decimales) y una unidad: mL, L, g o kg.');
  return {cantidad_muestra:cantidad,unidad_muestra:unidad as string};
}
