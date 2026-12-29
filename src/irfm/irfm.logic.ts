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
// Se guarda el importe total en la columna existente, sin alterar el modelo de datos.
export const reglaUrgenciaIrfm='IRFM_URGENCIA_V1';
export function usaUrgenciaIrfm(detalle:string|null|undefined){
  try{return JSON.parse(detalle??'{}')?.regla_cobro===reglaUrgenciaIrfm;}catch{return false;}
}
function centavos(v:unknown,nombre:string):bigint{
  const s=String(v??'');
  if(!/^\d{1,12}(\.\d{1,2})?$/.test(s))throw new BadRequestException('Indica '+nombre+' válido.');
  const [entero,decimal='']=s.split('.');
  const n=BigInt(entero)*100n+BigInt(decimal.padEnd(2,'0'));
  if(n<=0n)throw new BadRequestException('Indica '+nombre+' positivo.');
  return n;
}
function importeCentavos(n:bigint){
  if(n>99999999999999n)throw new BadRequestException('El importe total supera el máximo admitido.');
  return String(n/100n)+'.'+String(n%100n).padStart(2,'0');
}
export function precioIrfm(body:any,total:number){
  const v=body.numero_muestras_urgentes;
  const n=typeof v==='number'?v:typeof v==='string'&&/^\d+$/.test(v)?Number(v):NaN;
  if(!Number.isSafeInteger(n)||n<0||n>total)throw new BadRequestException('Indica cuántas muestras requieren urgencia (0 al total). Actualiza la página si no aparece ese campo.');
  if(!['MXN','USD','EUR'].includes(body.moneda))throw new BadRequestException('Indica una moneda válida.');
  const base=centavos(body.importe_ordinario,'un importe ordinario');
  const adicional=n?centavos(body.importe_urgencia,'un importe adicional de urgencia'):0n;
  if(!n&&body.importe_urgencia!=null&&body.importe_urgencia!=='')throw new BadRequestException('No indiques recargo si ninguna muestra es urgente.');
  return {n,ordinario:{cobrable:true,importe:importeCentavos(base),moneda:String(body.moneda)},
    urgente:{cobrable:true,importe:importeCentavos(base+adicional),moneda:String(body.moneda)}};
}
export type ReferenciaAceite = {producto_id:number; nombre?:never}|{producto_id?:never; nombre:string};
export type ProductoAceite = {id_Produc_Mater:number;nombre_Producto:string};
export const normalizarAceite=(nombre:string)=>nombre.normalize('NFD').replace(/\p{M}/gu,'').trim().replace(/\s+/g,' ').toUpperCase();
function referenciaAceite(body:any):ReferenciaAceite{
  // Compatibilidad con formularios abiertos antes de la publicación: el texto
  // antiguo solo se acepta si coincide inequívocamente con el catálogo.
  if(body?.producto_id!=null)return {producto_id:idValido(body.producto_id)};
  return {nombre:texto(body?.tipo_aceite,150,true)!};
}
export function aceitesLote(body:any,total:number):ReferenciaAceite[]{
  if(body.grupos_aceite===undefined)return Array(total).fill(referenciaAceite(body));
  if(!Array.isArray(body.grupos_aceite)||!body.grupos_aceite.length||body.grupos_aceite.length>100)
    throw new BadRequestException('Indica al menos un grupo de tipo de aceite.');
  const tipos:ReferenciaAceite[]=[];
  for(const grupo of body.grupos_aceite){
    const tipo=referenciaAceite(grupo), cantidad=numeroMuestras(grupo?.cantidad);
    if(tipos.length+cantidad>total)throw new BadRequestException('La suma de las cantidades por tipo de aceite debe ser igual al total del lote.');
    for(let i=0;i<cantidad;i++)tipos.push(tipo);
  }
  if(tipos.length!==total)throw new BadRequestException('La suma de las cantidades por tipo de aceite debe ser igual al total del lote.');
  return tipos;
}
export function resolverAceites(referencias:ReferenciaAceite[],productos:ProductoAceite[]):ProductoAceite[]{
  const porId=new Map(productos.map(p=>[p.id_Produc_Mater,p]));
  return referencias.map(ref=>{
    if(ref.producto_id!==undefined){
      const producto=porId.get(ref.producto_id);
      if(producto)return producto;
    }else{
      const encontrados=productos.filter(p=>normalizarAceite(p.nombre_Producto)===normalizarAceite(ref.nombre));
      if(encontrados.length===1)return encontrados[0];
    }
    throw new BadRequestException('Selecciona un tipo de aceite o residuo válido del catálogo de productos y materiales. Actualiza el formulario si es necesario.');
  });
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
