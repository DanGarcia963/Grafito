import ExcelJS from 'exceljs';

type Registro = {
  id: number; estado: string; nombre_residuo: string | null; no_Manifiesto: string | null;
  fecha_recepcion_almacen: string | null; fecha_Expedicion: string | null;
  peso_llegada: string | number | null; formato_ust?: Record<string,unknown> | null;
  es_gkn?: boolean; razon_social_generadora?: string | null; cliente?: { nombre?: string | null } | null;
};
type Linea = {
  nombre: string; folio: string; fecha: string; declarada: number|string;
  cantidad: number|string|null; unidad: string; recibida: number|null;
  grafito: boolean; transferencia: boolean; grupo: string; relacionados: string;
};
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim().replace(/\s+/g,' ');
const agrupar = (s:string) => s.toUpperCase().trim().replace(/\s+/g,' ');
const redondear = (n:number) => Math.round(n * 10000) / 10000;
const cadena = (v:unknown) => typeof v==='string'||typeof v==='number'?String(v).trim():'';
const objeto = (v:unknown):Record<string,unknown> => v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const factores = new Map([['KG',1],['KGS',1],['KILOGRAMO',1],['KILOGRAMOS',1],['KILO',1],['KILOS',1],
  ['G',0.001],['GRAMOS',0.001],['GRAMO',0.001],['T',1000],['TON',1000],['TONELADA',1000],['TONELADAS',1000]]);
function declaracion(cantidad:string, unidad:string) {
  const factor = factores.get(normalizar(unidad).replace(/\./g,''));
  if (!cantidad) return 'Sin declaración';
  if (!factor || Number(cantidad)<0 || !Number.isFinite(Number(cantidad))) return cantidad+' '+(unidad || 'sin unidad');
  return redondear(Number(cantidad)*factor);
}
const fechaMx = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'});
function esFechaDia(v:unknown):v is string {
  return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'));
}
export function movimientos(registros: Registro[]) {
  const filas: Linea[]=[];
  const pendientes: {folio:string; peso:number; fecha:string; transferencia:boolean}[]=[];
  for (const m of registros) {
    if (m.peso_llegada==null || m.estado==='PESAJE') continue;
    const f=m.formato_ust??{};
    const ref=objeto(f.referencia_historica);
    const transferencia=ref.tipo==='TRANSFERENCIA_INTERNA_UST';
    const gkn=m.es_gkn===true||ref.tipo==='CENTRO_ACOPIO_GENERADOR'||transferencia||
      /\bGKN\b/.test(normalizar(cadena(m.razon_social_generadora)))||
      /\bGKN\b/.test(normalizar(cadena(m.cliente?.nombre)));
    const fecha=m.fecha_recepcion_almacen ? fechaMx.format(new Date(m.fecha_recepcion_almacen)) : '';
    const folio=m.no_Manifiesto || 'Sin folio · '+m.id;
    const peso=Number(m.peso_llegada);
    if (!Number.isFinite(peso)||peso<0) continue;
    const indices=[1,2,3].filter(i=>i===1 || cadena(f['residuo_'+i]));
    const pesos=indices.map(i=>cadena(f['pesaje_kg_'+i])===''?NaN:Number(f['pesaje_kg_'+i]));
    const desglosado=pesos.every(n=>Number.isFinite(n)&&n>=0)&&redondear(pesos.reduce((a,b)=>a+b,0))===redondear(peso);
    if(indices.length>1&&!desglosado) pendientes.push({folio,peso,fecha,transferencia});
    const relacionados=Array.isArray(ref.folios_relacionados)?ref.folios_relacionados.map(cadena).filter(Boolean).join(' / '):'';
    indices.forEach((i,j)=>{
      const original=cadena(i===1 ? m.nombre_residuo : f['residuo_'+i]).split(' · ')[0].trim() || 'Sin identificar';
      const clave=normalizar(original);
      const grafito=/^ORSA[\s-]*VFG[\s–—-]*R\b/.test(clave) ||
        (gkn&&/^ACEITE GRAFITADO (USADO|SUCIO)$/.test(clave));
      const nombre=grafito?'ORSA VFG - R':original;
      const cantidadTexto=cadena(f['cantidad_'+i]);
      const unidad=cadena(f['unidad_'+i]);
      const cantidad=cantidadTexto===''?null:Number.isFinite(Number(cantidadTexto))?Number(cantidadTexto):cantidadTexto;
      const declarada=declaracion(cantidadTexto,unidad);
      const base={nombre,folio,fecha,grafito,transferencia,grupo:agrupar(nombre),relacionados,cantidad,unidad,declarada,
        recibida:indices.length===1?peso:desglosado?pesos[j]:null};
      // Una recepción histórica por línea, únicamente si el desglose documentado coincide con el peso vigente.
      const recepciones=Array.isArray(ref.recepciones)?ref.recepciones.map(objeto):[];
      const detalle=recepciones.map(r=>({fecha:r[transferencia?'fecha_destino':'fecha_recepcion'],
        peso:r[transferencia?'peso_transferencia':'peso_kg'],
        vinculado:cadena(r[transferencia?'folio':'folio_transferencia'])}));
      if(indices.length===1&&typeof declarada!=='number'&&detalle.length>1&&detalle.every(d=>esFechaDia(d.fecha)&&typeof d.peso==='number'&&Number.isFinite(d.peso)&&d.peso>=0)
        &&redondear(detalle.reduce((a,d)=>a+Number(d.peso),0))===redondear(peso)){
        detalle.forEach(d=>filas.push({...base,fecha:d.fecha as string,recibida:Number(d.peso),relacionados:d.vinculado||relacionados}));
      }else filas.push(base);
    });
  }
  return {filas:filas.sort((a,b)=>a.grupo.localeCompare(b.grupo,'es')||a.fecha.localeCompare(b.fecha)||a.folio.localeCompare(b.folio)),pendientes};
}

const navy='16334B', white='FFFFFF', teal='006D68', blue='275D89', pale='E2F2EF';
const kg='#,##0.00##;[Red](#,##0.00##);0.00';
const suma=(lista:Linea[],campo:'declarada'|'recibida')=>redondear(lista.reduce((a,x)=>a+(typeof x[campo]==='number'?x[campo]:0),0));
const diferencia=(lista:Linea[])=>redondear(lista.reduce((a,x)=>a+(typeof x.declarada==='number'&&x.recibida!=null?x.recibida-x.declarada:0),0));
const fechaExcel=(dia:string)=>dia?new Date(dia+'T00:00:00Z'):'Sin fecha';
const cabeceras=['Nombre del residuo','No. de manifiesto','Fecha de recepción','Declarado (kg)','Recibido (kg)','Diferencia (kg)','Folio relacionado','Cantidad original','Unidad original','Grupo de residuo'];
const refCelda=(tabla:string,c:number)=>tabla+'['+cabeceras[c]+']';
const declaracionFormula=(n:number)=>{
  const u='SUBSTITUTE(UPPER(TRIM(I'+n+')),".","")';
  const alternativas=(factor:number)=>Array.from(factores).filter(([,f])=>f===factor).map(([s])=>u+'="'+s+'"').join(',');
  return 'IF(AND(ISNUMBER(H'+n+'),H'+n+'>=0),IF(OR('+alternativas(1)+'),ROUND(H'+n+',4),IF(OR('+alternativas(.001)+'),ROUND(H'+n+'*0.001,4),IF(OR('+alternativas(1000)+'),ROUND(H'+n+'*1000,4),""))),"")';
};
export function libroBitacora(registros:Registro[], muestra=false) {
  const {filas,pendientes}=movimientos(registros);
  const libro=new ExcelJS.Workbook();
  libro.creator='US Technologies · SHyMA';
  libro.calcProperties.fullCalcOnLoad=true;
  const hoy=fechaMx.format(new Date()).split('-').reverse().join('/');
  const hojas=['Grafito ORSA VFG - R','Otros residuos','Transferencias internas'];
  const tablas=['TablaGrafito','TablaOtros','TablaTransferencias'];
  const refs:string[]=[];
  const globales:ExcelJS.Row[]=[];
  const externos=filas.filter(x=>!x.transferencia);
  const sinDesglose=redondear(pendientes.filter(p=>!p.transferencia).reduce((n,p)=>n+p.peso,0));
  let refPendientes='';
  for(const [idx,titulo] of hojas.entries()){
    const datos=filas.filter(f=>idx===2?f.transferencia:!f.transferencia&&f.grafito===(idx===0));
    const pendientesHoja=pendientes.filter(p=>idx===2?p.transferencia:idx===1&&!p.transferencia);
    const pendientePeso=redondear(pendientesHoja.reduce((a,p)=>a+p.peso,0));
    const color=idx===0?teal:idx===1?blue:'856737';
    const tabla=tablas[idx];
    const hoja=libro.addWorksheet(titulo,{properties:{tabColor:{argb:'FF'+color}},
      views:[{state:'frozen',ySplit:7,showGridLines:false}],
      pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:7',
        margins:{left:0.3,right:0.3,top:0.4,bottom:0.55,header:0.15,footer:0.25}},
      headerFooter:{oddFooter:'&LUS Technologies   /   SHyMA&C&A&RHoja &P de &N'}});
    hoja.columns=[30,20,16,17,17,17,24,16,14,20].map(width=>({width}));
    function fila(values:ExcelJS.CellValue[], fondo=white, tinta=navy, negrita=false, alto=24, tam=10){
      const row=hoja.addRow(values);
      estilo(row,fondo,tinta,negrita,alto,tam);
      return row;
    }
    function estilo(row:ExcelJS.Row,fondo=white,tinta=navy,negrita=false,alto=24,tam=10){
      row.height=alto;
      for(let c=1;c<=10;c++){
        const celda=row.getCell(c);
        celda.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF'+fondo}};
        celda.font={name:'Calibri',size:tam,bold:negrita,color:{argb:'FF'+tinta}};
        celda.alignment={vertical:'middle',horizontal:c===1||c===7?'left':c<4||c===9?'center':'right',wrapText:true,indent:c===2||c===3?0:1};
        if([4,5,6,8].includes(c)) celda.numFmt=kg;
        if(c===3) celda.numFmt='dd/mm/yyyy';
      }
    }
    function banda(texto:string,fondo:string,tinta:string,alto=22,tam=10){
      const r=fila([texto],fondo,tinta,true,alto,tam);
      hoja.mergeCells(r.number,1,r.number,9);
    }
    banda('US TECHNOLOGIES, S.A. DE C.V.     /     SHyMA                                      '+(muestra?'MUESTRA  ·  DATOS SIMULADOS':'CONTROL DE RECEPCIÓN'),navy,white,24);
    banda('Bitácora de residuos   /   '+titulo,color,white,34,16);
    banda('Fecha de recepción en planta   •   Histórico al '+hoy+'   •   Pesos en kg'+(idx===2?'   •   Traslados internos: no son ingresos adicionales':''),'EBF1F6',navy);
    const total=fila(['Total de la hoja'],pale,teal,true,25,11);
    const global=fila(['Total de ingresos externos (sin transferencias internas)'],navy,white,true,30,11);
    globales.push(global);
    for(const r of [global,total]) hoja.mergeCells(r.number,1,r.number,3);
    banda('Diferencia = recibido − declarado. Edite cantidad/unidad original (H/I) y recibido (E); D/F se calculan. Agregue filas dentro de la tabla y copie las fórmulas.','F1F5F8',navy,32);
    const inicio=8;
    // La tabla real de Excel permite ampliar los datos sin reconstruir los rangos de los totales.
    const valores:ExcelJS.CellValue[][]=datos.map((x,i)=>{
      const n=inicio+i;
      return [x.nombre,x.folio,fechaExcel(x.fecha),{formula:declaracionFormula(n),result:typeof x.declarada==='number'?x.declarada:''},
        x.recibida??null,{formula:`IF(COUNT(D${n}:E${n})=2,ROUND(E${n}-D${n},4),"")`,result:typeof x.declarada==='number'&&x.recibida!==null?redondear(x.recibida-x.declarada):''},
        x.relacionados,x.cantidad,x.unidad,{formula:`IF(A${n}="","",UPPER(TRIM(A${n})))`,result:x.grupo}];
    });
    if(!valores.length) valores.push([null,null,null,{formula:declaracionFormula(inicio),result:''},null,{formula:`IF(COUNT(D${inicio}:E${inicio})=2,ROUND(E${inicio}-D${inicio},4),"")`,result:''},null,null,null,{formula:`IF(A${inicio}="","",UPPER(TRIM(A${inicio})))`,result:''}]);
    hoja.addTable({name:tabla,ref:'A7',headerRow:true,totalsRow:false,style:{theme:'TableStyleMedium2',showRowStripes:true},
      columns:cabeceras.map(name=>({name,filterButton:true})),rows:valores});
    hoja.getColumn(10).hidden=true;
    estilo(hoja.getRow(7),color,white,true,36);
    valores.forEach((_,i)=>{
      const r=hoja.getRow(inicio+i),x=datos[i];
      estilo(r,i%2?'EFF5F8':white,navy,false,Math.max(26,16*Math.ceil((x?.nombre.length??0)/25),16*Math.ceil((x?.relacionados.length??0)/18)));
      if(x&&(typeof x.declarada!=='number'||x.recibida===null))r.getCell(x.recibida===null?5:4).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFE8B9'}};
    });
    const grupos=new Map<string,Linea[]>();
    datos.forEach(x=>{if(!grupos.has(x.grupo))grupos.set(x.grupo,[]);grupos.get(x.grupo)!.push(x);});
    const gruposRef=refCelda(tabla,9);
    function totales(r:ExcelJS.Row,items:Linea[],grupo=false){
      const resultados=[suma(items,'declarada'),suma(items,'recibida'),diferencia(items)];
      [3,4,5].forEach((c,i)=>{
        const rango=refCelda(tabla,c);
        const criterio=`SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(A${r.number},"~","~~"),"*","~*"),"?","~?")`;
        const cuenta=grupo?`SUMPRODUCT(--(${gruposRef}=A${r.number}),--ISNUMBER(${rango}))`:`COUNT(${rango})`;
        const sumatoria=grupo?`SUMIF(${gruposRef},${criterio},${rango})`:`SUM(${rango})`;
        const disponible=items.some(x=>i===0?typeof x.declarada==='number':i===1?x.recibida!=null:typeof x.declarada==='number'&&x.recibida!=null);
        r.getCell(i+4).value={formula:`IF(${cuenta}=0,"",ROUND(${sumatoria},4))`,result:disponible?resultados[i]:''};
      });
    }
    totales(total,datos);
    refs.push("'"+titulo+"'!");
    hoja.addRow([]).height=10;
    banda('Acumulado por residuo   /   kg',navy,white);
    fila(['Residuo','Registros','','Declarado','Recibido','Diferencia'],color,white,true);
    function filaGrupo(nombre:string,items:Linea[]){
      const r=fila([nombre||null],pale,navy,true,Math.max(25,16*Math.ceil(nombre.length/25)));
      r.getCell(2).value={formula:`IF(A${r.number}="","",COUNTIF(${gruposRef},SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(A${r.number},"~","~~"),"*","~*"),"?","~?")))`,result:nombre?items.length:''};
      totales(r,items,true);
    }
    for(const [nombre,items] of grupos) filaGrupo(nombre,items);
    // Fila reutilizable para categorías nuevas; los subtotales conservan las referencias estructuradas.
    filaGrupo('',[]);
    banda('Para un residuo adicional, indique su nombre en la fila vacía del acumulado. Copie esa fila si necesita más categorías.','F1F5F8',navy,28);
    if(pendientesHoja.length){
      banda('Pesajes sin desglose   /   Contados una sola vez, sin asignar a residuos individuales.','FFE8B9',navy,28);
      const desde=hoja.rowCount+1;
      for(const p of pendientesHoja) fila(['Pendiente de desglose',p.folio,fechaExcel(p.fecha),null,p.peso],'FFF7E6');
      const end=hoja.rowCount;
      const r=fila(['Total sin desglose'],pale,navy,true);
      r.getCell(5).value={formula:`SUM(E${desde}:E${end})`,result:pendientePeso};
      if(idx===1)refPendientes=refs[idx]+'E'+r.number;
    }
    if(pendientes.some(p=>!p.transferencia)&&idx!==2) banda('Ver los pesajes externos pendientes de desglose al final de Otros residuos.','FFF7E6',navy);
    banda('No se convierten a kg líquidos en litros ni declaraciones sin unidad de masa. Las transferencias internas quedan fuera del total de ingresos externos.','EBF1F6',navy,32);
    const firmas=fila(['Elaboró   ______________________________',null,null,null,'Revisó   ______________________________'],white,navy,true,48);
    hoja.mergeCells(firmas.number,1,firmas.number,4);
    hoja.mergeCells(firmas.number,5,firmas.number,9);
  }
  for(const row of globales){
    const valores=[suma(externos,'declarada'),redondear(suma(externos,'recibida')+sinDesglose),diferencia(externos)];
    ['D','E','F'].forEach((col,i)=>{
      const args=[refs[0]+col+'4',refs[1]+col+'4'];
      if(i===1&&refPendientes)args.push(refPendientes);
      const disponible=i===1?externos.some(x=>x.recibida!==null)||pendientes.some(p=>!p.transferencia):externos.some(x=>typeof x.declarada==='number'&&(i===0||x.recibida!=null));
      row.getCell(i+4).value={formula:'IF(COUNT('+args.join(',')+')=0,"",ROUND(SUM('+args.join(',')+'),4))',result:disponible?valores[i]:''};
    });
  }
  return libro;
}
