import { BadRequestException } from '@nestjs/common';
export const estadosFinales = ['LIBERADA','CANCELADA'];
export function prefijo(nombre: string) {
  return nombre.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,3).padEnd(3,'X');
}
export function prioridadValida(v: unknown) {
  if (v !== 'A' && v !== 'B' && v !== 'C') throw new BadRequestException('Prioridad A, B o C requerida.');
  return v;
}
// AA es automática; sólo se permite seleccionarla como filtro de consulta.
export function prioridadConsultaValida(v:unknown) {
  return v==='AA'?'AA':prioridadValida(v);
}
export function numeroCobrables(body:any,total:number):number {
  const v=body.numero_muestras_cobrables;
  // Compatibilidad con clientes anteriores: su casilla significaba todo el lote.
  if(v===undefined)return body.cobrable?total:0;
  const n=typeof v==='number'?v:typeof v==='string'&&/^\d+$/.test(v)?Number(v):NaN;
  if(!Number.isSafeInteger(n)||n<0||n>total||(body.cobrable?n===0:n!==0))
    throw new BadRequestException('La cantidad cobrable debe ser un entero válido, no mayor que el total de muestras, y coincidir con la opción de cobro.');
  return n;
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

export type MarcaLaboratorio = 'UST'|'IRFM';
export function marcaValida(v:unknown):MarcaLaboratorio {
  if(v!=='UST'&&v!=='IRFM')throw new BadRequestException('Selecciona UST o IRFM.');
  return v;
}
export function numeroMuestras(v:unknown):number {
  const n=idValido(v);
  if(n>100)throw new BadRequestException('Registra entre 1 y 100 muestras por lote.');
  return n;
}
// Fecha civil de México: el reinicio no ocurre a las 00:00 UTC.
export function fechaLote(fecha:Date){
  const partes=new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(fecha);
  const valor=(tipo:string)=>partes.find(x=>x.type===tipo)!.value;
  return {anio:Number(valor('year')),fecha:valor('day')+valor('month')+valor('year').slice(-2)};
}
export const dosDigitos=(n:number)=>String(n).padStart(2,'0');
export function folioLote(marca:MarcaLaboratorio,fecha:string,sigla:string,cliente:number,ust:number|null){
  return marca==='UST'?'UST'+dosDigitos(ust!)+'/'+sigla+dosDigitos(cliente):fecha+'-'+sigla+dosDigitos(cliente);
}
// Sigla preferida = primeras 2/3 letras. Si ya está asignada, otra combinación
// de letras queda reservada permanentemente a ese cliente y marca.
export function siglasCandidatas(nombre:string,marca:MarcaLaboratorio):string[]{
  const longitud=marca==='UST'?2:3, preferida=prefijo(nombre).slice(0,longitud);
  const letras='ABCDEFGHIJKLMNOPQRSTUVWXYZ', opciones=[preferida];
  if(longitud===2){for(const a of letras)for(const b of letras)opciones.push(a+b);}
  else{for(const a of letras)for(const b of letras)for(const c of letras)opciones.push(a+b+c);}
  return [...new Set(opciones)];
}
