// Motor de vista sin conexión. Mismas coordenadas y fondo que recoleccion.pdf.ts.
(function(){

                                                                                                            
                                   
const camposUST                      ={"registro_ambiental":"Registro ambiental","domicilio_generador":"Domicilio del generador","municipio":"Municipio o delegación","telefono_generador":"Teléfono del generador","estado":"Estado del generador","cretib":"Características CRETIB del residuo 1","capacidad_1":"Capacidad 1 (con unidad)","tipo_1":"Tipo de envase 1","cantidad_1":"Cantidad declarada 1","unidad_1":"Unidad 1","residuo_2":"Residuo 2 y CRETIB","capacidad_2":"Capacidad 2 (con unidad)","tipo_2":"Tipo de envase 2","cantidad_2":"Cantidad declarada 2","unidad_2":"Unidad 2","residuo_3":"Residuo 3 y CRETIB","capacidad_3":"Capacidad 3 (con unidad)","tipo_3":"Tipo de envase 3","cantidad_3":"Cantidad declarada 3","unidad_3":"Unidad 3","instrucciones":"Instrucciones especiales","domicilio_transportista":"Domicilio del transportista","telefono_transportista":"Teléfono del transportista","fecha_embarque":"Fecha de embarque","ruta":"Ruta","vehiculo":"Tipo de vehículo","direccion_destinatario":"Dirección del destinatario"};
const coords                        ={"registro_ambiental":[55,123.5,422,137],"manifiesto":[432,123.5,519,137],"pagina":[529,123.5,579,137],"generador":[257.5,140.2,578.1,153.5],"domicilio_generador":[102.6,157.2,578.1,169.8],"municipio":[165.4,174.2,292,186.8],"telefono_generador":[325.5,174.2,421,186.8],"estado":[469.5,174.2,578.1,186.8],"residuo_1":[53,220.1,311,234.3],"capacidad_1":[317,220.1,373,234.3],"tipo_1":[379,220.1,424,234.3],"cantidad_1":[430,220.1,499,234.3],"unidad_1":[505,220.1,581,234.3],"residuo_2":[53,237.6,311,251.8],"capacidad_2":[317,237.6,373,251.8],"tipo_2":[379,237.6,424,251.8],"cantidad_2":[430,237.6,499,251.8],"unidad_2":[505,237.6,581,251.8],"residuo_3":[53,255.1,311,269.3],"capacidad_3":[317,255.1,373,269.3],"tipo_3":[379,255.1,424,269.3],"cantidad_3":[430,255.1,499,269.3],"unidad_3":[505,255.1,581,269.3],"instrucciones":[56,285.2,578.1,299.2],"responsable_generador":[61,361.5,371.1,375.3],"firma_generador":[393,335.5,573.1,375.3],"transportista":[243.6,389.7,578.1,403.5],"domicilio_transportista":[102.6,407.7,442.1,421.5],"telefono_transportista":[475.5,407.7,578.1,421.5],"registro_sct":[157.4,425.7,292,438.9],"autorizacion_transportista":[450.5,425.7,578.1,438.9],"nombre_transportista":[95.4,458.7,376.1,471.6],"firma_transportista":[393,458.5,573.1,496.8],"cargo_transportista":[89.4,476.2,376.1,489.5],"fecha_embarque":[151.4,493.7,376.1,506.6],"ruta":[56,524.2,578.1,538.2],"vehiculo":[151.4,542.5,344,556.7],"placas":[428.5,542.5,578.1,556.7],"destinatario":[178.6,562.2,344,576.5],"autorizacion_destinatario":[467.5,562.2,578.1,576.5],"direccion_destinatario":[105.6,581.2,578.1,595.5],"residuos_recibidos":[290.5,600.2,578.1,614.2],"observaciones":[129.6,619.2,578.1,632.8],"nombre_destinatario":[95.4,638.2,376.1,651.2],"firma_destinatario":[393,638,573.1,676.3],"cargo_destinatario":[89.4,655.7,376.1,668.7],"fecha_recepcion":[151.4,673.2,376.1,686.2]};
function fecha(v        ){return v?v.slice(0,10).split('-').reverse().join('/'):'';}
function pdfRecoleccion(baseUST       ,d      ,version       ,op       ,gen       ,dest       ,sello        ){
 const campos      =Object.fromEntries(Object.entries(camposUST).map(([k,label])=>[k,d[label]||'']));
 Object.assign(campos,{
  manifiesto:d.Folio,pagina:'1/1',generador:d.Generador,residuo_1:[d.Residuo,campos.cretib].filter(Boolean).join(' · '),
  cantidad_1:campos.cantidad_1||(d.Residuo&&!campos.residuo_2?d['Peso previsto (kg)']:''),
  unidad_1:campos.unidad_1||(d.Residuo&&!campos.residuo_2&&d['Peso previsto (kg)']?'kg':''),
  responsable_generador:gen?.nombre,transportista:d.Transportista,registro_sct:d['Registro SCT'],
  autorizacion_transportista:d['SEMARNAT transporte'],nombre_transportista:op?.nombre||d.Operador,
  cargo_transportista:op?.cargo||'Operador',fecha_embarque:fecha(campos.fecha_embarque),
  placas:d.Placas,destinatario:d.Destino,autorizacion_destinatario:d['SEMARNAT destino'],
  residuos_recibidos:d['Peso recibido (kg)']?d['Peso recibido (kg)']+' kg':'',
  observaciones:d.Observaciones,nombre_destinatario:dest?.nombre,cargo_destinatario:dest?.cargo,
  fecha_recepcion:d['Fecha de recepción']||''
 });
 let stream='q 0.035 0.11 0.20 rg\n';
 function escribir(t       ,x       ,y       ,w       ,h       ){
  const s=t.replace(/[\r\n\t]/g,' ').replace(/[^\x20-\xff]/g,'?');
  const ancho=Array.from(s).reduce((a,c)=>a+('ilI. ,:;!'.includes(c)?0.29:'MW@%'.includes(c)?1:'ABCDEFGHIJKLMNOPQRSTUVWXYZÁÉÍÓÚÑ'.includes(c)?0.76:0.58),0);
  const size=Math.min(8.4,(w-3)/Math.max(1,ancho));
  const escaped=s.replace(/[()\\]/g,c=>'\\'+c);
  stream+='q '+x+' '+(792-y-h)+' '+w+' '+h+' re W n BT /UST '+size.toFixed(3)+' Tf '+(x+1.5)+' '+(792-y-h/2-size*0.32)+' Td ('+escaped+') Tj ET Q\n';
 }
 for(const [k,v] of Object.entries(campos)){
  if(!coords[k]||!v)continue;
  const [x,y,r,b]=coords[k];escribir(v,x,y,r-x,b-y);
 }
 function marca(k       ,imagen        ,parte=0){
  if(!imagen)return;
  const [l,t,r,b]=coords[k],w=(r-l)/(parte?2:1),h=Math.min(w*.3,b-t-2),x=l+(w-h/.3)/2+(parte===2?w:0);
  stream+='q '+(h/.3)+' 0 0 '+h+' '+x+' '+(792-b+1)+' cm BI /W 480 /H 144 /IM true /BPC 1 /D [1 0] /F /AHx ID\n'+Array.from(atob(imagen),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('')+'>\nEI Q\n';
 }
 marca('firma_generador',gen?.imagen);marca('firma_transportista',op?.imagen);
 marca('firma_destinatario',dest?.imagen,sello?1:0);marca('firma_destinatario',sello,2);
 if(!dest)escribir(op&&gen?'RECOLECCIÓN · PENDIENTE DE RECEPCIÓN FINAL':'BORRADOR · PENDIENTE DE FIRMAS',435,30,145,12);
 stream+='Q\n';
 // Revisión incremental sobre el fondo vectorial específico de esta plantilla.
 let pdf=baseUST;
 const prev=Number(pdf.slice(pdf.lastIndexOf('startxref')+9).trim().split(/\s/)[0]);
 const offsets         =[];
 function obj(n       ,v       ){offsets.push(n+' 1\n'+String(pdf.length).padStart(10,'0')+' 00000 n \n');pdf+=n+' 0 obj\n'+v+'\nendobj\n';}
 obj(3,'<< /Font 4 0 R /XObject << /Im11 39 0 R /Im271 40 0 R /Im4 41 0 R >> >>');
 obj(4,'<< /F1 5 0 R /F2 9 0 R /F3 13 0 R /F4 17 0 R /F5 21 0 R /F6 25 0 R /F7 29 0 R /F8 31 0 R /F9 35 0 R /UST << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >>');
 obj(43,'<< /Type /Page /Parent 2 0 R /Resources 3 0 R /MediaBox [0 0 612 792] /StructParents 0 /Contents [44 0 R 317 0 R] >>');
 obj(317,'<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
 const pos=pdf.length;
 return new Blob([Uint8Array.from(pdf+'xref\n'+offsets.join('')+'trailer\n<< /Root 1 0 R /Size 318 /Prev '+prev+' /Info 313 0 R >>\nstartxref\n'+pos+'\n%%EOF\n' ,c=>c.charCodeAt(0))],{type:'application/pdf'});
}

let fondo;
window.vistaUST=async(v,q)=>{
 if(!fondo){
  const r=await fetch('./ust.pdf');if(!r.ok)throw Error('Sincroniza el formato UST con internet.');
  const a=new Uint8Array(await r.arrayBuffer());let str='';
  for(let i=0;i<a.length;i+=16384)str+=String.fromCharCode(...a.subarray(i,i+16384));
  if(!str.startsWith('%PDF-')||a.length!==470205)throw Error('Fondo de manifiesto no disponible.');
  fondo=str;
 }
 return pdfRecoleccion(fondo,v.datos,v.version,q.operador||v.operador,q.generador||v.generador)
}
})();
