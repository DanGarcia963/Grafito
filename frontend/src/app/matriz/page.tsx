'use client';

import { API_URL, apiFetch as fetch, sesionActual } from '@/utils/api';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

import { useSocket } from '@/context/SocketContext';

import {
  TramiteLegal,
  SemaforoTramite,
  EstatusTramite,
} from '@/types/tramites';

import { calcularSemaforo } from '@/utils/semaforo';

import {
  analizarVariacionPagos,
  ComparativaPago,
} from '@/utils/analisisPagos';

/* =========================================================
   CONSTANTES
========================================================= */

const API_BASE_URL = `${API_URL}/api/seguridad`;

// RUTA PROPUESTA: confirmar con el controlador del backend.
// Debe devolver los bytes del PDF con Content-Type: application/pdf.
// Cambiar solo esta función si tu endpoint utiliza otra ruta o identificador.
const obtenerUrlDocumento = (idTramite: string) =>
  `${API_BASE_URL}/tramites/${encodeURIComponent(idTramite)}/documento`;

/* =========================================================
   TIPOS
========================================================= */

type CatalogoTramite = {
  id_Tramite_Catalogo: number;
  id_Area: number;
  nombre_Tramite: string;
  nombre_Area: string;
};

type CoincidenciaCatalogo = CatalogoTramite & {
  activo: boolean;
  coincidencia: number;
};

type AreaLegal = {
  id_Area: number;
  nombre_Area: string;
};

type FormTramite = {
  idArea: number;
  idTramiteCatalogo: number;

  nombreTramite: string;
  areaRelacionada: string;

  duracion: number;

  costoVigencia: number;

  responsable: string;
  proveedor: string;

  estatus: EstatusTramite;

  fechaExpedicion: string;
  fechaVencimiento: string;

  observaciones: string;
  alcanceGeneral: string;
  alcanceEspecifico: string;

  unidadDuracion: 'anios' | 'meses';
};

/* STPS reutiliza el catálogo y las observaciones; no requiere columnas nuevas. */
const LIMITE_OBSERVACIONES = 255;
const esAreaStps = (area: string) => area.trim().toUpperCase() === 'STPS';
const PREFIJO_ALCANCE_GENERAL = 'Alcance general: ';
const PREFIJO_ALCANCE_ESPECIFICO = 'Alcance específico: ';

function serializarObservacionesStps(form: Pick<FormTramite, 'alcanceGeneral' | 'alcanceEspecifico' | 'observaciones'>): string {
  const general = form.alcanceGeneral.trim().replace(/\s+/g, ' ');
  const especifico = form.alcanceEspecifico.trim().replace(/\s+/g, ' ');
  const notas = form.observaciones.trim();
  return [
    general && PREFIJO_ALCANCE_GENERAL + general,
    especifico && PREFIJO_ALCANCE_ESPECIFICO + especifico,
    notas && 'Notas: ' + notas,
  ].filter(Boolean).join('\n');
}

function ultimoAlcanceGeneral(registros: TramiteLegal[], idCatalogo: number): string {
  return registros
    .filter(t => t.idTramiteCatalogo === idCatalogo && esAreaStps(t.areaRelacionada))
    .sort((a, b) => b.fechaExpedicion.localeCompare(a.fechaExpedicion) || Number(b.id) - Number(a.id))
    .map(t => (t.observaciones ?? '').split('\n')[0].trim())
    .find(linea => linea.startsWith(PREFIJO_ALCANCE_GENERAL) && linea.length > PREFIJO_ALCANCE_GENERAL.length)
    ?.slice(PREFIJO_ALCANCE_GENERAL.length).trim() ?? '';
}

/* =========================================================
   FECHA DE VENCIMIENTO
========================================================= */

const calcularFechaVencimiento = (
  fechaExp: string,
  duracion: number,
  unidad: 'anios' | 'meses',
): string => {
  if (
    !fechaExp ||
    isNaN(duracion) ||
    duracion <= 0
  ) {
    return '';
  }

  const [
    yearStr,
    monthStr,
    dayStr,
  ] = fechaExp.split('-');

  const year = parseInt(
    yearStr,
    10,
  );

  const month =
    parseInt(
      monthStr,
      10,
    ) - 1;

  const day = parseInt(
    dayStr,
    10,
  );

  if (
    isNaN(year) ||
    isNaN(month) ||
    isNaN(day)
  ) {
    return '';
  }

  const fecha = new Date(
    year,
    month,
    day,
  );

  if (unidad === 'anios') {
    fecha.setFullYear(
      fecha.getFullYear() +
        duracion,
    );
  } else {
    fecha.setMonth(
      fecha.getMonth() +
        duracion,
    );
  }

  const yyyy =
    fecha.getFullYear();

  const mm = String(
    fecha.getMonth() + 1,
  ).padStart(2, '0');

  const dd = String(
    fecha.getDate(),
  ).padStart(2, '0');

  return `${yyyy}-${mm}-${dd}`;
};

/* =========================================================
   FORMATO FECHA API → INPUT DATE
========================================================= */

const formatearFecha = (
  fecha?: string | null,
): string => {
  if (!fecha) {
    return '';
  }

  return String(
    fecha,
  ).split('T')[0];
};

/* =========================================================
   BADGE VARIACIÓN
========================================================= */

function BadgeVariacion({
  comparativa,
}: {
  comparativa?: ComparativaPago;
}) {
  if (
    !comparativa ||
    comparativa.tendencia ===
      'SIN_HISTORIAL'
  ) {
    return (
      <span className="text-[10px] text-slate-400 italic">
        Primer registro
      </span>
    );
  }

  const {
    diferenciaNominal = 0,
    porcentajeVariacion = 0,
    tendencia,
  } = comparativa;

  if (tendencia === 'AUMENTO') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded"
        title={`Subió $${diferenciaNominal.toLocaleString()} respecto al periodo anterior`}
      >
        ▲ +{porcentajeVariacion}% ($
        {diferenciaNominal.toLocaleString()})
      </span>
    );
  }

  if (
    tendencia ===
    'DISMINUCION'
  ) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded"
        title={`Bajó $${Math.abs(
          diferenciaNominal,
        ).toLocaleString()} respecto al periodo anterior`}
      >
        ▼ {porcentajeVariacion}% ($
        {diferenciaNominal.toLocaleString()})
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
      = Sin cambio
    </span>
  );
}

/* =========================================================
   BADGE SEMÁFORO
========================================================= */

function getSemaforoBadge(
  semaforo?: SemaforoTramite,
  renovado = false,
) {
  if (renovado) {
    return (
      <span
        className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-300"
        title="Existe un registro posterior del mismo trámite en esta área."
      >
        🔵 Renovado
      </span>
    );
  }
  switch (semaforo) {
    case 'rojo':
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-800 border border-red-300 animate-pulse">
          🔴 Crítico
        </span>
      );

    case 'naranja':
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-100 text-orange-800 border border-orange-300">
          🟠 Urgente
        </span>
      );

    case 'amarillo':
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-yellow-100 text-yellow-800 border border-yellow-300">
          🟡 Próximo
        </span>
      );

    default:
      return (
        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
          🟢 Vigente
        </span>
      );
  }
}

/* =========================================================
   COMPONENTE
========================================================= */


/* Gasto registrado por año de expedición; no representa flujo de pagos.
 * Se suma costoVigencia una sola vez por registro, sin prorratear costoPorAnio.
 * Los importes se agregan en centavos para evitar errores de coma flotante.
 */
const SIN_FECHA = 'Sin fecha válida';
const formatoImporte = (valor: number) =>
  `$${valor.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function anioExpedicion(fecha?: string | null): string {
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(fecha ?? '');
  if (!coincidencia) return SIN_FECHA;
  const [, anio, mes, dia] = coincidencia;
  const fechaValidada = new Date(`${anio}-${mes}-${dia}T12:00:00Z`);
  if (!Number.isFinite(fechaValidada.getTime()) ||
      fechaValidada.toISOString().slice(0, 10) !== `${anio}-${mes}-${dia}`) return SIN_FECHA;
  return anio;
}

const centavos = (valor: number) => Number.isFinite(valor) ? Math.round(valor * 100) : 0;
const nombreArea = (tramite: TramiteLegal) => tramite.areaRelacionada.trim() || 'Sin área';

type GrupoVencimiento = 'sinRenovacion' | 'critico' | 'proximo' | 'vigente';
const gruposVencimiento: { id: GrupoVencimiento; titulo: string; color: string }[] = [
  { id: 'sinRenovacion', titulo: 'Vencidos · sin renovación', color: 'bg-rose-600' },
  { id: 'critico', titulo: 'Críticos · 15 días o menos', color: 'bg-orange-500' },
  { id: 'proximo', titulo: 'Próximos · hasta 60 días', color: 'bg-amber-400' },
  { id: 'vigente', titulo: 'Vigentes · más de 60 días', color: 'bg-emerald-600' },
];

function diasParaVencimiento(fecha: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  if (!match) return null;
  const [, year, month, day] = match;
  const fechaUtc = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const parsed = new Date(fechaUtc);
  if (!Number.isFinite(fechaUtc) || parsed.toISOString().slice(0, 10) !== `${year}-${month}-${day}`) return null;
  const ahora = new Date();
  const hoyUtc = Date.UTC(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
  return Math.floor((fechaUtc - hoyUtc) / 86_400_000);
}

function grupoVencimiento(tramite: TramiteLegal): GrupoVencimiento {
  const dias = diasParaVencimiento(tramite.fechaVencimiento);
  if (tramite.estatus === 'VENCIDO' || dias === null || dias < 0) return 'sinRenovacion';
  if (dias <= 15) return 'critico';
  if (dias <= 60) return 'proximo';
  return 'vigente';
}

function fechaComparacion(fecha?: string | null): string | null {
  const dia = /^(\d{4}-\d{2}-\d{2})/.exec(fecha ?? '')?.[1];
  if (!dia) return null;
  const fechaValidada = new Date(`${dia}T12:00:00Z`);
  return Number.isFinite(fechaValidada.getTime()) &&
    fechaValidada.toISOString().slice(0, 10) === dia
    ? dia
    : null;
}

function fechaEnVista(fecha?: string | null): string {
  const dia = fechaComparacion(fecha);
  if (!dia) return 'Sin fecha';
  const [year, month, day] = dia.split('-');
  return day + '/' + month + '/' + year;
}

/** Marca como renovados los registros anteriores del mismo elemento de catálogo.
 * El catálogo ya identifica conjuntamente el trámite y su área; no agrega datos a la BD.
 */
function obtenerIdsTramitesRenovados(registros: TramiteLegal[]): Set<string> {
  const fechaMasRecientePorCatalogo = new Map<number, string>();
  for (const tramite of registros) {
    if (!Number.isSafeInteger(tramite.idTramiteCatalogo) || tramite.idTramiteCatalogo <= 0) continue;
    const fecha = fechaComparacion(tramite.fechaExpedicion);
    if (!fecha) continue;
    const actual = fechaMasRecientePorCatalogo.get(tramite.idTramiteCatalogo);
    if (!actual || fecha > actual) fechaMasRecientePorCatalogo.set(tramite.idTramiteCatalogo, fecha);
  }

  const renovados = new Set<string>();
  for (const tramite of registros) {
    const fecha = fechaComparacion(tramite.fechaExpedicion);
    const fechaMasReciente = fechaMasRecientePorCatalogo.get(tramite.idTramiteCatalogo);
    if (fecha && fechaMasReciente && fecha < fechaMasReciente) renovados.add(tramite.id);
  }
  return renovados;
}

function agruparGastoPorAnio(registros: TramiteLegal[]) {
  const grupos = new Map<string, { anio: string; registros: TramiteLegal[]; centavos: number }>();
  for (const tramite of registros) {
    const anio = anioExpedicion(tramite.fechaExpedicion);
    const grupo = grupos.get(anio) ?? { anio, registros: [], centavos: 0 };
    grupo.registros.push(tramite);
    grupo.centavos += centavos(tramite.costoVigencia);
    grupos.set(anio, grupo);
  }
  return Array.from(grupos.values()).sort((a, b) => {
    if (a.anio === SIN_FECHA) return 1;
    if (b.anio === SIN_FECHA) return -1;
    return Number(b.anio) - Number(a.anio);
  }).map(grupo => ({
    ...grupo,
    gasto: grupo.centavos / 100,
    registros: [...grupo.registros].sort((a, b) =>
      b.fechaExpedicion.localeCompare(a.fechaExpedicion) || a.nombreTramite.localeCompare(b.nombreTramite)),
  }));
}

export default function MatrizLegalPage() {
  const [puedeAdministrar, setPuedeAdministrar] = useState(false);
  useEffect(() => {
    const sincronizarPermisos = () => setPuedeAdministrar(sesionActual()?.area === 'seguridad');
    sincronizarPermisos();
    window.addEventListener('sesion-cambiada', sincronizarPermisos);
    window.addEventListener('storage', sincronizarPermisos);
    return () => {
      window.removeEventListener('sesion-cambiada', sincronizarPermisos);
      window.removeEventListener('storage', sincronizarPermisos);
    };
  }, []);
  const [revision, setRevision] = useState(0);
  const [catalogoRevision, setCatalogoRevision] = useState(0);
  const socket = useSocket();
  const [visorAbierto, setVisorAbierto] = useState(false);
  const [cargandoPdf, setCargandoPdf] = useState(false);
  const [errorPdf, setErrorPdf] = useState('');
  const solicitudPdf = useRef<AbortController | null>(null);

  useEffect(() => () => solicitudPdf.current?.abort(), []);

  /* =======================================================
     ESTADOS
  ======================================================= */

  const [
    catalogoTramites,
    setCatalogoTramites,
  ] = useState<CatalogoTramite[]>([]);
  const [areasLegales, setAreasLegales] = useState<AreaLegal[]>([]);
  const [cargandoAreasLegales, setCargandoAreasLegales] = useState(true);

  const [
    tramites,
    setTramites,
  ] = useState<TramiteLegal[]>([]);

  const [
    mostrarModal,
    setMostrarModal,
  ] = useState(false);
  const [categoriaTramitesAbierta, setCategoriaTramitesAbierta] = useState<GrupoVencimiento | null>(null);
  const [tramiteRenovando, setTramiteRenovando] = useState<TramiteLegal | null>(null);

  const [mostrarModalCatalogo, setMostrarModalCatalogo] = useState(false);
  const [nuevoCatalogo, setNuevoCatalogo] = useState({ idArea: 0, nombre: '' });
  const [coincidenciasCatalogo, setCoincidenciasCatalogo] = useState<CoincidenciaCatalogo[]>([]);
  const [confirmacionCatalogoPendiente, setConfirmacionCatalogoPendiente] = useState(false);
  const [guardandoCatalogo, setGuardandoCatalogo] = useState(false);
  const [errorCatalogo, setErrorCatalogo] = useState('');

  const [
    cargandoCatalogo,
    setCargandoCatalogo,
  ] = useState(true);

  const [
    cargandoTramites,
    setCargandoTramites,
  ] = useState(true);

  const [
    guardando,
    setGuardando,
  ] = useState(false);

  const [
    archivoSeleccionado,
    setArchivoSeleccionado,
  ] = useState<File | null>(null);

  const [tramiteDocumentoEditando, setTramiteDocumentoEditando] =
    useState<TramiteLegal | null>(null);
  const [archivoDocumentoEditado, setArchivoDocumentoEditado] =
    useState<File | null>(null);
  const [errorDocumentoEditado, setErrorDocumentoEditado] = useState('');
  const [actualizandoDocumento, setActualizandoDocumento] = useState(false);

  const [
    previewPdfUrl,
    setPreviewPdfUrl,
  ] = useState<string | null>(null);

  const [
    previewPdfNombre,
    setPreviewPdfNombre,
  ] = useState<string>('');

  /* =======================================================
     FORMULARIO
  ======================================================= */

  const [
    form,
    setForm,
  ] = useState<FormTramite>({
    idArea: 0,
    idTramiteCatalogo: 0,

    nombreTramite: '',
    areaRelacionada: '',

    duracion: 1,

    costoVigencia: 0,

    responsable: '',
    proveedor: '',

    estatus: 'VIGENTE',

    fechaExpedicion:
      new Date()
        .toISOString()
        .split('T')[0],

    fechaVencimiento: '',

    observaciones: '',
    alcanceGeneral: '',
    alcanceEspecifico: '',

    unidadDuracion:
      'anios',
  });

  const areasDisponibles = areasLegales;
  const formularioStps = esAreaStps(form.areaRelacionada);
  const catalogoStps = esAreaStps(areasDisponibles.find(area => area.id_Area === nuevoCatalogo.idArea)?.nombre_Area ?? '');
  const observacionesParaGuardar = formularioStps
    ? serializarObservacionesStps(form)
    : form.observaciones.trim();
  const excesoObservaciones = observacionesParaGuardar.length > LIMITE_OBSERVACIONES;

  /* =======================================================
     TRÁMITES DEL ÁREA SELECCIONADA
  ======================================================= */

  const tramitesDisponibles =
    useMemo(() => {
      if (!form.idArea) {
        return [];
      }

      return catalogoTramites
        .filter(
          (tramite) =>
            tramite.id_Area ===
            form.idArea,
        )
        .sort((a, b) =>
          a.nombre_Tramite.localeCompare(
            b.nombre_Tramite,
          ),
        );
    }, [
      catalogoTramites,
      form.idArea,
    ]);

  /* =======================================================
     ANÁLISIS DE COSTOS
  ======================================================= */

  const analisisCostos =
    useMemo(
      () =>
        analizarVariacionPagos(
          tramites,
        ),
      [tramites],
    );

  // Un arreglo vacío de años significa todos, incluidos los que lleguen por socket.
  const [aniosSeleccionados, setAniosSeleccionados] = useState<string[]>([]);
  const [filtroArea, setFiltroArea] = useState('');
  const [filtroTramite, setFiltroTramite] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [aniosCerrados, setAniosCerrados] = useState<string[]>([]);

  const aniosDisponibles = useMemo(() =>
    agruparGastoPorAnio(tramites).map(grupo => grupo.anio), [tramites]);

  // Incluye áreas históricas que ya no aparezcan en el catálogo actual.
  const areasFiltro = useMemo(() => Array.from(new Set(tramites.map(nombreArea)))
    .sort((a, b) => a.localeCompare(b)), [tramites]);

  const opcionesTramite = useMemo(() => {
    const opciones = new Map<string, string>();
    tramites.filter(t => !filtroArea || nombreArea(t) === filtroArea).forEach(t => {
      opciones.set(String(t.idTramiteCatalogo), `${t.nombreTramite} — ${nombreArea(t)}`);
    });
    return Array.from(opciones, ([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [tramites, filtroArea]);

  const tramitesFiltrados = useMemo(() => {
    const texto = busqueda.trim().toLocaleLowerCase('es-MX');
    return tramites.filter(t =>
      (!filtroArea || nombreArea(t) === filtroArea) &&
      (!filtroTramite || String(t.idTramiteCatalogo) === filtroTramite) &&
      (aniosSeleccionados.length === 0 || aniosSeleccionados.includes(anioExpedicion(t.fechaExpedicion))) &&
      (!texto || [t.nombreTramite, t.responsable, t.proveedor, t.observaciones ?? '']
        .join(' ').toLocaleLowerCase('es-MX').includes(texto))
    );
  }, [tramites, filtroArea, filtroTramite, aniosSeleccionados, busqueda]);

  const idsRenovados = useMemo(() => obtenerIdsTramitesRenovados(tramites), [tramites]);
  const tramitesNoRenovadosFiltrados = useMemo(
    () => tramitesFiltrados.filter(tramite => !idsRenovados.has(tramite.id)),
    [tramitesFiltrados, idsRenovados],
  );
  const cantidadRenovadosFiltrados = tramitesFiltrados.length - tramitesNoRenovadosFiltrados.length;
  const gruposAnuales = useMemo(() => agruparGastoPorAnio(tramitesFiltrados), [tramitesFiltrados]);
  const totalGasto = gruposAnuales.reduce((suma, grupo) => suma + grupo.centavos, 0) / 100;
  const datosAnuales = [...gruposAnuales].reverse().map(g => ({ anio: g.anio, gasto: g.gasto }));
  const resumenVencimiento = useMemo(() => {
    const conteos = new Map<GrupoVencimiento, number>(gruposVencimiento.map(grupo => [grupo.id, 0]));
    for (const tramite of tramitesNoRenovadosFiltrados) {
      const grupo = grupoVencimiento(tramite);
      conteos.set(grupo, (conteos.get(grupo) ?? 0) + 1);
    }
    return gruposVencimiento.map(grupo => ({
      ...grupo,
      cantidad: conteos.get(grupo.id) ?? 0,
      porcentaje: tramitesNoRenovadosFiltrados.length
        ? ((conteos.get(grupo.id) ?? 0) / tramitesNoRenovadosFiltrados.length) * 100
        : 0,
    }));
  }, [tramitesNoRenovadosFiltrados]);
  const tramitesCategoriaAbierta = useMemo(() => {
    if (!categoriaTramitesAbierta) return [];
    return tramitesNoRenovadosFiltrados
      .filter(tramite => grupoVencimiento(tramite) === categoriaTramitesAbierta)
      .sort((a, b) => (fechaComparacion(a.fechaVencimiento) ?? '9999-12-31')
        .localeCompare(fechaComparacion(b.fechaVencimiento) ?? '9999-12-31'));
  }, [categoriaTramitesAbierta, tramitesNoRenovadosFiltrados]);
  const resumenAreas = useMemo(() => {
    const areas = new Map<string, { area: string; centavos: number; cantidad: number }>();
    for (const tramite of tramitesFiltrados) {
      const area = nombreArea(tramite);
      const dato = areas.get(area) ?? { area, centavos: 0, cantidad: 0 };
      dato.centavos += centavos(tramite.costoVigencia);
      dato.cantidad += 1;
      areas.set(area, dato);
    }
    return Array.from(areas.values()).map(a => ({ ...a, gasto: a.centavos / 100 }))
      .sort((a, b) => b.centavos - a.centavos || a.area.localeCompare(b.area));
  }, [tramitesFiltrados]);

  const alternarAnio = (anio: string) => setAniosSeleccionados(prev =>
    prev.includes(anio) ? prev.filter(a => a !== anio) : [...prev, anio]);
  const limpiarFiltros = () => {
    setAniosSeleccionados([]);
    setFiltroArea('');
    setFiltroTramite('');
    setBusqueda('');
  };

  /* =======================================================
     FECHA VENCIMIENTO
  ======================================================= */

  useEffect(() => {
    if (
      form.fechaExpedicion &&
      form.duracion > 0
    ) {
      const fechaCalculada =
        calcularFechaVencimiento(
          form.fechaExpedicion,
          Number(
            form.duracion,
          ),
          form.unidadDuracion,
        );

      setForm(
        (prev) => ({
          ...prev,
          fechaVencimiento:
            fechaCalculada,
        }),
      );
    }
  }, [
    form.fechaExpedicion,
    form.duracion,
    form.unidadDuracion,
  ]);

  /* =======================================================
     CARGAR CATÁLOGO
  ======================================================= */

  useEffect(() => {
    const cargarAreasLegales = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/areas-legales`);
        if (!response.ok) {
          throw new Error(`Error HTTP ${response.status}`);
        }
        const data = await response.json();
        if (!Array.isArray(data)) {
          throw new Error('La respuesta de áreas legales no es un arreglo.');
        }
        setAreasLegales(data.map((area) => ({
          id_Area: Number(area.id_Area),
          nombre_Area: String(area.nombre_Area ?? ''),
        })));
      } catch (error) {
        console.error('Error cargando áreas legales:', error);
        alert('No fue posible cargar las áreas legales.');
      } finally {
        setCargandoAreasLegales(false);
      }
    };

    void cargarAreasLegales();
  }, []);

  useEffect(() => {
    const cargarCatalogo =
      async () => {
        try {
          setCargandoCatalogo(
            true,
          );

          const response =
            await fetch(
              `${API_BASE_URL}/catalogo-tramites`,
            );

          if (
            !response.ok
          ) {
            throw new Error(
              `Error HTTP ${response.status}`,
            );
          }

          const data =
            await response.json();

          if (
            !Array.isArray(
              data,
            )
          ) {
            throw new Error(
              'La respuesta del catálogo no es un arreglo.',
            );
          }

          const catalogo:
            CatalogoTramite[] =
            data.map(
              (item) => ({
                id_Tramite_Catalogo:
                  Number(
                    item.id_Tramite_Catalogo,
                  ),

                id_Area:
                  Number(
                    item.id_Area,
                  ),

                nombre_Tramite:
                  String(
                    item.nombre_Tramite ??
                      '',
                  ),

                nombre_Area:
                  String(
                    item.nombre_Area ??
                      '',
                  ),
              }),
            );

          setCatalogoTramites(
            catalogo,
          );
        } catch (error) {
          console.error(
            'Error cargando catálogo:',
            error,
          );

          alert(
            'No fue posible cargar el catálogo de trámites.',
          );
        } finally {
          setCargandoCatalogo(
            false,
          );
        }
      };

    cargarCatalogo();
  }, [catalogoRevision]);

  /* =======================================================
     CARGAR MATRIZ LEGAL
  ======================================================= */

  useEffect(() => {
    const cargarTramites =
      async () => {
        try {
          setCargandoTramites(
            true,
          );

          const response =
            await fetch(
              `${API_BASE_URL}/tramites`,
            );

          if (
            !response.ok
          ) {
            throw new Error(
              `Error HTTP ${response.status}`,
            );
          }

          const data =
            await response.json();

          if (
            !Array.isArray(
              data,
            )
          ) {
            throw new Error(
              'La respuesta de trámites no es un arreglo.',
            );
          }

          const tramitesNormalizados:
            TramiteLegal[] =
            data.map(
              (item) => ({
                id: String(
                  item.id,
                ),

                idTramiteCatalogo:
                  Number(
                    item.id_tramite_catalogo,
                  ),

                areaRelacionada:
                  String(
                    item.area_relacionada ??
                      '',
                  ),

                nombreTramite:
                  String(
                    item.nombre_tramite ??
                      '',
                  ),

                duracionAnios:
                  Number(
                    item.duracion_anios ??
                      0,
                  ),

                costoVigencia:
                  Number(
                    item.costo_vigencia ??
                      0,
                  ),

                costoPorAnio:
                  Number(
                    item.costo_por_anio ??
                      0,
                  ),

                responsable:
                  String(
                    item.responsable ??
                      '',
                  ),

                proveedor:
                  String(
                    item.proveedor ??
                      '',
                  ),

                estatus:
                  item.estatus_tramite as EstatusTramite,

                fechaExpedicion:
                  formatearFecha(
                    item.fecha_expedicion,
                  ),

                fechaVencimiento:
                  formatearFecha(
                    item.fecha_vencimiento,
                  ),

                semaforo:
                  calcularSemaforo(
                    formatearFecha(
                      item.fecha_vencimiento,
                    ),
                  ),

                observaciones:
                  String(
                    item.observaciones ??
                      '',
                  ),

                nombreArchivo:
                  item.documentos?.[0]
                    ?.nombre_original ??
                  undefined,
              }),
            );

          setTramites(
            tramitesNormalizados,
          );
        } catch (error) {
          console.error(
            'Error cargando matriz legal:',
            error,
          );

          alert(
            'No fue posible cargar la matriz legal.',
          );
        } finally {
          setCargandoTramites(
            false,
          );
        }
      };

    cargarTramites();
  }, [revision]);

  /* =======================================================
     WEBSOCKETS
  ======================================================= */

  useEffect(() => {
    if (!socket) {
      return;
    }

    const refrescar = () => setRevision(value => value + 1);
    const onTramiteCreado = refrescar;
    const onTramiteActualizado = refrescar;
    const onTramiteEliminado = refrescar;
    const onCatalogoCreado = () => setCatalogoRevision(value => value + 1);

    socket.on(
      'TRAMITE_CREADO',
      onTramiteCreado,
    );

    socket.on(
      'TRAMITE_ACTUALIZADO',
      onTramiteActualizado,
    );

    socket.on(
      'TRAMITE_ELIMINADO',
      onTramiteEliminado,
    );

    socket.on('TRAMITE_CATALOGO_CREADO', onCatalogoCreado);

    return () => {
      socket.off(
        'TRAMITE_CREADO',
        onTramiteCreado,
      );

      socket.off(
        'TRAMITE_ACTUALIZADO',
        onTramiteActualizado,
      );

      socket.off(
        'TRAMITE_ELIMINADO',
        onTramiteEliminado,
      );

      socket.off('TRAMITE_CATALOGO_CREADO', onCatalogoCreado);
    };
  }, [socket]);

  /* =======================================================
     NUEVO TRÁMITE
  ======================================================= */

  const abrirNuevoTramite =
    () => {
      const hoy =
        new Date()
          .toISOString()
          .split('T')[0];

      setTramiteRenovando(null);
      setArchivoSeleccionado(
        null,
      );

      setForm({
        idArea: 0,

        idTramiteCatalogo: 0,

        nombreTramite: '',

        areaRelacionada: '',

        duracion: 1,

        costoVigencia: 0,

        responsable: '',
        proveedor: '',

        estatus: 'VIGENTE',

        fechaExpedicion:
          hoy,

        fechaVencimiento:
          calcularFechaVencimiento(
            hoy,
            1,
            'anios',
          ),

        observaciones: '',
        alcanceGeneral: '',
        alcanceEspecifico: '',

        unidadDuracion:
          'anios',
      });

      setMostrarModal(
        true,
      );
    };

  const abrirFormularioRenovacion = (tramite: TramiteLegal) => {
    const hoy = new Date().toISOString().split('T')[0];
    const catalogo = catalogoTramites.find(
      item => item.id_Tramite_Catalogo === tramite.idTramiteCatalogo,
    );
    const idArea = catalogo?.id_Area ?? areasDisponibles.find(
      area => area.nombre_Area.trim().toLocaleLowerCase('es-MX') ===
        tramite.areaRelacionada.trim().toLocaleLowerCase('es-MX'),
    )?.id_Area ?? 0;

    setTramiteRenovando(tramite);
    setArchivoSeleccionado(null);
    setForm({
      idArea,
      idTramiteCatalogo: tramite.idTramiteCatalogo,
      nombreTramite: tramite.nombreTramite,
      areaRelacionada: tramite.areaRelacionada,
      duracion: 1,
      costoVigencia: 0,
      responsable: '',
      proveedor: '',
      estatus: 'VIGENTE',
      fechaExpedicion: hoy,
      fechaVencimiento: calcularFechaVencimiento(hoy, 1, 'anios'),
      observaciones: '',
      alcanceGeneral: esAreaStps(tramite.areaRelacionada)
        ? ultimoAlcanceGeneral(tramites, tramite.idTramiteCatalogo)
        : '',
      alcanceEspecifico: '',
      unidadDuracion: 'anios',
    });
    setCategoriaTramitesAbierta(null);
    setMostrarModal(true);
  };

  /* =======================================================
     CAMBIAR ÁREA
  ======================================================= */

  const handleCambiarArea =
    (
      idArea: number,
    ) => {
      const area =
        areasDisponibles.find(
          (item) =>
            item.id_Area ===
            idArea,
        );

      setForm(
        (prev) => ({
          ...prev,

          idArea,

          idTramiteCatalogo:
            0,

          nombreTramite:
            '',

          areaRelacionada:
            area?.nombre_Area ??
            '',
          alcanceGeneral: '',
          alcanceEspecifico: '',
        }),
      );
    };

  /* =======================================================
     CAMBIAR TRÁMITE
  ======================================================= */

  const handleCambiarTramite =
    (
      idTramiteCatalogo: number,
    ) => {
      const tramite =
        catalogoTramites.find(
          (item) =>
            item.id_Tramite_Catalogo ===
            idTramiteCatalogo,
        );

      if (!tramite) {
        setForm(
          (prev) => ({
            ...prev,

            idTramiteCatalogo:
              0,

            nombreTramite:
              '',
            alcanceGeneral: '',
            alcanceEspecifico: '',
          }),
        );

        return;
      }

      setForm(
        (prev) => ({
          ...prev,

          idArea:
            tramite.id_Area,

          idTramiteCatalogo:
            tramite.id_Tramite_Catalogo,

          nombreTramite:
            tramite.nombre_Tramite,

          areaRelacionada:
            tramite.nombre_Area,
          alcanceGeneral: esAreaStps(tramite.nombre_Area)
            ? ultimoAlcanceGeneral(tramites, tramite.id_Tramite_Catalogo)
            : '',
          alcanceEspecifico: '',
        }),
      );
    };

  const guardarCatalogo = async (confirmarCoincidencias: boolean) => {
    const nombre = nuevoCatalogo.nombre.trim();
    if (!nuevoCatalogo.idArea) {
      setErrorCatalogo('Selecciona un área.');
      return;
    }
    if (!nombre) {
      setErrorCatalogo(catalogoStps ? 'Escribe la identificación de la norma.' : 'Escribe el nombre del trámite.');
      return;
    }

    setGuardandoCatalogo(true);
    setErrorCatalogo('');
    try {
      const response = await fetch(`${API_BASE_URL}/catalogo-tramites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_Area: nuevoCatalogo.idArea,
          nombre_Tramite: nombre,
          confirmar_coincidencias: confirmarCoincidencias,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const mensaje = Array.isArray(data?.message)
          ? data.message.join(', ')
          : data?.message || `Error HTTP ${response.status}`;
        throw new Error(mensaje);
      }

      if (data?.requiere_confirmacion) {
        setCoincidenciasCatalogo(
          Array.isArray(data.coincidencias) ? data.coincidencias : [],
        );
        setConfirmacionCatalogoPendiente(true);
        return;
      }
      if (!data?.success || !data?.tramite) {
        throw new Error('No se pudo agregar el trámite al catálogo.');
      }

      const nuevo: CatalogoTramite = {
        id_Tramite_Catalogo: Number(data.tramite.id_Tramite_Catalogo),
        id_Area: Number(data.tramite.id_Area),
        nombre_Tramite: String(data.tramite.nombre_Tramite),
        nombre_Area: String(data.tramite.nombre_Area),
      };
      setCatalogoTramites(prev => [...prev, nuevo]);
      setMostrarModalCatalogo(false);
      setNuevoCatalogo({ idArea: 0, nombre: '' });
      setCoincidenciasCatalogo([]);
      setConfirmacionCatalogoPendiente(false);

      if (Number(data.coincidencias_detectadas) > 0) {
        alert('Alerta: el trámite se agregó aunque existen nombres parecidos. Revisa que no sea un duplicado.');
      } else {
        alert('Trámite agregado al catálogo.');
      }
    } catch (error) {
      setErrorCatalogo(
        error instanceof Error
          ? error.message
          : 'No fue posible agregar el trámite al catálogo.',
      );
    } finally {
      setGuardandoCatalogo(false);
    }
  };

  /* =======================================================
     GUARDAR TRÁMITE
  ======================================================= */

  const handleGuardar =
    async (
      e: React.FormEvent,
    ) => {
      e.preventDefault();

      if (
        !form.idArea
      ) {
        alert(
          'Selecciona un área.',
        );
        return;
      }

      if (
        !form.idTramiteCatalogo
      ) {
        alert(
          formularioStps ? 'Selecciona una norma aplicable.' : 'Selecciona un trámite.',
        );
        return;
      }

      if (excesoObservaciones) {
        alert(
          formularioStps
            ? 'Los alcances y notas juntos no pueden superar 255 caracteres.'
            : 'Las observaciones no pueden superar 255 caracteres.',
        );
        return;
      }

      if (
        !archivoSeleccionado
      ) {
        alert(
          'Debes adjuntar el PDF del trámite.',
        );
        return;
      }

      if (
        !form.fechaExpedicion
      ) {
        alert(
          'La fecha de expedición es obligatoria.',
        );
        return;
      }

      if (
        !form.fechaVencimiento
      ) {
        alert(
          'No fue posible calcular la fecha de vencimiento.',
        );
        return;
      }

      const tramiteCatalogo =
        catalogoTramites.find(
          (item) =>
            item.id_Tramite_Catalogo ===
            form.idTramiteCatalogo,
        );

      if (!tramiteCatalogo) {
        alert(
          'El trámite seleccionado no existe en el catálogo.',
        );
        return;
      }

      /*
       * La BD guarda duracion_Tramite como Decimal.
       *
       * Si se capturan meses:
       *
       * 6 meses → 0.5 años
       *
       * Si se capturan años:
       *
       * 2 años → 2
       */

      const duracionIngresada =
        Number(
          form.duracion,
        );

      const duracionEnAnios =
        form.unidadDuracion ===
        'meses'
          ? duracionIngresada /
            12
          : duracionIngresada;

      if (
        !Number.isFinite(
          duracionEnAnios,
        ) ||
        duracionEnAnios <= 0
      ) {
        alert(
          'La duración debe ser mayor a cero.',
        );
        return;
      }

      const costoVigencia =
        Number(
          form.costoVigencia,
        ) || 0;

      const costoPorAnio =
        costoVigencia /
        duracionEnAnios;

      const formData =
        new FormData();

      /*
       * RELACIÓN CON EL CATÁLOGO
       */
      formData.append(
        'id_tramite_catalogo',
        String(
          tramiteCatalogo.id_Tramite_Catalogo,
        ),
      );

      /*
       * DATOS DEL TRÁMITE
       */
      formData.append(
        'duracion_anios',
        String(
          duracionEnAnios,
        ),
      );

      formData.append(
        'costo_vigencia',
        String(
          costoVigencia,
        ),
      );

      formData.append(
        'costo_por_anio',
        String(
          costoPorAnio.toFixed(
            4,
          ),
        ),
      );

      formData.append(
        'responsable',
        form.responsable.trim(),
      );

      formData.append(
        'proveedor',
        form.proveedor.trim(),
      );

      formData.append(
        'estatus_tramite',
        form.estatus,
      );

      formData.append(
        'fecha_expedicion',
        form.fechaExpedicion,
      );

      formData.append(
        'fecha_vencimiento',
        form.fechaVencimiento,
      );

      formData.append(
        'observaciones',
        observacionesParaGuardar,
      );

      /*
       * PDF
       */
      formData.append(
        'archivo',
        archivoSeleccionado,
      );

      try {
        setGuardando(
          true,
        );

        const response =
          await fetch(
            `${API_BASE_URL}/tramites`,
            {
              method: 'POST',
              body: formData,
            },
          );

        if (
          !response.ok
        ) {
          const errorData =
            await response
              .json()
              .catch(
                () => null,
              );

          const mensaje =
            errorData?.message
              ? Array.isArray(
                  errorData.message,
                )
                ? errorData.message.join(
                    ', ',
                  )
                : errorData.message
              : `Error HTTP ${response.status}`;

          throw new Error(
            mensaje,
          );
        }

        const dataBackend =
          await response.json();

        /*
         * NORMALIZAR RESPUESTA
         */

        const nuevoTramite:
          TramiteLegal = {
          id: String(
            dataBackend.id,
          ),

          idTramiteCatalogo:
            Number(
              dataBackend.id_tramite_catalogo,
            ),

          areaRelacionada:
            dataBackend.area_relacionada ??
            tramiteCatalogo.nombre_Area,

          nombreTramite:
            dataBackend.nombre_tramite ??
            tramiteCatalogo.nombre_Tramite,

          duracionAnios:
            Number(
              dataBackend.duracion_anios ??
                duracionEnAnios,
            ),

          costoVigencia:
            Number(
              dataBackend.costo_vigencia ??
                costoVigencia,
            ),

          costoPorAnio:
            Number(
              dataBackend.costo_por_anio ??
                costoPorAnio,
            ),

          responsable:
            dataBackend.responsable ??
            form.responsable,

          proveedor:
            dataBackend.proveedor ??
            form.proveedor,

          estatus:
            dataBackend.estatus_tramite ??
            form.estatus,

          fechaExpedicion:
            formatearFecha(
              dataBackend.fecha_expedicion ??
                form.fechaExpedicion,
            ),

          fechaVencimiento:
            formatearFecha(
              dataBackend.fecha_vencimiento ??
                form.fechaVencimiento,
            ),

          semaforo:
            calcularSemaforo(
              formatearFecha(
                dataBackend.fecha_vencimiento ??
                  form.fechaVencimiento,
              ),
            ),

          observaciones:
            dataBackend.observaciones ??
            observacionesParaGuardar,

          nombreArchivo:
            dataBackend
              .documentos?.[0]
              ?.nombre_original ??
            archivoSeleccionado.name,
        };

        /*
         * AGREGAR A LA TABLA
         */

        setTramites(
          (prev) => [
            nuevoTramite,
            ...prev.filter(t => String(t.id) !== String(nuevoTramite.id)),
          ],
        );

        /*
         * SOCKET
         */



        /*
         * CERRAR MODAL
         */

        setMostrarModal(
          false,
        );
        setTramiteRenovando(null);

        setArchivoSeleccionado(
          null,
        );

        alert(
          'Trámite registrado correctamente.',
        );
      } catch (error) {
        console.error(
          'Error guardando trámite:',
          error,
        );

        alert(
          error instanceof Error
            ? error.message
            : 'Ocurrió un error al guardar el trámite.',
        );
      } finally {
        setGuardando(
          false,
        );
      }
    };

  /* =======================================================
     PREVISUALIZAR PDF SELECCIONADO
  ======================================================= */

  useEffect(() => {
    return () => { if (previewPdfUrl) URL.revokeObjectURL(previewPdfUrl); };
  }, [previewPdfUrl]);

  const abrirPreviewArchivo = () => {
    if (!archivoSeleccionado) return;
    solicitudPdf.current?.abort();
    solicitudPdf.current = null;
    setErrorPdf('');
    setCargandoPdf(false);
    setPreviewPdfNombre(archivoSeleccionado.name);
    setPreviewPdfUrl(URL.createObjectURL(archivoSeleccionado));
    setVisorAbierto(true);
  };

  const abrirDocumentoGuardado = async (tramite: TramiteLegal) => {
    solicitudPdf.current?.abort();
    const controlador = new AbortController();
    solicitudPdf.current = controlador;
    setPreviewPdfUrl(null);
    setPreviewPdfNombre(tramite.nombreArchivo || `${tramite.nombreTramite}.pdf`);
    setErrorPdf('');
    setCargandoPdf(true);
    setVisorAbierto(true);
    try {
      // Si la API requiere un token, usar aquí el cliente autenticado del proyecto.
      const respuesta = await fetch(obtenerUrlDocumento(String(tramite.id)), {
        signal: controlador.signal, headers: { Accept: 'application/pdf' },
      });
      if (!respuesta.ok) {
        if (respuesta.status === 404) throw new Error('No se encontró el documento. Verifica el archivo y la ruta del endpoint PDF.');
        if (respuesta.status === 401 || respuesta.status === 403) throw new Error('No tienes acceso al documento. Verifica tu sesión y la autenticación de la solicitud.');
        throw new Error(`No fue posible cargar el documento (HTTP ${respuesta.status}).`);
      }
      const archivo = await respuesta.blob();
      const cabecera = await archivo.slice(0, 5).text();
      if (cabecera !== '%PDF-') throw new Error('El servidor no devolvió un PDF válido. El endpoint debe devolver el contenido del PDF, no JSON.');
      if (controlador.signal.aborted || solicitudPdf.current !== controlador) return;
      setPreviewPdfUrl(URL.createObjectURL(new Blob([archivo], { type: 'application/pdf' })));
    } catch (error) {
      if (controlador.signal.aborted || solicitudPdf.current !== controlador) return;
      setErrorPdf(error instanceof Error ? error.message : 'No fue posible cargar el documento.');
    } finally {
      if (!controlador.signal.aborted && solicitudPdf.current === controlador) {
        setCargandoPdf(false);
        solicitudPdf.current = null;
      }
    }
  };

  const cerrarPreview = () => {
    solicitudPdf.current?.abort();
    solicitudPdf.current = null;
    setVisorAbierto(false);
    setCargandoPdf(false);
    setErrorPdf('');
    setPreviewPdfUrl(null);
    setPreviewPdfNombre('');
  };

  const abrirEdicionDocumento = (tramite: TramiteLegal) => {
    setTramiteDocumentoEditando(tramite);
    setArchivoDocumentoEditado(null);
    setErrorDocumentoEditado('');
  };

  const guardarDocumentoEditado = async () => {
    if (!tramiteDocumentoEditando) return;
    if (!archivoDocumentoEditado) {
      setErrorDocumentoEditado('Selecciona el nuevo documento PDF.');
      return;
    }
    if (archivoDocumentoEditado.size > 10 * 1024 * 1024) {
      setErrorDocumentoEditado('El PDF no puede exceder 10 MB.');
      return;
    }
    if (
      archivoDocumentoEditado.type !== 'application/pdf' &&
      !archivoDocumentoEditado.name.toLowerCase().endsWith('.pdf')
    ) {
      setErrorDocumentoEditado('Selecciona un archivo PDF.');
      return;
    }

    const formData = new FormData();
    formData.append('archivo', archivoDocumentoEditado);
    setActualizandoDocumento(true);
    setErrorDocumentoEditado('');
    try {
      const response = await fetch(
        `${API_BASE_URL}/tramites/${encodeURIComponent(tramiteDocumentoEditando.id)}/documento`,
        { method: 'PUT', body: formData },
      );
      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        const mensaje = errorData?.message
          ? Array.isArray(errorData.message)
            ? errorData.message.join(', ')
            : errorData.message
          : `Error HTTP ${response.status}`;
        throw new Error(mensaje);
      }
      const resultado = await response.json();
      setTramites(prev => prev.map(tramite =>
        String(tramite.id) === String(tramiteDocumentoEditando.id)
          ? { ...tramite, nombreArchivo: resultado.nombre_original }
          : tramite,
      ));
      setTramiteDocumentoEditando(null);
      setArchivoDocumentoEditado(null);
      alert('Documento del trámite actualizado correctamente.');
    } catch (error) {
      setErrorDocumentoEditado(
        error instanceof Error ? error.message : 'No fue posible actualizar el documento.',
      );
    } finally {
      setActualizandoDocumento(false);
    }
  };

  /* =======================================================
     RENDER
  ======================================================= */

  return (
    <main className="mx-auto max-w-[95vw] p-3 font-sans sm:p-6 lg:p-8">

      {/* ===================================================
          ENCABEZADO
      =================================================== */}

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b pb-4">

        <div>
          <h1 className="text-2xl font-bold text-slate-800">
            Matriz Legal
          </h1>

          <p className="text-xs text-slate-500 mt-1">
            Administración de trámites,
            vencimientos y documentación legal.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <a href="/manifiestos" className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50">
            Manifiestos
          </a>
          {puedeAdministrar && <>
            <button
              type="button"
              onClick={() => {
                setNuevoCatalogo({ idArea: 0, nombre: '' });
                setCoincidenciasCatalogo([]);
                setConfirmacionCatalogoPendiente(false);
                setErrorCatalogo('');
                setMostrarModalCatalogo(true);
              }}
              className="rounded-lg border border-blue-200 bg-white px-4 py-2 font-semibold text-blue-800 transition hover:bg-blue-50"
            >
              + Agregar al catálogo
            </button>
            <button
              onClick={abrirNuevoTramite}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold hover:bg-blue-700 transition"
            >
              + Registrar Nuevo Trámite
            </button>
          </>}
        </div>

      </div>

      <section aria-label="Filtros de la matriz legal" className="mb-6 rounded-xl border bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="text-sm font-semibold text-slate-700">
            Área
            <select value={filtroArea} onChange={e => { setFiltroArea(e.target.value); setFiltroTramite(''); }}
              className="mt-1 w-full rounded border bg-white p-2 font-normal">
              <option value="">Todas las áreas</option>
              {areasFiltro.map(area => <option key={area} value={area}>{area}</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Trámite
            <select value={filtroTramite} onChange={e => setFiltroTramite(e.target.value)}
              className="mt-1 w-full rounded border bg-white p-2 font-normal">
              <option value="">Todos los trámites</option>
              {opcionesTramite.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Buscar
            <input type="search" value={busqueda} onChange={e => setBusqueda(e.target.value)}
              placeholder="Trámite, responsable, proveedor o notas"
              className="mt-1 w-full rounded border p-2 font-normal" />
          </label>
        </div>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold text-slate-700">Año de expedición · selección múltiple</legend>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={aniosSeleccionados.length === 0} onClick={() => setAniosSeleccionados([])}
              className={`rounded-full border px-3 py-1.5 text-sm ${aniosSeleccionados.length === 0 ? 'bg-blue-700 text-white' : 'bg-white text-slate-700'}`}>
              Todos los años
            </button>
            {aniosDisponibles.map(anio => (
              <button key={anio} type="button" aria-pressed={aniosSeleccionados.includes(anio)} onClick={() => alternarAnio(anio)}
                className={`rounded-full border px-3 py-1.5 text-sm ${aniosSeleccionados.includes(anio) ? 'bg-blue-700 text-white' : 'bg-white text-slate-700'}`}>
                {anio}
              </button>
            ))}
            <button type="button" onClick={limpiarFiltros} className="ml-auto rounded px-3 py-1.5 text-sm font-semibold text-blue-700 underline">
              Limpiar filtros
            </button>
          </div>
        </fieldset>
        <p className="mt-3 text-xs text-slate-500">Los filtros se aplican al resumen, las gráficas y las tablas. Sin años seleccionados se muestran todos.</p>
      </section>

      {cargandoTramites ? (
        <p role="status" className="rounded-xl border bg-white p-8 text-center text-slate-500">Cargando matriz legal...</p>
      ) : (
        <>
          <section aria-label="Resumen del gasto filtrado" className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { titulo: 'Gasto registrado', valor: formatoImporte(totalGasto) },
              { titulo: 'Registros', valor: String(tramitesFiltrados.length) },
              { titulo: 'Áreas con registros', valor: String(resumenAreas.length) },
              { titulo: 'Años con registros', valor: String(gruposAnuales.filter(g => g.anio !== SIN_FECHA).length) },
            ].map(tarjeta => (
              <div key={tarjeta.titulo} className="min-w-0 rounded-xl border bg-white p-5 shadow-sm">
                <p className="text-sm text-slate-500">{tarjeta.titulo}</p>
                <p className="mt-2 break-words text-2xl font-bold text-slate-900">{tarjeta.valor}</p>
              </div>
            ))}
          </section>
          <section aria-label="Estado de vencimiento de trámites" className="mb-6 rounded-xl border bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-bold text-slate-800">Estado de renovación</h2>
                <p className="mt-1 text-xs text-slate-500">Distribución de {tramitesNoRenovadosFiltrados.length} registros no sustituidos por una renovación.</p>
              </div>
              <span className="text-sm font-semibold text-slate-700">{tramitesNoRenovadosFiltrados.length ? '100%' : '0%'} del total contabilizado</span>
            </div>
            <div
              role="img"
              aria-label={resumenVencimiento.map(grupo => `${grupo.titulo}: ${grupo.porcentaje.toFixed(1)}%`).join('; ')}
              className="flex h-5 w-full overflow-hidden rounded-full bg-slate-100 ring-1 ring-inset ring-slate-200"
            >
              {resumenVencimiento.map(grupo => grupo.porcentaje > 0 && (
                <span
                  key={grupo.id}
                  title={`${grupo.titulo}: ${grupo.porcentaje.toFixed(1)}%`}
                  className={`${grupo.color} h-full transition-[width] duration-500`}
                  style={{ width: `${grupo.porcentaje}%` }}
                />
              ))}
            </div>
            {cantidadRenovadosFiltrados > 0 && (
              <p role="note" className="mt-2 text-xs text-slate-500">
                Se excluyen {cantidadRenovadosFiltrados} registro(s) renovado(s) de esta distribución; se conservan en el historial.
              </p>
            )}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {resumenVencimiento.map(grupo => (
                <div key={grupo.id} className="flex items-start gap-2 rounded-lg border border-slate-100 p-3">
                  <span aria-hidden="true" className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${grupo.color}`} />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-700">{grupo.titulo}</p>
                    <p className="mt-1 text-sm font-bold text-slate-900">
                      {grupo.cantidad} · {grupo.porcentaje.toFixed(1)}%
                    </p>
                    {grupo.id !== 'vigente' && (
                      <button
                        type="button"
                        onClick={() => setCategoriaTramitesAbierta(grupo.id)}
                        aria-label={'Ver trámites de ' + grupo.titulo}
                        className="mt-2 text-xs font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900"
                      >
                        Ver trámites
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-slate-500">“Próximo” incluye los avisos urgentes y próximos del semáforo actual (hasta 60 días). El estado “EN RENOVACIÓN” sigue visible en cada registro; el indicador mide la vigencia por fecha.</p>
          </section>
          {categoriaTramitesAbierta && (
            <div className="fixed inset-0 z-[45] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
              <section role="dialog" aria-modal="true" aria-labelledby="titulo-tramites-categoria"
                className="max-h-[82vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
                <div className="flex items-start justify-between gap-4 border-b pb-3">
                  <div>
                    <h2 id="titulo-tramites-categoria" className="text-lg font-bold text-slate-900">
                      {gruposVencimiento.find(grupo => grupo.id === categoriaTramitesAbierta)?.titulo ?? 'Trámites'}
                    </h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {tramitesCategoriaAbierta.length} trámite(s) dentro de los filtros actuales.
                    </p>
                  </div>
                  <button type="button" onClick={() => setCategoriaTramitesAbierta(null)}
                    aria-label="Cerrar lista de trámites"
                    className="rounded border px-3 py-1 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                    Cerrar
                  </button>
                </div>
                {tramitesCategoriaAbierta.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">No hay trámites en esta categoría con los filtros seleccionados.</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {tramitesCategoriaAbierta.map(tramite => (
                      <li key={tramite.id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 p-4">
                        <div className="min-w-0">
                          <h3 className="break-words font-bold text-slate-900">{tramite.nombreTramite}</h3>
                          <p className="mt-1 text-sm text-slate-600">Área: {nombreArea(tramite)}</p>
                          <p className="mt-1 text-sm text-slate-600">
                            Vigencia: {fechaEnVista(tramite.fechaExpedicion)} al {fechaEnVista(tramite.fechaVencimiento)}
                          </p>
                        </div>
                        {puedeAdministrar && (
                          <button type="button" onClick={() => abrirFormularioRenovacion(tramite)}
                            className="shrink-0 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">
                            Renovar
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
          <p className="mb-5 text-xs text-slate-600">
            Base: costo total por vigencia asignado al año de expedición, sin prorrateo. No representa pagos realizados.
            Los años en curso pueden tener información parcial. Todos los importes deben estar en la misma moneda.
          </p>

          {tramitesFiltrados.length === 0 ? (
            <p className="rounded-xl border bg-white p-8 text-center text-slate-500">
              {tramites.length === 0 ? 'No hay trámites registrados.' : 'No hay registros que coincidan con los filtros.'}
            </p>
          ) : (
            <>
              <section aria-label="Gráficas del gasto registrado" className="mb-6 grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
                <div className="min-w-0 rounded-xl border bg-white p-4">
                  <h2 className="mb-4 font-bold text-slate-800">Gasto por año de expedición</h2>
                  <div className="w-full overflow-x-auto">
                    <div style={{ minWidth: Math.max(320, datosAnuales.length * 90), height: 320 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={datosAnuales} margin={{ top: 12, right: 20, bottom: 20, left: 12 }} accessibilityLayer>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="anio" />
                          <YAxis width={85} tickFormatter={v => `$${Number(v).toLocaleString('es-MX')}`} />
                          <Tooltip formatter={v => [formatoImporte(Number(v)), 'Gasto registrado']} />
                          <Bar dataKey="gasto" name="Gasto registrado" fill="#2563eb" radius={[5, 5, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
                <div className="min-w-0 rounded-xl border bg-white p-4">
                  <h2 className="mb-1 font-bold text-slate-800">Gasto por área</h2>
                  <p className="mb-3 text-xs text-slate-500">Suma de los años seleccionados; no es una calificación de desempeño.</p>
                  <div className="max-h-[420px] overflow-auto">
                    <div style={{ minWidth: 360, height: Math.max(280, resumenAreas.length * 55) }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={resumenAreas} layout="vertical" margin={{ top: 5, right: 24, bottom: 20, left: 0 }} accessibilityLayer>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                          <XAxis type="number" tickFormatter={v => `$${Number(v).toLocaleString('es-MX')}`} />
                          <YAxis type="category" dataKey="area" width={130} tick={{ fontSize: 11 }} />
                          <Tooltip formatter={v => [formatoImporte(Number(v)), 'Gasto registrado']} />
                          <Bar dataKey="gasto" name="Gasto registrado" fill="#059669" radius={[0, 5, 5, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              </section>

              <section className="mb-6 overflow-hidden rounded-xl border bg-white">
                <h2 className="p-4 font-bold text-slate-800">Resumen por área · filtros actuales</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-100"><tr>
                      <th scope="col" className="p-3">Área</th><th scope="col" className="p-3">Registros</th>
                      <th scope="col" className="p-3">Gasto registrado</th><th scope="col" className="p-3">% del gasto filtrado</th>
                      <th scope="col" className="p-3">Costo medio por registro</th>
                    </tr></thead>
                    <tbody className="divide-y">
                      {resumenAreas.map(area => <tr key={area.area}>
                        <td className="p-3 font-semibold">{area.area}</td><td className="p-3">{area.cantidad}</td>
                        <td className="whitespace-nowrap p-3">{formatoImporte(area.gasto)}</td>
                        <td className="p-3">{totalGasto > 0 ? `${(area.gasto / totalGasto * 100).toFixed(1)}%` : '—'}</td>
                        <td className="whitespace-nowrap p-3">{formatoImporte(area.gasto / area.cantidad)}</td>
                      </tr>)}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-800">Detalle por año de expedición</h2>
                <div className="flex gap-3 text-sm text-blue-700">
                  <button type="button" onClick={() => setAniosCerrados([])}>Expandir todos</button>
                  <button type="button" onClick={() => setAniosCerrados(gruposAnuales.map(g => g.anio))}>Contraer todos</button>
                </div>
              </div>
              <div className="space-y-4">
                {gruposAnuales.map(grupo => {
                  const expandido = !aniosCerrados.includes(grupo.anio);
                  return <section key={grupo.anio} className="overflow-hidden rounded-xl border bg-white shadow-sm">
                    <h3>
                      <button type="button" aria-expanded={expandido}
                        onClick={() => setAniosCerrados(prev => prev.includes(grupo.anio) ? prev.filter(a => a !== grupo.anio) : [...prev, grupo.anio])}
                        className="flex w-full flex-wrap items-center justify-between gap-3 bg-slate-100 p-4 text-left">
                        <span className="font-bold text-slate-800">{expandido ? '▾' : '▸'} {grupo.anio} · {grupo.registros.length} registros</span>
                        <span className="font-bold text-blue-800">Total filtrado: {formatoImporte(grupo.gasto)}</span>
                      </button>
                    </h3>
                    {expandido && <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs text-slate-700">
                        <thead className="border-b bg-slate-50"><tr>
                          {['Semáforo actual', 'Área', 'Trámite', 'Expedición', 'Vencimiento', 'Estatus', 'Costo vigencia', 'Variación histórica', 'Costo/año', 'Responsable', 'Proveedor', 'Documento'].map(columna =>
                            <th key={columna} scope="col" className="whitespace-nowrap p-3">{columna}</th>)}
                        </tr></thead>
                        <tbody className="divide-y">
                          {grupo.registros.map(tramite => <tr key={tramite.id} className="hover:bg-slate-50">
                            <td className="whitespace-nowrap p-3">{getSemaforoBadge(tramite.semaforo ?? calcularSemaforo(tramite.fechaVencimiento), idsRenovados.has(tramite.id))}</td>
                            <td className="p-3 font-semibold">{nombreArea(tramite)}</td>
                            <td className="min-w-[170px] p-3 font-bold text-blue-900">{tramite.nombreTramite}</td>
                            <td className="whitespace-nowrap p-3 font-mono">{tramite.fechaExpedicion || 'Sin fecha'}</td>
                            <td className="whitespace-nowrap p-3 font-mono">{tramite.fechaVencimiento}</td>
                            <td className="whitespace-nowrap p-3">{idsRenovados.has(tramite.id) ? 'RENOVADO' : String(tramite.estatus).replace(/_/g, ' ')}</td>
                            <td className="whitespace-nowrap p-3">{formatoImporte(tramite.costoVigencia)}</td>
                            <td className="p-3"><BadgeVariacion comparativa={analisisCostos.get(tramite.id)} /></td>
                            <td className="whitespace-nowrap p-3">{formatoImporte(tramite.costoPorAnio)}</td>
                            <td className="p-3">{tramite.responsable}</td>
                            <td className="p-3">{tramite.proveedor}</td>
                            <td className="max-w-[220px] break-words p-3" title={tramite.nombreArchivo}>
                              <div className="flex min-w-0 flex-col items-start gap-2">
                                <span className="break-all">
                                  {tramite.nombreArchivo ? `📄 ${tramite.nombreArchivo}` : 'Sin documento'}
                                </span>
                                <div className="flex flex-wrap gap-2">
                                  {tramite.nombreArchivo && (
                                    <button type="button" onClick={() => abrirDocumentoGuardado(tramite)}
                                      aria-label={`Ver PDF de ${tramite.nombreTramite}`}
                                      className="shrink-0 rounded border border-blue-200 bg-blue-50 px-3 py-1.5 font-semibold text-blue-700 hover:bg-blue-100">
                                      Ver PDF
                                    </button>
                                  )}
                                  {puedeAdministrar && <button type="button" onClick={() => abrirEdicionDocumento(tramite)}
                                    aria-label={`${tramite.nombreArchivo ? 'Editar' : 'Adjuntar'} documento de ${tramite.nombreTramite}`}
                                    className="shrink-0 rounded border border-amber-200 bg-amber-50 px-3 py-1.5 font-semibold text-amber-800 hover:bg-amber-100">
                                    {tramite.nombreArchivo ? 'Editar documento' : 'Adjuntar PDF'}
                                  </button>}
                                </div>
                              </div>
                            </td>
                          </tr>)}
                        </tbody>
                      </table>
                    </div>}
                  </section>;
                })}
              </div>
              <p className="mt-3 text-xs text-slate-500">La variación histórica conserva la comparación original entre registros, aunque el periodo anterior quede fuera del filtro. Los documentos históricos vencidos pueden tener renovaciones posteriores.</p>
            </>
          )}
        </>
      )}

      {/* ===================================================
          MODAL
      =================================================== */}

      {mostrarModal && (

        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">

          <div className="bg-white p-6 rounded-xl shadow-2xl max-w-2xl w-full border border-slate-200 max-h-[90vh] overflow-y-auto">

            <div className="flex justify-between items-center mb-4 border-b pb-2">

              <div>

                <h2 className="text-lg font-bold text-slate-800">
                  {formularioStps
                    ? (tramiteRenovando ? 'Renovar evidencia STPS' : 'Nueva evidencia STPS')
                    : (tramiteRenovando ? 'Renovar trámite legal' : 'Nuevo Trámite Legal')}
                </h2>

                <p className="text-[11px] text-slate-500 mt-1">
                  {tramiteRenovando
                    ? <>Nombre y área precargados para renovar <strong>{tramiteRenovando.nombreTramite}</strong>. Completa manualmente los datos de la nueva vigencia y adjunta su documento.</>
                    : formularioStps
                      ? <>La evidencia se asociará a la norma seleccionada.</>
                      : <>El trámite se asociará automáticamente con el catálogo seleccionado.</>}
                </p>

              </div>

              <button
                type="button"
                onClick={() => {
                  setMostrarModal(
                    false,
                  );

                  setTramiteRenovando(null);
                  setArchivoSeleccionado(
                    null,
                  );
                }}
                className="text-slate-400 hover:text-red-600 text-xl"
              >
                ×
              </button>

            </div>

            <form
              onSubmit={
                handleGuardar
              }
              className="grid grid-cols-2 gap-3 text-xs"
            >

              {/* =========================================
                  ÁREA
              ========================================= */}

              <div className="col-span-2">

                <label className="font-semibold block mb-1">
                  Área Relacionada
                </label>

                <select
                  value={
                    form.idArea || ''
                  }
                  onChange={(e) =>
                    handleCambiarArea(
                      Number(
                        e.target.value,
                      ),
                    )
                  }
                  disabled={
                    cargandoCatalogo ||
                    guardando
                  }
                  required
                  className="w-full border p-2 rounded bg-white"
                >

                  <option value="">
                    {cargandoCatalogo
                      ? 'Cargando áreas...'
                      : 'Seleccione un área'}
                  </option>

                  {form.idArea > 0 && !areasDisponibles.some(area => area.id_Area === form.idArea) && (
                    <option value={form.idArea}>{form.areaRelacionada}</option>
                  )}
                  {areasDisponibles.map(
                    (area) => (

                      <option
                        key={
                          area.id_Area
                        }
                        value={
                          area.id_Area
                        }
                      >
                        {
                          area.nombre_Area
                        }
                      </option>

                    ),
                  )}

                </select>

              </div>

              {/* =========================================
                  TRÁMITE
              ========================================= */}

              <div className="col-span-2">

                <label htmlFor="matriz-tramite-catalogo" className="font-semibold block mb-1">
                  {formularioStps ? 'Norma aplicable' : 'Nombre del Trámite'}
                </label>

                <select
                  id="matriz-tramite-catalogo"
                  value={
                    form.idTramiteCatalogo ||
                    ''
                  }
                  onChange={(e) =>
                    handleCambiarTramite(
                      Number(
                        e.target.value,
                      ),
                    )
                  }
                  disabled={
                    !form.idArea ||
                    cargandoCatalogo ||
                    guardando
                  }
                  required
                  className="w-full border p-2 rounded bg-white"
                >

                  <option value="">
                    {!form.idArea
                      ? 'Primero seleccione un área'
                      : tramitesDisponibles.length === 0
                        ? (formularioStps ? 'No hay normas disponibles' : 'No hay trámites disponibles')
                        : (formularioStps ? 'Seleccione una norma' : 'Seleccione un trámite')}
                  </option>

                  {form.idTramiteCatalogo > 0 && !tramitesDisponibles.some(tramite => tramite.id_Tramite_Catalogo === form.idTramiteCatalogo) && (
                    <option value={form.idTramiteCatalogo}>{form.nombreTramite}</option>
                  )}
                  {tramitesDisponibles.map(
                    (tramite) => (

                      <option
                        key={
                          tramite.id_Tramite_Catalogo
                        }
                        value={
                          tramite.id_Tramite_Catalogo
                        }
                      >
                        {
                          tramite.nombre_Tramite
                        }
                      </option>

                    ),
                  )}

                </select>

                {form.idTramiteCatalogo >
                  0 && (

                  <div className="mt-1 text-[10px] text-slate-400">

                    ID del catálogo:{' '}

                    <span className="font-mono font-semibold">
                      {
                        form.idTramiteCatalogo
                      }
                    </span>

                  </div>

                )}

              </div>

              {formularioStps && form.idTramiteCatalogo > 0 && (
                <div className="col-span-2 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div>
                    <label htmlFor="matriz-alcance-general" className="mb-1 block font-semibold">
                      Alcance general de la norma
                    </label>
                    <textarea
                      id="matriz-alcance-general"
                      rows={2}
                      maxLength={LIMITE_OBSERVACIONES}
                      value={form.alcanceGeneral}
                      onChange={e => setForm(prev => ({ ...prev, alcanceGeneral: e.target.value }))}
                      disabled={guardando}
                      className="w-full rounded border bg-white p-2"
                      placeholder="¿Qué tema o requisito cubre la norma?"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Si existe un alcance general guardado para esta norma, se propone como referencia editable.
                    </p>
                  </div>
                  <div>
                    <label htmlFor="matriz-alcance-especifico" className="mb-1 block font-semibold">
                      Alcance específico de la evidencia
                    </label>
                    <textarea
                      id="matriz-alcance-especifico"
                      rows={2}
                      maxLength={LIMITE_OBSERVACIONES}
                      value={form.alcanceEspecifico}
                      onChange={e => setForm(prev => ({ ...prev, alcanceEspecifico: e.target.value }))}
                      disabled={guardando}
                      className="w-full rounded border bg-white p-2"
                      placeholder="Equipos, áreas, actividades o documentos específicos incluidos"
                    />
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Ambos alcances se guardan en las observaciones de esta evidencia, no en el catálogo.
                  </p>
                </div>
              )}

              {/* =========================================
                  DURACIÓN
              ========================================= */}

              <div>

                <label className="font-semibold block mb-1">
                  Duración
                </label>

                <div className="flex gap-2">

                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={
                      form.duracion
                    }
                    onChange={(e) =>
                      setForm(
                        (prev) => ({
                          ...prev,
                          duracion:
                            Number(
                              e.target.value,
                            ),
                        }),
                      )
                    }
                    disabled={
                      guardando
                    }
                    className="w-full border p-2 rounded"
                  />

                  <select
                    value={
                      form.unidadDuracion
                    }
                    onChange={(e) =>
                      setForm(
                        (prev) => ({
                          ...prev,
                          unidadDuracion:
                            e.target.value as
                              | 'anios'
                              | 'meses',
                        }),
                      )
                    }
                    disabled={
                      guardando
                    }
                    className="border p-2 rounded bg-slate-50 font-semibold"
                  >

                    <option value="anios">
                      Año(s)
                    </option>

                    <option value="meses">
                      Mes(es)
                    </option>

                  </select>

                </div>

                <p className="text-[10px] text-slate-400 mt-1">
                  Se almacena en años en la
                  base de datos.
                </p>

              </div>

              {/* =========================================
                  COSTO
              ========================================= */}

              <div>

                <label className="font-semibold block mb-1">
                  Costo por Vigencia ($)
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={
                    form.costoVigencia
                  }
                  onChange={(e) =>
                    setForm(
                      (prev) => ({
                        ...prev,
                        costoVigencia:
                          Number(
                            e.target.value,
                          ),
                      }),
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="w-full border p-2 rounded"
                />

              </div>

              {/* =========================================
                  RESPONSABLE
              ========================================= */}

              <div>

                <label className="font-semibold block mb-1">
                  Responsable Interno
                </label>

                <input
                  type="text"
                  required
                  value={
                    form.responsable
                  }
                  onChange={(e) =>
                    setForm(
                      (prev) => ({
                        ...prev,
                        responsable:
                          e.target.value,
                      }),
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="w-full border p-2 rounded"
                />

              </div>

              {/* =========================================
                  PROVEEDOR
              ========================================= */}

              <div>

                <label className="font-semibold block mb-1">
                  Proveedor / Gestoría
                </label>

                <input
                  type="text"
                  required
                  value={
                    form.proveedor
                  }
                  onChange={(e) =>
                    setForm(
                      (prev) => ({
                        ...prev,
                        proveedor:
                          e.target.value,
                      }),
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="w-full border p-2 rounded"
                />

              </div>

              {/* =========================================
                  FECHA EXPEDICIÓN
              ========================================= */}

              <div>

                <label className="font-semibold block mb-1">
                  Fecha Expedición
                </label>

                <input
                  type="date"
                  required
                  value={
                    form.fechaExpedicion
                  }
                  onChange={(e) =>
                    setForm(
                      (prev) => ({
                        ...prev,
                        fechaExpedicion:
                          e.target.value,
                      }),
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="w-full border p-2 rounded"
                />

              </div>

              {/* =========================================
                  FECHA VENCIMIENTO
              ========================================= */}

              <div>

                <label className="font-semibold block mb-1 flex justify-between">

                  <span>
                    Fecha Vencimiento
                  </span>

                  <span className="text-[10px] text-blue-600 font-normal">
                    🔒 Calculada
                  </span>

                </label>

                <input
                  type="date"
                  readOnly
                  value={
                    form.fechaVencimiento
                  }
                  className="w-full border p-2 rounded bg-slate-100 text-slate-600 font-semibold"
                />

              </div>

              {/* =========================================
                  ESTATUS
              ========================================= */}

              <div className="col-span-2">

                <label className="font-semibold block mb-1">
                  Estatus del Trámite
                </label>

                <select
                  value={
                    form.estatus
                  }
                  onChange={(e) =>
                    setForm(
                      (prev) => ({
                        ...prev,
                        estatus:
                          e.target
                            .value as EstatusTramite,
                      }),
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="w-full border p-2 rounded bg-white"
                >

                  <option value="VIGENTE">
                    VIGENTE
                  </option>

                  <option value="EN_TRAMITE">
                    EN TRÁMITE
                  </option>

                  <option value="EN_RENOVACION">
                    EN RENOVACIÓN
                  </option>

                  <option value="VENCIDO">
                    VENCIDO
                  </option>

                </select>

              </div>

              {/* =========================================
                  PDF
              ========================================= */}

              <div className="col-span-2 bg-slate-50 p-3 rounded border border-slate-200">

                <div className="flex justify-between items-center mb-1">

                  <label className="font-semibold">
                    Documento PDF
                  </label>

                  <span className="text-[10px] text-red-600 font-semibold">
                    Obligatorio
                  </span>

                </div>

                <input
                  type="file"
                  accept="application/pdf"
                  required
                  disabled={
                    guardando
                  }
                  onChange={(e) =>
                    setArchivoSeleccionado(
                      e.target
                        .files?.[0] ??
                        null,
                    )
                  }
                  className="w-full border p-1 rounded text-xs bg-white"
                />

                {archivoSeleccionado && (

                  <div className="mt-2 flex items-center justify-between bg-white border rounded p-2">

                    <div className="min-w-0">

                      <p className="font-semibold text-emerald-700 truncate">
                        📄{' '}
                        {
                          archivoSeleccionado.name
                        }
                      </p>

                      <p className="text-[10px] text-slate-400">
                        {(
                          archivoSeleccionado.size /
                          1024 /
                          1024
                        ).toFixed(
                          2,
                        )}{' '}
                        MB
                      </p>

                    </div>

                    <button
                      type="button"
                      onClick={
                        abrirPreviewArchivo
                      }
                      className="ml-3 bg-emerald-50 text-emerald-700 border border-emerald-300 px-2 py-1 rounded text-[11px] font-bold hover:bg-emerald-100"
                    >
                      👁️ Previsualizar
                    </button>

                  </div>

                )}

                <p className="text-[10px] text-slate-400 mt-2">
                  El PDF se almacenará directamente
                  en la base de datos.
                </p>

              </div>

              {/* =========================================
                  OBSERVACIONES
              ========================================= */}

              <div className="col-span-2">

                <label className="font-semibold block mb-1">
                  {formularioStps ? 'Notas adicionales (opcional)' : 'Observaciones / Notas'}
                </label>

                <textarea
                  rows={3}
                  maxLength={LIMITE_OBSERVACIONES}
                  value={
                    form.observaciones
                  }
                  onChange={(e) =>
                    setForm(
                      (prev) => ({
                        ...prev,
                        observaciones:
                          e.target.value,
                      }),
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="w-full border p-2 rounded"
                  placeholder={formularioStps ? 'Notas adicionales sobre la evidencia...' : 'Observaciones del trámite...'}
                />

                <p aria-live="polite" className={`mt-1 text-right text-[11px] ${excesoObservaciones ? 'font-semibold text-red-700' : 'text-slate-500'}`}>
                  {formularioStps ? 'Alcances y notas: ' : ''}
                  {observacionesParaGuardar.length}/{LIMITE_OBSERVACIONES}
                  {excesoObservaciones && ' · Reduce el texto para poder guardar.'}
                </p>

              </div>

              {/* =========================================
                  BOTONES
              ========================================= */}

              <div className="col-span-2 flex justify-end gap-2 mt-4 border-t pt-4">

                <button
                  type="button"
                  onClick={() => {
                    setMostrarModal(
                      false,
                    );

                    setTramiteRenovando(null);
                    setArchivoSeleccionado(
                      null,
                    );
                  }}
                  disabled={
                    guardando
                  }
                  className="px-4 py-2 border rounded text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={
                    guardando ||
                    !form.idArea ||
                    !form.idTramiteCatalogo ||
                    !archivoSeleccionado ||
                    excesoObservaciones
                  }
                  className="px-4 py-2 bg-emerald-600 text-white rounded font-semibold hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed"
                >
                  {guardando
                    ? 'Guardando...'
                    : formularioStps ? 'Guardar Evidencia' : 'Guardar Trámite'}
                </button>

              </div>

            </form>

          </div>

        </div>
      )}

      {mostrarModalCatalogo && (
        <div className="fixed inset-0 z-[54] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-nuevo-catalogo"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-4 border-b pb-3">
              <div>
                <h2 id="titulo-nuevo-catalogo" className="text-lg font-bold text-slate-900">
                  {catalogoStps ? 'Agregar norma al catálogo' : 'Agregar trámite al catálogo'}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Registra el nombre y el área. Se buscarán nombres parecidos en todas las áreas antes de guardar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMostrarModalCatalogo(false)}
                disabled={guardandoCatalogo}
                aria-label="Cerrar"
                className="rounded px-2 text-xl text-slate-400 hover:text-red-600 disabled:opacity-50"
              >
                ×
              </button>
            </div>

            <form
              onSubmit={event => {
                event.preventDefault();
                void guardarCatalogo(false);
              }}
              className="space-y-4"
            >
              <label className="block text-sm font-semibold text-slate-700">
                Área
                <select
                  required
                  value={nuevoCatalogo.idArea || ''}
                  disabled={guardandoCatalogo || cargandoAreasLegales}
                  onChange={event => {
                    setNuevoCatalogo(prev => ({ ...prev, idArea: Number(event.target.value) }));
                    setCoincidenciasCatalogo([]);
                    setConfirmacionCatalogoPendiente(false);
                    setErrorCatalogo('');
                  }}
                  className="mt-1 w-full rounded border bg-white p-2 font-normal"
                >
                  <option value="">Seleccione un área</option>
                  {areasDisponibles.map(area => (
                    <option key={area.id_Area} value={area.id_Area}>{area.nombre_Area}</option>
                  ))}
                </select>
              </label>

              <label className="block text-sm font-semibold text-slate-700">
                {catalogoStps ? 'Norma aplicable' : 'Nombre del trámite'}
                <input
                  required
                  maxLength={300}
                  value={nuevoCatalogo.nombre}
                  disabled={guardandoCatalogo}
                  onChange={event => {
                    setNuevoCatalogo(prev => ({ ...prev, nombre: event.target.value }));
                    setCoincidenciasCatalogo([]);
                    setConfirmacionCatalogoPendiente(false);
                    setErrorCatalogo('');
                  }}
                  placeholder={catalogoStps ? 'Escribe la identificación de la norma' : 'Escribe el nombre completo del trámite'}
                  className="mt-1 w-full rounded border p-2 font-normal"
                />
                <span className="mt-1 block text-right text-xs font-normal text-slate-400">
                  {nuevoCatalogo.nombre.length}/300
                </span>
              </label>

              <p className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs text-blue-900">
                La comparación usa solo el nombre, ignora mayúsculas, acentos y signos, y muestra coincidencias aproximadas del 50% al 100%. El área se muestra como referencia.
              </p>

              {confirmacionCatalogoPendiente && (
                <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4">
                  <h3 className="font-bold text-amber-950">
                    Se encontraron {coincidenciasCatalogo.length} nombre(s) parecido(s)
                  </h3>
                  <p className="mt-1 text-xs text-amber-900">
                    Revisa si alguno corresponde al mismo trámite antes de continuar.
                  </p>
                  <ul className="mt-3 space-y-2">
                    {coincidenciasCatalogo.map(coincidencia => (
                      <li key={coincidencia.id_Tramite_Catalogo} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white p-3 text-sm">
                        <span>
                          <strong>{coincidencia.nombre_Tramite}</strong>
                          <span className="ml-2 text-slate-600">· {coincidencia.nombre_Area}</span>
                          {!coincidencia.activo && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Inactivo</span>}
                        </span>
                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">
                          {coincidencia.coincidencia}%
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-amber-900">
                    Si lo agregas, quedará en el catálogo aunque haya coincidencias. Verifica el resultado después de guardarlo.
                  </p>
                </div>
              )}

              {errorCatalogo && (
                <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  {errorCatalogo}
                </p>
              )}

              <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                <button
                  type="button"
                  onClick={() => setMostrarModalCatalogo(false)}
                  disabled={guardandoCatalogo}
                  className="rounded border px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
                {confirmacionCatalogoPendiente ? (
                  <button
                    type="button"
                    onClick={() => void guardarCatalogo(true)}
                    disabled={guardandoCatalogo}
                    className="rounded bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    {guardandoCatalogo ? 'Guardando...' : 'Agregar de todos modos'}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={guardandoCatalogo || cargandoAreasLegales || !areasDisponibles.length}
                    className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {guardandoCatalogo ? 'Revisando...' : 'Verificar y agregar'}
                  </button>
                )}
              </div>
            </form>
          </section>
        </div>
      )}

      {tramiteDocumentoEditando && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="titulo-editar-documento"
            className="w-full max-w-xl rounded-xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b pb-3">
              <div>
                <h2 id="titulo-editar-documento" className="text-lg font-bold text-slate-900">
                  Actualizar documento del trámite
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {tramiteDocumentoEditando.nombreTramite} · {nombreArea(tramiteDocumentoEditando)}
                </p>
              </div>
              <button type="button" onClick={() => setTramiteDocumentoEditando(null)}
                disabled={actualizandoDocumento} aria-label="Cerrar"
                className="rounded border px-3 py-1 text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                Cerrar
              </button>
            </div>
            <div className="space-y-4 py-4">
              <p className="text-sm text-slate-600">
                Documento actual: <strong>{tramiteDocumentoEditando.nombreArchivo || 'Sin documento'}</strong>
              </p>
              <label className="block text-sm font-semibold text-slate-800">
                Nuevo archivo PDF (máximo 10 MB)
                <input type="file" accept="application/pdf,.pdf" disabled={actualizandoDocumento}
                  onChange={event => {
                    setArchivoDocumentoEditado(event.target.files?.[0] ?? null);
                    setErrorDocumentoEditado('');
                  }}
                  className="mt-2 block w-full rounded border border-slate-300 p-2 text-sm font-normal" />
              </label>
              {archivoDocumentoEditado && (
                <p className="rounded bg-slate-50 p-3 text-sm text-slate-700">
                  Se reemplazará por: <strong className="break-all">{archivoDocumentoEditado.name}</strong>
                </p>
              )}
              {errorDocumentoEditado && (
                <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  {errorDocumentoEditado}
                </p>
              )}
              <p className="text-xs text-slate-500">
                Solo se cambiará el PDF asociado; los datos y fechas del trámite permanecerán iguales.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t pt-4">
              <button type="button" onClick={() => setTramiteDocumentoEditando(null)}
                disabled={actualizandoDocumento}
                className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                Cancelar
              </button>
              <button type="button" onClick={() => void guardarDocumentoEditado()}
                disabled={actualizandoDocumento || !archivoDocumentoEditado}
                className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
                {actualizandoDocumento ? 'Actualizando…' : 'Guardar documento'}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================
          VISOR PDF LOCAL Y GUARDADO
      =================================================== */}

      {visorAbierto && (

        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-[60]">

          <div role="dialog" aria-modal="true" aria-labelledby="titulo-visor-pdf" className="bg-white rounded-xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden">

            <div className="flex justify-between items-center p-4 border-b bg-slate-100">

              <h3 id="titulo-visor-pdf" className="min-w-0 font-bold text-slate-800 text-sm truncate">
                {previewPdfNombre}
              </h3>

              <button
                onClick={
                  cerrarPreview
                }
                className="bg-red-600 text-white font-bold px-3 py-1 rounded hover:bg-red-700 text-xs"
              >
                Cerrar
              </button>

            </div>

            {cargandoPdf && <p role="status" className="p-8 text-center text-slate-500">Cargando documento...</p>}
            {errorPdf && <p role="alert" className="m-4 rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800">{errorPdf}</p>}
            {previewPdfUrl && (
              <>
                <div className="flex flex-wrap gap-4 border-b px-4 py-2 text-xs text-blue-700">
                  <a href={previewPdfUrl} target="_blank" rel="noopener noreferrer" className="underline">Abrir en otra pestaña</a>
                  <a href={previewPdfUrl} download={previewPdfNombre} className="underline">Descargar PDF</a>
                </div>
                <iframe src={previewPdfUrl} className="min-h-0 w-full flex-1 border-0" title={`PDF: ${previewPdfNombre}`} />
              </>
            )}

          </div>

        </div>

      )}

    </main>
  );
}
