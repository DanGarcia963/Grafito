import { useLayoutEffect, useRef, useState } from 'react';
import { FileText, Maximize2, Minimize2, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import type { Avance, Caso, Simulacion } from './SimuladorManifiesto';
import styles from './simulador.module.css';

type Hoja = { caso: Caso; datos: Simulacion; avance: Avance; paso: string };
type Vista = Omit<Hoja, 'paso'> & { indice: number; etapa: string; ampliada: boolean; alternar: () => void };

// El primer campo de cada paso sirve de referencia al desplazar la hoja.
const cambios: Record<string, string[]> = {
  solicitud: ['generador', 'residuo_1', 'cantidad_1'],
  venta: ['generador', 'residuo_1', 'cantidad_1'],
  asignar: ['manifiesto', 'nombre_transportista', 'placas', 'transportista', 'vehiculo'],
  traslado: ['firma_generador', 'firma_transportista', 'fecha_embarque'],
  llegada: ['fecha_recepcion'],
  pesado: ['residuos_recibidos'],
  observacion: ['placas'],
  rectificacion: ['placas', 'firma_transportista', 'firma_generador'],
  revalidar: ['firma_generador', 'firma_transportista'],
  validado: ['destinatario', 'autorizacion_destinatario', 'residuos_recibidos'],
  firma: ['firma_destinatario', 'nombre_destinatario', 'cargo_destinatario'],
  archivo: ['firma_destinatario'],
};

function DocumentoUST({ caso, datos, avance, paso }: Hoja) {
  const { plantilla, ejemplo } = datos;
  const firmas = avance.firmasTraslado ? 'FIRMA SIMULADA' : avance.corregido ? 'NUEVA FIRMA PENDIENTE' : '';
  const campos: Record<string, string | null | undefined> = {
    pagina: '1/1', generador: caso.cliente, residuo_1: caso.residuo, cantidad_1: String(caso.previsto), unidad_1: 'kg',
    instrucciones: datos.instrucciones, destinatario: datos.destino,
    autorizacion_destinatario: plantilla.autorizacion, direccion_destinatario: plantilla.direccion,
    ...(avance.emitido && {
      manifiesto: caso.folio, nombre_transportista: caso.operador, cargo_transportista: 'Operador',
      transportista: ejemplo.transportista, registro_sct: ejemplo.registroSCT, autorizacion_transportista: ejemplo.autorizacion,
      vehiculo: ejemplo.vehiculo, ruta: ejemplo.ruta, placas: avance.corregido ? caso.placasCorregidas : caso.placas,
    }),
    ...(avance.firmasTraslado && { responsable_generador: ejemplo.responsable }),
    firma_generador: firmas, firma_transportista: firmas,
    ...(avance.firmasTraslado || avance.enPlanta ? { fecha_embarque: ejemplo.fecha } : {}),
    ...(avance.enPlanta && { fecha_recepcion: ejemplo.fecha }),
    ...(avance.pesado && { residuos_recibidos: caso.recibido + ' kg' }),
    ...(avance.firmado && {
      nombre_destinatario: ejemplo.receptor, cargo_destinatario: 'Recepción',
      firma_destinatario: 'FIRMA Y SELLO SIMULADOS',
    }),
  };

  return <>
    <image href={'data:image/webp;base64,' + plantilla.fondo} width="612" height="792" />
    <text x="580" y="66" textAnchor="end" fontWeight="bold" fontSize="9" fill="#a23b13">SIMULACIÓN · SIN VALIDEZ</text>
    {Object.entries(campos).map(([id, valor]) => {
      if (!valor || !plantilla.campos[id]) return null;
      const [x, y, r, b] = plantilla.campos[id];
      const ancho = r - x;
      const centro = (y + b) / 2;
      const activo = cambios[paso]?.includes(id);
      const aviso = (paso === 'observacion' && id === 'placas') || valor.includes('PENDIENTE');
      const firma = id.startsWith('firma_');
      const color = aviso ? '#b45309' : '#047565';
      const fuente = Math.min(8.4, (ancho - 4) / (valor.length * 0.56));
      return <g key={id} data-campo={id}>
        {activo && <rect x={x} y={y} width={ancho} height={b - y} rx="2"
          fill={aviso ? '#fcd34d' : '#5eead4'} fillOpacity=".36" stroke={color} strokeWidth=".7" />}
        {firma && <rect x={x + 17} y={centro - 9} rx="3" width={ancho - 34} height="18"
          fill="white" fillOpacity=".8" stroke={color} strokeWidth=".9" strokeDasharray={aviso ? '3 2' : undefined} />}
        <text x={firma ? x + ancho / 2 : x + 1.5} y={centro + fuente * 0.32} textAnchor={firma ? 'middle' : 'start'}
          fill={firma || activo ? color : '#102947'} fontSize={fuente} fontWeight="bold">{valor}</text>
      </g>;
    })}
    <text x="306" y="782" textAnchor="middle" fontSize="9" letterSpacing="1" fontWeight="bold" fill="#a23b13">
      DOCUMENTO DE PRUEBA · SIN VALIDEZ
    </text>
  </>;
}

// GKN usa un formato externo. La ficha ilustrativa muestra solo los datos del recorrido.
const filaExterna: Record<string, number> = {
  llegadaExterna: 4, pesado: 5, validado: 6, firmaExterna: 7, archivo: 8,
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
    <text x="572" y="108" fontSize="22" fontWeight="bold" textAnchor="end">{caso.folio}</text>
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

const herramienta = 'grid size-8 shrink-0 place-items-center rounded-md text-slate-200 hover:bg-slate-700 disabled:opacity-30';
export default function VistaPreviaManifiesto({ caso, datos, avance, indice, etapa, ampliada, alternar }: Vista) {
  const marco = useRef<HTMLDivElement>(null);
  const hoja = useRef<SVGSVGElement>(null);
  const [escala, setEscala] = useState({ normal: 100, grande: 100 });
  const modo = ampliada ? 'grande' : 'normal';
  const zoom = escala[modo];
  const ajustar = (valor: number) => setEscala(anterior => ({ ...anterior, [modo]: valor }));
  const paso = caso.pasos[indice];
  const evento = datos.eventos[paso];
  const externo = caso.id === 'gkn';
  const foco = datos.plantilla.campos[cambios[paso]?.[0]];

  useLayoutEffect(() => {
    const visor = marco.current!;
    const pagina = hoja.current!;
    const colocar = () => {
      const margen = parseFloat(getComputedStyle(visor).paddingLeft) * 2;
      const ancho = visor.clientWidth - margen;
      const alto = visor.clientHeight - margen;
      if (ancho <= 0 || alto <= 0) return;
      const base = ampliada ? Math.min(1040, Math.max(620, ancho)) : ancho;
      const tamanio = zoom === 0 ? Math.min(ancho, alto * 612 / 792) : base * zoom / 100;
      pagina.style.width = tamanio + 'px';
      // El centro del campo se calcula en las mismas unidades que el PDF de tamaño carta.
      const x = externo || !foco ? 306 : (foco[0] + foco[2]) / 2;
      const y = externo ? (paso in filaExterna ? 178 + (filaExterna[paso] + .5) * 55 : 100)
        : foco ? (foco[1] + foco[3]) / 2 : 0;
      visor.scrollTo({ left: x * tamanio / 612 - ancho / 2, top: y * tamanio / 612 - alto / 2 });
    };
    colocar();
    const ajustes = new ResizeObserver(colocar);
    ajustes.observe(visor);
    return () => ajustes.disconnect();
  }, [ampliada, externo, foco, paso, zoom]);

  const nombre = ampliada ? 'Volver al simulador' : 'Ampliar documento';
  return <section className={styles.vista} aria-label="Vista previa del manifiesto">
    <div className="flex shrink-0 items-center justify-between gap-1 border-b border-slate-700 px-2 py-2 sm:px-3">
      <div className="flex min-w-0 items-center gap-2">
        <FileText size={18} className="hidden shrink-0 text-teal-300 lg:block" aria-hidden />
        <div className="min-w-0 sm:flex sm:items-center sm:gap-2">
          {ampliada && <span className="block text-[10px] font-bold uppercase tracking-wider text-teal-300">Simulación</span>}
          <h3 className="truncate text-xs font-semibold text-white sm:text-sm">{ampliada ? etapa : 'Vista previa'}</h3>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <span className="mr-1 hidden text-[11px] tabular-nums text-slate-300 lg:inline">{zoom ? zoom + '%' : 'Página completa'}</span>
        <div className={ampliada ? 'flex' : 'hidden min-[800px]:flex'}>
          <button type="button" aria-label="Alejar" title="Alejar" className={herramienta} disabled={zoom <= 50}
            onClick={() => ajustar(zoom - 25)}><ZoomOut size={16} /></button>
          <button type="button" aria-label={zoom ? 'Ajustar página completa' : 'Volver al ancho inicial'}
            title={zoom ? 'Ajustar página completa' : 'Volver al ancho inicial'} className={herramienta}
            onClick={() => ajustar(zoom ? 0 : 100)}><Scan size={16} /></button>
          <button type="button" aria-label="Acercar" title="Acercar" className={herramienta} disabled={zoom >= 200}
            onClick={() => ajustar(zoom ? zoom + 25 : 100)}><ZoomIn size={16} /></button>
        </div>
        <button type="button" aria-label={nombre} title={nombre} onClick={alternar}
          className="ml-1 flex h-8 items-center gap-1.5 rounded-md border border-teal-700 bg-teal-950 px-2.5 text-xs font-semibold text-teal-200 hover:bg-teal-900">
          {ampliada ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
          {ampliada ? 'Volver' : 'Ampliar'}
        </button>
      </div>
    </div>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-slate-700 px-3 py-2 text-[11px] text-slate-300">
      <span aria-live="polite">{ampliada && (indice + 1) + '/' + caso.pasos.length + ' · '}{evento.titulo}
        {ampliada && <span className="hidden sm:inline"> · {evento.hora} h · {evento.area}</span>}
      </span>
      <span className="font-mono text-teal-200">{avance.emitido && caso.folio + ' · '}{avance.vinculada ? caso.orden : 'Sin OV'}</span>
    </div>
    <div ref={marco} className={styles.papel} tabIndex={0} role="region" aria-label="Hoja del manifiesto">
      <svg ref={hoja} className={styles.hoja} viewBox="0 0 612 792" role="img" fontFamily="Arial, sans-serif"
        aria-label={(externo ? 'Ficha externa ilustrativa de GKN' : 'Manifiesto UST de prueba') + ' · ' + evento.titulo}>
        {externo ? <RegistroExterno {...{ caso, datos, avance, paso }} /> : <DocumentoUST {...{ caso, datos, avance, paso }} />}
      </svg>
    </div>
  </section>;
}
