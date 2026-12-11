'use client';
import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { pedir } from '@/utils/api';

type TipoTransporte = 'TORTON' | 'TRAILER';
const ETIQUETAS = { TORTON: 'Tortón', TRAILER: 'Tráiler' };
type Entrega = {
  viaje_id: number; viaje: string; estado: string; fecha: string | null;
  tipo: TipoTransporte; placa: string; capacidad: number; entrega: string;
  orden: string; destino: string; estado_entrega: string; contenedores: number; kg: number;
};
const kilos = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 4 });
const fecha = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'America/Mexico_City' });

function CamionVisual({ tipo, contenedores, capacidad }: { tipo: TipoTransporte; contenedores: number; capacidad: number }) {
  const esTrailer = tipo === 'TRAILER';
  const columnas = Math.max(1, Math.ceil(capacidad / 2));
  const cajaX = esTrailer ? 24 : 64;
  const cajaY = 56;
  const cajaAncho = esTrailer ? 464 : 366;
  const cajaAlto = 122;
  const cabinaX = esTrailer ? 510 : 449;
  const separacion = esTrailer ? 3.5 : 5;
  const margen = 9;
  const anchoContenedor = (cajaAncho - margen * 2 - (columnas - 1) * separacion) / columnas;
  const altoContenedor = (cajaAlto - margen * 2 - separacion) / 2;
  const cargados = Math.min(contenedores, capacidad);
  const color = esTrailer ? '#0f766e' : '#2563eb';

  return <svg className="w-full max-w-[650px]" viewBox="0 0 680 244"
    role="img" aria-label={ETIQUETAS[tipo] + ': ' + cargados + ' de ' + capacidad + ' contenedores representados'}>
    <path d="M 23 223 H 655" stroke="#dbe7df" strokeWidth="3" strokeLinecap="round"/>
    <path d={'M ' + (cajaX + 8) + ' 187 H 642'} stroke="#64748b" strokeWidth="11" strokeLinecap="round"/>
    <rect x={cajaX} y={cajaY} width={cajaAncho} height={cajaAlto} rx="8"
      fill="#f8fafc" stroke="#64748b" strokeWidth="3"/>
    <rect x={cajaX + 3} y={cajaY + 3} width={cajaAncho - 6} height="13" rx="4"
      fill={esTrailer ? '#ccfbf1' : '#dbeafe'}/>
    {Array.from({ length: capacidad }, (_, indice) => {
      const fila = 1 - Math.floor(indice / columnas);
      const columna = indice % columnas;
      const x = cajaX + margen + columna * (anchoContenedor + separacion);
      const y = cajaY + margen + fila * (altoContenedor + separacion);
      const lleno = indice < cargados;
      return <g key={indice}>
        <rect x={x} y={y} width={anchoContenedor} height={altoContenedor} rx="3"
          fill={lleno ? (esTrailer ? '#99f6e4' : '#93c5fd') : '#eef2f5'}
          stroke={lleno ? color : '#cbd5e1'} strokeWidth={lleno ? 1.7 : 1.1}
          style={{ transition: 'fill 260ms ease, stroke 260ms ease' }}/>
        {lleno && <>
          <path d={'M ' + (x + anchoContenedor * 0.33) + ' ' + (y + 5) +
            ' V ' + (y + altoContenedor - 5) +
            ' M ' + (x + anchoContenedor * 0.66) + ' ' + (y + 5) +
            ' V ' + (y + altoContenedor - 5)}
            fill="none" stroke={color} strokeWidth="1.2" opacity=".5"/>
          <rect x={x + 4} y={y + 4} width={Math.max(3, anchoContenedor - 8)} height="4" rx="1.5"
            fill="#fff" opacity=".42"/>
        </>}
      </g>;
    })}
    <path d={'M ' + cabinaX + ' 185 V 111 Q ' + cabinaX + ' 100 ' + (cabinaX + 12) +
      ' 100 H ' + (cabinaX + 95) + ' L ' + (cabinaX + 139) +
      ' 147 V 185 Z'} fill={esTrailer ? '#115e59' : '#1d4ed8'}
      stroke={esTrailer ? '#134e4a' : '#1e40af'} strokeWidth="3" strokeLinejoin="round"/>
    <path d={'M ' + (cabinaX + 17) + ' 112 H ' + (cabinaX + 85) +
      ' L ' + (cabinaX + 111) + ' 141 H ' + (cabinaX + 17) + ' Z'}
      fill="#dbeafe" stroke="#93c5fd" strokeWidth="2" strokeLinejoin="round"/>
    <path d={'M ' + (cabinaX + 96) + ' 114 V 182'} stroke="#ffffff" strokeWidth="2" opacity=".45"/>
    <rect x={cabinaX + 120} y="159" width="19" height="11" rx="3" fill="#fef3c7"/>
    <rect x={cabinaX + 8} y="168" width="14" height="6" rx="2" fill="#cbd5e1"/>
    {[cajaX + (esTrailer ? 360 : 115), cajaX + (esTrailer ? 431 : 304), cabinaX + 98].map((cx, indice) =>
      <g key={indice}>
        <circle cx={cx} cy="202" r="22" fill="#334155"/>
        <circle cx={cx} cy="202" r="12" fill="#cbd5e1" stroke="#64748b" strokeWidth="3"/>
        <circle cx={cx} cy="202" r="4" fill="#64748b"/>
      </g>)}
    <rect x={cajaX + 9} y={cajaY + cajaAlto + 3} width={cajaAncho - 18} height="5" rx="2" fill="#94a3b8"/>
  </svg>;
}

function TarjetaViaje({ entregas }: { entregas: Entrega[] }) {
  const viaje = entregas[0];
  const contenedores = entregas.reduce((total, e) => total + e.contenedores, 0);
  const kg = entregas.reduce((total, e) => total + e.kg, 0);
  return <article className="min-w-0 rounded-xl border border-slate-200 p-4">
    <h4 className="font-bold text-[#173e35]">{ETIQUETAS[viaje.tipo]} · {viaje.placa}</h4>
    <p className="break-all text-xs text-slate-600">{viaje.viaje}</p>
    <p className="mt-1 text-sm">{viaje.estado} · {viaje.fecha ? fecha.format(new Date(viaje.fecha)) : 'Fecha por definir'}</p>
    <CamionVisual tipo={viaje.tipo} capacidad={viaje.capacidad} contenedores={contenedores}/>
    <p className="text-sm font-semibold text-[#173e35]">{contenedores} contenedores del cliente · {kilos.format(kg)} kg asignados</p>
    <p className="text-xs text-slate-500">Capacidad del vehículo: {viaje.capacidad} contenedores</p>
    <ul className="mt-3 divide-y divide-slate-100">{entregas.map(e =>
      <li key={e.entrega} className="py-2 text-xs">
        <strong>{e.orden} · {e.destino}</strong>
        <div className="break-all">{e.entrega} · {e.estado_entrega}</div>
        <div>{e.contenedores} contenedores · {kilos.format(e.kg)} kg</div>
      </li>)}</ul>
  </article>;
}

export default function PortalPlanTransportes({ clienteId }: { clienteId: number }) {
  const [entregas, setEntregas] = useState<Entrega[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let activo = true;
    let consultando = false;
    const cargar = async () => {
      if (consultando || document.hidden) return;
      consultando = true;
      try {
        const res = await pedir('/api/portal-cliente/transportes?clienteId=' + clienteId, undefined, 'GET');
        if (activo) { setEntregas(res.entregas); setError(''); }
      } catch (e) {
        if (activo) setError(e instanceof Error ? e.message : 'No se pudieron consultar los transportes.');
      } finally { consultando = false; }
    };
    void cargar();
    const timer = window.setInterval(cargar, 60000);
    document.addEventListener('visibilitychange', cargar);
    return () => { activo = false; clearInterval(timer); document.removeEventListener('visibilitychange', cargar); };
  }, [clienteId]);
  const viajes = new Map<number, Entrega[]>();
  for (const e of entregas ?? []) {
    const grupo = viajes.get(e.viaje_id);
    if (grupo) grupo.push(e);
    else viajes.set(e.viaje_id, [e]);
  }
  const grupos = Array.from(viajes.values());
  const terminados = grupos.filter(grupo => grupo[0].estado === 'ENTREGADO');
  return <section className="rounded-2xl border border-[#e0e8e0] bg-white p-5 shadow-sm md:p-6">
    <h3 className="flex items-center gap-2 text-lg font-bold text-[#173e35]"><Truck size={21}/> Transportes de Logística</h3>
    <p className="mt-1 text-xs text-slate-600">Cada casilla coloreada representa un contenedor asignado a este cliente.</p>
    {error && <p className="mt-3 text-sm text-red-700" role="alert">Error al actualizar: {error}</p>}
    {!error && entregas === null && <p role="status">Consultando viajes…</p>}
    {entregas && !grupos.length && <p className="mt-3 text-sm">Todavía no hay viajes con entregas asignadas a este cliente.</p>}
    <div className="mt-3 grid gap-3 lg:grid-cols-2">{grupos.filter(grupo => grupo[0].estado !== 'ENTREGADO')
      .map(grupo => <TarjetaViaje key={grupo[0].viaje_id} entregas={grupo}/>)}</div>
    {terminados.length > 0 && <details className="mt-4"><summary className="cursor-pointer font-semibold">
      Viajes entregados ({terminados.length})</summary>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">{terminados.map(grupo =>
        <TarjetaViaje key={grupo[0].viaje_id} entregas={grupo}/>)}</div>
    </details>}
  </section>;
}
