'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import { CamposUST, DestinatarioUST, FirmaUST, VisorUST, type DatosFijosUST } from './FormatoUST';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDownToLine, CheckCircle2, ChevronDown, ClipboardCheck, FileText, FlaskConical, Mail, RefreshCw, Truck } from 'lucide-react';
import { useSocket } from '@/context/SocketContext';
import { API_URL, apiFetch, pedir, sesionActual } from '@/utils/api';
import FloatingModal from '@/components/FloatingModal';

type Stage = 'PEDIDO' | 'RECOLECCION' | 'EN_TRANSITO' | 'PESAJE' | 'VERIFICAR_DATOS' | 'CORRECCION_DATOS' | 'CONTADURIA' | 'RESGUARDO';
type Person = { id_Persona: number; nombre: string; tipo_persona: string };
type Client = { id_Persona: number; nombre: string; crm_perfil_comercial?: { correo: string | null } | null };
type Order = {
  id: number; folio: string; cantidad: string; unidad: string; orden_cliente: string;
  estado: string; tipo_venta: string; cliente: Client;
  producto: { nombre_Producto: string }; materiales_recibidos: { id: number }[];
};
type EventItem = { id: number; accion: string; estado_anterior: string | null; estado_nuevo: string; actor_usuario: string; actor?: { nombre: string } | null; creado_en: string; datos?: Record<string, unknown> | null };
type Manifest = {
  formato_ust?: Record<string,string>; firmas_ust?:boolean;
  id: number; no_Manifiesto: string | null; fecha_Expedicion: string | null; estado: Stage;
  orden_venta_id: number | null; es_gkn: boolean; razon_social_generadora: string | null; nombre_residuo: string | null;
  transportista: string | null; transportista_autorizacion: string | null; transportista_placas: string | null;
  transportista_registro_sct: string | null; destino_autorizacion: string | null; destino_razon_social: string | null;
  linea_Produccion: string | null; numero_compra: string | null; peso_pedido: string | null; peso_llegada: string | null;
  fecha_recepcion_almacen: string | null; checklist: Record<string, boolean> | null; motivo_correccion: string | null;
  documento_llegada_nombre: string | null; documento_manifiesto_nombre: string | null; resguardado_en: string | null;
  creado_en: string; actualizado_en: string; operador?: { id_Persona: number; nombre: string } | null;
  firmado_en?: string | null; firmado_por?: { id_Persona: number; nombre: string } | null; resguardado_por?: { id_Persona: number; nombre: string } | null;
  cliente?: Client | null; orden_venta?: Order | null; eventos: EventItem[];
};
type Product = { id_Produc_Mater: number; nombre_Producto: string; UM: string };
type Catalogs = { datos_fijos_ust?: DatosFijosUST; productos: Product[]; operadores: Person[]; clientes: Client[]; ordenes: Omit<Order, 'estado' | 'tipo_venta' | 'materiales_recibidos'>[] };
type ManifestModal = { version?:number; tipo: 'pdf' | 'firmaUST' | 'crear' | 'completo' | 'conciliar' | 'asignar' | 'pesaje' | 'verificar' | 'corregir' | 'resguardo'; manifest?: Manifest };
type AvailableOrder = Pick<Order, 'id' | 'folio' | 'cantidad' | 'unidad' | 'producto' | 'tipo_venta'> & {
  orden_cliente: string | null; fecha_confirmacion: string | null; pedido_automatico: boolean;
};
const pendingOrder = (m: Manifest) => !m.es_gkn && !m.orden_venta_id;
type Trace = {
  valida: boolean; ambigua: boolean; directa: boolean; por_consumo: boolean;
  recepciones: { id: number; folio: string; lotes_mp_ids: number[]; kg_entrada: string }[];
  pruebas: { via: string; materia_prima_id: number; materia_prima_folio: string;
    orden_produccion_id: number | null; lote_produccion_id: number | null;
    producto_terminado_id: number | null; contenedores_pt_ids: number[] }[];
  diferencia_almacen_menos_manifiesto_kg: string | null;
  aviso_pesaje: string | null;
};

const stages: { id: Stage; label: string; area: string; hint: string }[] = [
  { id: 'PEDIDO', label: 'Pedido', area: 'Logística', hint: 'Asigna operador. El folio se genera al enviar.' },
  { id: 'RECOLECCION', label: 'Recolección', area: 'Operador / GKN externo', hint: 'Firmas de entrega y transporte. Almacén recibe GKN externo.' },
  { id: 'EN_TRANSITO', label: 'En tránsito', area: 'Almacén', hint: 'Confirma la llegada a planta.' },
  { id: 'PESAJE', label: 'Pesaje', area: 'Almacén', hint: 'Registra el peso real y el documento de llegada.' },
  { id: 'VERIFICAR_DATOS', label: 'Validar datos', area: 'SHyMA', hint: 'Completa el checklist documental y de trazabilidad.' },
  { id: 'CORRECCION_DATOS', label: 'Corrección de datos', area: 'Logística', hint: 'Revisa los datos y envía a Firma y sello o devuelve a Validar datos.' },
  { id: 'CONTADURIA', label: 'Firma y sello', area: 'SHyMA', hint: 'Revisa el documento y registra la firma antes de enviarlo a Resguardo.' },
  { id: 'RESGUARDO', label: 'Resguardo', area: 'SHyMA', hint: 'Sube y conserva el PDF final del manifiesto.' },
];
const completeDestinations = [
  { id: 'VERIFICAR_DATOS', label: 'Validar datos', hint: 'SHyMA valida el checklist y Logística revisa los datos antes de la firma.', action: 'Registrar y enviar a validación' },
  { id: 'CONTADURIA', label: 'Firma y sello', hint: 'Pasa a firma sin pasar por el checklist de SHyMA.', action: 'Registrar y enviar a Firma y sello' },
  { id: 'RESGUARDO', label: 'Resguardo directo', hint: 'Omite el checklist y la firma en el sistema. SHyMA deberá confirmar el PDF final.', action: 'Registrar y enviar a Resguardo' },
] as const;

const SimuladorManifiesto = dynamic(() => import('./SimuladorManifiesto'), { ssr: false });

function BotonSimulacion() {
  const [abierta, setAbierta] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setAbierta(true)}
      className="flex items-center gap-2 rounded-lg border border-teal-700 bg-teal-950/60 px-4 py-3 text-sm font-semibold text-teal-200 hover:bg-teal-900/60">
      <FlaskConical size={17} aria-hidden /> Simular manifiesto
    </button>
    {abierta && <SimuladorManifiesto etapas={stages} onClose={() => setAbierta(false)} />}
  </>;
}

function CompleteDestination({ busy }: { busy: boolean }) {
  const [selected, setSelected] = useState<(typeof completeDestinations)[number]>(completeDestinations[0]);
  return <>
    <fieldset disabled={busy}>
      <legend className="mb-2 font-semibold text-slate-100">¿A dónde se enviará el manifiesto?</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {completeDestinations.map(option => <label key={option.id}
          className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 ${selected.id === option.id
            ? 'border-violet-400 bg-violet-950/60' : 'border-slate-700 bg-slate-950 hover:border-slate-500'}`}>
          <input type="radio" className="mt-1 accent-violet-400" name="destino" value={option.id}
            checked={selected.id === option.id} onChange={() => setSelected(option)} />
          <span><span className="block text-sm font-semibold">{option.label}</span>
            <span className="mt-1 block text-xs text-slate-300">{option.hint}</span>
          </span>
        </label>)}
      </div>
    </fieldset>
    <button type="submit" disabled={busy} className="w-full rounded-lg bg-violet-700 px-4 py-2 font-semibold hover:bg-violet-600 disabled:opacity-50">
      {selected.action}
    </button>
  </>;
}

const metadataFields = [
  ['razon_social_generadora', 'Razón social generadora'],
  ['nombre_residuo', 'Nombre del residuo'],
  ['transportista', 'Transportista'],
  ['transportista_autorizacion', 'Autorización SEMARNAT del transportista'],
  ['transportista_placas', 'Placas'],
  ['transportista_registro_sct', 'Registro SCT'],
  ['linea_Produccion', 'Línea de producción'],
  ['numero_compra', 'No. de compra'],
] as const;
const checkItems: { key: string; label: string }[] = [
  { key: 'razonSocial', label: 'Razón social generadora validada' },
  { key: 'nombreResiduo', label: 'Nombre del residuo validado' },
  { key: 'gknVerificado', label: 'Confirmé si el manifiesto corresponde a GKN' },
  { key: 'transportistaAutorizacion', label: 'Autorización SEMARNAT del transportista' },
  { key: 'transportistaPlacas', label: 'Placas del transportista' },
  { key: 'transportistaRegistroSct', label: 'Número de registro SCT' },
  { key: 'destinoAutorizacion', label: 'Autorización SEMARNAT del destino final' },
  { key: 'destinoRazonSocial', label: 'Razón social del destino final' },
  { key: 'lineaProduccion', label: 'Línea de producción' },
  { key: 'certificadoTrazable', label: 'Recepción de materia prima trazable a la OV' },
  { key: 'numeroCompra', label: 'Número de compra de Ventas' },
  { key: 'registroBitacora', label: 'Registro en bitácora de residuos' },
];
const asText = (value: unknown) => value == null ? '' : String(value);
const dateOnly = (value: string | null) => value ? value.slice(0, 10) : '';
const showDate = (value: string | null) => value ? new Date(value).toLocaleString('es-MX') : '—';
const subscribeArea = (callback: () => void) => {
  window.addEventListener('sesion-cambiada', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('sesion-cambiada', callback);
    window.removeEventListener('storage', callback);
  };
};
const currentArea = () => sesionActual()?.area ?? 'guest';
const serverArea = () => 'loading';

async function upload(path: string, form: FormData) {
  const response = await apiFetch(`${API_URL}${path}`, { method: 'POST', body: form });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.success === false)
    throw new Error(Array.isArray(result?.message) ? result.message.join(', ') : result?.message ?? 'No se pudo completar la acción.');
  return result;
}

type RegisterEntry<T> = (nombre: string, detalle?: string) => Promise<{ data: T; creado: boolean }>;

function CatalogField<T extends Person | Client | Product>({ kind, options, initialId, register, required = false }: {
  kind: 'Cliente' | 'Operador' | 'Producto';
  options: { id: number | string; label: string }[];
  initialId?: number | string;
  register?: RegisterEntry<T>;
  required?: boolean;
}) {
  const client = kind === 'Cliente';
  const product = kind === 'Producto';
  const [unit, setUnit] = useState('');
  const [email, setEmail] = useState('');
  const [selected, setSelected] = useState(String(initialId ?? ''));
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function save() {
    if (!register || !name?.trim() || (product && !unit) || saving) return;
    setSaving(true);
    setError('');
    try {
      const { data, creado } = await register(name.trim(), product ? unit : client ? email.trim() : undefined);
      setSelected(String('id_Produc_Mater' in data ? data.id_Produc_Mater : data.id_Persona));
      setName(null);
      setNotice(creado ? kind + ' registrado y seleccionado.' : 'Se seleccionó el registro existente sin modificarlo.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el registro.');
    } finally {
      setSaving(false);
    }
  }

  return <div className="space-y-2">
    <label>{product ? 'Nombre del residuo' : kind}
      <select required={required || name !== null} disabled={saving} name={product ? 'producto_residuo_id' : client ? 'cliente_id' : 'operador_id'} value={name === null ? selected : ''}
        onChange={e => { setSelected(e.target.value); setNotice(''); setName(null); setError(''); }}
        className="field">
        <option value="">Selecciona {kind.toLowerCase()}</option>
        {options.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
    {register && (name === null
      ? <button type="button" className="text-xs font-semibold text-cyan-300 hover:underline"
          onClick={() => { setName(''); setUnit(''); setEmail(''); setNotice(''); }}>+ Registrar {kind.toLowerCase()}</button>
      : <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950 p-3">
          <label>{product ? 'Nombre del producto' : client ? 'Nombre o razón social' : 'Nombre completo'}
            <input className="field" maxLength={150} value={name} disabled={saving}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }} />
          </label>
          {product && <label className="block">Unidad de medida
            <select className="field" value={unit} disabled={saving} onChange={e => setUnit(e.target.value)}>
              <option value="">Selecciona unidad</option>
              {['Kilogramos', 'Litros', 'Piezas'].map(u => <option key={u}>{u}</option>)}
            </select>
          </label>}
          {client && <label className="block">Correo para enviar el manifiesto (opcional)
            <input className="field" inputMode="email" maxLength={180} value={email} disabled={saving}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }} />
          </label>}
          <p className="text-xs text-slate-400">Se guardará en el catálogo al confirmar el alta.</p>
          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
          <div className="flex flex-wrap gap-3 text-xs">
            <button type="button" disabled={saving || !name.trim() || (product && !unit)} onClick={save}
              className="rounded bg-cyan-700 px-3 py-2 font-semibold disabled:opacity-50">
              {saving ? 'Guardando…' : 'Guardar y seleccionar'}
            </button>
            <button type="button" disabled={saving} onClick={() => { setName(null); setError(''); }}>Cancelar</button>
          </div>
        </div>)}
    {notice && <p role="status" className="text-xs text-emerald-300">{notice}</p>}
  </div>;
}


function OrderClientFields({ catalogs, register, registerProduct, complete = false }: {
  catalogs: Catalogs;
  register?: RegisterEntry<Client>;
  registerProduct?: RegisterEntry<Product>;
  complete?: boolean;
}) {
  const [orderId, setOrderId] = useState('');
  const [gkn, setGkn] = useState(false);
  const order = catalogs.ordenes.find(o => String(o.id) === orderId);
  return <>
    <label className="sm:col-span-2">Orden de venta (opcional)
      <select name="orden_venta_id" className="field" value={orderId} onChange={e => setOrderId(e.target.value)}>
        <option value="">Sin OV · conciliar después</option>
        {catalogs.ordenes.map(o => <option key={o.id} value={o.id}>{o.folio} · {o.cliente.nombre} · {o.cantidad} {o.unidad}</option>)}
      </select>
    </label>
    <div className="sm:col-span-2">
      {order ? <p>Cliente de la OV · {order.cliente.nombre}</p> :
        <CatalogField kind="Cliente" register={register} required={complete || !gkn}
          options={catalogs.clientes.map(p => ({
            id: p.id_Persona,
            label: [p.nombre, p.crm_perfil_comercial?.correo || 'sin correo', '#' + p.id_Persona].join(' · '),
          }))} />}
      {!order && <p className="mt-2 text-xs text-slate-400">
        {gkn ? 'Para vincular una OV más adelante, selecciona un cliente.' :
          'Selecciona el cliente. SHyMA podrá conciliar una OV de ese cliente cuando Ventas la confirme.'}
      </p>}
    </div>
    {!complete && <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs sm:col-span-2">
      <input type="checkbox" name="es_gkn" checked={gkn} onChange={e => setGkn(e.target.checked)} />
      Es GKN · formato externo
    </label>}
    {!complete && (gkn
      ? <ProductField products={catalogs.productos} register={registerProduct} />
      : <p className="text-xs text-teal-200 sm:col-span-2">La empresa generadora declarará de uno a tres residuos en el portal del operador antes de firmar. El peso previsto es solo una referencia para el pesaje.</p>)}
  </>;
}

function ReconcileOrder({ manifest, busy, onSubmit }: {
  manifest: Manifest; busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [orders, setOrders] = useState<AvailableOrder[] | null>(null);
  const [failure, setFailure] = useState('');
  const [selected, setSelected] = useState('');
  const order = orders?.find(o => String(o.id) === selected);
  useEffect(() => {
    let cancelled = false;
    void pedir(`/api/manifiestos/${manifest.id}/ordenes-disponibles`, undefined, 'GET')
      .then(result => { if (!cancelled) setOrders(result.data); })
      .catch(error => { if (!cancelled) setFailure(error instanceof Error ? error.message : 'No se pudieron consultar las órdenes.'); });
    return () => { cancelled = true; };
  }, [manifest.id]);

  return <form onSubmit={onSubmit} className="space-y-4 text-sm">
    <div className="rounded-lg border border-slate-700 bg-slate-950 p-3">
      <p className="font-semibold">{manifest.cliente?.nombre}</p>
      <p className="mt-1 text-xs text-slate-300">{manifest.nombre_residuo ?? 'Residuo pendiente'} · {stages.find(s => s.id === manifest.estado)?.label}</p>
      <p className="mt-1 text-xs text-slate-400">Compra del manifiesto · {manifest.numero_compra ?? 'Sin capturar'}
        {manifest.peso_llegada && ` · Llegada de ${manifest.peso_llegada} kg`}</p>
    </div>
    {failure ? <p role="alert" className="text-rose-300">{failure}</p>
      : !orders ? <p role="status">Consultando órdenes confirmadas…</p>
      : !orders.length ? <p role="status" className="text-amber-200">Este cliente no tiene órdenes disponibles. Verifica que Ventas haya confirmado la OV y que no exista otro manifiesto en proceso para esa orden.</p>
      : <label className="block">Orden de venta confirmada
        <select required name="orden_venta_id" className="field" disabled={busy} value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">Selecciona la OV</option>
          {orders.map(o => <option key={o.id} value={o.id}>{o.folio} · {o.orden_cliente ?? 'Sin compra'} · {o.producto.nombre_Producto} · {o.cantidad} {o.unidad}</option>)}
        </select>
      </label>}
    {order && <div className="space-y-2 rounded-lg border border-cyan-900 bg-cyan-950/40 p-3 text-xs text-slate-200">
      <p className="font-semibold text-cyan-200">{order.folio} · {order.producto.nombre_Producto} · {order.cantidad} {order.unidad}</p>
      <p>Compra de la OV · {order.orden_cliente ?? 'Sin capturar'} · Confirmada el {showDate(order.fecha_confirmacion)}</p>
      {manifest.numero_compra && order.orden_cliente && manifest.numero_compra !== order.orden_cliente &&
        <p className="text-amber-200">Los números de compra son distintos. Verifica que la orden corresponda a este viaje antes de confirmar.</p>}
      {order.pedido_automatico && <p>El pedido automático de Ventas se integrará en este manifiesto y dejará de aparecer como tarjeta aparte.</p>}
      <p>Se conservarán el folio, la etapa, las firmas y los documentos. La vinculación quedará registrada en la bitácora.</p>
    </div>}
    {!!orders?.length && <button disabled={!order || busy} className="w-full rounded-lg bg-cyan-700 px-3 py-2 font-semibold hover:bg-cyan-600 disabled:opacity-50">
      {busy ? 'Conciliando…' : order ? `Confirmar vínculo con ${order.folio}` : 'Confirmar vínculo'}
    </button>}
  </form>;
}

function ProductField({ products, current, register }: {
  products: Product[];
  current?: string | null;
  register?: RegisterEntry<Product>;
}) {
  const options: { id: number | string; label: string }[] = products.map(p => ({
    id: p.id_Produc_Mater,
    label: [p.nombre_Producto, p.UM, '#' + p.id_Produc_Mater].join(' · '),
  }));
  const matches = products.filter(p => p.nombre_Producto === current);
  const initialId = matches.length === 1 ? matches[0].id_Produc_Mater : current ? 'actual' : undefined;
  if (initialId === 'actual') options.unshift({ id: 'actual', label: current + ' · valor registrado' });
  return <CatalogField kind="Producto" required options={options} initialId={initialId} register={register} />;
}

function ProximoFolio({ siglas }: { siglas: string }) {
  const [numero, setNumero] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (siglas.length !== 3) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await apiFetch(API_URL + '/api/manifiestos/siguiente-folio?siglas=' + siglas,
          { signal: controller.signal, cache: 'no-store' });
        const result = await r.json();
        if (!r.ok || !result.folio) throw new Error(result.message || 'No se pudo consultar el folio.');
        if (!controller.signal.aborted) setNumero(result.folio);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo consultar el folio.');
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [siglas]);
  return <label className="mt-2 block">No. de manifiesto
    <input className="field font-semibold text-cyan-200" readOnly value={numero}
      placeholder={siglas.length < 3 ? 'Falta razón social' : error ? 'Sin vista previa' : 'Consultando…'} />
    <span className="mt-1 block" aria-live="polite">{error || (numero
      ? 'Folio propuesto. Al guardar se confirma el siguiente disponible.'
      : siglas.length < 3 ? 'Escribe al menos tres letras de la empresa generadora.' : 'Consultando la serie…')}</span>
  </label>;
}

function Desglose({datos,primero}:{datos?:Record<string,string>;primero?:string|null}) {
  if (!datos?.residuo_2 && !datos?.residuo_3) return null;
  return <fieldset className="grid gap-2 rounded-lg border border-teal-800 p-3">
    <legend>Desglose del pesaje en kg</legend>
    <p className="text-xs text-slate-300">La suma debe coincidir con el peso real de llegada.</p>
    {[1,2,3].map(i=> (i===1 || datos['residuo_'+i]) && <label key={i}>
      {i===1 ? primero : datos['residuo_'+i]} {datos['cantidad_'+i] && ` · ${datos['cantidad_'+i]} ${datos['unidad_'+i] || ''} declarados`}
      <input required name={'pesaje_kg_'+i} type="number" step="0.0001" min="0.0001" className="field" defaultValue={datos['pesaje_kg_'+i]}/>
    </label>)}
  </fieldset>;
}

function MetadataInputs({ manifest, catalogs, register, registerProduct, withAssignment = false, allowGknEdit = false, complete = false }: {
  catalogs: Catalogs; registerProduct?: RegisterEntry<Product>; manifest?: Manifest; register?: RegisterEntry<Person>;
  withAssignment?: boolean; allowGknEdit?: boolean; complete?: boolean;
}) {
  const [extras, setExtras] = useState<Record<string,string>>({});
  const [generadora, setGeneradora] = useState(manifest?.razon_social_generadora ?? '');
  const [automatico, setAutomatico] = useState(true);
  const [folio, setFolio] = useState('');
  const declaraGenerador = !complete && (withAssignment || !!manifest?.firmas_ust);
  const siglas = generadora.normalize('NFD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  return <div className="space-y-4 sm:col-span-2">
    {withAssignment && <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-lg border border-cyan-900 bg-cyan-950/30 p-3 text-xs text-slate-300">
        {manifest?.no_Manifiesto ? <p className="font-semibold text-cyan-200">Folio asignado · {manifest.no_Manifiesto}</p> : <>
          <label className="flex cursor-pointer items-center gap-2 font-semibold text-cyan-200">
            <input type="checkbox" className="size-4 shrink-0 accent-cyan-400" checked={automatico}
              onChange={e => setAutomatico(e.target.checked)} />
            Generar folio automáticamente
          </label>
          <input type="hidden" name="folio_automatico" value={String(automatico)} />
          {automatico ? !complete ? <ProximoFolio key={siglas} siglas={siglas} /> : <p className="mt-2" aria-live="polite">{siglas.length === 3
            ? `El siguiente folio de la serie ###${siglas} se asignará al guardar.`
            : 'Las siglas se toman de las primeras tres letras de la razón social generadora.'}</p>
            : <label className="mt-2 block">No. de manifiesto
              <input className="field font-mono" name="no_Manifiesto" required autoComplete="off"
                placeholder={'001' + (siglas.length === 3 ? siglas : 'KIM')}
                pattern={'(?!000)[0-9]{3}' + (siglas.length === 3 ? siglas : '[A-Z]{3}')}
                title="Usa tres dígitos del 001 al 999 y las tres letras de la empresa."
                value={folio} onChange={e => setFolio(e.target.value.trim().toUpperCase())} />
              <span className="mt-1 block text-slate-300">{siglas.length === 3
                ? `De 001${siglas} a 999${siglas}. La numeración automática continúa desde el folio más alto.`
                : 'Escribe tres dígitos y las tres primeras letras de la empresa.'}</span>
            </label>}
        </>}
      </div>
      <label>Fecha de expedición <input required type="date" name="fecha_Expedicion" defaultValue={dateOnly(manifest?.fecha_Expedicion ?? new Date().toISOString())} className="field" /></label>
      <CatalogField kind="Operador" required options={catalogs.operadores.map(p => ({
        id: p.id_Persona, label: [p.nombre, p.tipo_persona, '#' + p.id_Persona].join(' · '),
      }))} initialId={manifest?.operador?.id_Persona} register={register} />
    </div>}
    {allowGknEdit && <label className="block">Clasificación<select name="es_gkn" defaultValue={String(manifest?.es_gkn ?? false)} className="field"><option value="false">No es GKN</option><option value="true">Es GKN</option></select></label>}
    <div className="grid gap-3 sm:grid-cols-2">
      {metadataFields.map(([key, label]) => {
        if (key === 'razon_social_generadora') return <label key={key}>{label}
          <input name={key} required maxLength={200} value={generadora} onChange={e => setGeneradora(e.target.value)} className="field" />
        </label>;
        if (key === 'nombre_residuo') return declaraGenerador ? null : <ProductField key={key} products={catalogs.productos}
          current={manifest?.nombre_residuo} register={registerProduct} />;
        if (manifest?.es_gkn && !allowGknEdit && (key === 'transportista' || key.startsWith('transportista_'))) return null;
        return <label key={key}>{label}<input name={key} required={complete && key === 'linea_Produccion'} maxLength={key === 'transportista_placas' ? 40 : 200} defaultValue={asText(manifest?.[key])} className="field" /></label>;
      })}
    </div>
    <DestinatarioUST datos={catalogs.datos_fijos_ust} />
    {!manifest?.es_gkn && <div onChange={e=>{
      const el=e.target;
      if(complete && el instanceof HTMLInputElement && /^ust_(residuo|cantidad|unidad)_[123]$/.test(el.name))
        setExtras(prev=>({...prev,[el.name.slice(4)]:el.value.trim()}));
    }}>
      <CamposUST datos={manifest?.formato_ust} peso={manifest?.peso_pedido} conResiduos={!declaraGenerador}/>
      {complete && <Desglose datos={extras} primero="Residuo 1"/>}
    </div>}
    {!withAssignment && manifest?.firmas_ust && <label className="flex gap-2 text-sm text-teal-200">
      <input type="checkbox" name="revisar_residuos" />
      Solicitar al generador que corrija los residuos y volver a pedir las dos firmas.
    </label>}
    {!withAssignment&&manifest?.firmas_ust&&<p className="text-sm text-amber-300">Si cambias datos firmados, se archivará el original y se solicitarán de nuevo las dos firmas sin repetir el traslado.</p>}
  </div>;
}

function ResiduosDeclarados({ manifest }: { manifest: Manifest }) {
  const campos = manifest.formato_ust ?? {};
  const nombres = [manifest.nombre_residuo, campos.residuo_2, campos.residuo_3];
  if (!nombres.some(Boolean) || manifest.es_gkn) return null;
  return <div className="mt-2 space-y-1 rounded-lg border border-teal-900 bg-teal-950/20 p-2 text-xs text-slate-200">
    <p className="font-semibold text-teal-200">Residuos del manifiesto</p>
    {nombres.map((nombre, i) => {
      if (!nombre) return null;
      const n = i + 1;
      const cantidad = [campos['cantidad_' + n], campos['unidad_' + n]].filter(Boolean).join(' ');
      return <p className="break-words" key={n}>{n}. {[nombre, i === 0 && campos.cretib,
        campos['tipo_' + n], campos['capacidad_' + n], cantidad].filter(Boolean).join(' · ')}</p>;
    })}
  </div>;
}

function ChecklistInputs({ manifest, trazabilidad, consultando, errorTraza }: {
  manifest: Manifest; trazabilidad: Trace | null; consultando: boolean; errorTraza: string;
}) {
  const prior = manifest.checklist ?? {};
  const applicable = checkItems.filter(item => {
    if (manifest.es_gkn && item.key.startsWith('transportista')) return false;
    if (!manifest.orden_venta_id && ['certificadoTrazable', 'numeroCompra'].includes(item.key)) return false;
    if (item.key === 'certificadoTrazable' && manifest.orden_venta?.tipo_venta !== 'SERVICIO_REGENERACION') return false;
    return true;
  });
  return <div className="space-y-2">
    <ResiduosDeclarados manifest={manifest} />
    {manifest.orden_venta?.tipo_venta === 'SERVICIO_REGENERACION' && (
      <section className="rounded-lg border border-cyan-900 bg-slate-950 p-3 text-xs text-slate-300">
        <strong className="text-cyan-200">Procedencia de materia prima · OV {manifest.orden_venta_id}</strong>
        {consultando ? <p>Comprobando la recepción y los consumos reales…</p>
          : errorTraza ? <p className="text-rose-300">{errorTraza}</p>
          : trazabilidad?.ambigua ? <p className="mt-1 text-amber-300">
            Se identificaron varias recepciones relacionadas con la OV. No se puede
            acreditar este manifiesto sin especificar cuál corresponde al viaje.
            Revisa con Almacén los folios {trazabilidad.recepciones.map(r => r.folio).join(', ')}.
          </p>
          : trazabilidad?.valida ? <>
            <p className="mt-1 text-emerald-300">
              Trazabilidad encontrada por {trazabilidad.directa ? 'vínculo directo del lote' : 'consumo de producción y contenedores PT asignados'}.
              No es necesario registrar otra recepción.
            </p>
            {trazabilidad.recepciones.map(r => (
              <p key={r.id} className="mt-1">
                Recepción #{r.id} · {r.folio} · entrada {r.kg_entrada} kg · MP {r.lotes_mp_ids.join(', ')}
              </p>
            ))}
            {trazabilidad.pruebas.filter(p=>p.via === 'CONSUMO_PRODUCCION').map((p,i) => (
              <p key={i} className="mt-1">
                MP {p.materia_prima_id} → OP {p.orden_produccion_id} → LP {p.lote_produccion_id}
                → PT {p.producto_terminado_id} → envases {p.contenedores_pt_ids.join(', ')}
              </p>
            ))}
            {trazabilidad.aviso_pesaje && <p className="mt-2 rounded border border-amber-800 p-2 text-amber-200">
              {trazabilidad.aviso_pesaje}
              {' '}Diferencia Almacén − manifiesto: {trazabilidad.diferencia_almacen_menos_manifiesto_kg} kg.
              Verifica los documentos de pesaje antes de aprobar la información.
            </p>}
          </> : <p className="mt-1 text-amber-300">
            No hay procedencia comprobable. Vincula la recepción existente si corresponde
            o verifica la cadena de reserva, consumo y PT; no registres otra entrada.
          </p>}
      </section>
    )}
    {applicable.map(item => <label key={item.key} className="flex items-start gap-2 rounded-lg border border-slate-700 bg-slate-950/70 p-2.5 text-xs text-slate-200">
      <input type="checkbox" name={item.key} defaultChecked={prior[item.key] === true} className="mt-0.5 accent-cyan-500" />
      <span>{item.label}</span>
    </label>)}
    {manifest.orden_venta && <p className="rounded-lg bg-slate-950 p-2 text-xs text-slate-400">
      SHyMA verifica la recepción mediante el vínculo directo del lote o los movimientos
      físicos de consumo hacia el PT reservado a la OV. El certificado de salida se valida
      por separado en Calidad y Logística.
    </p>}
    {manifest.peso_llegada && <p className="rounded-lg bg-slate-950 p-2 text-xs text-slate-400">Peso de llegada: {manifest.peso_llegada} kg · comparación de ±500 kg validada durante el pesaje.</p>}
  </div>;
}

export default function ManifiestosPage() {
  const socket = useSocket();
  const router = useRouter();
  const area = useSyncExternalStore(subscribeArea, currentArea, serverArea);
  const [manifests, setManifests] = useState<Manifest[]>([]);
  const [expandedCards, setExpandedCards] = useState<Set<number>>(() => new Set());
  const [catalogs, setCatalogs] = useState<Catalogs>({ productos: [], operadores: [], clientes: [], ordenes: [] });
  const [exportando, setExportando] = useState(false);
  async function exportarBitacora() {
    setExportando(true);
    setError('');
    try {
      const [{ libroBitacora }, resultado] = await Promise.all([
        import('./bitacora'), pedir('/api/manifiestos', undefined, 'GET'),
      ]);
      const libro = libroBitacora(resultado.data);
      const archivo = await libro.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([archivo], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = 'Bitacora-residuos-' + new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'}).format(new Date()) + '.xlsx';
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setError('No se pudo generar la bitácora. Actualiza el tablero e inténtalo de nuevo.');
    } finally { setExportando(false); }
  }
  const [search, setSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<ManifestModal | null>(null);
  const [trazabilidad, setTrazabilidad] = useState<Trace | null>(null);
  const [consultandoTraza, setConsultandoTraza] = useState(false);
  const [errorTraza, setErrorTraza] = useState('');

  const load = useCallback(async () => {
    const [m, c] = await Promise.all([
      pedir('/api/manifiestos', undefined, 'GET'),
      pedir('/api/manifiestos/catalogos', undefined, 'GET'),
    ]);
    setManifests(m.data ?? []);
    setCatalogs({ datos_fijos_ust: c.datos_fijos_ust, productos: c.productos ?? [], operadores: c.operadores ?? [], clientes: c.clientes ?? [], ordenes: c.ordenes ?? [] });
  }, []);

  useEffect(() => {
    if (area === 'loading') return;
    const allowed = ['seguridad', 'logistica', 'almacen', 'contaduria'];
    if (!allowed.includes(area)) { router.replace('/'); return; }
    const timer = window.setTimeout(() => {
      void load().catch(e => setError(e instanceof Error ? e.message : 'No se pudieron cargar los manifiestos')).finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [area, load, router]);

  useEffect(() => {
    const refresh = () => { void load().catch(e => setError(e instanceof Error ? e.message : 'No se pudieron actualizar los manifiestos')); };
    socket?.on('MANIFIESTO_ACTUALIZADO', refresh);
    return () => { socket?.off('MANIFIESTO_ACTUALIZADO', refresh); };
  }, [socket, load]);

  function openChecklist(manifest: Manifest) {
    setTrazabilidad(null);
    setErrorTraza('');
    setConsultandoTraza(Boolean(manifest.orden_venta_id));
    setModal({ tipo: 'verificar', manifest });
  }

  useEffect(() => {
    if (modal?.tipo !== 'verificar' || !modal.manifest?.orden_venta_id) return;
    let cancelado = false;
    void pedir(`/api/manifiestos/${modal.manifest.id}/trazabilidad`, undefined, 'GET')
      .then((r) => { if (!cancelado) setTrazabilidad(r.data ?? null); })
      .catch((e) => { if (!cancelado) setErrorTraza(e instanceof Error ? e.message : 'No se pudo comprobar la recepción.'); })
      .finally(() => { if (!cancelado) setConsultandoTraza(false); });
    return () => { cancelado = true; };
  }, [modal?.tipo, modal?.manifest?.id, modal?.manifest?.orden_venta_id]);

  const filtered = useMemo(() => manifests.filter(m => {
    if (onlyPending && !pendingOrder(m)) return false;
    if (!search.trim()) return true;
    const q = search.toLocaleLowerCase();
    return [m.no_Manifiesto, m.razon_social_generadora, m.nombre_residuo, m.formato_ust?.residuo_2, m.formato_ust?.residuo_3,
      m.cliente?.nombre, m.orden_venta?.folio, m.orden_venta?.cliente.nombre, m.transportista]
      .some(v => String(v ?? '').toLocaleLowerCase().includes(q));
  }), [manifests, onlyPending, search]);

  const act = async (id: number, path: string, body?: unknown) => {
    setBusy(id); setError(''); setNotice('');
    try {
      const result = await pedir(path, body);
      setNotice(result.mensaje ?? 'Cambios guardados.');
      await load();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo completar la acción'); }
    finally { setBusy(null); }
    return false;
  };

  const submitForm = (id: number, path: string, build: (form: FormData) => unknown) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (await act(id, path, build(new FormData(e.currentTarget)))) setModal(null);
  };

  const actUpload = async (id: number, path: string, form: FormData) => {
    setBusy(id); setError(''); setNotice('');
    try { const result = await upload(path, form); setNotice(result.mensaje ?? 'Documento guardado.'); await load(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar el documento'); }
    finally { setBusy(null); }
    return false;
  };

  const submitUpload = (id: number, path: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (await actUpload(id, path, new FormData(e.currentTarget))) setModal(null);
  };

  const download = async (id: number, tipo: 'manifiesto' | 'llegada' | 'recoleccion', nombre: string) => {
    try {
      const response = await apiFetch(tipo==='recoleccion'?`${API_URL}/api/operador/${id}/pdf`:`${API_URL}/api/manifiestos/${id}/documento/${tipo}`);
      if (!response.ok) throw new Error('No se pudo descargar el documento.');
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = nombre; anchor.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo descargar el documento'); }
  };

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const formElement = e.currentTarget; const form = new FormData(formElement);
    setBusy(0); setError(''); setNotice('');
    try {
      const result = await pedir('/api/manifiestos', {
        orden_venta_id: form.get('orden_venta_id') || null,
        cliente_id: form.get('cliente_id') || null,
        es_gkn: form.get('es_gkn') === 'on',
        razon_social_generadora: form.get('razon_social_generadora'),
        ...(form.has('producto_residuo_id') ? { producto_residuo_id: form.get('producto_residuo_id') } : {}),
        peso_pedido: form.get('peso_pedido') || null,
      });
      setNotice(result.mensaje ?? 'Solicitud guardada. Logística asigna los pedidos sin operador.');
      formElement.reset();
      await load();
      setModal(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo crear el manifiesto'); }
    finally { setBusy(null); }
  };

  const registerClient: RegisterEntry<Client> = async (nombre, correo) => {
    setBusy(0);
    try {
      const result = await pedir('/api/manifiestos/clientes', { nombre, correo });
      const client: Client = result.data;
      setCatalogs(c => ({
        ...c,
        clientes: [...c.clientes.filter(p => p.id_Persona !== client.id_Persona), client]
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      }));
      return result;
    } finally {
      setBusy(null);
    }
  };

  const registerProduct: RegisterEntry<Product> = async (nombre, UM) => {
    setBusy(0);
    try {
      const result = await pedir('/api/manifiestos/productos', { nombre, UM });
      const product: Product = result.data;
      setCatalogs(c => ({
        ...c,
        productos: [...c.productos.filter(p => p.id_Produc_Mater !== product.id_Produc_Mater), product]
          .sort((a, b) => a.nombre_Producto.localeCompare(b.nombre_Producto, 'es')),
      }));
      return result;
    } finally {
      setBusy(null);
    }
  };

  const registerOperator = async (nombre: string) => {
    setBusy(0);
    try {
      const result = await pedir('/api/manifiestos/operadores', { nombre });
      const person: Person = result.data;
      setCatalogs(c => ({
        ...c,
        operadores: [...c.operadores.filter(p => p.id_Persona !== person.id_Persona), person]
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      }));
      return result;
    } finally {
      setBusy(null);
    }
  };

  const createComplete = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formElement = e.currentTarget;
    setBusy(0); setError(''); setNotice('');
    try {
      const result = await upload('/api/manifiestos/completo', new FormData(formElement));
      setNotice(result.mensaje ?? 'Manifiesto completo registrado.');
      formElement.reset();
      await load();
      setModal(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo registrar el manifiesto completo'); }
    finally { setBusy(null); }
  };

  const roleLabel: Record<string, string> = { seguridad: 'SHyMA', logistica: 'Logística', almacen: 'Almacén', contaduria: 'Contaduría' };

  return <main className="min-h-screen bg-slate-950 p-4 text-slate-100 md:p-8">
    <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[.18em] text-cyan-400">Operación · Manifiestos</p>
        <h1 className="mt-1 text-3xl font-bold">Seguimiento de manifiestos</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-400">SHyMA puede registrar el manifiesto sin OV y conciliarlo cuando Ventas confirme la orden del cliente.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-cyan-900 bg-cyan-950/60 px-3 py-1.5 text-xs text-cyan-200">Sesión: {roleLabel[area] ?? area}</span>
        {['seguridad', 'contaduria'].includes(area) && <Link href="/matriz" className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800">Matriz Legal</Link>}
        {['logistica', 'almacen'].includes(area) && <Link href="/logistica-entregas" className="rounded-lg border border-emerald-700 bg-emerald-950/50 px-3 py-2 text-sm font-semibold text-emerald-300 hover:bg-emerald-900">Entregas y embarques</Link>}
        <Link href="/" className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800">Inicio</Link>
        <button onClick={() => { setLoading(true); void load().catch(e => setError(e.message)).finally(() => setLoading(false)); }} className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800"><RefreshCw size={15} /> Actualizar</button>
      </div>
    </header>

    {error && <p role="alert" className="mb-4 rounded-lg border border-red-900 bg-red-950/70 p-3 text-sm text-red-200">{error}</p>}
    {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-900 bg-emerald-950/50 p-3 text-sm text-emerald-200">{notice}</p>}

    {area === 'seguridad' && <div className="mb-5 flex flex-wrap gap-3">
      <button type="button" onClick={() => setModal({ tipo: 'crear' })} className="rounded-lg border border-cyan-800 bg-cyan-950/60 px-4 py-3 text-left text-sm font-semibold text-cyan-200 hover:bg-cyan-900/60">+ Crear solicitud para Recolección</button>
      <button type="button" onClick={() => setModal({ tipo: 'completo' })} className="rounded-lg border border-violet-800 bg-violet-950/60 px-4 py-3 text-left text-sm font-semibold text-violet-200 hover:bg-violet-900/60">+ Registrar manifiesto completo</button>
      <button type="button" disabled={exportando} onClick={exportarBitacora} title="Histórico completo de pesajes confirmados, sin filtros del tablero"
        className="flex items-center gap-2 rounded-lg border border-emerald-700 bg-emerald-950/60 px-4 py-3 text-sm font-semibold text-emerald-200 hover:bg-emerald-900/60 disabled:opacity-60">
        <ArrowDownToLine size={17}/>{exportando ? 'Generando Excel…' : 'Bitácora de residuos · Excel'}
      </button>
      <BotonSimulacion />
    </div>}

    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-400">{filtered.length} manifiestos · {manifests.filter(m => m.estado === 'RESGUARDO' && m.resguardado_en).length} con PDF resguardado</p>
      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-800 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
        <input type="checkbox" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} className="accent-amber-400" />
        Solo pendientes de OV ({manifests.filter(pendingOrder).length})
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!filtered.some(m => !expandedCards.has(m.id))}
          onClick={() => setExpandedCards(prev => new Set([...prev, ...filtered.map(m => m.id)]))}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800 disabled:cursor-default disabled:opacity-40">Expandir visibles</button>
        <button type="button" disabled={!filtered.some(m => expandedCards.has(m.id))}
          onClick={() => setExpandedCards(prev => {
            const next = new Set(prev);
            filtered.forEach(m => next.delete(m.id));
            return next;
          })}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-800 disabled:cursor-default disabled:opacity-40">Minimizar visibles</button>
      </div>
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por folio, cliente, manifiesto o residuo" className="w-full max-w-lg rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-cyan-600" />
    </div>

    {loading ? <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-400">Cargando manifiestos…</p> : <div className="grid grid-cols-[repeat(8,minmax(265px,1fr))] gap-4 overflow-x-auto pb-3">
      {stages.map(stage => {
        const cards = filtered.filter(m => m.estado === stage.id);
        return <section key={stage.id} className="min-w-0 rounded-xl border border-slate-800 bg-slate-900/70 xl:min-w-[265px]">
          <div className="border-b border-slate-800 p-3">
            <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{stage.label}</h2><span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-300">{cards.length}</span></div>
            <p className="mt-1 text-[11px] text-slate-500">{stage.area} · {stage.hint}</p>
          </div>
          <div className="space-y-3 p-3">
            {!cards.length && <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-600">Sin manifiestos en esta etapa</p>}
            {cards.map(m => {
              const expanded = expandedCards.has(m.id);
              const folio = m.no_Manifiesto || `Pedido sin folio · ID ${m.id}`;
              const generador = m.razon_social_generadora ?? m.orden_venta?.cliente.nombre ?? 'Generador pendiente';
              const panelId = `manifiesto-detalles-${m.id}`;
              return <article key={m.id} className="overflow-hidden rounded-xl border border-slate-700 bg-slate-950/80 shadow-sm">
              <h3>
                <button type="button" aria-expanded={expanded} aria-controls={panelId}
                  aria-label={`${expanded ? 'Minimizar' : 'Expandir'} ${folio} · ${generador}`}
                  onClick={() => setExpandedCards(prev => {
                    const next = new Set(prev);
                    if (next.has(m.id)) next.delete(m.id); else next.add(m.id);
                    return next;
                  })}
                  className="block w-full rounded-xl p-3 text-left hover:bg-slate-800/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-400">
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words text-sm font-semibold text-cyan-300">{folio}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {pendingOrder(m)
                        ? <span className="rounded-full bg-amber-950 px-2 py-1 text-[10px] font-medium text-amber-200">Pendiente de OV</span>
                        : <span className={`rounded-full px-2 py-1 text-[10px] font-medium ${m.es_gkn ? 'bg-violet-950 text-violet-200' : 'bg-slate-800 text-slate-300'}`}>{m.es_gkn ? 'GKN' : 'OV'}</span>}
                      <ChevronDown size={16} aria-hidden="true" className={`text-slate-400 transition-transform motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
                    </span>
                  </span>
                  <span className="mt-1 block break-words text-xs font-semibold text-slate-100">{generador}</span>
                  <span className="mt-0.5 block break-words text-[11px] font-normal text-slate-400">{m.nombre_residuo ?? 'Residuo pendiente'}{m.orden_venta?.folio && ` · ${m.orden_venta.folio}`}</span>
                  {!expanded && m.motivo_correccion && <span className="mt-1 block text-[11px] font-medium text-amber-300">Observaciones pendientes</span>}
                  {!expanded && m.resguardado_en && <span className="mt-1 block text-[11px] font-medium text-emerald-300">PDF resguardado</span>}
                </button>
              </h3>
              <div id={panelId} hidden={!expanded} className={expanded ? 'border-t border-slate-800 px-3 pb-3' : 'hidden'}>
              <dl className="mt-3 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2"><dt className="text-slate-500">{m.orden_venta?.tipo_venta === 'SERVICIO_REGENERACION' ? 'Peso previsto MP' : 'Peso pedido'}</dt><dd className="text-right text-slate-300">{m.orden_venta?.tipo_venta === 'SERVICIO_REGENERACION' ? (m.peso_pedido && Number(m.peso_pedido) !== Number(m.orden_venta.cantidad) ? `${m.peso_pedido} kg` : 'Sin previsión separada') : `${m.peso_pedido ?? m.orden_venta?.cantidad ?? '—'} ${m.peso_pedido || m.orden_venta?.unidad === 'Kilogramos' ? 'kg' : m.orden_venta?.unidad ?? ''}`}</dd></div>
                {m.orden_venta?.tipo_venta === 'SERVICIO_REGENERACION' && <div className="flex justify-between gap-2"><dt className="text-slate-500">PT solicitado en OV</dt><dd className="text-right text-slate-300">{m.orden_venta.cantidad} {m.orden_venta.unidad}</dd></div>}
                <div className="flex justify-between gap-2"><dt className="text-slate-500">Peso llegada</dt><dd className="text-right text-slate-300">{m.peso_llegada ? `${m.peso_llegada} kg` : '—'}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-slate-500">Operador</dt><dd className="text-right text-slate-300">{m.operador?.nombre ?? '—'}</dd></div>
              </dl>
              <ResiduosDeclarados manifest={m} />
              {(m.orden_venta || m.cliente) && <p className="mt-3 rounded-lg border border-slate-800 bg-slate-900 p-2 text-[11px] text-slate-400">{m.orden_venta?.cliente.nombre ?? m.cliente?.nombre}{area === 'seguridad' && ((m.cliente?.crm_perfil_comercial?.correo ?? m.orden_venta?.cliente.crm_perfil_comercial?.correo) ? ` · ${m.cliente?.crm_perfil_comercial?.correo ?? m.orden_venta?.cliente.crm_perfil_comercial?.correo}` : ' · sin correo registrado')}{m.orden_venta && <> · Compra {m.numero_compra ?? m.orden_venta.orden_cliente} · Recepción {m.orden_venta.materiales_recibidos?.length ? 'con vínculo directo' : 'revisar trazabilidad física en SHyMA'}</>}</p>}
              {m.motivo_correccion && <p className="mt-3 whitespace-pre-line rounded-lg border border-amber-900/70 bg-amber-950/40 p-2 text-[11px] text-amber-200">Observaciones SHyMA: {m.motivo_correccion}</p>}
              {area === 'seguridad' && !m.orden_venta_id && m.cliente && <button type="button" disabled={busy !== null}
                onClick={() => { setError(''); setNotice(''); setModal({ tipo: 'conciliar', manifest: m }); }}
                className="mt-3 w-full rounded-lg border border-amber-800 bg-amber-950/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-900">
                Conciliar OV
              </button>}
              {!m.es_gkn && <button onClick={()=>setModal({tipo:'pdf',manifest:m})} className="mt-2 w-full rounded bg-teal-900 p-2 text-xs">Ver manifiesto UST · PDF</button>}
              {m.eventos.filter(e=>e.accion==='RECTIFICACION_REQUIERE_FIRMAS'&&e.datos?.archivo).map(e=><button key={e.id} onClick={()=>setModal({tipo:'pdf',manifest:m,version:Number(e.datos?.archivo)})} className="mt-2 block text-xs text-amber-200">Ver versión anterior · {showDate(e.creado_en)}</button>)}
              {m.documento_llegada_nombre && <button onClick={() => void download(m.id, 'llegada', m.documento_llegada_nombre!)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"><ArrowDownToLine size={13} /> Documento de llegada</button>}
              {m.documento_manifiesto_nombre && <button onClick={() => void download(m.id, 'manifiesto', m.documento_manifiesto_nombre!)} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"><FileText size={13} /> PDF de manifiesto</button>}

              {m.estado === 'PEDIDO' && area === 'logistica' && <button type="button" onClick={() => setModal({ tipo: 'asignar', manifest: m })} className="mt-3 w-full rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold hover:bg-cyan-600">Asignar operador y generar folio</button>}
              {(m.estado === 'EN_TRANSITO' || (m.estado === 'RECOLECCION' && m.es_gkn)) && area === 'almacen' && <button disabled={busy === m.id} onClick={() => void act(m.id, `/api/manifiestos/${m.id}/recibir`, {})} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold hover:bg-amber-600 disabled:opacity-50"><Truck size={14} /> Confirmar llegada · pasar a Pesaje</button>}
              {m.estado === 'PESAJE' && area === 'almacen' && <button type="button" onClick={() => setModal({ tipo: 'pesaje', manifest: m })} className="mt-3 w-full rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold hover:bg-amber-600">Registrar pesaje</button>}
              {m.estado === 'VERIFICAR_DATOS' && area === 'seguridad' && <button type="button" onClick={() => openChecklist(m)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold hover:bg-cyan-600"><ClipboardCheck size={14} /> Abrir checklist SHyMA</button>}
              {m.estado === 'CORRECCION_DATOS' && !m.formato_ust?.destino_firmas && area === 'logistica' && <button type="button" onClick={() => setModal({ tipo: 'corregir', manifest: m })} className="mt-3 w-full rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold hover:bg-amber-600">Revisar y corregir datos</button>}
              {m.estado === 'CONTADURIA' && area === 'seguridad' && <button disabled={busy === m.id} onClick={() => setModal({tipo:'firmaUST',manifest:m})} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold hover:bg-emerald-600 disabled:opacity-50"><CheckCircle2 size={14} /> Revisar firma y sello</button>}
              {m.estado === 'RESGUARDO' && area === 'seguridad' && <div className="mt-3 space-y-2">
                {m.firmado_en && <p className="text-xs text-teal-200">Firma registrada {showDate(m.firmado_en)}{m.firmado_por && ' · '+m.firmado_por.nombre}</p>}
                {m.resguardado_en
                  ? <p className="rounded-lg border border-emerald-900 bg-emerald-950/50 p-2 text-xs text-emerald-200">Resguardado {showDate(m.resguardado_en)}{m.resguardado_por ? ` · ${m.resguardado_por.nombre}` : ''}</p>
                  : <button type="button" onClick={() => setModal({ tipo: 'resguardo', manifest: m })} className="w-full rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold hover:bg-cyan-600">{m.documento_manifiesto_nombre ? 'Confirmar resguardo' : 'Guardar PDF en resguardo'}</button>}
                {m.resguardado_en && (m.cliente?.crm_perfil_comercial?.correo || m.orden_venta?.cliente.crm_perfil_comercial?.correo
                  ? <button disabled={busy === m.id} onClick={() => void act(m.id, `/api/manifiestos/${m.id}/enviar-correo`, {})} className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-800 px-3 py-2 text-xs font-semibold hover:bg-cyan-700 disabled:opacity-50"><Mail size={14} /> Enviar manifiesto al cliente</button>
                  : <p className="rounded-lg border border-amber-900/70 bg-amber-950/40 p-2 text-[11px] text-amber-200">Registra el correo del cliente en su perfil comercial para habilitar el envío manual.</p>)}
                {m.eventos.find(event => event.accion === 'CORREO_MANIFIESTO_ENVIADO') && <p className="text-[10px] text-slate-500">Último envío: {showDate(m.eventos.find(event => event.accion === 'CORREO_MANIFIESTO_ENVIADO')!.creado_en)} · Puedes reenviarlo manualmente.</p>}
              </div>}

              <details className="mt-3 border-t border-slate-800 pt-2"><summary className="cursor-pointer text-[11px] text-slate-500">Bitácora · {m.eventos.length}</summary>
                <ol className="mt-2 space-y-2">{m.eventos.map(event => <li key={event.id} className="border-l border-slate-700 pl-2 text-[10px]"><span className="text-slate-300">{event.accion === 'FIRMA_CONTADURIA' ? 'Firma del destinatario' : event.accion === 'DATOS_CORREGIDOS_A_CONTADURIA' ? 'Enviado a Firma y sello' : event.accion.replaceAll('_', ' ')}{event.accion === 'REGISTRO_COMPLETO_POR_SHYMA' && event.estado_nuevo && (
                  <> → {stages.find(stage => stage.id === event.estado_nuevo)?.label ?? event.estado_nuevo}</>
                )}{event.accion === 'OV_CONCILIADA' && ` · ${event.datos?.folio_orden ?? ''}`}</span><span className="block text-slate-500">{event.actor?.nombre ?? event.actor_usuario} · {showDate(event.creado_en)}</span></li>)}</ol>
              </details>
              </div>
              </article>;
            })}
          </div>
        </section>;
      })}
    </div>}
    {modal && <FloatingModal
      title={modal.tipo === 'conciliar' ? 'Conciliar OV' : modal.tipo==='pdf'?'Manifiesto UST':modal.tipo==='firmaUST'?'Firma y sello · SHyMA':modal.tipo === 'crear' ? 'Crear solicitud para Recolección' : modal.tipo === 'completo' ? 'Registrar manifiesto completo' : modal.tipo === 'asignar' ? 'Asignar operador y generar folio' : modal.tipo === 'pesaje' ? 'Registrar pesaje de llegada' : modal.tipo === 'verificar' ? 'Checklist SHyMA' : modal.tipo === 'corregir' ? 'Corregir datos del manifiesto' : 'Guardar manifiesto en resguardo'}
      description={modal.manifest ? `${modal.manifest.no_Manifiesto ?? `Pedido sin folio · ID ${modal.manifest.id}`} · ${modal.manifest.orden_venta?.folio ?? (modal.manifest.es_gkn ? 'GKN' : 'Sin OV')}` : modal.tipo === 'crear' ? 'La solicitud queda en Pedido sin folio hasta que Logística asigne al operador.' : 'SHyMA registra los datos y el expediente en una sola captura.'}
      onClose={() => setModal(null)}
      closeDisabled={busy !== null}
      size={modal.tipo === 'conciliar' ? 'md' : 'xl'}
      theme="dark"
    >
      {error && <p role="alert" className="mb-3 rounded-lg border border-red-900 bg-red-950/70 p-3 text-sm text-red-200">{error}</p>}
      {modal.tipo==='pdf'&&modal.manifest&&<VisorUST id={modal.manifest.id} version={modal.version}/>}
      {modal.tipo==='firmaUST' && modal.manifest && area==='seguridad' && <>
        {modal.manifest.firmas_ust && !modal.manifest.es_gkn ? <VisorUST id={modal.manifest.id}/> :
          modal.manifest.documento_manifiesto_nombre ? <VisorUST id={modal.manifest.id} adjunto/> :
          !modal.manifest.es_gkn && <VisorUST id={modal.manifest.id}/>}
        <p className="my-3 text-sm text-cyan-200">El resguardo se confirma por separado después de registrar la firma.</p>
        {(!modal.manifest.firmas_ust || modal.manifest.es_gkn) && <form className="space-y-4" onSubmit={async e=>{
          e.preventDefault();
          const m=modal.manifest!;
          if(await act(m.id,'/api/manifiestos/'+m.id+'/firmar',{})) setModal(null);
        }}>
          <p>Esta acción registra la firma en la bitácora. El PDF firmado se verifica en Resguardo.</p>
          <label className="block"><input type="checkbox" required/> Confirmo que revisé el documento y que ya tiene la firma y el sello del destinatario.</label>
          <button disabled={busy!==null} className="rounded bg-teal-700 p-3">Registrar firma y enviar a Resguardo</button>
        </form>}
      </>}
      {modal.tipo==='firmaUST'&&area==='seguridad'&&modal.manifest?.firmas_ust&&!modal.manifest.es_gkn&&<FirmaUST busy={busy!==null} onConfirm={async body=>{
        const m=modal.manifest!;if(await act(m.id,'/api/manifiestos/'+m.id+'/firmar',{...body,actualizado:m.actualizado_en}))setModal(null);
      }}/>}
      {modal.tipo === 'conciliar' && modal.manifest && area === 'seguridad' &&
        <ReconcileOrder key={modal.manifest.id} manifest={modal.manifest} busy={busy !== null}
          onSubmit={submitForm(modal.manifest.id, `/api/manifiestos/${modal.manifest.id}/conciliar-ov`,
            form => ({ orden_venta_id: form.get('orden_venta_id'), actualizado: modal.manifest?.actualizado_en }))} />}
      {modal.tipo === 'crear' && <form onSubmit={create}><fieldset disabled={busy !== null} className="grid gap-3 sm:grid-cols-2">
        <OrderClientFields catalogs={catalogs} register={area === 'seguridad' ? registerClient : undefined}
          registerProduct={area === 'seguridad' ? registerProduct : undefined} />
        <label>Razón social generadora<input name="razon_social_generadora" required maxLength={200} className="field" /></label>
        <label>Peso previsto del material a recibir (kg, opcional)<input name="peso_pedido" type="number" min="0.0001" step="0.0001" className="field" /></label>
        <DestinatarioUST datos={catalogs.datos_fijos_ust} />
        <p className="text-xs text-slate-400 sm:col-span-2">Logística asigna el operador y genera el folio al pasar a Recolección. También aplica a GKN.</p>
        <button disabled={busy === 0} className="rounded-lg bg-cyan-700 px-4 py-2 font-semibold hover:bg-cyan-600 disabled:opacity-50 sm:col-span-2">Crear solicitud para Recolección</button>
      </fieldset></form>}
      {modal.tipo === 'completo' && <form onSubmit={createComplete} encType="multipart/form-data" className="space-y-4">
        <fieldset disabled={busy !== null} className="grid gap-3 sm:grid-cols-2">
          <OrderClientFields catalogs={catalogs} register={area === 'seguridad' ? registerClient : undefined} complete />
          <MetadataInputs catalogs={catalogs} registerProduct={area === 'seguridad' ? registerProduct : undefined}
            withAssignment allowGknEdit complete
            register={area === 'seguridad' ? registerOperator : undefined} />
          <label>Peso previsto del material a recibir (kg, opcional)<input name="peso_pedido" type="number" min="0.0001" step="0.0001" className="field" /></label>
          <label>Peso de llegada (kg)<input required name="peso_llegada" type="number" min="0.0001" step="0.0001" className="field" /></label>
          <label>PDF del manifiesto (opcional)<input name="documento_manifiesto" type="file" accept="application/pdf,.pdf" className="field" /></label>
          <label>PDF de llegada a almacén (opcional)<input name="documento_llegada" type="file" accept="application/pdf,.pdf" className="field" /></label>
        </fieldset>
        <p className="text-[11px] text-slate-400">Para manifiestos no GKN se requieren transportista, autorización SEMARNAT, placas y registro SCT. Cada PDF puede pesar hasta 10 MB.</p>
        <CompleteDestination busy={busy !== null} />
      </form>}
      {modal.tipo === 'asignar' && modal.manifest && <form onSubmit={submitForm(modal.manifest.id, `/api/manifiestos/${modal.manifest.id}/asignar`, f => Object.fromEntries([...f.entries()]))} className="space-y-4">
        <MetadataInputs catalogs={catalogs} manifest={modal.manifest} withAssignment />
        <button disabled={busy === modal.manifest.id} className="w-full rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold hover:bg-cyan-600 disabled:opacity-50">Enviar a Recolección</button>
      </form>}
      {modal.tipo === 'pesaje' && modal.manifest && <form onSubmit={submitUpload(modal.manifest.id, `/api/manifiestos/${modal.manifest.id}/pesaje`)} className="space-y-4">
        <label>Peso real de llegada (kg)<input required name="peso_llegada" type="number" min="0.0001" step="0.0001" defaultValue={modal.manifest.peso_llegada ?? ''} className="field" /></label>
        {modal.manifest.es_gkn && <label>Peso declarado en el manifiesto GKN (kg)
          <input required name="declarado_gkn" type="number" min="0.0001" step="0.0001" defaultValue={modal.manifest.formato_ust?.cantidad_1} className="field"/>
        </label>}
        <Desglose datos={modal.manifest.formato_ust} primero={modal.manifest.nombre_residuo}/>
        {!modal.manifest.es_gkn&&<label>Observaciones de recepción<input className="field" name="ust_observaciones" maxLength={180} defaultValue={modal.manifest.formato_ust?.observaciones}/></label>}
        <label>Documento de llegada a almacén (PDF)<input name="documento_llegada" type="file" accept="application/pdf,.pdf" className="field" /></label>
        <button disabled={busy === modal.manifest.id} className="w-full rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold hover:bg-amber-600 disabled:opacity-50">Guardar pesaje</button>
      </form>}
      {modal.tipo === 'verificar' && modal.manifest && <form onSubmit={submitForm(modal.manifest.id, `/api/manifiestos/${modal.manifest.id}/verificar`, f => ({ checklist: Object.fromEntries([...f.entries()].map(([k, v]) => [k, v === 'on'])) }))} className="space-y-3">
        <ChecklistInputs manifest={modal.manifest} trazabilidad={trazabilidad}
          consultando={consultandoTraza} errorTraza={errorTraza} />
        <button disabled={busy === modal.manifest.id} className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold hover:bg-cyan-600 disabled:opacity-50"><ClipboardCheck size={14} /> Validar y enviar a Corrección</button>
      </form>}
      {modal.tipo === 'corregir' && modal.manifest && <form onSubmit={submitForm(modal.manifest.id, `/api/manifiestos/${modal.manifest.id}/corregir`, f => Object.fromEntries([...f.entries()]))} className="space-y-4">
        <MetadataInputs catalogs={catalogs} manifest={modal.manifest} allowGknEdit />
        <label>Después de revisar, enviar a<select name="destino" defaultValue="CONTADURIA" className="field"><option value="CONTADURIA">Firma y sello</option><option value="VERIFICAR_DATOS">Volver a Validar datos con SHyMA</option></select></label>
        <p className="text-[11px] text-slate-400">Para pasar a Firma y sello se revisan los datos, el peso y la trazabilidad. SHyMA debe haber confirmado la clasificación GKN y la bitácora.</p>
        <button disabled={busy === modal.manifest.id} className="w-full rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold hover:bg-amber-600 disabled:opacity-50">Guardar revisión y enviar</button>
      </form>}
      {modal.tipo === 'resguardo' && modal.manifest && <form onSubmit={submitUpload(modal.manifest.id, `/api/manifiestos/${modal.manifest.id}/resguardo`)} className="space-y-4">
        {!modal.manifest.firmas_ust && modal.manifest.documento_manifiesto_nombre && <VisorUST id={modal.manifest.id} adjunto/>}
        {modal.manifest.firmas_ust&&modal.manifest.documento_manifiesto_nombre?<VisorUST id={modal.manifest.id}/>: <label>{modal.manifest.documento_manifiesto_nombre ? `PDF del manifiesto ya cargado: ${modal.manifest.documento_manifiesto_nombre}` : 'PDF final del manifiesto'}<input required={!modal.manifest.documento_manifiesto_nombre} name="documento_manifiesto" type="file" accept="application/pdf,.pdf" className="field" /></label>}
        <label className="block text-sm"><input type="checkbox" required/> Revisé el PDF final y confirmo que contiene las firmas y el sello correspondientes.</label>
        <button disabled={busy === modal.manifest.id} className="w-full rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold hover:bg-cyan-600 disabled:opacity-50">{modal.manifest.documento_manifiesto_nombre ? 'Confirmar resguardo' : 'Guardar en resguardo'}</button>
      </form>}
    </FloatingModal>}
    <style jsx global>{`
      .field { display:block; width:100%; margin-top:6px; border:1px solid #334155; border-radius:8px; background:#020617; padding:9px 10px; color:#e2e8f0; font-size:12px; outline:none; }
      .field:focus { border-color:#0891b2; box-shadow:0 0 0 2px #0891b233; }
      label { color:#cbd5e1; font-size:11px; }
      input[type=file].field { padding:7px; }
      input[type=file]::file-selector-button { margin-right:8px; border:0; border-radius:5px; background:#1e293b; color:#a5f3fc; padding:4px 7px; }
    `}</style>
  </main>;
}
