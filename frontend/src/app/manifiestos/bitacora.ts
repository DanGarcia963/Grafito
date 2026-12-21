import ExcelJS from 'exceljs';

type Registro = {
  id: number; estado: string; nombre_residuo: string | null; no_Manifiesto: string | null;
  fecha_recepcion_almacen: string | null; fecha_Expedicion: string | null;
  peso_llegada: string | null; formato_ust?: Record<string,string> | null;
};
type Linea = {
  nombre: string; folio: string; fecha: string; declarada: number | string;
  recibida: number | null; grafito: boolean; grupo: string;
};
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim().replace(/\s+/g,' ');
const redondear = (n:number) => Math.round(n * 10000) / 10000;
const factores = new Map([['KG',1],['KGS',1],['KILOGRAMO',1],['KILOGRAMOS',1],['KILO',1],['KILOS',1],
  ['G',0.001],['GRAMOS',0.001],['GRAMO',0.001],['T',1000],['TON',1000],['TONELADA',1000],['TONELADAS',1000]]);
function declaracion(cantidad:string, unidad:string) {
  const factor = factores.get(normalizar(unidad).replace(/\.$/,''));
  if (!cantidad) return 'Sin declaración';
  if (!factor || !(Number(cantidad)>0) || !Number.isFinite(Number(cantidad))) return cantidad+' '+(unidad || 'sin unidad');
  return Number(cantidad)*factor;
}
const fechaMx = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'});
export function movimientos(registros: Registro[]) {
  const filas: Linea[]=[];
  const pendientes: {folio:string; peso:number; fecha:string}[]=[];
  for (const m of registros) {
    if (m.peso_llegada==null || m.estado==='PESAJE') continue;
    const f=m.formato_ust??{};
    const fecha=m.fecha_recepcion_almacen ? fechaMx.format(new Date(m.fecha_recepcion_almacen)) : '';
    const folio=m.no_Manifiesto || 'Sin folio · '+m.id;
    const peso=Number(m.peso_llegada);
    const indices=[1,2,3].filter(i=>i===1 || f['residuo_'+i]?.trim());
    const pesos=indices.map(i=>Number(f['pesaje_kg_'+i]));
    const desglosado=pesos.every(n=>Number.isFinite(n)&&n>=0)&&redondear(pesos.reduce((a,b)=>a+b,0))===peso;
    if(indices.length>1&&!desglosado) pendientes.push({folio,peso,fecha});
    indices.forEach((i,j)=>{
      const nombre=(i===1 ? m.nombre_residuo : f['residuo_'+i])?.split(' · ')[0].trim() || 'Sin identificar';
      const clave=normalizar(nombre);
      const grafito=/^ORSA[\s-]*VFG[\s–—-]*R\b/.test(clave) || clave==='ACEITE GRAFITADO USADO';
      filas.push({nombre,folio,fecha,grafito,grupo:grafito?'ORSA VFG - R':clave,
        declarada:declaracion(f['cantidad_'+i]??'',f['unidad_'+i]??''),
        recibida:indices.length===1?peso:desglosado?pesos[j]:null});
    });
  }
  return {filas:filas.sort((a,b)=>a.grupo.localeCompare(b.grupo,'es')||a.fecha.localeCompare(b.fecha)||a.folio.localeCompare(b.folio)),pendientes};
}

const navy='16334B', white='FFFFFF', teal='006D68', blue='275D89', pale='E2F2EF';
const kg='#,##0.00##;[Red](#,##0.00##);0.00';
const suma=(lista:Linea[],campo:'declarada'|'recibida')=>redondear(lista.reduce((a,x)=>a+(Number(x[campo])||0),0));
const diferencia=(lista:Linea[])=>redondear(lista.reduce((a,x)=>a+(typeof x.declarada==='number'&&x.recibida!=null?x.recibida-x.declarada:0),0));
const fechaExcel=(dia:string)=>dia?new Date(dia+'T00:00:00Z'):'Sin fecha';
export function libroBitacora(registros:Registro[], muestra=false) {
  const {filas,pendientes}=movimientos(registros);
  const libro=new ExcelJS.Workbook();
  libro.creator='US Technologies · SHyMA';
  libro.calcProperties.fullCalcOnLoad=true;
  const hoy=fechaMx.format(new Date()).split('-').reverse().join('/');
  const hojas=['Grafito ORSA VFG - R','Otros residuos'];
  const refs:string[]=[];
  const globales:ExcelJS.Row[]=[];
  const sinDesglose=pendientes.reduce((n,p)=>n+p.peso,0);
  for(const [idx,titulo] of hojas.entries()){
    const datos=filas.filter(f=>f.grafito===(idx===0));
    const color=idx===0?teal:blue;
    const hoja=libro.addWorksheet(titulo,{properties:{tabColor:{argb:'FF'+color}},
      views:[{state:'frozen',ySplit:7,showGridLines:false}],
      pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:7',
        margins:{left:0.3,right:0.3,top:0.4,bottom:0.55,header:0.15,footer:0.25}},
      headerFooter:{oddFooter:'&LUS Technologies   /   SHyMA&C&A&RHoja &P de &N'}});
    hoja.columns=[40,22,17,22,24,21].map(width=>({width}));
    function fila(values:ExcelJS.CellValue[], fondo=white, tinta=navy, negrita=false, alto=24, tam=10){
      const row=hoja.addRow(values);
      row.height=alto;
      for(let c=1;c<=6;c++){
        const celda=row.getCell(c);
        celda.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF'+fondo}};
        celda.font={name:'Calibri',size:tam,bold:negrita,color:{argb:'FF'+tinta}};
        celda.alignment={vertical:'middle',horizontal:c===1?'left':c<4?'center':'right',wrapText:true,indent:c===2||c===3?0:1};
        if(c>=4) celda.numFmt=kg;
        if(c===3) celda.numFmt='dd/mm/yyyy';
      }
      return row;
    }
    function banda(texto:string,fondo:string,tinta:string,alto=22,tam=10){
      const r=fila([texto],fondo,tinta,true,alto,tam);
      hoja.mergeCells(r.number,1,r.number,6);
    }
    banda('US TECHNOLOGIES, S.A. DE C.V.     /     SHyMA                                      '+(muestra?'MUESTRA  ·  DATOS SIMULADOS':'CONTROL DE RECEPCIÓN'),navy,white,24);
    banda('Bitácora de residuos   /   '+titulo,color,white,34,16);
    banda('Fecha de recepción en planta   •   Histórico al '+hoy+'   •   '+new Set(datos.map(x=>x.folio)).size+' manifiestos en esta hoja   •   Pesos en kg','EBF1F6',navy);
    const total=fila(['Total de la hoja'],pale,teal,true,25,11);
    const global=fila(['Total general de ambas hojas'],navy,white,true,25,11);
    globales.push(global);
    for(const r of [global,total]) hoja.mergeCells(r.number,1,r.number,3);
    banda('Diferencia = recibido − declarado. Los paréntesis indican faltante. Solo se comparan filas con ambos pesos en kg.','F1F5F8',navy,23);
    const encabezado=['Nombre del residuo','No. de manifiesto','Fecha','Cantidad declarada','Cantidad recibida (pesaje)','Diferencia'];
    fila(encabezado,color,white,true,36);
    hoja.getColumn(7).hidden=true;
    hoja.getCell('G7').value='Grupo de residuo';
    const inicio=8, fin=inicio+datos.length-1;
    const grupos=new Map<string,{inicio:number;items:Linea[]}>();
    for(const [i,x] of datos.entries()){
      const n=inicio+i;
      const comparable=typeof x.declarada==='number'&&x.recibida!==null;
      const r=fila([x.nombre,x.folio,fechaExcel(x.fecha),x.declarada,x.recibida??'Sin desglose',
        comparable?{formula:`IF(COUNT(D${n}:E${n})=2,ROUND(E${n}-D${n},4),"")`,result:redondear(Number(x.recibida)-Number(x.declarada))}:'—'],
        i%2?'EFF5F8':white,navy,false,Math.max(26,16*Math.ceil(x.nombre.length/30),16*Math.ceil(x.folio.length/16)));
      r.getCell(7).value=x.grupo;
      if(!comparable) r.getCell(x.recibida==null?5:4).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFE8B9'}};
      if(!grupos.has(x.grupo))grupos.set(x.grupo,{inicio:n,items:[]});
      grupos.get(x.grupo)!.items.push(x);
    }
    if(datos.length) hoja.autoFilter=`A7:G${fin}`;
    else banda('Sin pesajes confirmados en esta categoría.','F2F6F8',navy,32);
    function totales(r:ExcelJS.Row,desde:number,items:Linea[],grupo=false){
      const resultados=[suma(items,'declarada'),suma(items,'recibida'),diferencia(items)];
      ['D','E','F'].forEach((col,i)=>{
        const rango=col+desde+':'+col+(desde+items.length-1);
        const criterio=`SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(A${r.number},"~","~~"),"*","~*"),"?","~?")`;
        const sumatoria=grupo?`SUMIF(G${inicio}:G${fin},${criterio},${col}${inicio}:${col}${fin})`:`SUM(${rango})`;
        const disponible=items.some(x=>i===0?typeof x.declarada==='number':i===1?x.recibida!=null:typeof x.declarada==='number'&&x.recibida!=null);
        if (items.length&&!disponible) {r.getCell(i+4).value='—';return;}
        r.getCell(i+4).value=items.length?{formula:`ROUND(${sumatoria},4)`,result:resultados[i]}:0;
      });
    }
    totales(total,inicio,datos);
    refs.push("'"+titulo+"'!");
    hoja.addRow([]).height=10;
    banda('Acumulado por residuo   /   kg',navy,white);
    fila(['Residuo','Registros','','Declarado','Recibido','Diferencia'],color,white,true);
    for(const [nombre,g] of grupos){
      const r=fila([nombre,g.items.length],pale,navy,true,Math.max(25,16*Math.ceil(nombre.length/28)));
      totales(r,g.inicio,g.items,true);
    }
    if(pendientes.length&&idx===1){
      banda('Pesajes sin desglose   /   Incluidos una sola vez en el total general. Sin asignación a residuos individuales.','FFE8B9',navy,28);
      for(const p of pendientes) fila(['Pendiente de desglose',p.folio,fechaExcel(p.fecha),null,p.peso],'FFF7E6');
      const end=hoja.rowCount;
      const r=fila(['Total sin desglose'],pale,navy,true);
      r.getCell(5).value={formula:`SUM(E${end-pendientes.length+1}:E${end})`,result:sinDesglose};
      refs.push("'"+titulo+"'!E"+r.number);
    }
    if(pendientes.length) banda('Ver los pesajes pendientes de desglose al final de Otros residuos.','FFF7E6',navy);
    banda('Se excluyen de la suma declarada las cantidades sin unidad de masa. Los pesajes pendientes de validación no se contabilizan.','EBF1F6',navy,30);
    const firmas=fila(['Elaboró   ______________________________',null,null,'Revisó   ______________________________'],white,navy,true,48);
    hoja.mergeCells(firmas.number,1,firmas.number,3);
    hoja.mergeCells(firmas.number,4,firmas.number,6);
  }
  for(const row of globales){
    const valores=[suma(filas,'declarada'),redondear(suma(filas,'recibida')+sinDesglose),diferencia(filas)];
    ['D','E','F'].forEach((col,i)=>{
      const args=[refs[0]+col+'4',refs[1]+col+'4'];
      if(i===1&&refs[2])args.push(refs[2]);
      if(filas.length && i!==1 && !filas.some(x=>typeof x.declarada==='number'&&(i===0||x.recibida!=null))){
        row.getCell(4+i).value='—';
        return;
      }
      row.getCell(4+i).value={formula:'ROUND(SUM('+args.join(',')+'),4)',result:valores[i]};
    });
  }
  return libro;
}
