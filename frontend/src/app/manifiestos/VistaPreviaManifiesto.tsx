'use client';
import { useEffect,useLayoutEffect,useRef,useState } from 'react';
import { Download, FileText, LoaderCircle, Maximize2, Minimize2, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import type { Avance, Caso, Simulacion, Marca } from './SimuladorManifiesto';
import { API_URL, apiFetch } from '@/utils/api';

type Hoja = { caso: Caso; datos: Simulacion; avance: Avance; paso: string };
const cambios: Record<string, string[]> = {
  solicitud: ['generador'],
  venta: ['generador'],
  asignar: ['manifiesto', 'nombre_transportista', 'placas', 'transportista', 'vehiculo'],
  declarar: ['residuo_1', 'firma_generador'],
  traslado: ['firma_transportista', 'fecha_embarque'],
  llegada: ['fecha_recepcion'],
  pesado: ['residuos_recibidos'],
  observacion: ['placas'],
  rectificacion: ['placas', 'firma_transportista', 'firma_generador'],
  revalidar: ['firma_generador', 'firma_transportista'],
  aFirma: ['firma_destinatario'],
  validado: ['destinatario', 'autorizacion_destinatario', 'residuos_recibidos'],
  firma: ['firma_destinatario', 'nombre_destinatario', 'cargo_destinatario'],
  archivo: ['firma_destinatario'],
};


// GKN usa un formato externo. La ficha ilustrativa muestra solo los datos del recorrido.
const filaExterna: Record<string, number> = {
  llegadaExterna: 4, pesado: 5, validado: 6, aFirma: 7, firmaExterna: 7, archivo: 8,
};
function RegistroExterno({ caso, datos, avance, paso }: Hoja) {
  const filas = [
    ['Generador', caso.cliente], ['Residuo', caso.residuo], ['Peso previsto de entrada', caso.previsto + ' kg'],
    ['Destinatario', datos.destino], ['Fecha de recepción', avance.enPlanta ? datos.ejemplo.fecha : 'Pendiente'],
    ['Peso recibido', avance.pesado ? caso.recibido + ' kg' : 'Pendiente'],
    ['Validación de SHyMA', avance.validado ? 'Validado' : 'Pendiente'],
    ['Firma de Contaduría', avance.firmado ? 'Firma simulada' : 'Pendiente'],
    ['Resguardo del PDF', avance.resguardado ? 'Resguardo simulado' : 'Pendiente'],
  ];
  return <>
    <text x="40" y="54" fontSize="13" fontWeight="bold" fill="#0f766e">GKN · FORMATO EXTERNO</text>
    <text x="572" y="54" fontSize="13" textAnchor="end" fontWeight="bold" fill="#a23b13">SIMULACIÓN · SIN VALIDEZ</text>
    <text x="40" y="108" fontSize="24" fontWeight="bold">Registro de recepción</text>
    <text x="572" y="108" fontSize="22" fontWeight="bold" textAnchor="end">{avance.emitido ? caso.folio : 'Sin folio'}</text>
    <text x="40" y="142" fontSize="14">Ficha ilustrativa. GKN utiliza su propio documento.</text>
    {filas.map(([campo, valor], i) => <g key={campo} transform={'translate(40 ' + (178 + i * 55) + ')'}>
      <rect fill={i === filaExterna[paso] ? '#ccfbf1' : i % 2 ? '#f1f5f9' : '#fff'}
        width="532" height="55" stroke="#cbd5e1" strokeWidth=".8" />
      <text x="12" y="33" fontSize="14" fill="#475569">{campo}</text>
      <text x="230" y="33" fontSize="15" fontWeight="bold" fill={valor === 'Pendiente' ? '#64748b' : '#0f766e'}>{valor}</text>
    </g>)}
    <text x="40" y="718" fontSize="13" fontWeight="bold">Instrucciones especiales</text>
    <text x="40" y="741" fontSize="14">{datos.instrucciones}</text>
  </>;
}


function DocumentoUST({ datos, caso, indice }: {datos:Simulacion; caso:Caso; indice:number}) {
 const vista=datos.documentos![caso.id][indice],previa=datos.documentos![caso.id][indice-1],plantilla=datos.plantilla!,trazos=datos.trazos!;
 const coordenadas=plantilla.campos;
 const cambio=(k:string)=>indice>0&&(vista.campos[k]||'')!==(previa?.campos[k]||'') || indice===0 && cambios[caso.pasos[indice]]?.includes(k);
 const marcaCampo:Record<Marca,string>={generador:'firma_generador',operador:'firma_transportista',destinatario:'firma_destinatario',sello:'firma_destinatario'};
 return <>
          <image href={'data:image/webp;base64,'+plantilla.fondo} width={612} height={792}/>
          <text x="580" y="15" fontFamily="Arial,sans-serif" textAnchor="end" fontSize="9" fontWeight="bold" fill="#b91c1c">SIMULACIÓN · SIN VALIDEZ</text>
          {!vista.marcas.includes('destinatario')&&<text x="399.5" y="67" fontSize="6.6" fill="#092033">{vista.marcas.includes('generador')&&vista.marcas.includes('operador')?'RECOLECCIÓN · PENDIENTE DE RECEPCIÓN FINAL':'BORRADOR · PENDIENTE DE FIRMAS'}</text>}
          {Object.entries(previa?.campos||{}).filter(([k,v])=>v&&!vista.campos[k]&&coordenadas[k]).map(([k])=>{
            const [x,y,r,b]=coordenadas[k];
            return <rect key={"retirado-"+k} x={x} y={y} width={r-x} height={b-y} fill="#fef3c7" stroke="#d97706" strokeDasharray="3 2" strokeWidth=".5" rx="1"/>;
          })}
          {Object.entries(vista.campos).map(([k,v])=>{
            const rect=coordenadas[k];if(!v||!rect)return null;
            const [x,y,r,b]=rect,w=r-x,h=b-y;
            const observado=caso.pasos[indice]==='observacion' && k==='placas';
            const t=v.replace(/[\r\n\t]/g,' ').replace(/[^\x20-\xff]/g,'?');
            const ancho=Array.from(t).reduce((n,c)=>n+('ilI. ,:;!'.includes(c)?0.29:'MW@%'.includes(c)?1:'ABCDEFGHIJKLMNOPQRSTUVWXYZÁÉÍÓÚÑ'.includes(c)?0.76:0.58),0);
            const size=Math.min(8.4,(w-3)/Math.max(1,ancho));
            return <g key={k}>{(cambio(k)||observado)&&<rect x={x} y={y} width={w} height={h} fill={observado?"#fef3c7":"#ccfbf1"} opacity=".9" stroke={observado?"#d97706":"#0d9488"} strokeWidth=".5" rx="1"/>}
              <svg x={x} y={y} width={w} height={h} overflow="hidden"><text x="1.5" y={h/2+size*.32} fontFamily="Arial, Helvetica, sans-serif" fontSize={size} fill="#092033">{t}</text></svg></g>;
          })}
          {vista.marcas.map(m=>{
            const [l,t,r,b]=coordenadas[marcaCampo[m]],partida=m==='destinatario'||m==='sello',w=(r-l)/(partida?2:1),h=Math.min(w*.3,b-t-2),x=l+(w-h/.3)/2+(m==='sello'?w:0);
            return <g key={m}>{indice>0&&!previa?.marcas.includes(m)&&<rect x={x} y={b-h-1} width={h/.3} height={h} fill="#ccfbf1" stroke="#0d9488" strokeWidth=".5" rx="1"/>}
              <svg x={x} y={b-h-1} width={h/.3} height={h} viewBox="0 0 480 144">
                {trazos[m].map((p,i)=><polyline key={i} points={p.reduce<string>((txt,n,j)=>txt+n+(j%2?' ':','),'')} fill="none" stroke="#172554" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>)}
              </svg></g>;
          })}
          {previa?.marcas.filter(m=>!vista.marcas.includes(m)).map(m=>{
            const [x,y,r,b]=coordenadas[marcaCampo[m]];
            return <rect key={m} x={x} y={y} width={r-x} height={b-y} fill="#fef3c7" fillOpacity=".65" stroke="#d97706" strokeDasharray="3 2" strokeWidth=".8"/>;
          })}

 </>;
}

const herramienta = 'grid size-8 shrink-0 place-items-center rounded-md text-slate-200 hover:bg-slate-700 disabled:opacity-30';
export default function VistaPreviaManifiesto({ caso, datos, indice, ampliado, onAmpliar, onPausa }: {
 caso:Caso; datos:Simulacion; indice:number; ampliado:boolean; onAmpliar:()=>void; onPausa:()=>void;
}) {
 const [descargando,setDescargando]=useState(false);
 const [error,setError]=useState('');
 const peticion=useRef<AbortController|null>(null);
 useEffect(()=>()=>peticion.current?.abort(),[]);
 const marco=useRef<HTMLDivElement>(null);
 const hoja=useRef<SVGSVGElement>(null);
 const [zoom,setZoom]=useState(100);
 const paso=caso.pasos[indice];
 const evento=datos.eventos[paso];
 const avance=caso.pasos.slice(0,indice+1).reduce<Avance>((prev,id)=>({...prev,...datos.eventos[id].cambios}),{});
 const externo=caso.id==='gkn';
 const disponible=externo || !!(datos.documentos?.[caso.id]?.[indice]&&datos.plantilla?.fondo&&datos.trazos);
 const foco=datos.plantilla?.campos[cambios[paso]?.[0]];
 useLayoutEffect(()=>{
   const visor=marco.current,pagina=hoja.current;
   if(!visor||!pagina)return;
   const colocar=()=>{
     const margen=parseFloat(getComputedStyle(visor).paddingLeft)*2;
     const ancho=visor.clientWidth-margen,alto=visor.clientHeight-margen;
     if(ancho<=0||alto<=0)return;
     const base=ampliado?Math.min(1000,Math.max(620,ancho)):Math.min(ancho,720);
     const tamanio=zoom===0?Math.min(ancho,alto*612/792):base*zoom/100;
     pagina.style.width=tamanio+'px';
     if(!externo&&!foco&&paso==='conciliar')return;
     const x=externo||!foco?306:(foco[0]+foco[2])/2;
     const y=externo?(paso in filaExterna?178+(filaExterna[paso]+.5)*55:100):foco?(foco[1]+foco[3])/2:0;
     visor.scrollTo({left:Math.max(0,(Math.max(ancho,tamanio)-tamanio)/2+x*tamanio/612-ancho/2),top:y*tamanio/612-alto/2});
   };
   colocar();
   const ajustes=new ResizeObserver(colocar); ajustes.observe(visor);
   return ()=>ajustes.disconnect();
 },[disponible,ampliado,externo,foco,paso,zoom]);
 const ajustar=(valor:number)=>{onPausa();setZoom(valor);};
 const alternar=()=>{onAmpliar();setZoom(100);};
  async function descargar(){
    onPausa();setError('');setDescargando(true);
    peticion.current?.abort();
    const controller=new AbortController();peticion.current=controller;
    try{
      const r=await apiFetch(API_URL+'/api/manifiestos/simulacion/'+encodeURIComponent(caso.id)+'/'+indice+'/pdf',{method:'GET',cache:'no-store',signal:controller.signal});
      if(!r.ok||!r.headers.get('content-type')?.includes('application/pdf'))throw new Error('No se pudo generar el PDF de este paso.');
      const blob=await r.blob();if(controller.signal.aborted)return;
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='SIMULACION-'+caso.id+'-paso-'+(indice+1)+'.pdf';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'No se pudo descargar el PDF.');}
    finally{if(!controller.signal.aborted)setDescargando(false);}
  }

 if(!disponible)return <p role="status" className="rounded-lg border border-amber-800 bg-amber-950/50 p-3 text-xs text-amber-200">La vista PDF de esta etapa no está disponible. Cierra la simulación y vuelve a abrirla después de actualizar el sistema.</p>;
 return <section className={"flex min-w-0 flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-950/60 "+(ampliado?'min-h-0 flex-1':'shrink-0 md:min-h-[300px] md:flex-1')} aria-label="Vista del documento de prueba">
   <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 p-2 sm:p-3">
     <h4 className="flex items-center gap-2 text-sm font-semibold"><FileText size={18} className="text-teal-300"/>{ampliado && 'Simulación · '}{externo?'GKN · formato externo':'Manifiesto UST'}</h4>
     <div className="flex flex-wrap items-center gap-1">
       <span className="hidden text-[11px] text-slate-300 sm:inline">{zoom?zoom+'%':'Página completa'}</span>
       <button type="button" aria-label="Alejar" title="Alejar" className={herramienta} disabled={zoom<=50} onClick={()=>ajustar(zoom-25)}><ZoomOut size={16}/></button>
       <button type="button" aria-label="Ajustar página completa" title="Ajustar página completa" className={herramienta} onClick={()=>ajustar(zoom?0:100)}><Scan size={16}/></button>
       <button type="button" aria-label="Acercar" title="Acercar" className={herramienta} disabled={zoom>=200} onClick={()=>ajustar(zoom?zoom+25:100)}><ZoomIn size={16}/></button>
       <button type="button" onClick={alternar} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-teal-700 bg-teal-950 px-2.5 text-xs font-semibold hover:bg-teal-900">{ampliado?<Minimize2 size={15}/>:<Maximize2 size={15}/>} {ampliado?'Volver':'Ampliar'}</button>
       {!externo&&<button type="button" onClick={()=>void descargar()} disabled={descargando} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-2.5 text-xs font-semibold hover:bg-slate-800 disabled:opacity-40">{descargando?<LoaderCircle size={15} className="animate-spin"/>:<Download size={15}/>} PDF de este paso</button>}
     </div>
   </div>
   {error&&<p role="alert" className="p-2 text-xs text-amber-200">{error}</p>}
   <div className="flex flex-wrap justify-between gap-2 px-3 py-2 text-xs text-slate-300"><span aria-live="polite">{indice+1}/{caso.pasos.length} · {evento.titulo}{ampliado && ' · ' + evento.area}</span><span className="font-mono text-teal-200">{avance.emitido?caso.folio:'Folio pendiente'} · {avance.vinculada?caso.orden:'Sin OV'}</span></div>
   <div ref={marco} tabIndex={0} role="region" aria-label="Hoja del manifiesto" className={"min-w-0 overflow-auto bg-slate-800/50 p-2 sm:p-3 "+(ampliado?'min-h-0 flex-1':'h-[min(60dvh,700px)] md:h-auto md:min-h-0 md:flex-1')}>
     <svg ref={hoja} viewBox="0 0 612 792" role="img" aria-label={externo?'Ficha ilustrativa de GKN':'Vista PDF de '+caso.folio+' en el paso '+(indice+1)} className="mx-auto block h-auto max-w-none shrink-0 bg-white text-slate-900 shadow-lg" fontFamily="Arial, sans-serif" xmlns="http://www.w3.org/2000/svg">
       {externo?<RegistroExterno {...{caso,datos,avance,paso}}/>:<DocumentoUST {...{datos,caso,indice}}/>}
     </svg>
   </div>
   <p className="px-3 py-2 text-[11px] text-slate-400">{externo?'Ficha ilustrativa: GKN utiliza su propio documento PDF.':'Verde: cambios de este paso. Ámbar: datos observados o firmas retiradas. Los resaltados solo aparecen en esta vista.'}</p>
 </section>;
}
