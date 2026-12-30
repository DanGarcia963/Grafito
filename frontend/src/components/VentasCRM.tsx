"use client";
import EspecificacionesMaterial from "./EspecificacionesMaterial";
import PlanProduccion from "./PlanProduccion";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import FloatingModal from "@/components/FloatingModal";
import { Plus, RefreshCw, LogOut } from "lucide-react";
import { API_URL, apiFetch, pedir, sesionActual } from "@/utils/api";
import { useSocket } from "@/context/SocketContext";
import IrfmPanel from "./IrfmPanel";
import MuestrasID from "./MuestrasID";
import { descargarCrm } from "./CrmReportes";
import VentasCRMAdmin from "./VentasCRMAdmin";
import s from "./VentasCRM.module.css";
const base = "/api/ventas/crm",
  etapas = [
    "REGISTRADA",
    "RECOLECCION_AGENDADA",
    "MUESTRA_RECOLECTADA",
    "EN_ANALISIS_ID",
    "COTIZACION",
    "SEGUIMIENTO_COTIZACION",
    "GANADA",
    "PERDIDA",
    "CANCELADA",
  ];
const nombre = (x: string) => x.replaceAll("_", " "),
  fecha = (x: string | null) => (x ? new Date(x).toLocaleString("es-MX") : "—");
const etiquetaOrigenCuenta = (perfil: any) => {
  if (perfil?.origen_prospecto_tipo === "MARKETING_DIGITAL") return "Marketing Digital";
  if (perfil?.origen_prospecto_tipo === "EXPOSICION")
    return `Exposición${perfil.origen_prospecto_detalle ? ` · ${perfil.origen_prospecto_detalle}` : ""}`;
  if (perfil?.origen_prospecto_tipo === "REFERENCIA")
    return `Referencia${perfil.origen_prospecto_detalle ? ` · ${perfil.origen_prospecto_detalle}` : ""}`;
  return perfil?.origen_prospecto ?? "Sin clasificar";
};
const opcionesPrioridad = [
  { value: "BAJA", label: "Baja" },
  { value: "MEDIA", label: "Media" },
  { value: "ALTA", label: "Alta" },
  { value: "URGENTE", label: "Urgente" },
];
const clasePrioridad: Record<string, string> = {
  BAJA: s.prioritybaja,
  MEDIA: s.prioritymedia,
  ALTA: s.priorityalta,
  URGENTE: s.priorityurgente,
};
const documentoTipos = [
  ["CONSTANCIA_FISCAL", "Constancia de situación fiscal (CSF/CFS)"],
  ["OPINION_CUMPLIMIENTO", "Opinión de cumplimiento (OP)"],
  ["COMPROBANTE_DOMICILIO", "Comprobante de domicilio"],
  ["CARATULA_BANCARIA", "Carátula bancaria"],
  ["OTRO", "Otro documento"],
];
const ahoraLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
async function descargarDocumentoCuenta(id: number, nombreArchivo: string) {
  const r = await apiFetch(`${API_URL}/api/ventas/crm/documentos-cuenta/${id}`);
  if (!r.ok) throw new Error("No se pudo descargar el documento de la cuenta.");
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function descargarFichaMuestra(id: number, nombreArchivo: string) {
  const r = await apiFetch(`${API_URL}/api/investigacion/muestras/${id}/ficha`);
  if (!r.ok) throw new Error("No se pudo descargar la ficha técnica de la muestra.");
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const dinero = (x: string, m: string) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: m }).format(
    Number(x),
  );
const mostrarMediciones = (data: any) => Array.isArray(data?.metricas)
  ? data.metricas.map((m: any) => `${m.nombre}: ${m.valor}${m.unidad ? ` ${m.unidad}` : ""}`).join(" · ")
  : "Sin mediciones registradas";
const cantidad = (x: string | number | null | undefined, unidad?: string) =>
  x === null || x === undefined
    ? "Sin dato"
    : `${Number(x).toLocaleString("es-MX", { maximumFractionDigits: 4 })}${unidad ? ` ${unidad}` : ""}`;
type Field = {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: { value: string | number; label: string }[];
  value?: string | number;
  accept?: string;
};
type ChecklistContenedorVista = {
  no_consecutivo: number;
  numero_contenedor: string;
  tapa_valvula: boolean;
  rejilla_danada: boolean;
  base_danada: boolean;
  derrame: boolean;
  observaciones: string | null;
};
type RecepcionVista = {
  id: number;
  folio: string;
  fecha_llegada: string;
  fecha_revision: string | null;
  estado_recepcion: string;
  estado_checklist: string;
  reviso_nombre: string | null;
  incidencias: number;
  contenedores: ChecklistContenedorVista[];
};
type MuestraLoteVista = {
  id_Muestra: number;
  no_Muestra: string | null;
  categoria_Muestra: string;
  estado_Muestra: string;
  fecha_Toma: string;
  fecha_ingreso_laboratorio: string | null;
};
type LoteProduccionVista = {
  id_Lote_Produccion: number;
  no_Lote: string | null;
  estado: string;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  estado_Calida: string;
  observaciones_Calidad: string | null;
  tanque_id: number | null;
  cantidad_Cargada: string | null;
  muestras: MuestraLoteVista[];
  cumplimiento_entrega: {
    cantidad_despachada: number;
    cantidad_entregada: number;
  };
};
type OrdenProduccionVista = {
  id_Orden_Produc: number;
  no_Orden_Produc: string;
  producto_id: number;
  tipo_Operacion: string;
  linea_Produccion: string | null;
  cantidad_Planificada: string;
  cantidad_producto_terminado?: string | number;
  unidad: string;
  estado_Plan: string;
  fecha_Inicio_Plan: string | null;
  fecha_Termino_Plan: string | null;
  fecha_Inicio_Produccion: string | null;
  fecha_Termino_Real: string | null;
  lotes_produccion: LoteProduccionVista[];
};
type DetalleEntregaVista = {
  id: number;
  cantidad: string;
  cantidad_recibida: string | null;
  observaciones: string | null;
  lote: { id: number; folio: string; lote_produccion_id: number | null };
};
type EntregaVista = {
  id_Entrega: number;
  folio: string;
  estado_entrega: string;
  destino: string;
  fecha_programada: string | null;
  fecha_Salida_Transporte: string | null;
  fecha_Entrega_Cliente: string | null;
  recibido_por: string | null;
  transportista_id: number | null;
  transportista: { nombre: string } | null;
  observaciones: string | null;
  detalles: DetalleEntregaVista[];
};
type CumplimientoVista = {
  estado: string;
  etiqueta: string;
  pasos: { key: string; label: string; estado: string; detalle: string }[];
  cantidad_solicitada: number;
  cantidad_producto_terminado_asignada: number;
  cantidad_producto_terminado_pendiente: number;
  porcentaje_producto_terminado_asignado: number;
  cantidad_despachada: number;
  cantidad_entregada: number;
  porcentaje_entregado: number;
  ordenes: { total: number; activas: number };
  lotes: {
    total: number;
    liberados: number;
    en_calidad: number;
    rechazados: number;
    en_produccion: number;
  };
  recepciones: RecepcionVista[];
};
type OrdenVentaVista = {
  id: number;
  persona_id: number;
  oportunidad_id: number | null;
  estado: string;
  tipo_venta: string;
  tipo_compra: string | null;
  fecha_confirmacion: string | null;
  creado_en: string;
  orden_cliente: string | null;
  importe_total: string;
  moneda: string;
  unidad: string;
  producto: {
    nombre_Producto: string;
    configuracion_operativa?: {
      campos?: { clave: string; etiqueta: string; opciones: string[]; requerido?: boolean }[];
      peso_min_kg?: number;
      peso_max_kg?: number;
    } | null;
  };
  cliente: { nombre: string };
  ordenes_produccion: OrdenProduccionVista[];
  entregas: EntregaVista[];
  cumplimiento?: CumplimientoVista;
};
function Form({
  title,
  fields,
  children,
  onSave,
  busy,
  onClose,
  submitLabel,
  hideSubmit,
}: {
  title: string;
  fields: Field[];
  children?: React.ReactNode;
  onSave: (d: FormData) => Promise<unknown>;
  busy: boolean;
  onClose: () => void;
  submitLabel?: string;
  hideSubmit?: boolean;
}) {
  return (
    <FloatingModal title={title} onClose={onClose} closeDisabled={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          for (const field of fields) {
            const value = data.get(field.name);
            if (
              field.type === "datetime-local" &&
              typeof value === "string" &&
              value
            )
              data.set(field.name, new Date(value).toISOString());
          }
          void onSave(data);
        }}
      >
        <fieldset disabled={busy} className={s.formFields}>
          {fields.map((f) => (
            <label key={f.name}>
              {f.label}
              {f.options ? (
                <select
                  name={f.name}
                  required={f.required}
                  defaultValue={f.value ?? ""}
                >
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.type === "textarea" ? (
                <textarea
                  name={f.name}
                  required={f.required}
                  defaultValue={f.value}
                />
              ) : (
                <input
                  name={f.name}
                  type={f.type ?? "text"}
                  required={f.required}
                  defaultValue={f.value}
                  step={f.type === "number" ? "any" : undefined}
                  accept={f.type === "file" ? f.accept ?? ".pdf,.doc,.docx" : undefined}
                />
              )}
            </label>
          ))}
          {children}
          {!hideSubmit && <button className={s.primary} type="submit">
            {busy ? "Guardando…" : submitLabel ?? "Guardar"}
          </button>}
        </fieldset>
      </form>
    </FloatingModal>
  );
}

function OrigenProspectoFields({
  initialType,
  initialDetail,
  required,
}: {
  initialType?: string | null;
  initialDetail?: string | null;
  required: boolean;
}) {
  const [tipo, setTipo] = useState(initialType ?? "");
  const necesitaDetalle = tipo === "EXPOSICION" || tipo === "REFERENCIA";
  return (
    <>
      <label>
        Origen del prospecto
        <select
          name="origen_prospecto_tipo"
          value={tipo}
          required={required}
          onChange={(event) => setTipo(event.target.value)}
        >
          <option value="">Selecciona el origen</option>
          <option value="MARKETING_DIGITAL">Marketing Digital</option>
          <option value="EXPOSICION">Exposición</option>
          <option value="REFERENCIA">Referencia</option>
        </select>
      </label>
      {necesitaDetalle && (
        <label>
          {tipo === "EXPOSICION" ? "¿Cuál exposición?" : "¿Quién lo refirió?"}
          <input
            name="origen_prospecto_detalle"
            type="text"
            required
            maxLength={180}
            defaultValue={initialDetail ?? ""}
            placeholder={tipo === "EXPOSICION" ? "Nombre de la exposición" : "Nombre de la persona o empresa"}
          />
        </label>
      )}
    </>
  );
}
export default function VentasCRM() {
  const router = useRouter(),
    socket = useSocket();
  const [user, setUser] = useState<any>(null),
    [vista, setVista] = useState("oportunidades"),
    [error, setError] = useState(""),
    [mensaje, setMensaje] = useState(""),
    [busy, setBusy] = useState(false);
  const [lista, setLista] = useState<any[]>([]),
    [total, setTotal] = useState(0),
    [pagina, setPagina] = useState(1),
    [cuentas, setCuentas] = useState<any[]>([]),
    [ordenes, setOrdenes] = useState<any[]>([]),
    [metricas, setMetricas] = useState<any>(null);
  const [q, setQ] = useState(""),
    [etapa, setEtapa] = useState(""),
    [desde, setDesde] = useState(""),
    [hasta, setHasta] = useState("");
  const [detalle, setDetalle] = useState<any>(null),
    [cuenta, setCuenta] = useState<any>(null),
    [form, setForm] = useState(""),
    [registro, setRegistro] = useState(false),
    [muestra, setMuestra] = useState<number>(),
    [cot, setCot] = useState<any>(null),
    [solicitudOrdenId, setSolicitudOrdenId] = useState(""),
    [ov, setOv] = useState<any>(null),
    [plantillasVenta, setPlantillasVenta] = useState<any[]>([]),
    [reutilizarAnalisis, setReutilizarAnalisis] = useState(false),
    [plantillaCotizacionId, setPlantillaCotizacionId] = useState(""),
    [cantidadRecompra, setCantidadRecompra] = useState(""),
    [cotizacionPlantilla, setCotizacionPlantilla] = useState<any>(null),
    [detallesPreparacion, setDetallesPreparacion] = useState<any[]>([]),
    [lineasPreparacion, setLineasPreparacion] = useState<any[]>([
      { key: "linea-inicial", producto_id: "", tipo_prensa: "", contenedores_solicitados: "", peso_estimado_contenedor: "", cantidad_solicitada: "", observaciones: "" },
    ]);
  const [productos, setProductos] = useState<any[]>([]),
    [productoQ, setProductoQ] = useState("");
  useEffect(() => {
    const u = sesionActual();
    if (!['ventas', 'crm_admin'].includes(u?.area ?? '') || !u.token) {
      router.replace("/");
      return;
    }
    setUser(u);
  }, [router]);
  const cargar = useCallback(async () => {
    const qs = new URLSearchParams({
      q,
      etapa,
      desde,
      hasta,
      pagina: String(pagina),
    });
    const [l, c, v, m] = await Promise.all([
      pedir(`${base}/oportunidades?${qs}`, undefined, "GET"),
      pedir(`${base}/cuentas?q=${encodeURIComponent(q)}`, undefined, "GET"),
      pedir(`${base}/ordenes`, undefined, "GET"),
      pedir(`${base}/metricas?desde=${desde}&hasta=${hasta}`, undefined, "GET"),
    ]);
    setLista(l.data);
    setTotal(l.total);
    setCuentas(c.data);
    setOrdenes(v.data);
    setMetricas(m.data);
  }, [q, etapa, desde, hasta, pagina]);
  useEffect(() => {
    if (user?.area === "ventas")
      void cargar().catch((e) => setError(e.message));
  }, [user, cargar]);
  useEffect(() => {
    const f = () => void cargar().catch((e) => setError(e.message));
    const eventos = [
      "CRM_OPORTUNIDAD_ACTUALIZADA",
      "ID_MUESTRA_ACTUALIZADA",
      "IRFM_ACTUALIZADO",
      "MUESTRA_CREADA",
      "MUESTRA_ACTUALIZADA",
      "TANQUE_ACTUALIZADO",
      "ESTATUS_TANQUE_CAMBIADO",
    ];
    if (user?.area === "ventas") eventos.forEach((evento) => socket?.on(evento, f));
    return () => {
      if (user?.area === "ventas") eventos.forEach((evento) => socket?.off(evento, f));
    };
  }, [socket, cargar, user?.area]);
  const abrir = async (id: number) => {
    const r = await pedir(`${base}/oportunidades/${id}`, undefined, "GET");
    setDetalle(r.data);
    setForm("");
    setRegistro(false);
    setMuestra(undefined);
  };
  const verCuenta = async (id: number) => {
    const r = await pedir(`${base}/cuentas/${id}`, undefined, "GET");
    setCuenta(r.data);
  };
  const ejecutar = async (
    fn: () => Promise<unknown>,
    msg = "Guardado correctamente",
  ) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMensaje("");
    try {
      await fn();
      await cargar();
      if (detalle) {
        const r = await pedir(
          `${base}/oportunidades/${detalle.id}`,
          undefined,
          "GET",
        );
        setDetalle((actual: any) =>
          actual?.id === detalle.id ? r.data : actual,
        );
      }
      setMensaje(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de conexión");
    } finally {
      setBusy(false);
    }
  };
  const field = (
    name: string,
    label: string,
    type = "text",
    required = false,
    value?: string | number,
  ): Field => ({ name, label, type, required, value });
  const select = (
    name: string,
    label: string,
    options: { value: string | number; label: string }[],
    value?: string | number,
  ): Field => ({ name, label, options, value, required: true });
  const opts = (xs: string[]) =>
    xs.map((x) => ({ value: x, label: nombre(x) }));
  const plantillaSeleccionada = plantillasVenta.find(
    (p) => String(p.id) === plantillaCotizacionId,
  );
  let fields: Field[] = [],
    title = "";
  if (form === "seleccionVenta") {
    title = `Nueva venta para ${cuenta?.persona.nombre ?? "cliente"}`;
  }
  if (form === "ventaCliente") {
    title = `Nueva venta para ${cuenta?.persona.nombre ?? "cliente"}`;
    fields = [
      field("titulo", "Título de la oportunidad", "text", true),
      select("prioridad", "Prioridad", opcionesPrioridad, "MEDIA"),
      field("necesidad", "Descripción / necesidad", "textarea"),
      ...(!reutilizarAnalisis
        ? [
            field("cantidad_estimada", "Cantidad de la nueva muestra", "number", true),
            select("unidad", "Unidad", opts(["Litros", "Kilogramos", "Piezas"])),
          ]
        : []),
      ...(reutilizarAnalisis
        ? []
        : [
            field(
              "fecha_recoleccion_agendada",
              "Fecha de recolección de la nueva muestra",
              "datetime-local",
              true,
            ),
            {
              name: "producto_id",
              label: "Producto para analizar",
              required: true,
              options: [
                { value: "", label: "Seleccionar producto" },
                ...productos.map((p) => ({
                  value: p.id_Produc_Mater,
                  label: p.nombre_Producto,
                })),
              ],
            },
          ]),
    ];
  }
  if (form === "pedidoPreparacion") {
    title = `Aviso de preparación para ${cuenta?.persona.nombre ?? "cliente"}`;
    fields = [
      field("fecha_requerida", "Fecha estimada para tenerlo preparado", "date"),
      field("observaciones", "Indicaciones para Producción", "textarea"),
    ];
  }
  if (form === "cuenta") {
    title = "Perfil comercial permanente";
    fields = [
      field(
        "nombre",
        "Empresa / persona",
        "text",
        true,
        cuenta?.persona.nombre,
      ),
      ...[
        "nombre_contacto",
        "puesto_contacto",
        "correo",
        "telefono",
        "frecuencia_esperada_dias",
        "frecuencia_esperada_descripcion",
        "observaciones",
      ].map((n) =>
        field(
          n,
          nombre(n),
          n === "correo"
            ? "email"
            : n === "frecuencia_esperada_dias"
              ? "number"
              : "text",
          false,
          cuenta?.persona.crm_perfil_comercial?.[n] ?? "",
        ),
      ),
    ];
  }
  if (form === "documentoCuenta") {
    title = `Documentación · ${cuenta?.persona.nombre ?? "cliente"}`;
    fields = [
      {
        name: "tipo_documento",
        label: "Tipo de documento",
        required: true,
        options: documentoTipos.map(([value, label]) => ({ value, label })),
      },
      { ...field("documento", "Archivo (PDF, Word o imagen)", "file", true), accept: ".pdf,.doc,.docx,.jpg,.jpeg,.png" },
    ];
  }
  if (form === "oportunidad") {
    title = "Nueva oportunidad · Recolección agendada";
    fields = [
      select(
        "persona_id",
        "Prospecto / cliente",
        [
          { value: "", label: "Seleccionar cuenta" },
          ...cuentas.map((c) => ({ value: c.id_Persona, label: c.nombre })),
        ],
        cuenta?.persona.id_Persona,
      ),
      field("titulo", "Título / necesidad de compra", "text", true),
      select("prioridad", "Prioridad", opcionesPrioridad, "MEDIA"),
      field("necesidad", "Descripción", "textarea"),
      field(
        "fecha_recoleccion_agendada",
        "Recolección agendada",
        "datetime-local",
        true,
      ),
      field("proximo_contacto", "Próximo contacto", "datetime-local"),
      field("cantidad_estimada", "Cantidad estimada", "number"),
      field("unidad", "Unidad"),
      {
        name: "producto_id",
        label: "Producto (opcional)",
        options: [
          { value: "", label: "Definir después" },
          ...productos.map((p) => ({
            value: p.id_Produc_Mater,
            label: p.nombre_Producto,
          })),
        ],
      },
    ];
  }
  if (form === "seguimiento") {
    title = "Seguimiento o cierre de oportunidad";
    fields = [
      select("etapa", "Acción", [
        { value: detalle.etapa, label: "Registrar seguimiento" },
        ...opts(["PERDIDA", "CANCELADA"]),
      ]),
      select("tipo_contacto", "Tipo de contacto", opts(["VISITA_PLANTA", "VISITA_CLIENTE", "PRESENTACION", "LLAMADA", "CORREO", "OTRO"])),
      field("fecha_contacto", "Fecha del contacto", "datetime-local", true, ahoraLocal()),
      field("nota", "Nota / motivo de cierre", "textarea", true),
      field("proximo_contacto", "Próximo contacto", "datetime-local"),
      field(
        "fecha_recoleccion_agendada",
        "Reagendar recolección (opcional)",
        "datetime-local",
      ),
    ];
  }
  if (form === "asociar") {
    title = "Vincular muestra histórica de esta cuenta y vendedor";
    fields = [
      field("muestra_id", "ID de muestra sin oportunidad", "number", true),
    ];
  }
  if (form === "cotizacion") {
    title = cotizacionPlantilla
      ? `Nueva cotización basada en ${cotizacionPlantilla.folio}`
      : "Nueva versión de cotización";
    fields = [
      ...(cotizacionPlantilla
        ? []
        : [
            select("moneda", "Moneda", opts(["MXN", "USD", "EUR"])),
            select(
              "tipo_venta",
              "Tipo de venta",
              opts(["PRODUCTO_NUEVO", "SERVICIO_REGENERACION"]),
            ),
            field(
              "producto_id",
              "ID del producto",
              "number",
              true,
              detalle.producto_id ?? "",
            ),
            field("servicio", "Servicio", "text", true),
          ]),
      field(
        "cantidad",
        "Cantidad",
        "number",
        true,
        cotizacionPlantilla?.cantidad ?? detalle.cantidad_estimada ?? "",
      ),
      ...(cotizacionPlantilla
        ? []
        : [select("unidad", "Unidad", opts(["Litros", "Kilogramos", "Piezas"]))]),
      field("subtotal", "Subtotal", "number", true, cotizacionPlantilla?.subtotal ?? ""),
      field("impuestos", "Impuestos", "number", true, cotizacionPlantilla?.impuestos ?? ""),
      field("total", "Total", "number", true, cotizacionPlantilla?.total ?? ""),
      field(
        "vigencia_hasta",
        "Vigencia",
        "date",
        true,
        new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      ),
      field(
        "condiciones_comerciales",
        "Condiciones comerciales",
        "textarea",
        true,
        cotizacionPlantilla?.condiciones_comerciales ?? "",
      ),
      field("notas", "Notas", "textarea", false, cotizacionPlantilla?.notas ?? ""),
      field("documento", "Documento Word / PDF (hasta 10 MB)", "file"),
    ];
  }
  if (form === "estadoCotizacion") {
    title = `Registrar envío / respuesta · Cotización v${cot.version}`;
    fields = [
      select(
        "estado",
        "Estado",
        opts(
          cot.estado === "BORRADOR" ? ["ENVIADA"] : ["ACEPTADA", "RECHAZADA"],
        ),
      ),
      field(
        "nota",
        "Evidencia / nota del envío o aceptación",
        "textarea",
        true,
      ),
      field("proximo_contacto", "Próximo contacto", "datetime-local"),
    ];
  }
  if (form === "borradorOV") {
    title = `Generar borrador de OV · ${cot.folio}`;
    fields = [field("cantidad", "Cantidad de esta OV (misma unidad de la cotización)", "number", true, cot.cantidad)];
  }
  if (form === "confirmarOV") {
    title = `Completar y confirmar OV ${ov?.folio ?? `#${ov?.id ?? ""}`}`;
    fields = [
      field(
        "orden_cliente",
        "Orden de compra / referencia del cliente",
        "text",
        true,
      ),
      {
        name: "pedido_preparacion_detalle_id",
        label: "Aviso de preparación relacionado (opcional)",
        required: false,
        options: [
          { value: "", label: "Sin aviso de preparación" },
          ...detallesPreparacion.map((d: any) => ({
            value: d.id,
            label: `${d.pedido.folio} · ${d.producto.nombre_Producto}${d.tipo_prensa ? ` · ${d.tipo_prensa}` : ""} · ${cantidad(d.cantidad_solicitada)} kg solicitados`,
          })),
        ],
        value: ov?.pedido_preparacion_detalle_id ?? "",
      },
      ...(ov?.unidad === "Kilogramos" ? [
        field("tolerancia_entrega_kg", "Tolerancia comercial autorizada en kg (0 a 2%, máximo 50 kg)", "number", false, ov?.tolerancia_entrega_kg ?? "0"),
        field("justificacion_tolerancia", "Justificación de tolerancia (obligatoria si la tolerancia es mayor a cero)", "textarea"),
      ] : []),
      field("fecha_compromiso", "Fecha compromiso", "date"),
      field("observaciones", "Observaciones", "textarea"),
    ];
  }
  if (form === "cancelarOrden") {
    title = `Cancelar orden #${ov.id} (queda excluida de métricas de compra)`;
    fields = [field("motivo", "Motivo de cancelación", "textarea", true)];
  }
  const guardar = (d: FormData) =>
    ejecutar(async () => {
      const b: any = Object.fromEntries(d.entries());
      if (!b.fecha_recoleccion_agendada && form === "seguimiento")
        delete b.fecha_recoleccion_agendada;
      if (form === "cuenta") {
        await pedir(`${base}/cuentas`, {
          ...b,
          persona_id: cuenta?.persona.id_Persona,
        });
        if (cuenta) await verCuenta(cuenta.persona.id_Persona);
      }
      if (form === "documentoCuenta") {
        const personaId = cuenta?.persona.id_Persona;
        if (!personaId) throw new Error("Selecciona una cuenta de cliente.");
        const r = await apiFetch(`${API_URL}${base}/cuentas/${personaId}/documentos`, { method: "POST", body: d });
        const result = await r.json();
        if (!r.ok) throw new Error(result.message || "No se pudo guardar el documento.");
        await verCuenta(personaId);
        setForm("");
        return;
      }
      if (form === "pedidoPreparacion") {
        const personaId = cuenta?.persona.id_Persona;
        if (!personaId) throw new Error("Selecciona una cuenta de cliente.");
        const detalles = JSON.parse(String(b.detalles ?? "[]"));
        if (!Array.isArray(detalles) || detalles.length === 0)
          throw new Error("Agrega al menos un producto al aviso.");
        if (detalles.some((x: any) => !x.producto_id || Number(x.cantidad_solicitada) <= 0))
          throw new Error("Selecciona producto y cantidad solicitada en cada renglón.");
        await pedir(`${base}/pedidos-preparacion`, {
          cliente_id: personaId,
          fecha_requerida: b.fecha_requerida || null,
          observaciones: b.observaciones,
          detalles,
        });
        await verCuenta(personaId);
        setLineasPreparacion([{ key: "linea-inicial", producto_id: "", tipo_prensa: "", contenedores_solicitados: "", peso_estimado_contenedor: "", cantidad_solicitada: "", observaciones: "" }]);
        setForm("");
        return;
      }
      if (form === "oportunidad") {
        const r = await pedir(`${base}/oportunidades`, b);
        await abrir(r.data.id);
      }
      if (form === "ventaCliente") {
        const personaId = cuenta?.persona.id_Persona;
        if (!personaId) throw new Error("Selecciona una cuenta de cliente.");
        if (b.reutilizar_analisis === "true") {
          const r = await pedir(`${base}/cuentas/${personaId}/recompras`, {
            cotizacion_origen_id: Number(b.cotizacion_origen_id),
            titulo: b.titulo,
            prioridad: b.prioridad,
            necesidad: b.necesidad,
            cantidad_estimada: b.cantidad_estimada,
            unidad: b.unidad,
          });
          const d = await pedir(`${base}/oportunidades/${r.data.id}`, undefined, "GET");
          setVista("oportunidades");
          setCuenta(null);
          setDetalle(d.data);
          setCotizacionPlantilla({
            ...r.data.cotizacion_plantilla,
            cantidad: b.cantidad_estimada,
            unidad: b.unidad,
          });
          setForm("cotizacion");
        } else {
          const r = await pedir(`${base}/oportunidades`, {
            ...b,
            persona_id: personaId,
          });
          setVista("oportunidades");
          setCotizacionPlantilla(null);
          setCuenta(null);
          await abrir(r.data.id);
        }
        return;
      }
      if (form === "seguimiento" || form === "asociar")
        await pedir(
          `${base}/oportunidades/${detalle.id}/${form === "asociar" ? "muestras" : "seguimiento"}`,
          { ...b, version: detalle.version },
        );
      if (form === "cotizacion") {
        d.set("version", String(detalle.version));
        const r = await apiFetch(
          `${API_URL}${base}/oportunidades/${detalle.id}/cotizaciones`,
          { method: "POST", body: d },
        );
        const result = await r.json();
        if (!r.ok) throw new Error(result.message);
      }
      if (form === "estadoCotizacion")
        await pedir(
          `${base}/oportunidades/${detalle.id}/cotizaciones/${cot.id}/estado`,
          { ...b, version: detalle.version },
        );
      if (form === "borradorOV")
        await pedir(`${base}/oportunidades/${detalle.id}/confirmar`, {
          version: detalle.version,
          cotizacion_id: cot.id,
          cantidad: b.cantidad,
          nueva_orden: (detalle.orden_venta?.length ?? 0) > 0,
          solicitud_id: solicitudOrdenId,
        });
      if (form === "confirmarOV")
        await pedir(`${base}/ordenes/${ov.id}/confirmar`, {
          ...b,
          especificaciones: b.especificaciones
            ? JSON.parse(String(b.especificaciones))
            : undefined,
        });
      if (form === "confirmarOV") setOv(null);
      if (form === "cotizacion") setCotizacionPlantilla(null);
      if (form === "produccion" || form === "cancelarOrden")
        await pedir(
          `${base}/ordenes/${ov.id}/${form === "produccion" ? "produccion" : "cancelar"}`,
          b,
        );
      setForm("");
    });
  if (!user) return <p className="p-6">Verificando sesión…</p>;
  if (user.area === "crm_admin") return <VentasCRMAdmin user={user} />;
  const abierta =
    detalle && !["GANADA", "PERDIDA", "CANCELADA"].includes(detalle.etapa);
  const analisisReutilizado = Boolean(
    detalle?.reportes_id?.some((r: any) => r.reutilizado_de_id),
  );
  const ultimoContacto = detalle?.historial?.find((h: any) => h.fecha_contacto);
  return (
    <main className={s.app}>
      <header className={s.header}>
        <div>
          <span className={s.eyebrow}>US Technologies · Gestión comercial</span>
          <h1>CRM de Ventas</h1>
          <p>Prospectos, análisis de ID y compras recurrentes.</p>
        </div>
        <div className={s.actions}>
          <span>{user.usuario}</span>
          <button onClick={() => void ejecutar(cargar)}>
            <RefreshCw size={16} /> Actualizar
          </button>
          <button
            onClick={async () => {
              await pedir("/api/auth/salir");
              localStorage.removeItem("sesion");
              router.push("/");
            }}
          >
            <LogOut size={16} /> Salir
          </button>
        </div>
      </header>
      <nav className={s.actions}>
        {[
          ["cuentas", "Prospectos y clientes"],
          ["oportunidades", "Oportunidades"],
          ["ordenes", "Órdenes de venta"],
          ["muestras", "I+D y servicio técnico"],
          ["irfm", "Muestras UST / IRFM"],
        ].map(([id, label]) => (
          <button
            key={id}
            className={vista === id ? s.primary : ""}
            onClick={() => {
              setVista(id);
              setDetalle(null);
              setForm("");
              setCuenta(null);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {mensaje && (
        <p role="status" className={s.success}>
          {mensaje}
        </p>
      )}
      <section className={s.metrics}>
        {metricas &&
          [
            [
              "Conversión de prospectos",
              metricas.conversion_prospectos == null
                ? "—"
                : `${metricas.conversion_prospectos.toFixed(1)}%`,
              `${metricas.convertidos} de ${metricas.cohorte} en la cohorte`,
            ],
            [
              "Efectividad comercial",
              metricas.efectividad == null
                ? "—"
                : `${metricas.efectividad.toFixed(1)}%`,
              `${metricas.ganadas} ganadas / ${metricas.perdidas} perdidas`,
            ],
            [
              "Oportunidades abiertas",
              metricas.abiertas,
              `${metricas.canceladas} canceladas`,
            ],
            [
              "Clientes con recompra",
              metricas.clientes_recompra,
              `${metricas.ordenes_periodo} órdenes válidas en el periodo`,
            ],
            [
              "Duración comercial",
              metricas.duracion_comercial_dias == null
                ? "—"
                : `${metricas.duracion_comercial_dias.toFixed(1)} días`,
              "Promedio de oportunidades cerradas",
            ],
          ].map(([l, v, h]) => (
            <article key={String(l)}>
              <span>{l}</span>
              <strong>{v}</strong>
              <small>{h}</small>
            </article>
          ))}
      </section>
      <div className={s.filters}>
        <label>
          Buscar
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPagina(1);
            }}
            placeholder="Empresa, título o folio"
          />
        </label>
        <label>
          Desde
          <input
            type="date"
            value={desde}
            onChange={(e) => {
              setDesde(e.target.value);
              setPagina(1);
            }}
          />
        </label>
        <label>
          Hasta
          <input
            type="date"
            value={hasta}
            onChange={(e) => {
              setHasta(e.target.value);
              setPagina(1);
            }}
          />
        </label>
        {vista === "oportunidades" && (
          <label>
            Etapa
            <select
              value={etapa}
              onChange={(e) => {
                setEtapa(e.target.value);
                setPagina(1);
              }}
            >
              <option value="">Todas</option>
              {etapas.map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className={s.help}>
        Conversión por cohorte de alta. Efectividad por fecha de cierre.
        Recompra acumulada al corte. Los tiempos técnicos se consultan en ID.
      </p>
      {vista === "cuentas" && (
        <>
          <div className={s.actions}>
            <h2>Cartera comercial</h2>
            <button
              className={s.primary}
              onClick={() => {
                setCuenta(null);
                setForm("cuenta");
              }}
            >
              <Plus size={16} /> Registrar prospecto
            </button>
          </div>
          <div className={s.accountGrid}>
            {cuentas.map((c) => (
              <button
                className={s.accountCard}
                key={c.id_Persona}
                onClick={() =>
                  void ejecutar(
                    () => verCuenta(c.id_Persona),
                    "Cuenta consultada",
                  )
                }
              >
                <strong>{c.nombre}</strong>
                <span>
                  {c.crm_perfil_comercial?.estado_comercial ?? c.tipo_persona}
                </span>
                <small>
                  {c.crm_perfil_comercial?.nombre_contacto} ·{" "}
                  {c.crm_perfil_comercial?.correo} · Origen: {etiquetaOrigenCuenta(c.crm_perfil_comercial)}
                </small>
              </button>
            ))}
          </div>
          <p className={s.help}>
            Hasta 100 coincidencias; usa la búsqueda para localizar otra cuenta.
          </p>
        </>
      )}
      {cuenta && vista === "cuentas" && (
        <section className={s.panel}>
          <div className={s.actions}>
            <h2>{cuenta.persona.nombre}</h2>
            <button onClick={() => setForm("cuenta")}>Editar perfil</button>
            {(cuenta.persona.crm_perfil_comercial?.estado_comercial === "CLIENTE" || cuenta.persona.tipo_persona === "CLIENTE") && (
              <button
                className={s.primary}
                disabled={busy}
                onClick={() =>
                  void ejecutar(async () => {
                    const personaId = cuenta.persona.id_Persona;
                    const [plantillas, catalogo] = await Promise.all([
                      pedir(`${base}/cuentas/${personaId}/plantillas-venta`, undefined, "GET"),
                      pedir(`/api/investigacion/referencias?q=`, undefined, "GET"),
                    ]);
                    setPlantillasVenta(plantillas.data ?? []);
                    setProductos(catalogo.productos ?? []);
                    setPlantillaCotizacionId(String(plantillas.data?.[0]?.id ?? ""));
                    setCantidadRecompra(String(plantillas.data?.[0]?.cantidad ?? ""));
                    setReutilizarAnalisis(false);
                    setCotizacionPlantilla(null);
                    setLineasPreparacion([{ key: "linea-inicial", producto_id: "", tipo_prensa: "", contenedores_solicitados: "", peso_estimado_contenedor: "", cantidad_solicitada: "", observaciones: "" }]);
                    setForm("seleccionVenta");
                  }, "Opciones de recompra consultadas")
                }
              >
                Nueva venta
              </button>
            )}
            <button
              onClick={() => {
                setVista("oportunidades");
                setForm("oportunidad");
              }}
            >
              Nueva oportunidad
            </button>
          </div>
          <p>
            Última compra: {fecha(cuenta.recurrencia.ultima_compra)} · Órdenes
            válidas: {cuenta.recurrencia.ordenes} · Frecuencia observada:{" "}
            {nombre(cuenta.recurrencia.frecuencia_observada)}
          </p>
          <p>
            Intervalo medio:{" "}
            {cuenta.recurrencia.intervalo_dias?.toFixed(1) ?? "—"} días ·
            Próxima estimada:{" "}
            {fecha(cuenta.recurrencia.proxima_compra_estimada)} · Frecuencia
            acordada: {cuenta.recurrencia.frecuencia_esperada_dias ?? "—"} días
          </p>
          <section className={`${s.historyItem} space-y-3`}>
            <h3>Documentación del cliente</h3>
            <p>{documentoTipos.slice(0, 4).filter(([tipo]) => cuenta.documentos?.some((d: any) => d.tipo_documento === tipo && d.vigente)).length} de 4 documentos principales vigentes.</p>
            <button type="button" className={s.primary} onClick={() => setForm("documentoCuenta")}>Cargar / reemplazar documento</button>
            <div className="grid sm:grid-cols-2 gap-2">
              {documentoTipos.map(([tipo, label]) => {
                const versiones = cuenta.documentos?.filter((doc: any) => doc.tipo_documento === tipo) ?? [];
                const d = versiones.find((doc: any) => doc.vigente);
                return <article key={tipo} className={s.historyItem}>
                  <strong>{label}</strong>
                  {d ? <><small>Versión {d.version} · {d.subido_por} · {fecha(d.subido_en)}</small><button onClick={() => void ejecutar(() => descargarDocumentoCuenta(d.id, d.nombre_archivo), "Documento descargado")}>{d.nombre_archivo}</button></> : <small>Pendiente</small>}
                  {versiones.some((doc: any) => !doc.vigente) && <details><summary>Versiones anteriores</summary>{versiones.filter((doc: any) => !doc.vigente).map((doc: any) => <p key={doc.id}><small>Versión {doc.version} · {doc.subido_por} · {fecha(doc.subido_en)} · </small><button onClick={() => void ejecutar(() => descargarDocumentoCuenta(doc.id, doc.nombre_archivo), "Versión anterior descargada")}>{doc.nombre_archivo}</button></p>)}</details>}
                </article>;
              })}
            </div>
          </section>
          <h3>Oportunidades</h3>
          {cuenta.oportunidades.map((o: any) => (
            <button
              key={o.id}
              onClick={() => {
                setVista("oportunidades");
                void ejecutar(() => abrir(o.id));
              }}
            >
              #{o.id} {o.titulo} · {nombre(o.etapa)}
            </button>
          ))}
          <h3>Compras</h3>
          {cuenta.ordenes.map((v: any) => (
            <p key={v.id}>
              #{v.id} · {v.fecha_confirmacion ? fecha(v.fecha_confirmacion) : `Borrador · creado ${fecha(v.creado_en)}`} ·{" "}
              {dinero(v.importe_total, v.moneda)} · {v.estado} · {v.tipo_compra}
              {v.pedido_preparacion_detalle?.pedido?.folio ? ` · Aviso ${v.pedido_preparacion_detalle.pedido.folio}` : ""}
            </p>
          ))}
          <h3>Avisos de preparación para Producción</h3>
          {!cuenta.pedidos_preparacion?.length && <p className={s.help}>Esta cuenta aún no tiene avisos de preparación.</p>}
          <div className="grid gap-3">
            {(cuenta.pedidos_preparacion ?? []).map((pedido: any) => (
              <article key={pedido.id} className={s.historyItem}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>{pedido.folio}</strong>
                  <span>{nombre(pedido.estado)}</span>
                </div>
                <p className="text-sm">Solicitado {fecha(pedido.creado_en)} · Requerido {fecha(pedido.fecha_requerida)} · {pedido.actualizado_produccion_por ? `Actualizado por ${pedido.actualizado_produccion_por}` : "Pendiente de respuesta de Producción"}</p>
                {pedido.respuesta_produccion && <p className="text-sm">Respuesta: {pedido.respuesta_produccion}</p>}
                <div className="mt-2 space-y-2">
                  {pedido.detalles.map((linea: any) => (
                    <div key={linea.id} className="rounded-lg border border-slate-700 p-3 text-sm">
                      <strong>{linea.producto.nombre_Producto}</strong>{linea.tipo_prensa ? ` · ${linea.tipo_prensa}` : ""}
                      <p>Solicitado: {cantidad(linea.cantidad_solicitada)} kg · Preparado: {cantidad(linea.cantidad_preparada)} kg · Confirmado en OV: {cantidad(linea.cantidad_ov_confirmada)} kg</p>
                      {linea.contenedores_solicitados && <small>{linea.contenedores_solicitados} contenedores · {linea.peso_estimado_contenedor ? `${cantidad(linea.peso_estimado_contenedor)} kg estimados c/u` : "peso por contenedor pendiente"}</small>}
                      {linea.ordenes_venta?.length > 0 && <p className="text-xs">OV vinculadas: {linea.ordenes_venta.map((o: any) => `${o.folio} (${o.estado})`).join(" · ")}</p>}
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {vista === "oportunidades" && (
        <>
          <div className={s.actions}>
            <h2>Oportunidades comerciales</h2>
            <button
              className={s.primary}
              onClick={() => {
                setDetalle(null);
                setForm("oportunidad");
              }}
            >
              <Plus size={16} /> Agendar recolección
            </button>
          </div>
          <div className={s.pipeline}>
            {etapas.map((e) => (
              <section key={e} className={s.pipelineColumn}>
                <h3>{nombre(e)}</h3>
                {lista
                  .filter((o) => o.etapa === e)
                  .map((o) => (
                    <button
                      className={s.opCard}
                      key={o.id}
                      onClick={() =>
                        void ejecutar(
                          () => abrir(o.id),
                          "Oportunidad consultada",
                        )
                      }
                    >
                      <small>
                        #{o.id} · {o.cliente.nombre}
                      </small>
                      <span
                        className={`${s.priorityBadge} ${clasePrioridad[o.prioridad ?? "MEDIA"] ?? s.prioritymedia}`}
                      >
                        Prioridad {nombre(o.prioridad ?? "MEDIA")}
                      </span>
                      <strong>{o.titulo}</strong>
                      <span>
                        {o.producto?.nombre_Producto ?? "Producto pendiente"}
                      </span>
                      <span>
                        {o._count.muestras} muestras ·{" "}
                        {nombre(o.estado_tecnico)}
                      </span>
                      <small>
                        Próximo contacto: {fecha(o.proximo_contacto)}
                      </small>
                    </button>
                  ))}
              </section>
            ))}
          </div>
          <div className={s.actions}>
            <button
              disabled={pagina === 1}
              onClick={() => setPagina((p) => p - 1)}
            >
              Anterior
            </button>
            <span>
              Página {pagina} · {total} oportunidades
            </span>
            <button
              disabled={pagina * 50 >= total}
              onClick={() => setPagina((p) => p + 1)}
            >
              Siguiente
            </button>
          </div>
        </>
      )}
      {form === "oportunidad" && (
        <div className={s.actions}>
          <input
            placeholder="Buscar producto para la oportunidad"
            value={productoQ}
            onChange={(e) => setProductoQ(e.target.value)}
          />
          <button
            onClick={() =>
              void ejecutar(async () => {
                const r = await pedir(
                  `/api/investigacion/referencias?q=${encodeURIComponent(productoQ)}`,
                  undefined,
                  "GET",
                );
                setProductos(r.productos);
              }, "Productos consultados")
            }
          >
            Buscar producto
          </button>
        </div>
      )}
      {form === "ventaCliente" && !reutilizarAnalisis && (
        <div className={s.actions}>
          <input
            placeholder="Buscar producto para el nuevo análisis"
            value={productoQ}
            onChange={(e) => setProductoQ(e.target.value)}
          />
          <button
            onClick={() =>
              void ejecutar(async () => {
                const r = await pedir(
                  `/api/investigacion/referencias?q=${encodeURIComponent(productoQ)}`,
                  undefined,
                  "GET",
                );
                setProductos(r.productos ?? []);
              }, "Productos consultados")
            }
          >
            Buscar producto
          </button>
        </div>
      )}
      {form === "produccion" && (
        <PlanProduccion
          venta={ov}
          onClose={() => setForm("")}
          onDone={() => {
            setForm("");
            void cargar();
          }}
        />
      )}
      {form && form !== "produccion" && (
        <Form
          key={`${form}-${cuenta?.persona.id_Persona ?? ""}-${cot?.id ?? ""}`}
          title={title}
          fields={fields}
          onSave={guardar}
          busy={busy}
          onClose={() => {
            setForm("");
            if (form === "cotizacion") setCotizacionPlantilla(null);
          }}
          submitLabel={
            form === "ventaCliente"
              ? "Continuar"
              : form === "cotizacion"
                ? "Guardar cotización"
                : form === "borradorOV"
                  ? "Crear borrador de OV"
                  : form === "confirmarOV"
                    ? "Confirmar orden de venta"
                    : form === "pedidoPreparacion"
                      ? "Enviar aviso a Producción"
                      : undefined
          }
          hideSubmit={form === "seleccionVenta"}
        >
          {form === "cuenta" && (
            <OrigenProspectoFields
              initialType={cuenta?.persona.crm_perfil_comercial?.origen_prospecto_tipo}
              initialDetail={cuenta?.persona.crm_perfil_comercial?.origen_prospecto_detalle}
              required={!cuenta?.persona.crm_perfil_comercial}
            />
          )}
          {form === "seleccionVenta" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                className={`${s.primary} min-h-32 text-left`}
                onClick={() => setForm("ventaCliente")}
              >
                <strong className="block">Iniciar venta / cotización</strong>
                <span className="mt-2 block text-sm font-normal">Continuar con el flujo comercial, reutilizando un análisis anterior o solicitando uno nuevo.</span>
              </button>
              <button
                type="button"
                className="min-h-32 rounded-lg border border-slate-500 p-4 text-left hover:bg-slate-800"
                onClick={() => setForm("pedidoPreparacion")}
              >
                <strong className="block">Enviar pedido a Producción</strong>
                <span className="mt-2 block text-sm">Avisar cantidades y tipos de prensa que se espera necesitar. No crea una OV ni mueve inventario.</span>
              </button>
            </div>
          )}
          {form === "pedidoPreparacion" && (
            <div className="space-y-4">
              <p className={s.help}>El aviso es opcional y no reserva inventario ni crea una orden de producción. Producción registrará aquí la cantidad que alcanzó a preparar.</p>
              <input
                type="hidden"
                name="detalles"
                value={JSON.stringify(lineasPreparacion.map(({ key, ...linea }) => ({
                  producto_id: linea.producto_id,
                  tipo_prensa: linea.tipo_prensa || null,
                  contenedores_solicitados: linea.contenedores_solicitados || null,
                  peso_estimado_contenedor: linea.peso_estimado_contenedor || null,
                  cantidad_solicitada: linea.cantidad_solicitada,
                  observaciones: linea.observaciones || null,
                })))}
              />
              {lineasPreparacion.map((linea, index) => {
                const cambia = (campo: string, valor: string) =>
                  setLineasPreparacion((actuales) => actuales.map((x) => x.key === linea.key ? { ...x, [campo]: valor } : x));
                const subtotal = Number(linea.contenedores_solicitados || 0) * Number(linea.peso_estimado_contenedor || 0);
                return (
                  <fieldset key={linea.key} className="grid gap-3 rounded-xl border border-slate-600 p-3 sm:grid-cols-2">
                    <legend className="px-1 text-sm font-semibold">Renglón {index + 1}</legend>
                    <label>Producto
                      <select required value={linea.producto_id} onChange={(e) => cambia("producto_id", e.target.value)} className="mt-1 block w-full rounded border p-2 text-slate-900">
                        <option value="">Selecciona producto</option>
                        {productos.map((p) => <option key={p.id_Produc_Mater} value={p.id_Produc_Mater}>{p.nombre_Producto}</option>)}
                      </select>
                    </label>
                    <label>Prensa del producto
                      <input value={linea.tipo_prensa} onChange={(e) => cambia("tipo_prensa", e.target.value)} maxLength={80} placeholder="Ej. Fagor" className="mt-1 block w-full rounded border p-2 text-slate-900" />
                    </label>
                    <label>Contenedores estimados
                      <input type="number" min="1" step="1" value={linea.contenedores_solicitados} onChange={(e) => cambia("contenedores_solicitados", e.target.value)} className="mt-1 block w-full rounded border p-2 text-slate-900" />
                    </label>
                    <label>Kg por contenedor estimados
                      <input type="number" min="0.0001" step="0.0001" value={linea.peso_estimado_contenedor} onChange={(e) => cambia("peso_estimado_contenedor", e.target.value)} className="mt-1 block w-full rounded border p-2 text-slate-900" />
                    </label>
                    <label>Cantidad solicitada (kg)
                      <input required type="number" min="0.0001" step="0.0001" value={linea.cantidad_solicitada} onChange={(e) => cambia("cantidad_solicitada", e.target.value)} className="mt-1 block w-full rounded border p-2 text-slate-900" />
                    </label>
                    <label>Detalle del renglón
                      <input value={linea.observaciones} onChange={(e) => cambia("observaciones", e.target.value)} maxLength={2000} className="mt-1 block w-full rounded border p-2 text-slate-900" />
                    </label>
                    {subtotal > 0 && <p className="text-xs text-slate-400 sm:col-span-2">Contenedores × peso estimado: {cantidad(subtotal)} kg. La cantidad solicitada se registra por separado.</p>}
                    {lineasPreparacion.length > 1 && <button type="button" onClick={() => setLineasPreparacion((actuales) => actuales.filter((x) => x.key !== linea.key))} className="justify-self-start rounded border px-3 py-2 text-sm sm:col-span-2">Quitar renglón</button>}
                  </fieldset>
                );
              })}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button type="button" disabled={lineasPreparacion.length >= 20} onClick={() => setLineasPreparacion((actuales) => [...actuales, { key: crypto.randomUUID(), producto_id: "", tipo_prensa: "", contenedores_solicitados: "", peso_estimado_contenedor: "", cantidad_solicitada: "", observaciones: "" }])} className="rounded border px-3 py-2 disabled:opacity-50">Agregar producto / prensa</button>
                <strong>Total solicitado: {cantidad(lineasPreparacion.reduce((total, linea) => total + Number(linea.cantidad_solicitada || 0), 0))} kg</strong>
              </div>
            </div>
          )}
          {form === "cotizacion" && cotizacionPlantilla && (
            <div className={s.help}>
              <p>
                Se cargaron las condiciones de {cotizacionPlantilla.folio} como plantilla. Cantidad anterior: {cantidad(cotizacionPlantilla.cantidad, cotizacionPlantilla.unidad)} · Importe anterior: {dinero(cotizacionPlantilla.total, cotizacionPlantilla.moneda)}. Revisa los importes según la cantidad nueva, la vigencia y adjunta el documento actualizado si aplica.
              </p>
              <p>
                El producto, servicio, tipo de venta, unidad y moneda quedan
                ligados al análisis reutilizado.
              </p>
              <input type="hidden" name="moneda" value={cotizacionPlantilla.moneda} />
              <input type="hidden" name="tipo_venta" value={cotizacionPlantilla.tipo_venta} />
              <input type="hidden" name="producto_id" value={cotizacionPlantilla.producto_id} />
              <input type="hidden" name="servicio" value={cotizacionPlantilla.servicio} />
              <input type="hidden" name="unidad" value={cotizacionPlantilla.unidad} />
              <small>
                {cotizacionPlantilla.producto?.nombre_Producto ?? `Producto #${cotizacionPlantilla.producto_id}`} · {cotizacionPlantilla.servicio} · {nombre(cotizacionPlantilla.tipo_venta)} · {cotizacionPlantilla.unidad} · {cotizacionPlantilla.moneda}
              </small>
            </div>
          )}
          {form === "ventaCliente" && (
            <div className="space-y-2 rounded-lg border border-slate-700 p-3">
              {plantillasVenta.length > 0 ? (
                <>
                  <label className="flex items-start gap-2">
                    <input
                      className="mt-1"
                      type="checkbox"
                      name="reutilizar_analisis"
                      value="true"
                      checked={reutilizarAnalisis}
                      onChange={(event) => setReutilizarAnalisis(event.target.checked)}
                    />
                    <span>
                      Reutilizar resultados de análisis y el precio objetivo anteriores.
                      <small className="block">
                        Se copiará una referencia rastreable; la cotización será nueva y editable.
                      </small>
                    </span>
                  </label>
                  {reutilizarAnalisis && (
                    <>
                      <label>
                        Análisis y cotización base
                        <select
                          name="cotizacion_origen_id"
                          required
                          value={plantillaCotizacionId}
                          onChange={(event) => {
                            const value = event.target.value;
                            const seleccionada = plantillasVenta.find((p) => String(p.id) === value);
                            setPlantillaCotizacionId(value);
                            setCantidadRecompra(String(seleccionada?.cantidad ?? ""));
                          }}
                        >
                          {plantillasVenta.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.producto.nombre_Producto} · {p.servicio} · {p.folio} · Reporte ID v{p.reporte.version}
                            </option>
                          ))}
                        </select>
                        {plantillaSeleccionada && (
                          <small>
                            Precio objetivo anterior: {dinero(plantillaSeleccionada.precio_objetivo.precio_objetivo_litro, plantillaSeleccionada.precio_objetivo.moneda)} por litro. Los importes de la nueva cotización se pueden ajustar.
                          </small>
                        )}
                      </label>
                      <label>
                        Cantidad a cotizar
                        <input
                          name="cantidad_estimada"
                          type="number"
                          min="0.0001"
                          step="any"
                          required
                          value={cantidadRecompra}
                          onChange={(event) => setCantidadRecompra(event.target.value)}
                        />
                      </label>
                      <input
                        type="hidden"
                        name="unidad"
                        value={plantillaSeleccionada?.unidad ?? ""}
                      />
                      <small>Unidad: {plantillaSeleccionada?.unidad ?? "—"}</small>
                    </>
                  )}
                </>
              ) : (
                <p className={s.help}>
                  No hay cotizaciones con análisis viable y precio de Costos disponibles para reutilizar. Esta venta deberá iniciar una nueva recolección y análisis.
                </p>
              )}
              {!reutilizarAnalisis && (
                <p className={s.help}>
                  Se abrirá una oportunidad para una nueva muestra; I+D y Costos completarán sus etapas antes de cotizar.
                </p>
              )}
            </div>
          )}
          {form === "borradorOV" && (
            <div className={s.help}>
              <p>La OV tendrá folio, cantidad e importes independientes. Se reutilizan las
                condiciones y el precio unitario de la cotización aceptada; la cantidad
                puede variar y los importes se recalculan proporcionalmente.</p>
              <p>Todavía no se crea manifiesto ni se reserva inventario. Completa la
                referencia de compra y confirma la nueva OV desde Órdenes de venta.</p>
              {(detalle.orden_venta?.length ?? 0) > 0 && <p>
                Esta oportunidad ya tiene {detalle.orden_venta.length} OV.
                Se creará otra sin repetir el análisis de I+D.
              </p>}
            </div>
          )}
          {form === "confirmarOV" && (
            <>
              <p className={s.help}>
                Al confirmar se generará el manifiesto y la orden quedará disponible para recepción, producción y seguimiento.
                La tolerancia solo permite conciliar diferencias menores entre el peso real
                de los contenedores y lo pedido; no inventa ni corrige kg del inventario.
              </p>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="confirmar_referencia_duplicada" value="true"/>
                <span>Confirmo que el cliente utiliza el mismo número de orden de compra
                  para varias OV. Si existe una referencia igual, el sistema avisará
                  y solo permitirá continuar con esta confirmación marcada.</span>
              </label>
              <EspecificacionesMaterial
                config={ov?.producto?.configuracion_operativa}
                unidad={ov?.unidad}
              />
            </>
          )}
        </Form>
      )}
      {detalle && vista === "oportunidades" && (
        <section className={s.panel}>
          <div className={s.actions}>
            <h2>
              #{detalle.id} · {detalle.titulo}
            </h2>
            <button
              onClick={() => {
                setDetalle(null);
                setForm("");
              }}
            >
              Cerrar detalle
            </button>
          </div>
          <p>
            {detalle.cliente.nombre} · {nombre(detalle.etapa)} ·{" "}
            {nombre(detalle.estado_tecnico)} · Prioridad {nombre(detalle.prioridad ?? "MEDIA")}
          </p>
          <p>{detalle.necesidad}</p>
          {analisisReutilizado && (
            <p className={s.help}>
              Esta oportunidad reutiliza resultados anteriores. Para pedir un análisis nuevo, inicia otra oportunidad del cliente y deja sin marcar la opción de reutilización.
            </p>
          )}
          <p>
            Apertura: {fecha(detalle.fecha_apertura)} · Recolección agendada:{" "}
            {fecha(detalle.fecha_recoleccion_agendada)} · Cierre:{" "}
            {fecha(detalle.fecha_cierre)}
          </p>
          <p>Último contacto: {ultimoContacto ? `${nombre(ultimoContacto.tipo_contacto)} · ${fecha(ultimoContacto.fecha_contacto)} · ${ultimoContacto.realizado_por}` : "Sin contacto registrado"}</p>
          <div className={s.actions}>
            {abierta && (
              <>
                {!analisisReutilizado && (
                  <>
                    <button
                      onClick={() => {
                        setRegistro(true);
                        setMuestra(undefined);
                        setForm("");
                      }}
                    >
                      Registrar muestra recolectada
                    </button>
                    <button onClick={() => setForm("asociar")}>
                      Vincular muestra anterior
                    </button>
                  </>
                )}
                <button onClick={() => setForm("seguimiento")}>
                  Seguimiento / cierre
                </button>
                {detalle.estado_tecnico === "VIABLE" && (
                  <button onClick={() => setForm("cotizacion")}>
                    Nueva versión de cotización
                  </button>
                )}
              </>
            )}
          </div>
          <h3>Muestras y tiempos técnicos</h3>
          <div className={s.actions}>
            {detalle.muestras.map((m: any) => (
              <button
                key={m.id_Muestra}
                onClick={() => {
                  setMuestra(m.id_Muestra);
                  setRegistro(false);
                }}
              >
                Muestra #{m.id_Muestra} · {m.estado_Muestra}
              </button>
            ))}
          </div>
          {(registro || muestra) && (
            <MuestrasID
              key={registro ? `nuevo-${detalle.id}` : muestra}
              area="ventas"
              vista={registro ? "registro" : "detalle"}
              muestraId={muestra}
              oportunidad={{
                id: detalle.id,
                persona_id: detalle.persona_id,
                nombre: detalle.cliente.nombre, producto_id:detalle.producto_id,
                cantidad_estimada:detalle.cantidad_estimada,unidad:detalle.unidad,
                necesidad:detalle.necesidad,prioridad:detalle.prioridad,
              }}
              onRegistrada={(id) => {
                setRegistro(false);
                setMuestra(id);
                void ejecutar(async () => {
                  const r = await pedir(
                    `${base}/oportunidades/${detalle.id}`,
                    undefined,
                    "GET",
                  );
                  setDetalle(r.data);
                });
              }}
              onCerrar={() => {
                setRegistro(false);
                setMuestra(undefined);
              }}
            />
          )}
          <h3>Reportes de ID</h3>
          {detalle.reportes_id.map((r: any) => (
            <article key={r.id} className={s.historyItem}>
              <strong>
                v{r.version} · {r.resultado} · {r.estado}
              </strong>
              {r.reutilizado_de_id && (
                <p className={s.help}>
                  Resultados reutilizados del reporte #{r.reutilizado_de_id}{r.reutilizado_de_cotizacion_id ? ` con base en la cotización #${r.reutilizado_de_cotizacion_id}` : ""}; no se creó una muestra ni un análisis nuevo.
                </p>
              )}
              <p>{r.resumen}</p>
              {Array.isArray(r.muestras_ciclos) && r.muestras_ciclos.some((m: any) => m.analisis_preliminar || m.analisis_final) && <details className="text-sm"><summary>Caracterización antes y después</summary><div className="space-y-2 pt-2">{r.muestras_ciclos.map((m: any) => <article key={m.muestra_id} className={s.historyItem}><strong>Muestra #{m.muestra_id} · {m.dictamen}</strong><p><b>Antes:</b> {mostrarMediciones(m.analisis_preliminar)}</p><p><b>Procesamiento:</b> {m.procesamiento?.tipo === "FILTRACION" ? nombre(m.procesamiento.filtracion) : nombre(m.procesamiento?.regeneracion ?? "Pendiente")}</p><p><b>Después:</b> {mostrarMediciones(m.analisis_final)}</p>{m.ficha_nombre && <button onClick={() => void ejecutar(() => descargarFichaMuestra(m.muestra_id, m.ficha_nombre), "Ficha técnica descargada")}>Descargar ficha técnica · {m.ficha_nombre}</button>}</article>)}</div></details>}
              <small>
                {r.publicado_por} · {fecha(r.publicado_en)}
              </small>
              {r.nombre_archivo && (
                <button
                  onClick={() =>
                    void ejecutar(
                      () => descargarCrm("reporte", r.id, r.nombre_archivo),
                      "Documento descargado",
                    )
                  }
                >
                  Descargar reporte
                </button>
              )}
            </article>
          ))}
          <h3>Precio objetivo de Costos</h3>
          {detalle.costos_oportunidad?.length ? detalle.costos_oportunidad.map((c: any) => (
            <article key={c.id} className={s.historyItem}>
              <strong>
                {c.precio_objetivo_litro != null
                  ? `${dinero(c.precio_objetivo_litro, c.moneda)} por litro`
                  : "Precio pendiente de Costos"}
              </strong>
              {c.reporte?.version && <p>Calculado para el reporte de ID v{c.reporte.version} · {fecha(c.precio_emitido_en)}</p>}
              {c.reutilizado_de_id && <p className={s.help}>Precio objetivo reutilizado del registro de Costos #{c.reutilizado_de_id}.</p>}
            </article>
          )) : <p>Esta oportunidad aún no tiene un precio objetivo emitido por Costos.</p>}
          <h3>Cotizaciones y revisiones</h3>
          {detalle.cotizaciones.map((c: any) => (
            <article key={c.id} className={s.historyItem}>
              <strong>
                v{c.version} · {dinero(c.total, c.moneda)} · {c.estado}
              </strong>
              <p>
                {c.condiciones_comerciales} · Vigencia:{" "}
                {fecha(c.vigencia_hasta)}
              </p>
              <div className={s.actions}>
                {c.nombre_archivo && (
                  <button
                    onClick={() =>
                      void ejecutar(
                        () =>
                          descargarCrm("cotizacion", c.id, c.nombre_archivo),
                        "Documento descargado",
                      )
                    }
                  >
                    Documento
                  </button>
                )}
                {abierta && ["BORRADOR", "ENVIADA"].includes(c.estado) && (
                  <button
                    className={s.primary}
                    disabled={busy}
                    onClick={() =>
                      void ejecutar(
                        () =>
                          pedir(
                            `${base}/oportunidades/${detalle.id}/cotizaciones/${c.id}/enviar`,
                            { version: detalle.version },
                          ),
                        c.estado === "BORRADOR"
                          ? "Cotización enviada al correo registrado del cliente"
                          : "Cotización reenviada al correo registrado del cliente",
                      )
                    }
                  >
                    {c.estado === "BORRADOR"
                      ? "Enviar cotización por correo"
                      : "Reenviar cotización por correo"}
                  </button>
                )}
                {abierta && ["BORRADOR", "ENVIADA"].includes(c.estado) && (
                  <button
                    onClick={() => {
                      setCot(c);
                      setForm("estadoCotizacion");
                    }}
                  >
                    Registrar envío / respuesta
                  </button>
                )}
                {(abierta || detalle.etapa === "GANADA") && c.estado === "ACEPTADA" && (
                  <button
                    className={s.primary}
                    onClick={() => {
                      setCot(c);
                      setSolicitudOrdenId(crypto.randomUUID());
                      setForm("borradorOV");
                    }}
                  >
                    {(detalle.orden_venta?.length ?? 0) > 0 ? "Generar otra OV" : "Generar borrador de OV"}
                  </button>
                )}
              </div>
            </article>
          ))}
          {(detalle.orden_venta?.length ?? 0) > 0 && (
            <div className={s.success}>
              <strong>Órdenes de venta asociadas a la oportunidad:</strong>
              {detalle.orden_venta.map((orden: any) => (
                <p key={orden.id}>
                  {orden.folio} · {orden.estado} · {cantidad(orden.cantidad)} {orden.unidad}
                </p>
              ))}
            </div>
          )}
          <h3>Historial comercial</h3>
          {detalle.historial.map((h: any) => (
            <article key={h.id} className={s.historyItem}>
              <strong>{nombre(h.accion)}</strong>
              <p>{h.nota}</p>
              <small>
                {h.tipo_contacto ? `${nombre(h.tipo_contacto)} · ${fecha(h.fecha_contacto)} · ` : ""}{h.realizado_por} · {fecha(h.realizado_en)} ·{" "}
                {nombre(h.etapa_anterior ?? "INICIO")} →{" "}
                {nombre(h.etapa_nueva ?? "")}
              </small>
            </article>
          ))}
        </section>
      )}
      {vista === "ordenes" && (
        <section className={s.panel}>
          <h2>Órdenes comerciales</h2>
          <p className={s.help}>
            El avance se calcula desde las recepciones, OP, lotes de producción,
            liberaciones de Calidad y entregas que están vinculadas a cada OV.
            Cada OP y LP conserva su propio estado para mostrar avances
            parciales.
          </p>
          <div className={s.tableWrap}>
            <table>
              <thead>
                <tr>
                  {[
                    "Orden",
                    "Cliente",
                    "Confirmación / creación",
                    "Compra",
                    "Importe",
                    "Cumplimiento",
                    "Acciones",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(ordenes as OrdenVentaVista[])
                  .filter(
                    (o) => {
                      const fechaOrden = o.fecha_confirmacion ?? o.creado_en;
                      return (!q ||
                        o.cliente.nombre
                          .toLowerCase()
                          .includes(q.toLowerCase())) &&
                      (!desde || fechaOrden.slice(0, 10) >= desde) &&
                      (!hasta || fechaOrden.slice(0, 10) <= hasta);
                    },
                  )
                  .map((o) => (
                    <tr key={o.id}>
                      <td>#{o.id}</td>
                      <td>{o.cliente.nombre}</td>
                      <td>
                        {o.fecha_confirmacion
                          ? fecha(o.fecha_confirmacion)
                          : `Pendiente · creada ${fecha(o.creado_en)}`}
                      </td>
                      <td>{o.tipo_compra}</td>
                      <td>{dinero(o.importe_total, o.moneda)}</td>
                      <td className={s.fulfillmentCell}>
                        {(() => {
                          const c = o.cumplimiento;
                          const pasos = c?.pasos ?? [];
                          const lotes = c?.lotes ?? { total: 0, liberados: 0 };
                          return (
                            <>
                              <div className={s.fulfillmentSummary}>
                                <span
                                  className={s.fulfillmentStatus}
                                  data-state={c?.estado ?? o.estado}
                                >
                                  {c?.etiqueta ?? nombre(o.estado)}
                                </span>
                                <small>OV: {nombre(o.estado)}</small>
                                <small>
                                  {c?.ordenes.activas ?? 0} OP activas ·{" "}
                                  {lotes.liberados} de {lotes.total} LP
                                  liberados
                                  {" · "}
                                  {c?.porcentaje_entregado ?? 0}% entregado
                                </small>
                              </div>
                              <div className={s.fulfillmentAmounts}>
                                <span>
                                  Solicitado:{" "}
                                  {cantidad(c?.cantidad_solicitada, o.unidad)}
                                </span>
                                <span>
                                  Producto terminado asignado:{" "}
                                  {cantidad(
                                    c?.cantidad_producto_terminado_asignada,
                                    o.unidad,
                                  )}
                                  {" · "}
                                  {c?.porcentaje_producto_terminado_asignado ?? 0}%
                                </span>
                                <span>
                                  Pendiente de asignar:{" "}
                                  {cantidad(
                                    c?.cantidad_producto_terminado_pendiente,
                                    o.unidad,
                                  )}
                                </span>
                                <span>
                                  Entregado:{" "}
                                  {cantidad(c?.cantidad_entregada, o.unidad)}
                                </span>
                                <span>
                                  Despachado:{" "}
                                  {cantidad(c?.cantidad_despachada, o.unidad)}
                                </span>
                              </div>
                              <div className={s.fulfillmentSteps}>
                                {pasos.map((p) => (
                                  <span
                                    key={p.key}
                                    className={s.fulfillmentStep}
                                    data-state={p.estado}
                                    title={p.detalle}
                                  >
                                    {p.label}
                                  </span>
                                ))}
                              </div>
                              <details className={s.fulfillmentDetails}>
                                <summary>
                                  Ver detalle por recepción, OP, LP y entrega
                                </summary>
                                <div className={s.fulfillmentGroups}>
                                  <section>
                                    <h4>Ingreso a planta y checklist</h4>
                                    {c?.recepciones?.length ? (
                                      c.recepciones.map((r) => (
                                        <article
                                          className={s.fulfillmentRecord}
                                          key={r.id}
                                        >
                                          <strong>
                                            Recepción {r.folio || `#${r.id}`} ·{" "}
                                            {nombre(r.estado_checklist)}
                                          </strong>
                                          <small>
                                            Llegada: {fecha(r.fecha_llegada)} ·{" "}
                                            {r.contenedores.length}{" "}
                                            contenedor(es) · {r.incidencias}{" "}
                                            incidencia(s)
                                            {r.reviso_nombre
                                              ? ` · Revisó: ${r.reviso_nombre}`
                                              : ""}
                                          </small>
                                          {r.contenedores.length > 0 && (
                                            <ul>
                                              {r.contenedores.map((k) => {
                                                const danos = [
                                                  k.tapa_valvula &&
                                                    "tapa/válvula",
                                                  k.rejilla_danada && "rejilla",
                                                  k.base_danada && "base",
                                                  k.derrame && "derrame",
                                                ].filter(Boolean);
                                                return (
                                                  <li key={k.no_consecutivo}>
                                                    Contenedor{" "}
                                                    {k.numero_contenedor ||
                                                      k.no_consecutivo}
                                                    :{" "}
                                                    {danos.length
                                                      ? danos.join(", ")
                                                      : "sin daños registrados"}
                                                    {k.observaciones
                                                      ? ` · ${k.observaciones}`
                                                      : ""}
                                                  </li>
                                                );
                                              })}
                                            </ul>
                                          )}
                                        </article>
                                      ))
                                    ) : (
                                      <p className={s.fulfillmentEmpty}>
                                        {o.tipo_venta ===
                                        "SERVICIO_REGENERACION"
                                          ? "No hay recepción vinculada a esta OV. Si se usa inventario existente, el avance de producción se muestra por separado."
                                          : "Esta orden no requiere una recepción de material por regeneración."}
                                      </p>
                                    )}
                                  </section>
                                  <section>
                                    <h4>Órdenes de producción y lotes</h4>
                                    {o.ordenes_produccion.length ? (
                                      o.ordenes_produccion.map((p) => (
                                        <article
                                          className={s.fulfillmentRecord}
                                          key={p.id_Orden_Produc}
                                        >
                                          <strong>
                                            OP{" "}
                                            {p.no_Orden_Produc ||
                                              `#${p.id_Orden_Produc}`}{" "}
                                            · {nombre(p.estado_Plan)}
                                          </strong>
                                          <small>
                                            {cantidad(
                                              p.cantidad_Planificada,
                                              p.unidad,
                                            )}{" "}
                                            planificados · Producto terminado aportado:{" "}
                                            {cantidad(
                                              p.cantidad_producto_terminado,
                                              p.unidad,
                                            )}{" "}
                                            ·{" "}
                                            {p.linea_Produccion || "Sin línea"}
                                          </small>
                                          {p.lotes_produccion.length ? (
                                            <ul className={s.productionLots}>
                                              {p.lotes_produccion.map((l) => (
                                                <li key={l.id_Lote_Produccion}>
                                                  <strong>
                                                    LP{" "}
                                                    {l.no_Lote ||
                                                      `provisional #${l.id_Lote_Produccion}`}
                                                  </strong>
                                                  <span>
                                                    Producción:{" "}
                                                    {nombre(l.estado)} ·
                                                    Calidad:{" "}
                                                    {nombre(l.estado_Calida)}
                                                    {l.tanque_id
                                                      ? ` · Tanque #${l.tanque_id}`
                                                      : ""}
                                                    {l.cantidad_Cargada !== null
                                                      ? ` · Carga ${cantidad(l.cantidad_Cargada, p.unidad)}`
                                                      : ""}
                                                  </span>
                                                  <span>
                                                    Despachado{" "}
                                                    {cantidad(
                                                      l.cumplimiento_entrega
                                                        ?.cantidad_despachada,
                                                      p.unidad,
                                                    )}{" "}
                                                    · recibido por cliente{" "}
                                                    {cantidad(
                                                      l.cumplimiento_entrega
                                                        ?.cantidad_entregada,
                                                      p.unidad,
                                                    )}
                                                  </span>
                                                  {l.muestras.length > 0 && (
                                                    <small>
                                                      Muestras:{" "}
                                                      {l.muestras
                                                        .map(
                                                          (m) =>
                                                            `${m.no_Muestra || `#${m.id_Muestra}`} (${nombre(m.estado_Muestra)})`,
                                                        )
                                                        .join(" · ")}
                                                    </small>
                                                  )}
                                                  {l.observaciones_Calidad && (
                                                    <small>
                                                      Observaciones de Calidad:{" "}
                                                      {l.observaciones_Calidad}
                                                    </small>
                                                  )}
                                                </li>
                                              ))}
                                            </ul>
                                          ) : (
                                            <p className={s.fulfillmentEmpty}>
                                              Esta OP todavía no tiene LP.
                                            </p>
                                          )}
                                        </article>
                                      ))
                                    ) : (
                                      <p className={s.fulfillmentEmpty}>
                                        Todavía no hay OP vinculadas.
                                      </p>
                                    )}
                                  </section>
                                  <section>
                                    <h4>Entregas logísticas</h4>
                                    {o.entregas.length ? (
                                      o.entregas.map((e) => (
                                        <article
                                          className={s.fulfillmentRecord}
                                          key={e.id_Entrega}
                                        >
                                          <strong>
                                            {e.folio} ·{" "}
                                            {nombre(e.estado_entrega)}
                                          </strong>
                                          <small>
                                            Programada:{" "}
                                            {fecha(e.fecha_programada)} ·
                                            salida:{" "}
                                            {fecha(e.fecha_Salida_Transporte)} ·
                                            entrega:{" "}
                                            {fecha(e.fecha_Entrega_Cliente)}
                                            {` · Destino: ${e.destino}`}
                                            {e.transportista
                                              ? ` · Transportista: ${e.transportista.nombre}`
                                              : ""}
                                            {e.recibido_por
                                              ? ` · Recibió: ${e.recibido_por}`
                                              : ""}
                                          </small>
                                          {e.detalles.length ? (
                                            <ul>
                                              {e.detalles.map((d) => (
                                                <li key={d.id}>
                                                  {d.lote?.lote_produccion_id
                                                    ? `LP #${d.lote.lote_produccion_id}`
                                                    : `Inventario ${d.lote?.folio ?? "sin lote"}`}
                                                  {": "}
                                                  {cantidad(
                                                    d.cantidad,
                                                    o.unidad,
                                                  )}{" "}
                                                  despachados ·{" "}
                                                  {cantidad(
                                                    d.cantidad_recibida,
                                                    o.unidad,
                                                  )}{" "}
                                                  recibidos
                                                  {d.observaciones
                                                    ? ` · ${d.observaciones}`
                                                    : ""}
                                                </li>
                                              ))}
                                            </ul>
                                          ) : (
                                            <p className={s.fulfillmentEmpty}>
                                              Sin partidas registradas.
                                            </p>
                                          )}
                                        </article>
                                      ))
                                    ) : (
                                      <p className={s.fulfillmentEmpty}>
                                        Todavía no hay entregas registradas.
                                      </p>
                                    )}
                                  </section>
                                </div>
                              </details>
                            </>
                          );
                        })()}
                      </td>
                      <td>
                        {o.oportunidad_id && (
                          <button
                            onClick={() => {
                              setVista("oportunidades");
                              void ejecutar(() => abrir(o.oportunidad_id!));
                            }}
                          >
                            Oportunidad
                          </button>
                        )}
                        {o.estado === "BORRADOR" && (
                          <button
                            className={s.primary}
                            onClick={() => void ejecutar(async () => {
                              const disponibles = await pedir(`${base}/cuentas/${o.persona_id}/pedidos-preparacion-disponibles`, undefined, "GET");
                              setDetallesPreparacion((disponibles.data ?? []).flatMap((pedido: any) => pedido.detalles.map((detalle: any) => ({ ...detalle, pedido: { folio: pedido.folio } }))));
                              setOv(o);
                              setForm("confirmarOV");
                            }, "Avisos disponibles consultados")}
                          >
                            Completar y confirmar OV
                          </button>
                        )}
                        {o.estado !== "CANCELADA" && (
                          <>
                            {o.estado === "CONFIRMADA" && (
                              <button
                                onClick={() => {
                                  setOv(o);
                                  setForm("produccion");
                                }}
                              >
                                Crear otra OP / reservar materiales
                              </button>
                            )}
                            <button
                              onClick={() => {
                                setOv(o);
                                setForm("cancelarOrden");
                              }}
                            >
                              Cancelar
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {vista === "irfm" && <IrfmPanel area="ventas" />}
      {vista === "muestras" && (
        <>
          <p className={s.help}>
            Solicita un servicio técnico aquí o registra un proyecto desde su oportunidad. Para muestras anteriores,
            abre una oportunidad de la misma cuenta y usa “Vincular muestra
            anterior”.
          </p>
          <MuestrasID area="ventas" />
        </>
      )}
    </main>
  );
}
