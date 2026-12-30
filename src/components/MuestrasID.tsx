"use client";
import TrabajoID, { RecursosID } from "./TrabajoID";
import SolicitudID from "./SolicitudID";
import IndicadoresID from "./IndicadoresID";
import IrfmPanel from "./IrfmPanel";
import CrmReportes from "./CrmReportes";
import AnalisisIDComercial from "./AnalisisIDComercial";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./MuestrasID.module.css";
import ColaMuestrasID, {
  EstadoMuestraID,
  PrioridadMuestraID,
  botonID,
  primarioID,
  tarjetaID,
} from "./ColaMuestrasID";
import { crearControlDetalle } from "@/utils/irfmDetalle";
import { useRouter } from "next/navigation";
import { API_URL, apiFetch, pedir, sesionActual } from "@/utils/api";
import { useSocket } from "@/context/SocketContext";
import FloatingModal from "./FloatingModal";
const fecha = (v: string | null) =>
  v
    ? new Date(v).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })
    : "Pendiente";
const minutos = (v: number | null | undefined) =>
  v == null ? "—" : (v / 60).toFixed(2);
export default function MuestrasID({
  area,
  vista = "completa",
  muestraId,
  oportunidad,
  onRegistrada,
  onCerrar,
}: {
  area: "id" | "ventas";
  vista?: "completa" | "registro" | "detalle";
  muestraId?: number;
  oportunidad?: {
    id: number;
    persona_id: number;
    nombre: string;
    producto_id?: number;
    cantidad_estimada?: string;
    unidad?: string;
    necesidad?: string;
    prioridad?: string;
  };
  onRegistrada?: (id: number) => void;
  onCerrar?: () => void;
}) {
  const [filtro, setFiltro] = useState(""),
    [estado, setEstado] = useState("TODOS");
  const [historial, setHistorial] = useState(false),
    [prioridad, setPrioridad] = useState(""),
    [panel, setPanel] = useState<"recursos" | "reportes" | null>(null);
  const [cargando, setCargando] = useState(true),
    [errorLista, setErrorLista] = useState(""),
    [cargandoDetalle, setCargandoDetalle] = useState(false);
  const secuenciaLista = useRef(0),
    controlDetalle = useRef(crearControlDetalle()).current;
  const router = useRouter(),
    socket = useSocket();
  const [sesion, setSesion] = useState<any>(null),
    [lista, setLista] = useState<any[]>([]),
    [pagina, setPagina] = useState(1),
    [total, setTotal] = useState(0);
  const [catalogos, setCatalogos] = useState<any>({
    viabilidades: [],
    procesos: [],
  });
  const [clase, setClase] = useState("ANALISIS");
  const [detalle, setDetalle] = useState<any>(null),
    [error, setError] = useState(""),
    [mensaje, setMensaje] = useState(""),
    [ocupado, setOcupado] = useState(false),
    [crear, setCrear] = useState(vista === "registro"),
    [etiqueta, setEtiqueta] = useState(false);
  const [plan, setPlan] = useState<number[]>([]),
    [proceso, setProceso] = useState(""),
    [resultado, setResultado] = useState(""),
    [terminando, setTerminando] = useState<number | null>(null);
  const [tipoCat, setTipoCat] = useState("proceso"),
    [catId, setCatId] = useState(""),
    [nombre, setNombre] = useState(""),
    [estandar, setEstandar] = useState(""),
    [activo, setActivo] = useState(true);
  const [verCatalogos, setVerCatalogos] = useState(false),
    [planAbierto, setPlanAbierto] = useState(false),
    [reporte, setReporte] = useState<any[] | null>(null),
    [desde, setDesde] = useState(""),
    [hasta, setHasta] = useState("");
  useEffect(() => {
    const s = sesionActual();
    if (!s?.token || s.area !== area) {
      router.replace("/");
      return;
    }
    setSesion(s);
  }, [area, router]);
  const cargar = useCallback(async () => {
    if (vista !== "completa") return;
    const solicitud = ++secuenciaLista.current;
    const q = new URLSearchParams({ pagina: String(pagina) });
    if (area === "id") {
      q.set("historial", String(historial));
      if (filtro.trim()) q.set("q", filtro.trim());
      if (prioridad) q.set("prioridad", prioridad);
      if (estado !== "TODOS") q.set("estado", estado);
    }
    setCargando(true);
    setErrorLista("");
    try {
      const [l, c] = await Promise.all([
        pedir("/api/investigacion/muestras?" + q, undefined, "GET"),
        pedir("/api/investigacion/catalogos", undefined, "GET"),
      ]);
      if (solicitud !== secuenciaLista.current) return;
      setLista(l.data);
      setTotal(l.total);
      setCatalogos(c);
      const ultima = Math.max(1, Math.ceil(l.total / 50));
      if (pagina > ultima) setPagina(ultima);
    } catch (e) {
      if (solicitud === secuenciaLista.current) {
        setErrorLista(
          e instanceof Error ? e.message : "Error al consultar muestras",
        );
      }
    } finally {
      if (solicitud === secuenciaLista.current) setCargando(false);
    }
  }, [area, vista, pagina, historial, filtro, prioridad, estado]);
  const detalleId = detalle?.id_Muestra;
  const cargarDetalle = useCallback(
    async (id: number) => {
      const solicitud = controlDetalle.iniciar(id);
      if (solicitud === null) return;
      try {
        const d = await pedir(
          `/api/investigacion/muestras/${id}`,
          undefined,
          "GET",
        );
        if (controlDetalle.vigente(id, solicitud) && d.data.id_Muestra === id)
          setDetalle(d.data);
      } catch (e) {
        if (controlDetalle.vigente(id, solicitud))
          setError(
            e instanceof Error ? e.message : "Error al consultar detalle",
          );
      } finally {
        if (controlDetalle.vigente(id, solicitud)) setCargandoDetalle(false);
      }
    },
    [controlDetalle],
  );
  // Las acciones asíncronas deben refrescar el filtro que siga seleccionado.
  const cargarActual = useRef(cargar);
  cargarActual.current = cargar;
  const refrescar = useCallback(async () => {
    await cargarActual.current();
    const id = controlDetalle.actual();
    if (id !== null) await cargarDetalle(id);
  }, [cargarDetalle, controlDetalle]);
  useEffect(() => {
    if (!sesion || vista !== "completa") return;
    void cargar();
    return () => {
      secuenciaLista.current++;
    };
  }, [sesion, vista, cargar]);
  useEffect(() => {
    if (!sesion) return;
    if (vista !== "completa")
      void pedir("/api/investigacion/catalogos", undefined, "GET")
        .then(setCatalogos)
        .catch((e) => setError(e.message));
    const eventos = [
      "connect",
      "ID_MUESTRA_ACTUALIZADA",
      "ID_CATALOGO_ACTUALIZADO",
      "IRFM_ACTUALIZADO",
      "CRM_OPORTUNIDAD_ACTUALIZADA",
    ];
    const actualizar = () => void refrescar();
    eventos.forEach((e) => socket?.on(e, actualizar));
    return () => {
      eventos.forEach((e) => socket?.off(e, actualizar));
    };
  }, [sesion, socket, refrescar, vista]);
  const ejecutar = async (
    fn: () => Promise<any>,
    texto = "Guardado correctamente",
  ) => {
    if (ocupado) return;
    setOcupado(true);
    setError("");
    setMensaje("");
    try {
      await fn();
      await refrescar();
      setMensaje(texto);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de conexión");
    } finally {
      setOcupado(false);
    }
  };
  const abrir = async (id: number) => {
    if (controlDetalle.actual() === id && detalle?.id_Muestra === id) {
      await cargarDetalle(id);
      return;
    }
    controlDetalle.abrir(id);
    setDetalle(null);
    setCargandoDetalle(true);
    setError("");
    setPlan([]);
    setTerminando(null);
    setEtiqueta(false);
    setPlanAbierto(false);
    await cargarDetalle(id);
  };
  const cerrarDetalle = () => {
    controlDetalle.cerrar();
    setDetalle(null);
    setCargandoDetalle(false);
    setEtiqueta(false);
    setPlanAbierto(false);
    setTerminando(null);
    onCerrar?.();
  };
  useEffect(() => {
    if (sesion && muestraId) void abrir(muestraId);
  }, [sesion, muestraId]);
  useEffect(() => {
    if (detalleId && vista === "completa")
      document
        .getElementById("detalle-muestra-id")
        ?.scrollIntoView({ block: "nearest" });
  }, [detalleId, vista]);
  const descargarFicha = async () => {
    try {
      const r = await apiFetch(
        `${API_URL}/api/investigacion/muestras/${detalleId}/ficha`,
      );
      if (!r.ok) throw new Error("No se pudo descargar la ficha");
      const url = URL.createObjectURL(await r.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = detalle.ficha_nombre;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    }
  };
  const cargarReporte = async () => {
    await ejecutar(async () => {
      const q = new URLSearchParams();
      if (desde) q.set("desde", new Date(desde).toISOString());
      if (hasta) q.set("hasta", new Date(hasta).toISOString());
      let pag = 1,
        all: any[] = [];
      let n = 0;
      do {
        q.set("pagina", String(pag++));
        const d = await pedir(
          `/api/investigacion/reporte?${q}`,
          undefined,
          "GET",
        );
        all.push(...d.data);
        n = d.total;
      } while (all.length < n);
      setReporte(all);
    }, "Reporte actualizado");
  };
  const csv = () => {
    const campos = [
      "id",
      "muestra_id",
      "ciclo",
      "orden",
      "nombre",
      "estandar_version",
      "estandar_segundos",
      "disponible_desde",
      "inicio",
      "fin",
      "duracionSegundos",
      "esperaSegundos",
      "desviacionSegundos",
      "desviacionPorcentaje",
      "inicio_por",
      "fin_por",
    ];
    const quote = (v: any) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replace(/"/g, '""') +
      '"';
    const texto = [
      campos.join(","),
      ...(reporte || []).map((p) => campos.map((k) => quote(p[k])).join(",")),
    ].join("\r\n");
    const url = URL.createObjectURL(
        new Blob(["\uFEFF" + texto], { type: "text/csv;charset=utf-8" }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = "procesos_ID.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const guardarCatalogo = async (e: React.FormEvent) => {
    e.preventDefault();
    await ejecutar(async () => {
      await pedir(
        `/api/investigacion/catalogos/${tipoCat}`,
        {
          ...(catId ? { id: Number(catId) } : {}),
          nombre,
          activo,
          ...(tipoCat === "proceso"
            ? {
                tipo: clase,
                estandar_segundos: estandar
                  ? Math.round(Number(estandar) * 60)
                  : null,
              }
            : {}),
        },
        "PUT",
      );
      setCatId("");
      setNombre("");
      setEstandar("");
    }, "Catálogo actualizado. Los procesos ya planificados conservan su estándar.");
  };
  const ciclo = detalle?.procesos_id?.at(-1)?.ciclo ?? 1,
    ejecuciones = (detalle?.procesos_id || []).filter(
      (p: any) => p.ciclo === ciclo,
    ),
    finalizada = ["APROBADO", "RECHAZADO"].includes(detalle?.estado_Muestra);
  const visibles =
    area === "id"
      ? lista
      : lista.filter(
          (m) =>
            (estado === "TODOS" || m.estado_Muestra === estado) &&
            [
              m.no_Muestra,
              m.solicitud_id_lab?.folio,
              m.productos_materiales?.nombre_Producto,
              m.personas_muestras_cliente_idTopersonas?.nombre,
            ].some((v) =>
              String(v || "")
                .toLocaleLowerCase("es-MX")
                .includes(filtro.toLocaleLowerCase("es-MX")),
            ),
        );
  if (!sesion) return <p className="p-6">Verificando sesión…</p>;
  const principal = vista === "completa" && area === "id";
  const Contenedor = principal ? "main" : "div";
  return (
    <Contenedor className={principal ? styles.app : styles.embedded}>
      <style>{`@media print { body * { visibility:hidden !important; } .etiqueta-id,.etiqueta-id * { visibility:visible !important; } .etiqueta-id { position:absolute !important;left:0;top:0;width:100%;border:1px solid #000;padding:12mm; } .no-print { display:none !important; } }`}</style>
      {vista === "completa" && (
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1
              className={
                principal
                  ? "text-2xl md:text-3xl font-bold text-teal-900"
                  : "text-xl font-bold text-teal-900"
              }
            >
              {principal
                ? "Laboratorio · Investigación y Desarrollo"
                : "Mis muestras de I+D"}
            </h1>
            <p className="text-sm text-slate-600">
              {principal
                ? "Solicitudes, prioridad, recepción y tiempos de trabajo."
                : "Solicitudes y reportes de tus clientes."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={primarioID} onClick={() => setCrear(true)}>
              + {principal ? "Proyecto interno" : "Nuevo servicio técnico"}
            </button>
            <button
              className={botonID}
              onClick={() => {
                setError("");
                void refrescar();
              }}
            >
              Actualizar
            </button>
            {principal && (
              <>
                <button
                  className={botonID}
                  onClick={() => setVerCatalogos(true)}
                >
                  Catálogo
                </button>
                <button
                  className={panel === "recursos" ? primarioID : botonID}
                  aria-pressed={panel === "recursos"}
                  onClick={() =>
                    setPanel((p) => (p === "recursos" ? null : "recursos"))
                  }
                >
                  Equipos y paquetes
                </button>
                <button
                  className={panel === "reportes" ? primarioID : botonID}
                  aria-pressed={panel === "reportes"}
                  onClick={() =>
                    setPanel((p) => (p === "reportes" ? null : "reportes"))
                  }
                >
                  Reportes
                </button>
                <button
                  className={botonID}
                  onClick={async () => {
                    try {
                      await pedir("/api/auth/salir");
                    } finally {
                      localStorage.removeItem("sesion");
                      window.dispatchEvent(new Event("sesion-cambiada"));
                      router.push("/");
                    }
                  }}
                >
                  Salir
                </button>
              </>
            )}
          </div>
        </header>
      )}
      {error && (
        <p role="alert" className="rounded bg-red-50 text-red-800 p-3">
          {error}
        </p>
      )}
      {errorLista && (
        <p role="alert" className="rounded bg-red-50 text-red-800 p-3">
          {errorLista}
        </p>
      )}
      {mensaje && (
        <p role="status" className="rounded bg-emerald-50 text-emerald-800 p-3">
          {mensaje}
        </p>
      )}
      {crear && (
        <SolicitudID
          area={area}
          oportunidad={oportunidad}
          viabilidades={catalogos.viabilidades}
          cerrar={() => {
            setCrear(false);
            onCerrar?.();
          }}
          registrada={(id) => {
            setCrear(false);
            void cargar();
            if (onRegistrada) onRegistrada(id);
            else void abrir(id);
          }}
        />
      )}
      {principal && panel === "recursos" && (
        <section className={tarjetaID}>
          <RecursosID procesos={catalogos.procesos} />
        </section>
      )}
      {principal && panel === "reportes" && (
        <section className={tarjetaID + " space-y-4"}>
          <IndicadoresID abrir={abrir} />
        </section>
      )}
      {principal && panel === "reportes" && (
        <section className={tarjetaID + " space-y-3"}>
          <h2 className="font-bold">Histórico anterior · tiempos y esperas</h2>
          <p className="text-sm">
            Etapas iniciadas en el rango. Las etapas abiertas y las que no
            tienen estándar no se usan como cero. Las esperas son tiempo
            calendario.
          </p>
          <div className="flex flex-wrap gap-3">
            <label>
              Inicio desde
              <input
                type="datetime-local"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
                className="border p-2 block"
              />
            </label>
            <label>
              Inicio antes de
              <input
                type="datetime-local"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
                className="border p-2 block"
              />
            </label>
            <button
              disabled={ocupado}
              onClick={() => void cargarReporte()}
              className="border p-2"
            >
              Consultar
            </button>
            {reporte && (
              <button onClick={csv} className="border p-2">
                Exportar CSV
              </button>
            )}
          </div>
          {reporte && <ResumenProcesos filas={reporte} />}
        </section>
      )}
      {verCatalogos && area === "id" && (
        <FloatingModal
          title="Catálogos configurables"
          description="Administra procesos, ensayos, viabilidades y sus estándares."
          onClose={() => setVerCatalogos(false)}
          closeDisabled={ocupado}
          size="xl"
        >
          <div className="space-y-3">
            <form
              onSubmit={guardarCatalogo}
              className="flex flex-wrap gap-3 items-end"
            >
              <label>
                Catálogo
                <select
                  className="block border p-2"
                  value={tipoCat}
                  onChange={(e) => {
                    setTipoCat(e.target.value);
                    setCatId("");
                    setNombre("");
                    setEstandar("");
                    setActivo(true);
                  }}
                >
                  <option value="proceso">Procesos / ensayos</option>
                  <option value="viabilidad">Viabilidades</option>
                </select>
              </label>
              <label>
                Nombre
                <input
                  required
                  maxLength={100}
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  className="block border p-2"
                />
              </label>
              {tipoCat === "proceso" && (
                <label>
                  Tipo
                  <select
                    className="block border p-2"
                    value={clase}
                    onChange={(e) => setClase(e.target.value)}
                  >
                    <option value="ANALISIS">Análisis</option>
                    <option value="PROCESAMIENTO">Procesamiento</option>
                  </select>
                </label>
              )}
              {tipoCat === "proceso" && (
                <label>
                  Estándar (minutos)
                  <input
                    type="number"
                    min="0.0167"
                    step="any"
                    value={estandar}
                    onChange={(e) => setEstandar(e.target.value)}
                    className="block border p-2"
                    placeholder="Vacío = sin estándar"
                  />
                </label>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={activo}
                  onChange={(e) => setActivo(e.target.checked)}
                />{" "}
                Activo
              </label>
              <button disabled={ocupado} className="border p-2 rounded">
                {catId ? "Actualizar" : "Agregar"}
              </button>
            </form>
            <div className="flex flex-wrap gap-2">
              {(tipoCat === "proceso"
                ? catalogos.procesos
                : catalogos.viabilidades
              ).map((p: any) => (
                <button
                  key={p.id}
                  className="border rounded p-2 text-sm"
                  onClick={() => {
                    setClase(p.tipo || "ANALISIS");
                    setCatId(String(p.id));
                    setNombre(p.nombre);
                    setActivo(p.activo);
                    setEstandar(
                      p.estandar_segundos == null
                        ? ""
                        : String(p.estandar_segundos / 60),
                    );
                  }}
                >
                  {p.nombre}
                  {tipoCat === "proceso"
                    ? ` · ${minutos(p.estandar_segundos)} min · v${p.version}`
                    : ""}
                  {!p.activo ? " · Inactivo" : ""}
                </button>
              ))}
            </div>
          </div>
        </FloatingModal>
      )}
      {vista === "completa" && (
        <section className={tarjetaID + " space-y-3"}>
          <div className="flex flex-wrap items-center gap-2">
            {principal && (
              <div className="flex gap-2" aria-label="Vista de muestras">
                <button
                  className={!historial ? primarioID : botonID}
                  aria-pressed={!historial}
                  onClick={() => {
                    setHistorial(false);
                    setPagina(1);
                  }}
                >
                  Activas
                </button>
                <button
                  className={historial ? primarioID : botonID}
                  aria-pressed={historial}
                  onClick={() => {
                    setHistorial(true);
                    setPagina(1);
                  }}
                >
                  Historial
                </button>
              </div>
            )}
            <input
              className="border border-slate-300 rounded-md px-3 py-2 text-sm flex-1 basis-full sm:basis-auto min-w-36"
              aria-label={
                principal ? "Buscar muestras" : "Buscar en la página actual"
              }
              placeholder="Buscar folio, cliente, producto o solicitud"
              value={filtro}
              maxLength={100}
              onChange={(e) => {
                setFiltro(e.target.value);
                if (principal) setPagina(1);
              }}
            />
            {principal && (
              <select
                aria-label="Prioridad"
                className="border border-slate-300 rounded-md p-2 text-sm"
                value={prioridad}
                onChange={(e) => {
                  setPrioridad(e.target.value);
                  setPagina(1);
                }}
              >
                <option value="">Todas las prioridades</option>
                <option value="AA">AA · Máxima</option>
                <option>A</option>
                <option>B</option>
                <option>C</option>
              </select>
            )}
            <select
              aria-label="Estado"
              className="border border-slate-300 rounded-md p-2 text-sm"
              value={estado}
              onChange={(e) => {
                setEstado(e.target.value);
                if (principal) setPagina(1);
              }}
            >
              <option value="TODOS">Todos los estados</option>
              <option value="PENDIENTE">Pendientes</option>
              <option value="EN_ANALISIS">En análisis</option>
              <option value="APROBADO">Dictamen aprobado</option>
              <option value="RECHAZADO">Dictamen rechazado</option>
            </select>
          </div>
          <ColaMuestrasID
            muestras={visibles}
            abrir={abrir}
            seleccionado={detalleId}
            cargando={cargando}
            error={!!errorLista}
            comercial={area === "ventas"}
          />
          <div className="flex flex-wrap justify-between items-center gap-2 text-sm text-slate-600">
            <span>
              {cargando ? (
                "Consultando…"
              ) : errorLista ? (
                "Consulta pendiente de actualizar"
              ) : principal ? (
                <>
                  {total} muestras ·{" "}
                  {historial
                    ? "Más recientes primero"
                    : "Orden de prioridad del laboratorio"}
                </>
              ) : (
                <>
                  {visibles.length} resultados en esta página · {total} muestras
                </>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                className={botonID}
                disabled={pagina === 1 || cargando}
                onClick={() => setPagina((p) => p - 1)}
              >
                Anterior
              </button>
              <span className="tabular-nums">Página {pagina}</span>
              <button
                className={botonID}
                disabled={pagina * 50 >= total || cargando}
                onClick={() => setPagina((p) => p + 1)}
              >
                Siguiente
              </button>
            </div>
          </div>
        </section>
      )}
      {cargandoDetalle && (
        <section
          className={
            tarjetaID + " flex flex-wrap justify-between items-center gap-3"
          }
        >
          <p role="status">Cargando detalle de la muestra…</p>
          <button className={botonID} onClick={cerrarDetalle}>
            Cerrar
          </button>
        </section>
      )}
      {detalle && (
        <section id="detalle-muestra-id" className={tarjetaID + " space-y-4"}>
          <header className="flex flex-wrap justify-between gap-3">
            <div>
              <h2 className="font-bold text-xl text-teal-900">
                {detalle.no_Muestra}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <EstadoMuestraID muestra={detalle} />
                <PrioridadMuestraID muestra={detalle} />
                <span className="text-sm text-slate-500">
                  {detalle.solicitud_id_lab?.folio || "Registro anterior"}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setEtiqueta(!etiqueta)}
                className="border p-2"
              >
                Etiqueta
              </button>
              {detalle.ficha_nombre && (
                <button
                  onClick={() => void descargarFicha()}
                  className="border p-2"
                >
                  Ficha técnica
                </button>
              )}
              <button onClick={cerrarDetalle} className={botonID}>
                Cerrar detalle
              </button>
            </div>
          </header>
          <p>
            {detalle.productos_materiales.nombre_Producto} ·{" "}
            {detalle.personas_muestras_cliente_idTopersonas?.nombre ||
              "Proyecto interno"}{" "}
            {detalle.cantidad_proyecto &&
              " · " + detalle.cantidad_proyecto + " " + detalle.unidad_proyecto}
          </p>
          <p>
            Recolección: {fecha(detalle.fecha_recoleccion)} · Ingreso:{" "}
            {fecha(detalle.fecha_ingreso_laboratorio)} · Viabilidad:{" "}
            {detalle.viabilidad_nombre || "Por evaluar"}
          </p>
          {detalle.solicitud_id && (
            <TrabajoID
              key={detalle.id_Muestra}
              area={area}
              m={detalle}
              procesos={catalogos.procesos}
              actualizar={() => abrir(detalle.id_Muestra)}
              abrir={abrir}
            />
          )}
          {area === "id" &&
            (detalle.cliente_id || detalle.solicitud_id) &&
            !detalle.solicitud_id_lab?.liberada_en && (
              <IrfmPanel
                key={detalle.id_Muestra}
                area="id"
                origen={{
                  id: detalle.id_Muestra,
                  folio: detalle.no_Muestra,
                  cliente:
                    detalle.personas_muestras_cliente_idTopersonas?.nombre ||
                    "UST interno",
                  producto:
                    detalle.productos_materiales?.nombre_Producto ||
                    "Sin producto",
                }}
              />
            )}
          {area === "id" && detalle.oportunidad_id && (
            <CrmReportes
              key={`${detalle.oportunidad_id}-${detalle.estado_Muestra}-${detalle.solicitud_id_lab?.dictamen}`}
              oportunidadId={detalle.oportunidad_id}
              onPublicado={() => abrir(detalle.id_Muestra)}
            />
          )}
          {area === "id" &&
            detalle.crm_oportunidades?.etapa === "GANADA" &&
            finalizada && (
              <p className={styles.scope}>
                Esta muestra respalda una venta confirmada. Para otra compra,
                registra una nueva oportunidad y su muestra.
              </p>
            )}
          {area === "id" && (
            <>
              {!detalle.solicitud_id && !detalle.fecha_ingreso_laboratorio && (
                <p className={styles.scope}>
                  Al recibir, confirma que coincidan la cuenta, el producto, el
                  vendedor, la viabilidad, el volumen, la fecha de recolección y
                  la ficha técnica.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {!detalle.fecha_ingreso_laboratorio && (
                  <button
                    disabled={ocupado}
                    onClick={() =>
                      void ejecutar(() =>
                        pedir(
                          `/api/investigacion/muestras/${detalleId}/recibir`,
                        ),
                      )
                    }
                    className="bg-blue-700 text-white p-2 rounded"
                  >
                    Validar datos y recibir en laboratorio
                  </button>
                )}
              </div>
              {detalle.oportunidad_id && detalle.id_flujo_estructurado && (
                <AnalisisIDComercial
                  key={detalle.id_Muestra}
                  muestra={detalle}
                  onActualizado={() => cargarDetalle(detalleId)}
                />
              )}
              {!detalle.solicitud_id &&
                !detalle.id_flujo_estructurado &&
                (!ejecuciones.some((p: any) => p.inicio) || finalizada) &&
                !(
                  finalizada && detalle.crm_oportunidades?.etapa === "GANADA"
                ) && (
                  <div className="border rounded p-3 space-y-2">
                    <h3 className="font-bold">
                      {finalizada
                        ? "Plan de nuevo ciclo"
                        : "Plan de procesos en orden de ejecución"}
                    </h3>
                    <p className="text-sm">
                      {plan.length
                        ? `${plan.length} proceso(s) listos para programar.`
                        : "Define la secuencia del laboratorio."}
                    </p>
                    <button
                      type="button"
                      onClick={() => setPlanAbierto(true)}
                      className="border p-2 rounded"
                    >
                      Configurar plan
                    </button>
                  </div>
                )}
            </>
          )}
          {!detalle.solicitud_id && !detalle.id_flujo_estructurado && (
            <>
              <h3 className="font-bold">
                Procesos · ciclo actual {ciclo} (historial completo abajo)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      {[
                        "Ciclo / proceso",
                        "Disponible",
                        "Inicio",
                        "Fin",
                        "Real (min)",
                        "Espera (min)",
                        "Estándar (min)",
                        "Desviación",
                        "Acciones",
                      ].map((h) => (
                        <th key={h} className="p-2 text-left">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {detalle.procesos_id.map((p: any) => (
                      <tr key={p.id} className="border-t">
                        <td className="p-2">
                          {p.ciclo}.{p.orden} {p.nombre}
                          <p className="text-xs">{p.resultado}</p>
                        </td>
                        <td>{fecha(p.disponible_desde)}</td>
                        <td>{fecha(p.inicio)}</td>
                        <td>{fecha(p.fin)}</td>
                        <td>{minutos(p.duracionSegundos)}</td>
                        <td>{minutos(p.esperaSegundos)}</td>
                        <td>
                          {minutos(p.estandar_segundos)} · v{p.estandar_version}
                        </td>
                        <td
                          className={
                            p.desviacionSegundos > 0 ? "text-red-700" : ""
                          }
                        >
                          {p.desviacionPorcentaje == null
                            ? "Sin comparación"
                            : `${p.desviacionPorcentaje.toFixed(1)}%`}
                        </td>
                        <td>
                          {area === "id" &&
                            p.ciclo === ciclo &&
                            !finalizada &&
                            (!p.inicio ? (
                              <button
                                disabled={
                                  ocupado ||
                                  !detalle.fecha_ingreso_laboratorio ||
                                  ejecuciones.some(
                                    (x: any) => x.orden < p.orden && !x.fin,
                                  )
                                }
                                onClick={() =>
                                  void ejecutar(() =>
                                    pedir(
                                      `/api/investigacion/muestras/${detalleId}/procesos/${p.id}/iniciar`,
                                    ),
                                  )
                                }
                                className="border p-2 rounded disabled:opacity-40"
                              >
                                Iniciar
                              </button>
                            ) : !p.fin ? (
                              <button
                                disabled={ocupado}
                                onClick={() => {
                                  setTerminando(p.id);
                                  setResultado("");
                                }}
                                className="border p-2 rounded"
                              >
                                Terminar
                              </button>
                            ) : null)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {!detalle.solicitud_id &&
            !detalle.id_flujo_estructurado &&
            terminando && (
              <FloatingModal
                title="Terminar proceso de laboratorio"
                description="Registra el resultado y cierra el tiempo de esta etapa."
                onClose={() => setTerminando(null)}
                closeDisabled={ocupado}
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void ejecutar(async () => {
                      await pedir(
                        `/api/investigacion/muestras/${detalleId}/procesos/${terminando}/terminar`,
                        { resultado },
                      );
                      setTerminando(null);
                    });
                  }}
                  className="space-y-3"
                >
                  <label className="block">
                    Resultado / observaciones del proceso
                    <textarea
                      required
                      maxLength={8000}
                      value={resultado}
                      onChange={(e) => setResultado(e.target.value)}
                      className="border p-2 block w-full"
                    />
                  </label>
                  <button disabled={ocupado} className="border rounded p-2">
                    Guardar resultado y hora final
                  </button>
                </form>
              </FloatingModal>
            )}
          {area === "id" &&
            !detalle.solicitud_id &&
            !finalizada &&
            (detalle.id_flujo_estructurado
              ? !!detalle.id_analisis_preliminar &&
                !!detalle.id_procesamiento &&
                !!detalle.id_analisis_final
              : ejecuciones.length > 0 &&
                ejecuciones.every((p: any) => p.fin)) && (
              <FloatingModal
                title="Finalizar ciclo de análisis"
                description="Registra el dictamen del ciclo actual."
                onClose={cerrarDetalle}
                closeDisabled={ocupado}
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void ejecutar(async () => {
                      await pedir(
                        `/api/investigacion/muestras/${detalleId}/finalizar`,
                        {
                          dictamen: f.get("dictamen"),
                          observaciones: f.get("observaciones"),
                        },
                      );
                      cerrarDetalle();
                    });
                  }}
                  className="grid gap-3"
                >
                  <label>
                    Dictamen
                    <select name="dictamen" className="border p-2 block w-full">
                      <option>APROBADO</option>
                      <option>RECHAZADO</option>
                    </select>
                  </label>
                  <label>
                    Observaciones
                    <input
                      name="observaciones"
                      placeholder="Observaciones del dictamen"
                      className="border p-2 block w-full"
                    />
                  </label>
                  <button
                    disabled={ocupado}
                    className="bg-emerald-700 text-white rounded p-2"
                  >
                    Finalizar ciclo
                  </button>
                </form>
              </FloatingModal>
            )}
          {!detalle.solicitud_id &&
            !detalle.id_flujo_estructurado &&
            planAbierto &&
            detalle && (
              <FloatingModal
                title={finalizada ? "Plan de nuevo ciclo" : "Plan de procesos"}
                description="Define los procesos en el orden en que se realizarán."
                onClose={() => setPlanAbierto(false)}
                closeDisabled={ocupado}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={proceso}
                      onChange={(e) => setProceso(e.target.value)}
                      className="border p-2"
                    >
                      <option value="">Seleccionar proceso</option>
                      {catalogos.procesos
                        .filter((p: any) => p.activo)
                        .map((p: any) => (
                          <option key={p.id} value={p.id}>
                            {p.nombre} · {minutos(p.estandar_segundos)} min
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        if (proceso) setPlan((p) => [...p, Number(proceso)]);
                      }}
                      className="border p-2"
                    >
                      Agregar al final
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlan([])}
                      className="border p-2"
                    >
                      Limpiar selección
                    </button>
                  </div>
                  <ol className="list-decimal pl-5">
                    {plan.map((pid, i) => (
                      <li key={i}>
                        {
                          catalogos.procesos.find((p: any) => p.id === pid)
                            ?.nombre
                        }{" "}
                        <button
                          type="button"
                          onClick={() =>
                            setPlan((p) => p.filter((_, j) => i !== j))
                          }
                          className="text-red-700"
                        >
                          Quitar
                        </button>
                      </li>
                    ))}
                  </ol>
                  <button
                    disabled={ocupado || !plan.length}
                    onClick={() =>
                      void ejecutar(async () => {
                        await pedir(
                          `/api/investigacion/muestras/${detalleId}/plan`,
                          { procesos: plan, nuevoCiclo: finalizada },
                        );
                        setPlanAbierto(false);
                      })
                    }
                    className="border p-2 rounded"
                  >
                    {finalizada
                      ? "Abrir nuevo ciclo con este plan"
                      : "Guardar plan y estándares"}
                  </button>
                </div>
              </FloatingModal>
            )}
          <details>
            <summary>Bitácora de eventos</summary>
            {detalle.eventos.map((e: any) => (
              <p key={e.id} className="border-t py-2 text-xs break-words">
                {fecha(e.fecha)} · Ciclo {e.ciclo} · {e.accion} · {e.detalle}
              </p>
            ))}
          </details>
        </section>
      )}
      {etiqueta && detalle && (
        <section className="etiqueta-id bg-white border-2 rounded p-5 space-y-2">
          <h2 className="font-bold text-xl">US Technologies · Muestra I+D</h2>
          <p className="break-all">Folio: {detalle.no_Muestra}</p>
          <p>
            <b>Producto:</b> {detalle.productos_materiales.nombre_Producto}
          </p>
          <p>
            <b>Cliente:</b>{" "}
            {detalle.personas_muestras_cliente_idTopersonas?.nombre}
          </p>
          <p>
            <b>Caracterización:</b> {detalle.caracterizacion}
          </p>
          <p>
            <b>Cantidad por proyecto:</b> {detalle.cantidad_proyecto}{" "}
            {detalle.unidad_proyecto}
          </p>
          <p>
            <b>Viabilidad:</b> {detalle.viabilidad_nombre}
          </p>
          <p>
            <b>Recolección:</b> {fecha(detalle.fecha_recoleccion)}
          </p>
          <p>
            <b>Ingreso a laboratorio:</b>{" "}
            {fecha(detalle.fecha_ingreso_laboratorio)}
          </p>
          <p>
            <b>Ficha técnica:</b> {detalle.ficha_nombre}
          </p>
          <p>Consulta y descarga con el folio en el módulo I+D.</p>
          <button
            onClick={() => window.print()}
            className="no-print border rounded p-2"
          >
            Imprimir etiqueta
          </button>
        </section>
      )}
    </Contenedor>
  );
}
function ResumenProcesos({ filas }: { filas: any[] }) {
  const grupos: Record<string, any[]> = {};
  filas.forEach((p) => {
    (grupos[`${p.proceso_id} · ${p.nombre} · v${p.estandar_version}`] ??=
      []).push(p);
  });
  return (
    <div className="overflow-auto">
      <p>
        {filas.length} ejecuciones ·{" "}
        {filas.filter((p) => p.inicio && !p.fin).length} en curso
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr>
            {[
              "Proceso / estándar",
              "Terminados",
              "Promedio real (min)",
              "Espera media (min)",
              "Sobre estándar",
            ].map((t) => (
              <th key={t} className="p-2 text-left">
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Object.entries(grupos).map(([g, items]) => {
            const fin = items.filter((p) => p.duracionSegundos != null),
              wait = items.filter((p) => p.esperaSegundos != null),
              comp = fin.filter((p) => p.estandar_segundos != null);
            return (
              <tr key={g} className="border-t">
                <td>{g}</td>
                <td>{fin.length}</td>
                <td>
                  {fin.length
                    ? minutos(
                        fin.reduce((s, p) => s + p.duracionSegundos, 0) /
                          fin.length,
                      )
                    : "—"}
                </td>
                <td>
                  {wait.length
                    ? minutos(
                        wait.reduce((s, p) => s + p.esperaSegundos, 0) /
                          wait.length,
                      )
                    : "—"}
                </td>
                <td>
                  {comp.length
                    ? `${comp.filter((p) => p.desviacionSegundos > 0).length} / ${comp.length}`
                    : "Sin estándar"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
