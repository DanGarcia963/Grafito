'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Archive, Check, Circle, CircleCheck, ClipboardCheck, ClipboardList, FileText, FlaskConical,
  Link2, LoaderCircle, Maximize2, Minimize2, Download, PackageCheck, Pause, PenLine, Play, RotateCcw, Scale, SkipBack, SkipForward,
  Truck, X,
} from 'lucide-react';
import { API_URL, apiFetch } from '@/utils/api';

type Etapas = readonly { id: string; label: string }[];
type Caso = {
  id: string; nombre: string; cliente: string; residuo: string; folio: string;
  orden: string | null; operador: string | null; placas: string | null; placasCorregidas?: string;
  previsto: number; recibido: number; pasos: string[];
};
type Avance = Partial<Record<
  'emitido' | 'vinculada' | 'firmasTraslado' | 'enPlanta' | 'pesado' | 'corregido' | 'validado' | 'firmado' | 'resguardado',
  boolean
>>;
type Evento = {
  hora: string; estado: string; titulo: string; area: string; detalle: string; cambios?: Avance;
};
type Marca = 'generador'|'operador'|'destinatario'|'sello';
type Vista = { campos: Record<string,string>; marcas: Marca[] };
type Simulacion = {
  plantilla?: { fondo: string; campos: Record<string,number[]> };
  documentos?: Record<string,Vista[]>;
  trazos?: Record<Marca,number[][]>;
  casos: Caso[]; eventos: Record<string, Evento>; destino: string; instrucciones: string;
};

const iconos: Record<string, typeof Truck> = {
  PEDIDO: ClipboardList, RECOLECCION: PackageCheck, EN_TRANSITO: Truck, PESAJE: Scale,
  VERIFICAR_DATOS: ClipboardCheck, CORRECCION_DATOS: PenLine, CONTADURIA: PenLine, RESGUARDO: Archive,
};
const kg = (peso: number) => peso.toLocaleString('es-MX') + ' kg';
const control = 'inline-flex h-10 min-w-9 sm:min-w-10 items-center justify-center rounded-lg text-slate-200 hover:bg-slate-800 disabled:pointer-events-none disabled:opacity-30';

function Expediente({ caso, datos, avance }: { caso: Caso; datos: Simulacion; avance: Avance }) {
  const externo = caso.id === 'gkn';
  const verificaciones = [
    { nombre: 'Dos firmas', listo: avance.firmasTraslado, oculto: externo },
    { nombre: 'Pesaje', listo: avance.pesado },
    { nombre: 'Validación', listo: avance.validado },
    { nombre: 'Firma final', listo: avance.firmado },
    { nombre: 'Resguardo', listo: avance.resguardado },
  ];
  return <section aria-label="Expediente de prueba" className="flex flex-1 flex-col rounded-xl bg-slate-50 p-3 text-slate-900 sm:px-5 sm:py-4">
    <div className="flex items-center justify-between gap-2 border-b border-slate-300 pb-2 sm:pb-3">
      <div className="flex items-center gap-2">
        <FileText className="hidden text-teal-700 min-[380px]:block" size={23} aria-hidden />
        <h4 className="text-sm font-bold">Manifiesto
          <span className="block text-[10px] font-semibold uppercase tracking-widest text-teal-700">Ejemplo sin validez</span>
        </h4>
      </div>
      <div className="text-right">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Folio</p>
        <strong className="font-mono text-base">{avance.emitido ? caso.folio : 'Pendiente'}</strong>
      </div>
    </div>
    <dl className="grid flex-1 grid-cols-2 content-evenly gap-x-3 gap-y-2 py-2.5 text-xs sm:gap-y-2.5 sm:py-3 font-semibold sm:text-[13px] [&_dt]:mb-0.5 [&_dt]:text-[11px] [&_dt]:font-normal [&_dt]:text-slate-600">
      <div><dt>Generador</dt><dd>{caso.cliente}</dd></div>
      <div><dt>Residuo</dt><dd>{caso.residuo}</dd></div>
      <div><dt>Orden de venta</dt><dd className={avance.vinculada ? 'text-teal-700' : 'text-amber-800'}>
        {avance.vinculada ? caso.orden : externo ? 'Sin OV' : 'Por conciliar'}
      </dd></div>
      <div><dt>Operador y placas</dt><dd>
        {externo ? 'Formato externo' : !avance.emitido ? 'Por asignar' :
          <>{caso.operador} · {avance.corregido ? caso.placasCorregidas : caso.placas}</>}
      </dd></div>
      <div><dt>Peso previsto de entrada</dt><dd>{kg(caso.previsto)}</dd></div>
      <div><dt>Peso de llegada</dt><dd>{avance.pesado
        ? <>{kg(caso.recibido)} <span className="font-normal text-teal-700">({caso.recibido > caso.previsto ? '+' : ''}{kg(caso.recibido - caso.previsto)})</span></>
        : 'Por pesar'}</dd></div>
      <div className="col-span-2 border-t border-slate-200 pt-2">
        <dt>Destinatario</dt><dd>{datos.destino}</dd>
        <dd className="mt-1 text-xs font-normal text-slate-600">{datos.instrucciones}</dd>
      </div>
    </dl>
    <ul className="flex flex-wrap justify-between gap-1.5 border-t border-slate-300 pt-2.5 text-[11px]">
      {verificaciones.filter(v => !v.oculto).map(v => <li key={v.nombre}
        className={'relative flex items-center gap-1 ' + (v.listo ? 'font-semibold text-teal-700' : 'text-slate-500')}>
        {v.listo ? <CircleCheck size={14} aria-hidden /> : <Circle size={14} aria-hidden />}
        {v.nombre}<span className="sr-only">{v.listo ? ' completado' : ' pendiente'}</span>
      </li>)}
    </ul>
  </section>;
}

function DocumentoPrueba({ caso, datos, indice, ampliado, onAmpliar, onPausa }: {
  caso:Caso; datos:Simulacion; indice:number; ampliado:boolean; onAmpliar:()=>void; onPausa:()=>void;
}) {
  const [descargando,setDescargando]=useState(false);
  const [error,setError]=useState('');
  const peticion=useRef<AbortController|null>(null);
  useEffect(()=>()=>peticion.current?.abort(),[]);
  const vista=datos.documentos?.[caso.id]?.[indice];
  const previa=datos.documentos?.[caso.id]?.[indice-1];
  const plantilla=datos.plantilla;
  const trazos=datos.trazos;
  if(caso.id==='gkn'){
    const eventos=caso.pasos.slice(0,indice+1).map(id=>datos.eventos[id]);
    const avance=eventos.reduce<Avance>((prev,p)=>({...prev,...p.cambios}),{});
    return <section className="rounded-xl border border-slate-700 bg-slate-950/40 p-4 text-sm">
    <h4 className="flex items-center gap-2 font-semibold"><FileText size={18}/> Formato externo de GKN</h4>
    <p className="mt-2 text-slate-400">GKN aporta su propio documento. El SIU no lo rellena ni genera las firmas de traslado. En el último paso se simula la carga y confirmación del PDF externo.</p>
    <p className="mt-3 rounded-lg border border-slate-700 p-2 font-medium text-teal-200">{avance.resguardado?'PDF externo resguardado (simulado)':avance.firmado?'Firma registrada · PDF externo pendiente de resguardo':'PDF externo pendiente'}</p>
  </section>;
  }
  if(!vista||!plantilla?.fondo||!trazos)return <p role="status" className="rounded-lg border border-amber-800 bg-amber-950/50 p-3 text-xs text-amber-200">La vista PDF de esta etapa no está disponible. Cierra la simulación y vuelve a abrirla después de actualizar el sistema.</p>;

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
  // Coordenadas PDF de 612 × 792 puntos. Se escala la hoja completa, incluidos los campos y firmas.
  const coordenadas=plantilla.campos;
  const cambio=(k:string)=>indice>0&&(vista.campos[k]||'')!==(previa?.campos[k]||'');
  const marcaCampo:Record<Marca,string>={generador:'firma_generador',operador:'firma_transportista',destinatario:'firma_destinatario',sello:'firma_destinatario'};
  const cabecera=vista.marcas.includes('destinatario')?'Documento firmado por el destinatario':vista.marcas.includes('operador')&&vista.marcas.includes('generador')?'Recolección · Firmas registradas':'Borrador · Firmas pendientes';
  return <section className="flex min-w-0 flex-col rounded-xl border border-slate-700 bg-slate-950/60 p-3 sm:p-4" aria-label="Vista del documento de prueba">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div><h4 className="flex items-center gap-2 text-sm font-semibold"><FileText size={18} className="text-teal-300"/> Manifiesto UST</h4>
      <p className="mt-0.5 text-xs text-slate-400">{cabecera}</p></div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={onAmpliar} className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-2 text-xs font-semibold hover:bg-slate-800">
          {ampliado?<Minimize2 size={15}/>:<Maximize2 size={15}/>} {ampliado?'Reducir':'Ampliar'}</button>
        <button type="button" onClick={()=>void descargar()} disabled={descargando} className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-2 text-xs font-semibold hover:bg-slate-800 disabled:opacity-40">
          {descargando?<LoaderCircle size={15} className="animate-spin"/>:<Download size={15}/>} PDF de este paso</button>
      </div>
    </div>
    {error&&<p role="alert" className="mb-2 text-xs text-amber-200">{error}</p>}
    <div className="min-w-0 overflow-auto rounded-lg bg-slate-800/50 p-2 sm:p-3">
      <div className={"mx-auto bg-white shadow-lg "+(ampliado?'min-w-[610px] max-w-[850px]':'max-w-[610px]')}>
        <svg viewBox="0 0 612 792" role="img" aria-label={'Vista PDF de '+caso.folio+' en el paso '+(indice+1)} className="block h-auto w-full" xmlns="http://www.w3.org/2000/svg">
          <image href={'data:image/webp;base64,'+plantilla.fondo} width={612} height={792}/>
          <text x="580" y="15" fontFamily="Arial,sans-serif" textAnchor="end" fontSize="9" fontWeight="bold" fill="#b91c1c">SIMULACIÓN · SIN VALIDEZ</text>
          {Object.entries(previa?.campos||{}).filter(([k,v])=>v&&!vista.campos[k]&&coordenadas[k]).map(([k])=>{
            const [x,y,r,b]=coordenadas[k];
            return <rect key={"retirado-"+k} x={x} y={y} width={r-x} height={b-y} fill="#fef3c7" stroke="#d97706" strokeDasharray="3 2" strokeWidth=".5" rx="1"/>;
          })}
          {Object.entries(vista.campos).map(([k,v])=>{
            const rect=coordenadas[k];if(!v||!rect)return null;
            const [x,y,r,b]=rect,w=r-x,h=b-y;
            const t=v.replace(/[\r\n\t]/g,' ').replace(/[^\x20-\xff]/g,'?');
            const ancho=Array.from(t).reduce((n,c)=>n+('ilI. ,:;!'.includes(c)?0.29:'MW@%'.includes(c)?1:'ABCDEFGHIJKLMNOPQRSTUVWXYZÁÉÍÓÚÑ'.includes(c)?0.76:0.58),0);
            const size=Math.min(8.4,(w-3)/Math.max(1,ancho));
            return <g key={k}>{cambio(k)&&<rect x={x} y={y} width={w} height={h} fill="#ccfbf1" opacity=".9" stroke="#0d9488" strokeWidth=".5" rx="1"/>}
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
        </svg>
      </div>
    </div>
    <p className="mt-2 text-[11px] text-slate-400">Los cambios de este paso se resaltan en verde. Un recuadro ámbar indica información o firmas retiradas. Las marcas de color solo aparecen en esta vista.</p>
  </section>;
}

function Reproductor({ caso, datos, etapas }: { caso: Caso; datos: Simulacion; etapas: Etapas }) {
  const pasos = caso.pasos.map(id => datos.eventos[id]);
  const ultimo = pasos.length - 1;
  const [indice, setIndice] = useState(0);
  const [pausa, setPausa] = useState(false);
  const [velocidad, setVelocidad] = useState(1);
  const [ampliado,setAmpliado]=useState(false);
  const fin = indice === ultimo;
  const activo = !pausa && !fin;
  const evento = pasos[indice];
  const Icono = caso.pasos[indice] === 'conciliar' ? Link2 : iconos[evento.estado] ?? FileText;
  // Cada posición se reconstruye desde cero para poder retroceder incluso tras una rectificación.
  const avance = pasos.slice(0, indice + 1).reduce<Avance>((prev, paso) => ({ ...prev, ...paso.cambios }), {});

  // La barra y el avance usan el mismo reloj. Pausar conserva el instante exacto.
  const barra = useRef<HTMLDivElement>(null);
  const reloj = useRef<Animation | null>(null);
  useEffect(() => {
    if (fin) return;
    const tramo = barra.current!.animate(
      { transform: ['scaleX(0)', 'scaleX(1)'] }, { duration: 6000, fill: 'forwards' },
    );
    tramo.pause();
    tramo.onfinish = () => setIndice(i => Math.min(i + 1, ultimo));
    reloj.current = tramo;
    return () => {
      tramo.onfinish = null;
      tramo.cancel();
      reloj.current = null;
    };
  }, [indice, fin, ultimo]);
  useEffect(() => {
    const tramo = reloj.current;
    if (!tramo) return;
    tramo.playbackRate = velocidad;
    if (activo) tramo.play();
    else tramo.pause();
  }, [activo, indice, velocidad]);
  useEffect(() => {
    const detener = () => { if (document.hidden) setPausa(true); };
    document.addEventListener('visibilitychange', detener);
    return () => document.removeEventListener('visibilitychange', detener);
  }, []);
  function irA(posicion: number, reproducir = false) {
    if (reloj.current) reloj.current.currentTime = 0;
    setPausa(!reproducir);
    setIndice(posicion);
  }

  return <>
    <div className={"relative grid min-h-0 flex-1 gap-3 overflow-y-auto overscroll-contain px-3 pb-3 md:gap-4 md:px-6 md:pb-4 "+(ampliado?"grid-cols-1":"md:grid-cols-[17.5rem_minmax(0,1fr)]")}>
      <section aria-label="Recorrido" className={ampliado?"hidden":"flex flex-col gap-2 md:gap-3"}>
        <div className="flex items-center justify-between text-xs">
          <h3 className="font-semibold text-slate-200">Recorrido</h3>
          <p className="tabular-nums text-slate-400">Paso {indice + 1} de {pasos.length}</p>
        </div>
        <select aria-label="Ir al paso" value={indice} onChange={e => irA(Number(e.target.value))}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-sm text-slate-100 md:hidden">
          {pasos.map((p, i) => <option key={i} value={i}>{p.hora} · {p.titulo}</option>)}
        </select>
        <ol className="hidden flex-1 flex-col md:flex">
          {pasos.map((p, i) => <li key={i} className="relative flex min-h-9 flex-1">
            {i < ultimo && <span aria-hidden className={'absolute left-[21px] top-1/2 h-full w-px ' + (i < indice ? 'bg-teal-500' : 'bg-slate-700')} />}
            <button type="button" onClick={() => irA(i)} aria-current={i === indice ? 'step' : undefined}
              className={'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs transition-colors ' + (i === indice
                ? 'bg-teal-400/10 font-semibold text-teal-200 ring-1 ring-inset ring-teal-400/40'
                : 'text-slate-300 hover:bg-slate-800')}>
              <span className={'grid size-[23px] shrink-0 place-items-center rounded-full border text-[11px] tabular-nums ' +
                (i === indice ? 'border-teal-300 bg-teal-300 font-bold text-slate-950' : i < indice
                  ? 'border-teal-700 bg-teal-950 text-teal-300' : 'border-slate-600 bg-slate-900 text-slate-400')}>
                {i < indice ? <Check size={13} aria-hidden /> : i + 1}
              </span>
              <span className="flex-1">{p.titulo}</span>
              <span className={'font-mono text-[11px] ' + (i === indice ? 'text-teal-300' : 'text-slate-400')}>{p.hora}</span>
            </button>
          </li>)}
        </ol>
      </section>

      <div className="flex min-w-0 flex-col gap-3">
        <section aria-live="polite" aria-atomic="true" className="relative overflow-hidden rounded-xl border border-slate-700 bg-slate-950/60 p-3 sm:p-4 md:min-h-[144px]">
          <div className="flex items-center gap-3">
            <span className={'rounded-lg p-2 ' + (evento.estado === 'CORRECCION_DATOS' ? 'bg-amber-400/10 text-amber-300' : 'bg-teal-400/10 text-teal-300')}>
              <Icono size={22} aria-hidden />
            </span>
            <div>
              <span className="text-[11px] font-semibold tracking-wide text-teal-200">{evento.hora} h · {evento.area}</span>
              <h3 className="text-lg font-bold leading-tight text-white">{etapas.find(e => e.id === evento.estado)?.label}
                {fin && ' completado'}</h3>
            </div>
          </div>
          <p className="mt-2 text-[13px] leading-5 text-slate-300">{evento.detalle}</p>
          <div ref={barra} aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-teal-400 motion-reduce:opacity-0" />
        </section>
        <DocumentoPrueba caso={caso} datos={datos} indice={indice} ampliado={ampliado} onPausa={()=>setPausa(true)}
          onAmpliar={()=>{setPausa(true);setAmpliado(v=>!v);}}/>
        <details className="rounded-xl border border-slate-700 bg-slate-950/50 p-2.5" open={caso.id==='gkn'?true:undefined}>
          <summary className="cursor-pointer px-1 py-1 text-xs font-semibold text-slate-300">Datos y controles del expediente</summary>
          <div className="mt-2"><Expediente caso={caso} datos={datos} avance={avance}/></div>
        </details>
      </div>
    </div>

    <footer className="shrink-0 border-t border-slate-700 bg-slate-950/70 px-2 pb-2 pt-1 sm:px-4 sm:pb-3 sm:pt-2 md:px-6">
      <input type="range" aria-label="Posición de la simulación" min={0} max={ultimo} value={indice}
        aria-valuetext={evento.titulo} onChange={e => irA(Number(e.target.value))}
        className="block h-5 w-full cursor-pointer accent-teal-300" />
      <div className="mt-1 flex items-center justify-between sm:gap-1">
        <button type="button" aria-label="Reiniciar" title="Reiniciar" className={control + ' gap-1.5 sm:px-2'} onClick={() => irA(0)}>
          <RotateCcw size={17} /><span className="hidden text-xs sm:inline">Reiniciar</span>
        </button>
        <div className="flex items-center gap-0 sm:gap-2">
          <button type="button" aria-label="Paso anterior" title="Paso anterior" className={control} disabled={indice === 0} onClick={() => irA(indice - 1)}><SkipBack size={18} /></button>
          <button type="button" onClick={() => fin ? irA(0, true) : setPausa(!pausa)}
            className="flex h-10 min-w-[102px] items-center justify-center gap-1.5 rounded-lg bg-teal-300 text-xs font-bold text-slate-950 hover:bg-teal-200 sm:min-w-[134px] sm:text-sm">
            {activo ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            {fin ? 'Repetir' : activo ? 'Pausar' : 'Reproducir'}
          </button>
          <button type="button" aria-label="Paso siguiente" title="Paso siguiente" className={control} disabled={fin} onClick={() => irA(indice + 1)}><SkipForward size={18} /></button>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-slate-400 sm:inline">Velocidad</span>
          <select aria-label="Velocidad" value={velocidad} onChange={e => setVelocidad(Number(e.target.value))}
            className="h-9 cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-1 text-xs font-semibold text-slate-100 sm:px-2">
            {[0.5, 1, 2, 4].map(v => <option key={v} value={v}>{v}×</option>)}
          </select>
        </div>
      </div>
    </footer>
  </>;
}

export default function SimuladorManifiesto({ etapas, onClose }: { etapas: Etapas; onClose: () => void }) {
  const ventana = useRef<HTMLDialogElement>(null);
  const [datos, setDatos] = useState<Simulacion | null>(null);
  const [seleccion, setSeleccion] = useState(0);
  const [error, setError] = useState('');
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    const dialogo = ventana.current!;
    const scrollAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogo.showModal();
    return () => {
      dialogo.close();
      document.body.style.overflow = scrollAnterior;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function cargar() {
      try {
        const response = await apiFetch(API_URL + '/api/manifiestos/simulacion', {
          method: 'GET', signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) throw new Error(response.status === 403
          ? 'Solo SHyMA puede abrir esta simulación.' : 'No se pudieron cargar los ejemplos.');
        const { data } = await response.json() as { data: Simulacion };
        if (!data?.casos?.length || !data.casos.every(c => c.pasos.length && c.pasos.every(p => data.eventos[p])))
          throw new Error('No hay recorridos disponibles.');
        if (!controller.signal.aborted) setDatos(data);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudieron cargar los ejemplos.');
      }
    }
    void cargar();
    return () => controller.abort();
  }, [intento]);

  return <dialog ref={ventana} aria-labelledby="titulo-simulacion" aria-describedby="aviso-simulacion" onCancel={onClose}
    className="m-auto max-h-[96dvh] w-[min(1250px,96vw)] max-w-none overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl backdrop:bg-slate-950 open:flex open:flex-col">
    <header className="flex shrink-0 items-start justify-between gap-2 px-4 pt-4 md:px-6 md:pt-5">
      <div className="flex items-center gap-3">
        <span className="hidden rounded-xl border border-teal-800 bg-teal-950 p-2.5 text-teal-300 sm:inline-flex"><FlaskConical size={24} aria-hidden /></span>
        <div>
          <h2 id="titulo-simulacion" className="text-base font-bold tracking-tight sm:text-xl">Simulador de manifiestos</h2>
          <p id="aviso-simulacion" className="mt-0.5 text-xs text-slate-400 sm:text-[13px]">Datos ficticios. Al cerrar se descarta el avance.</p>
        </div>
      </div>
      <button type="button" aria-label="Cerrar simulación" className={control + ' border border-slate-700'} onClick={onClose}><X size={18} /></button>
    </header>
    {datos ? <>
      <div role="group" aria-label="Caso de prueba"
        className="mx-3 my-2.5 grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950 p-1 sm:grid-cols-4 md:mx-6 md:my-3">
        {datos.casos.map((c, i) => <button key={c.id} type="button" onClick={() => setSeleccion(i)}
          aria-pressed={seleccion === i} className={'rounded-lg px-1 py-1.5 text-xs font-semibold sm:py-2 sm:text-[13px] ' +
            (seleccion === i ? 'bg-teal-950 text-teal-200 ring-1 ring-inset ring-teal-500/60' : 'text-slate-300 hover:bg-slate-800')}>
          {c.nombre}
        </button>)}
      </div>
      <Reproductor key={datos.casos[seleccion].id} caso={datos.casos[seleccion]} datos={datos} etapas={etapas} />
    </> : error ? <div className="space-y-3 p-8 text-center text-sm">
      <p role="alert" className="text-amber-200">{error}</p>
      <button type="button" className="rounded-lg border border-slate-700 px-3 py-2 hover:bg-slate-800"
        onClick={() => { setError(''); setIntento(i => i + 1); }}>Reintentar</button>
    </div> : <p role="status" className="flex items-center justify-center gap-2 p-10 text-sm">
      <LoaderCircle size={18} aria-hidden className="motion-safe:animate-spin" /> Cargando casos de prueba…
    </p>}
  </dialog>;
}
