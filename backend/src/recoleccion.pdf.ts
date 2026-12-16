import { deflateSync } from 'node:zlib';
export interface Firma { nombre:string; cargo:string; imagen:string; metodo:string; fecha:string; recibido:string }
export type Datos = Record<string,string>;

// Los trazos se normalizan a una máscara monocroma de 480 x 144.
export function pdfRecoleccion(datos:Datos, version:string, operador?:Firma, generador?:Firma){
 const objetos:string[]=[];
 let pagina='';
 function texto(x:number,y:number,t:string,size=10){
  const seguro=t.replace(/[^\x20-\xff]/g,' ').replace(/[()\\]/g,c=>'\\'+c);
  pagina+='BT /F '+size+' Tf '+x+' '+y+' Td ('+seguro+') Tj ET\n';
 }
 function banda(y:number,t:string){
  pagina+='0.86 0.95 0.94 rg 32 '+y+' 548 25 re f 0.04 0.2 0.26 rg\n';
  texto(42,y+8,t,11);
 }
 texto(32,752,'UST   /   Manifiesto de recolección',18);
 texto(32,732,operador&&generador?'Constancia de recolección · Dos firmas capturadas':'Borrador · Pendiente de confirmación');
 banda(691,'01    DATOS DEL TRASLADO');
 let y=670;
 for(const [k,v] of Object.entries(datos)){
  texto(36,y,k,9);
  const partes=(v||'Pendiente').match(/.{1,68}/gu)||[''];
  for(const parte of partes){texto(188,y,parte,8);y-=9;}
  y-=2;
 }
 const firmas=[generador,operador];
 const imgs:string[]=[];
 firmas.forEach((f,i)=>{
  const top=327-i*140;
  banda(top,i?'03    TRANSPORTISTA  /  Recibo para transporte':'02    GENERADOR  /  Entrego para transporte');
  if(!f){texto(40,top-22,'Firma pendiente');return;}
  texto(40,top-18,f.nombre.slice(0,95),8);
  texto(40,top-33,f.cargo.slice(0,55),9);
  texto(40,top-53,'Captura UTC: '+f.fecha,9);
  texto(40,top-68,'Registro UTC: '+f.recibido,9);
  texto(40,top-83,'Método: '+f.metodo,9);
  const b=deflateSync(Buffer.from(f.imagen,'base64')).toString('latin1');
  imgs.push('<< /Type /XObject /Subtype /Image /Width 480 /Height 144 /BitsPerComponent 1 /ColorSpace /DeviceGray /Decode [1 0] /Filter /FlateDecode /Length '+b.length+' >>\nstream\n'+b+'\nendstream');
  pagina+='q 220 0 0 66 349 '+(top-98)+' cm /I'+imgs.length+' Do Q\n';
 });
 texto(32,52,'Versión de los datos: '+version,8);
 texto(32,34,'Control interno UST · Conservar junto al manifiesto oficial de entrega, transporte y recepción.',9);
 objetos.push('<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
 '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F 4 0 R >> /XObject << '+imgs.map((_,i)=>'/I'+(i+1)+' '+(6+i)+' 0 R').join(' ')+' >> >> >>',
 '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
 '<< /Length '+pagina.length+' >>\nstream\n'+pagina+'endstream',...imgs);
 let pdf='%PDF-1.4\n',xref='0000000000 65535 f \n';
 objetos.forEach((o,i)=>{xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';});
 const pos=pdf.length;
 return Buffer.from(pdf+'xref\n0 '+(objetos.length+1)+'\n'+xref+'trailer\n<< /Size '+(objetos.length+1)+' /Root 1 0 R >>\nstartxref\n'+pos+'\n%%EOF','latin1');
}