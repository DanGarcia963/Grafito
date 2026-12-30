"use client";
import { FormEvent, useState, useEffect } from "react";
import { apiFetch, API_URL, pedir } from "@/utils/api";
import {
  ruta,
  tipos,
  campo,
  grid,
  boton,
  fila,
  hora,
  errorTexto,
  subir,
  Productos,
  Unidad,
} from "./SolicitudID";
import IrfmReportesPdf from "./IrfmReportesPdf";
import { descargarCrm } from "./CrmReportes";
type Paso = {
  proceso_id: string | number;
  etapa: string;
  asignado_id?: string | number;
};
type Accion = (accion: string, datos?: Record<string, unknown>) => void;
const etapas = ["PRELIMINAR", "PROCESAMIENTO", "FINAL"];
const campos = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
const estado = (m: any) =>
  m.estado_Muestra === "PENDIENTE" && m.fecha_ingreso_laboratorio
    ? "RECIBIDA"
    : m.estado_Muestra.replaceAll("_", " ");
function Asignar({ cat, valor }: { cat: any; valor?: number }) {
  return (
    <select name="asignado_id" className={campo} defaultValue={valor || ""}>
      <option value="">Quien inicie el análisis</option>
      {cat.personas.map((p: any) => (
        <option key={p.id_Persona} value={p.id_Persona}>
          {p.nombre}
        </option>
      ))}
    </select>
  );
}
function Plan({
  cat,
  tipo,
  inicial,
  guardar,
  editar = false,
}: {
  cat: any;
  tipo: string;
  inicial: any[];
  guardar: (pasos: Paso[], form: Record<string, unknown>) => void;
  editar?: boolean;
}) {
  const [lista, setLista] = useState<Paso[]>(inicial),
    [paquete, setPaquete] = useState<any>(null);
  const opciones = cat.paquetes.filter(
    (p: any) => editar || (p.activo && p.trabajo === tipo),
  );
  function elegir(id: string) {
    const p = opciones.find((p: any) => p.id === Number(id));
    setPaquete(p);
    setLista(p?.pasos || inicial);
  }
  return (
    <div className="space-y-3">
      <label>
        Paquete de trabajo
        <select
          className={campo}
          onChange={(e) => elegir(e.target.value)}
          value={paquete?.id || ""}
        >
          <option value="">
            {editar ? "Nuevo paquete" : "Plan personalizado"}
          </option>
          {opciones.map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.nombre}
              {!p.activo ? " · Inactivo" : ""}
            </option>
          ))}
        </select>
      </label>
      <form
        key={paquete?.id || 0}
        onSubmit={(e) => {
          const b = campos(e);
          guardar(lista, { ...b, id: paquete?.id, activo: b.activo === "on" });
        }}
        className="space-y-3"
      >
        {editar && (
          <div className={fila}>
            <label>
              Nombre
              <input
                className={campo}
                name="nombre"
                required
                defaultValue={paquete?.nombre}
              />
            </label>
            <label>
              Trabajo
              <select
                name="trabajo"
                defaultValue={paquete?.trabajo}
                className={campo}
              >
                {Object.entries(tipos).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                name="activo"
                defaultChecked={paquete?.activo ?? true}
              />{" "}
              Activo
            </label>
          </div>
        )}
        {lista.map((p, j) => {
          const cambiar = (x: Partial<Paso>) =>
            setLista(lista.map((v, k) => (j === k ? { ...v, ...x } : v)));
          return (
            <div
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
              key={j}
            >
              <label>
                Etapa
                <select
                  value={p.etapa}
                  className={campo}
                  onChange={(e) =>
                    cambiar({ etapa: e.target.value, proceso_id: "" })
                  }
                >
                  {etapas.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
              <label>
                Proceso o análisis
                <select
                  required
                  className={campo}
                  value={p.proceso_id}
                  onChange={(e) => cambiar({ proceso_id: e.target.value })}
                >
                  <option value="">Selecciona</option>
                  {cat.procesos
                    .filter(
                      (x: any) =>
                        x.activo &&
                        (x.tipo !== "PROCESAMIENTO" ||
                          p.etapa === "PROCESAMIENTO"),
                    )
                    .map((x: any) => (
                      <option key={x.id} value={x.id}>
                        {x.nombre}
                      </option>
                    ))}
                </select>
              </label>
              {!editar && (
                <label>
                  Responsable
                  <select
                    value={p.asignado_id || ""}
                    className={campo}
                    onChange={(e) => cambiar({ asignado_id: e.target.value })}
                  >
                    <option value="">Quien lo inicie</option>
                    {cat.personas.map((x: any) => (
                      <option key={x.id_Persona} value={x.id_Persona}>
                        {x.nombre}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                onClick={() => setLista(lista.filter((_, k) => k !== j))}
              >
                Quitar
              </button>
            </div>
          );
        })}
        <div className={fila}>
          <button
            type="button"
            onClick={() =>
              setLista([
                ...lista,
                { etapa: lista.at(-1)?.etapa || etapas[0], proceso_id: "" },
              ])
            }
          >
            + Agregar paso
          </button>
          <button disabled={!lista.length} className={boton}>
            {editar ? "Guardar paquete" : "Guardar plan"}
          </button>
        </div>
      </form>
    </div>
  );
}
export function RecursosID({ procesos }: { procesos: any[] }) {
  const [cat, setCat] = useState<any>(),
    [eq, setEq] = useState<any>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [ok, setOk] = useState("");
  const cargar = () =>
    pedir(ruta + "/catalogo", undefined, "GET")
      .then(setCat)
      .catch((e) => setError(errorTexto(e)));
  async function guardar(path: string, body: unknown) {
    setError("");
    setOk("");
    setBusy(true);
    try {
      await pedir(ruta + "/" + path, body, "PUT");
      await cargar();
      setEq(null);
      setOk("Catálogo actualizado");
    } catch (e) {
      setError(errorTexto(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void cargar();
      }}
    >
      <summary>Equipos y paquetes de trabajo</summary>
      {cat && (
        <fieldset disabled={busy} className="space-y-4 mt-4">
          <details>
            <summary>Paquetes configurables</summary>
            <Plan
              cat={{ ...cat, procesos }}
              editar
              tipo=""
              inicial={[]}
              guardar={(pasos, b) => guardar("paquetes", { ...b, pasos })}
            />
          </details>
          <div className={fila}>
            {cat.equipos.map((x: any) => (
              <button key={x.id} onClick={() => setEq(x)}>
                {x.codigo} · {x.nombre} · {x.estado} · {x._count.tramos}/
                {x.capacidad}
              </button>
            ))}
            <button onClick={() => setEq(null)}>+ Nuevo equipo</button>
          </div>
          <form
            key={eq?.id || 0}
            className="space-y-3"
            onSubmit={(e) => {
              const d = campos(e);
              void guardar("equipos", {
                ...d,
                id: eq?.id,
                procesos: new FormData(e.currentTarget).getAll("procesos"),
              });
            }}
          >
            <h3>{eq ? "Editar equipo" : "Alta de equipo"}</h3>
            <div className="grid sm:grid-cols-3 gap-3">
              {Object.entries({
                codigo: "Código",
                nombre: "Nombre",
                marca: "Marca",
                modelo: "Modelo",
                area: "Área",
                capacidad: "Capacidad simultánea",
              }).map(([k, t]) => (
                <label key={k}>
                  {t}
                  <input
                    className={campo}
                    required={!["marca", "modelo"].includes(k)}
                    name={k}
                    type={k === "capacidad" ? "number" : "text"}
                    min={1}
                    max={100}
                    defaultValue={
                      eq?.[k] ??
                      (k === "area" ? "I+D" : k === "capacidad" ? 1 : "")
                    }
                  />
                </label>
              ))}
              <label>
                Estado
                <select
                  name="estado"
                  className={campo}
                  defaultValue={eq?.estado}
                >
                  {["DISPONIBLE", "MANTENIMIENTO", "CALIBRACION"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </div>
            <p>Procesos compatibles</p>
            <div className={fila}>
              {procesos
                .filter((p) => p.activo)
                .map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      name="procesos"
                      value={p.id}
                      defaultChecked={eq?.procesos.includes(p.id)}
                    />{" "}
                    {p.nombre}
                  </label>
                ))}
            </div>
            <button className={boton}>Guardar equipo</button>
          </form>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      {ok && <p role="status">{ok}</p>}
    </details>
  );
}
function Formulacion({
  productos,
  accion,
}: {
  productos: any[];
  accion: Accion;
}) {
  const [filas, setFilas] = useState([0]);
  return (
    <details>
      <summary>Registrar prueba de formulación</summary>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          const d = campos(e);
          accion("formulacion", {
            ...d,
            materiales: filas.map((j) => ({
              producto_id: d["producto" + j],
              tipo: d["tipo" + j],
              cantidad: d["cantidad" + j],
              unidad: d["unidad" + j],
            })),
          });
        }}
      >
        <div className={fila}>
          {["inicial", "final"].map((n) => (
            <label key={n}>
              Aceite {n}
              <input
                name={n}
                required
                type="number"
                min=".0001"
                step=".0001"
                className={campo}
              />
            </label>
          ))}
          <label>
            Unidad
            <Unidad />
          </label>
        </div>
        {filas.map((j) => (
          <div className={fila} key={j}>
            <label>
              Material
              <Productos productos={productos} nombre={"producto" + j} />
            </label>
            <label>
              Tipo
              <select name={"tipo" + j} className={campo}>
                <option value="BASICO">Básico</option>
                <option>ADITIVO</option>
              </select>
            </label>
            <label>
              Cantidad
              <input
                required
                type="number"
                min=".0001"
                step=".0001"
                name={"cantidad" + j}
                className={campo}
              />
            </label>
            <label>
              Unidad
              <Unidad nombre={"unidad" + j} />
            </label>
            {j > 0 && (
              <button
                type="button"
                onClick={() => setFilas(filas.filter((n) => n !== j))}
              >
                Quitar
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={() => setFilas([...filas, Math.max(...filas) + 1])}
        >
          + Material
        </button>
        <label className="block">
          Resultado de la prueba
          <textarea required name="resultado" className={campo} />
        </label>
        <button className={boton}>Guardar prueba</button>
      </form>
    </details>
  );
}
function Ejecucion({
  p,
  cat,
  operar,
  cerrado,
}: {
  p: any;
  cat: any;
  operar: Accion;
  cerrado: boolean;
}) {
  const accion: Accion = (a, b) => operar(a, { ...b, ejecucion_id: p.id });
  const activo = (tipo: string) =>
    p.tramos.find((t: any) => !t.fin && t.tipo === tipo);
  const equipo = activo("EQUIPO"),
    pausa = activo("ESPERA"),
    persona = activo("PERSONA");
  return (
    <article className="rounded-xl border border-slate-700 p-4 space-y-3">
      <div className="flex flex-wrap justify-between gap-3">
        <b>
          {p.orden}. {p.nombre}
        </b>
        <span className="text-cyan-400">
          {p.fin
            ? "Terminado"
            : pausa
              ? "En pausa"
              : equipo && !persona
                ? "Equipo autónomo"
                : p.inicio
                  ? "En curso"
                  : p.disponible_desde
                    ? "Disponible"
                    : "En espera de la etapa anterior"}
        </span>
      </div>
      <p>
        Responsable · {p.asignado?.nombre || "Sin asignar"} &nbsp; Ejecución ·{" "}
        {p.ejecutor?.nombre || "—"} &nbsp; Estándar ·{" "}
        {p.estandar_segundos ? p.estandar_segundos / 60 + " min" : "—"}
      </p>
      {!p.inicio && !cerrado && (
        <form className={fila} onSubmit={(e) => accion("asignar", campos(e))}>
          <label>
            Asignar a<Asignar cat={cat} valor={p.asignado_id} />
          </label>
          <button>Asignar</button>
          <button
            type="button"
            className={boton}
            disabled={!p.disponible_desde}
            onClick={() => accion("iniciar")}
          >
            Iniciar
          </button>
        </form>
      )}
      {p.inicio && (
        <p className="text-xs">
          Inicio · {hora(p.inicio)} &nbsp; Fin · {hora(p.fin)} &nbsp;{" "}
          {p.observaciones} {p.resultado} {p.valor} {p.unidad}
        </p>
      )}
      {!cerrado && p.inicio && !p.fin && (
        <>
          <div className={fila}>
            {persona ? (
              <form
                className={fila}
                onSubmit={(e) => accion("pausar", campos(e))}
              >
                <label>
                  Motivo de pausa
                  <input name="motivo" required className={campo} />
                </label>
                <button>Pausar y liberar equipo</button>
              </form>
            ) : (
              <button onClick={() => accion("reanudar")}>
                Reanudar intervención
              </button>
            )}
            {equipo ? (
              <>
                <span>{equipo.equipo.nombre}</span>
                {persona && (
                  <>
                    <button onClick={() => accion("autonomo")}>
                      Dejar equipo trabajando solo
                    </button>
                    <button onClick={() => accion("desocupar")}>
                      Liberar equipo
                    </button>
                  </>
                )}
              </>
            ) : (
              persona && (
                <form
                  className={fila}
                  onSubmit={(e) => accion("ocupar", campos(e))}
                >
                  <label>
                    Equipo
                    <select className={campo} required name="equipo_id">
                      <option value="">Selecciona equipo</option>
                      {cat.equipos
                        .filter((x: any) => x.procesos.includes(p.proceso_id))
                        .map((x: any) => (
                          <option
                            key={x.id}
                            value={x.id}
                            disabled={x.estado !== "DISPONIBLE"}
                          >
                            {x.codigo} · {x.nombre} · {x.estado}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button>Ocupar equipo</button>
                </form>
              )
            )}
          </div>
          {!pausa && (
            <form
              className="space-y-3"
              onSubmit={(e) => accion("terminar", campos(e))}
            >
              <label>
                Observaciones o resultado opcional
                <input name="observaciones" className={campo} />
              </label>
              <details>
                <summary>Resultado numérico · Beta opcional</summary>
                <div className={fila}>
                  <label>
                    Valor
                    <input
                      type="number"
                      step="any"
                      name="valor"
                      className={campo}
                    />
                  </label>
                  <label>
                    Unidad
                    <input name="unidad" className={campo} />
                  </label>
                </div>
              </details>
              <button className={boton}>Terminar {p.nombre}</button>
            </form>
          )}
        </>
      )}
      {p.fin &&
        (p.validado_en ? (
          <p>
            Validó {p.validado_por} · {hora(p.validado_en)}
          </p>
        ) : (
          !cerrado && (
            <button onClick={() => accion("validar")}>Validar resultado</button>
          )
        ))}
      {p.tramos.length > 0 && (
        <details>
          <summary>Intervenciones y pausas</summary>
          {p.tramos.map((t: any) => (
            <p key={t.id}>
              {t.tipo} · {t.usuario} {t.equipo?.codigo} · {hora(t.inicio)} —{" "}
              {hora(t.fin)} {t.motivo}
            </p>
          ))}
        </details>
      )}
      {p.pruebas.map((f: any) => (
        <p key={f.id}>
          Prueba {f.prueba} · {f.usuario} · {hora(f.fecha)} · {f.inicial} →{" "}
          {f.final} {f.unidad} ·{" "}
          {f.materiales
            .map(
              (m: any) =>
                m.tipo + " " + m.nombre + " " + m.cantidad + " " + m.unidad,
            )
            .join(", ")}{" "}
          · {f.resultado}
        </p>
      ))}
      {p.etapa === "PROCESAMIENTO" && p.inicio && !cerrado && (
        <Formulacion
          key={p.pruebas.length}
          productos={cat.productos}
          accion={accion}
        />
      )}
    </article>
  );
}

function Contratipo({ cat, operar }: { cat: any; operar: Accion }) {
  const [tipo, setTipo] = useState("EQUIVALENTE"),
    [base, setBase] = useState("");
  const p = cat.productos.find((x: any) => x.id_Produc_Mater === Number(base));
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => operar("contratipo", campos(e))}
    >
      <h3>Comparación de contratipo</h3>
      <div className={grid}>
        <label>
          Propuesta
          <select
            name="tipo"
            className={campo}
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
          >
            <option value="EQUIVALENTE">Equivalente existente</option>
            <option value="AJUSTE">Ajuste de producto</option>
            <option value="DESARROLLO">Nuevo desarrollo</option>
          </select>
        </label>
        {tipo !== "DESARROLLO" && (
          <label>
            Producto de referencia
            <select
              required
              value={base}
              className={campo}
              name="producto_id"
              onChange={(e) => setBase(e.target.value)}
            >
              <option value="">Comparar con…</option>
              {cat.productos.map((x: any) => (
                <option key={x.id_Produc_Mater} value={x.id_Produc_Mater}>
                  {x.nombre_Producto}
                </option>
              ))}
            </select>
          </label>
        )}
        {tipo !== "EQUIVALENTE" && (
          <>
            <label>
              Nombre del producto nuevo
              <input required name="nombre" className={campo} />
            </label>
            <label>
              Unidad
              <select name="unidad" className={campo}>
                <option>Litros</option>
                <option>Kilogramos</option>
              </select>
            </label>
          </>
        )}
      </div>
      {tipo !== "DESARROLLO" && p && (
        <p>
          {p.especificaciones_producto
            .map(
              (e: any) =>
                e.parametros_laboratorio.nombre_Parametro +
                " · " +
                (e.valor_Minimo ?? "—") +
                " a " +
                (e.valor_Maximo ?? "—") +
                " " +
                (e.parametros_laboratorio.UM || ""),
            )
            .join(" / ") || "Sin especificaciones registradas"}
        </p>
      )}
      <label>
        Comparación y validación técnica
        <textarea name="comparacion" required className={campo} />
      </label>
      <button>Guardar propuesta</button>
      <p>
        Al aprobar se usará la última propuesta del ciclo. Los ajustes y
        desarrollos se darán de alta automáticamente.
      </p>
    </form>
  );
}
export default function TrabajoID({
  area,
  m,
  procesos,
  actualizar,
  abrir,
}: {
  area: string;
  m: any;
  procesos: any[];
  actualizar: () => Promise<void>;
  abrir: (n: number) => void;
}) {
  const [data, setData] = useState<any>(),
    [catalogo, setCatalogo] = useState<any>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const path = "/muestras/" + m.id_Muestra;
  useEffect(() => {
    let vigente = true;
    Promise.all([
      pedir(ruta + path, undefined, "GET"),
      area === "id" ? pedir(ruta + "/catalogo", undefined, "GET") : null,
    ])
      .then(([r, c]) => {
        if (vigente) {
          setData(r.data);
          setCatalogo(c);
        }
      })
      .catch((e) => setError(errorTexto(e)));
    return () => {
      vigente = false;
    };
  }, [path, area, m]);
  async function guardar(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await actualizar();
    } catch (e) {
      setError(errorTexto(e));
    } finally {
      setBusy(false);
    }
  }
  const operar: Accion = (accion, datos = {}) =>
    void guardar(() => pedir(ruta + path + "/" + accion, datos));
  if (!data) return <p>{error || "Consultando solicitud…"}</p>;
  const s = data.solicitud_id_lab,
    cat = { ...catalogo, procesos },
    lab = area === "id";
  const historial = data.id_ejecuciones || [],
    ciclo = historial.at(-1)?.ciclo || 1;
  const lista = historial.filter((e: any) => e.ciclo === ciclo);
  const cerrado = ["APROBADO", "RECHAZADO"].includes(data.estado_Muestra);
  const fin = s.muestras.every((x: any) =>
    ["APROBADO", "RECHAZADO"].includes(x.estado_Muestra),
  );
  const complementos = s.muestras.flatMap((x: any) => x.solicitudes_irfm);
  const reporte = async (id: number, nombre: string) => {
    const r = await apiFetch(API_URL + ruta + "/reportes/" + id);
    if (!r.ok) throw new Error("Reporte no disponible");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = nombre;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  return (
    <fieldset disabled={busy} className="space-y-4 min-w-0">
      <div className="rounded-xl border border-cyan-700/60 p-4 space-y-3">
        <h3 className="font-semibold">
          {s.folio} · {tipos[s.trabajo]} ·{" "}
          {data.id_cobrable ? "Cobrable · AA" : s.prioridad}
        </h3>
        <p>{s.objetivo}</p>
        <p>{data.observaciones}</p>
        <p>
          Origen · {s.origen || "—"} &nbsp; Cantidad física ·{" "}
          {data.id_cantidad || "—"} {data.id_unidad} &nbsp; Compromiso ·{" "}
          {hora(s.compromiso)}
        </p>
        <div className={fila}>
          {s.muestras.map((x: any) => (
            <button
              key={x.id_Muestra}
              disabled={x.id_Muestra === m.id_Muestra}
              onClick={() => abrir(x.id_Muestra)}
            >
              {x.no_Muestra} · {estado(x)}
            </button>
          ))}
        </div>
        <strong className="block">
          {s.liberada_en
            ? (s.trabajo === "INTERNO" ? "Concluida" : "Liberada a Ventas") +
              " · " +
              hora(s.liberada_en)
            : s.dictamen === "ESPERA_IRFM"
              ? "Reporte de I+D recibido · esperando a IRFM"
              : fin
                ? "Dictámenes completos · falta el PDF de I+D"
                : "Pendiente de dictámenes"}
        </strong>
        {data.envio && (
          <p>
            Correo al vendedor ·{" "}
            {data.envio.enviado_en
              ? hora(data.envio.enviado_en)
              : data.envio.estado}
          </p>
        )}
        {complementos.some((x: any) => x.estado === "CANCELADA") &&
          !s.liberada_en && (
            <p>
              Para cada complemento cancelado se requiere una nueva solicitud de
              IRFM en la misma muestra.
            </p>
          )}
        {complementos.map((x: any) => (
          <div key={x.id}>
            IRFM · {x.no_muestra} ·{" "}
            {x.estado === "LIBERADA" ? "PDF recibido" : x.estado}
            {(lab || s.liberada_en) && (
              <IrfmReportesPdf
                id={x.id}
                estado={x.estado}
                editar={false}
                onActualizado={() => {}}
              />
            )}
          </div>
        ))}
        {s.reportes.map((r: any) => (
          <div key={r.id}>
            <button onClick={() => guardar(() => reporte(r.id, r.nombre))}>
              I+D · {r.nombre} · v{r.version}
            </button>{" "}
            {r.resumen}
          </div>
        ))}
        {!lab &&
          data.comerciales.map((r: any) => (
            <button
              key={r.id}
              onClick={() =>
                guardar(() => descargarCrm("reporte", r.id, r.nombre_archivo))
              }
            >
              I+D · {r.nombre_archivo} · v{r.version}
            </button>
          ))}
        {!lab &&
          s.liberada_en &&
          (s.enviada_cliente_en ? (
            <p>Envío al cliente registrado · {hora(s.enviada_cliente_en)}</p>
          ) : (
            <button
              onClick={() =>
                guardar(() =>
                  pedir(ruta + "/solicitudes/" + s.id + "/enviado-cliente", {}),
                )
              }
            >
              Confirmar que envié el reporte al cliente
            </button>
          ))}
      </div>
      {lab && data.fecha_ingreso_laboratorio && (
        <>
          {(!lista.some((p: any) => p.inicio) || cerrado) &&
            m.crm_oportunidades?.etapa !== "GANADA" && (
              <details open={!lista.length}>
                <summary>
                  {cerrado
                    ? "Abrir nuevo ciclo · invalida el dictamen y las cotizaciones vigentes"
                    : "Configurar plan de trabajo"}
                </summary>
                <Plan
                  key={ciclo + ":" + lista.length}
                  cat={cat}
                  tipo={s.trabajo}
                  inicial={lista}
                  guardar={(pasos) =>
                    operar(cerrado ? "nuevo-ciclo" : "plan", { pasos })
                  }
                />
              </details>
            )}
          {lista.length > 0 && (
            <>
              <h3 className="font-bold">
                Ciclo {ciclo} · {lista.filter((p: any) => p.fin).length} de{" "}
                {lista.length} terminados
              </h3>
              {etapas.map((t) => {
                const tareas = lista.filter((p: any) => p.etapa === t);
                return tareas.length ? (
                  <div className="space-y-2" key={t}>
                    <h4>{t}</h4>
                    {tareas.map((p: any) => (
                      <Ejecucion
                        key={p.id}
                        p={p}
                        cat={cat}
                        cerrado={cerrado}
                        operar={operar}
                      />
                    ))}
                  </div>
                ) : null;
              })}
            </>
          )}
          {lista.some((p: any) => p.valor != null) && (
            <details>
              <summary>Comparación antes y después · Beta</summary>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th>Análisis</th>
                      <th>Inicial</th>
                      <th>Final</th>
                      <th>Diferencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lista
                      .filter(
                        (p: any) => p.etapa === "PRELIMINAR" && p.valor != null,
                      )
                      .map((p: any) => {
                        const f = lista.findLast(
                          (x: any) =>
                            x.etapa === "FINAL" &&
                            x.proceso_id === p.proceso_id &&
                            x.unidad === p.unidad &&
                            x.valor != null,
                        );
                        return (
                          <tr key={p.id}>
                            <td>{p.nombre}</td>
                            <td>
                              {p.valor} {p.unidad}
                            </td>
                            <td>
                              {f ? f.valor : "—"} {f?.unidad}
                            </td>
                            <td>
                              {f
                                ? (
                                    Number(f.valor) - Number(p.valor)
                                  ).toLocaleString("es-MX", {
                                    maximumFractionDigits: 8,
                                  })
                                : "—"}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <small>
                Se compara el último valor final del mismo análisis y unidad.
              </small>
            </details>
          )}
          {ciclo > 1 && (
            <details>
              <summary>Historial de ciclos</summary>
              {historial
                .filter((e: any) => e.ciclo < ciclo)
                .map((p: any) => (
                  <div key={p.id}>
                    Ciclo {p.ciclo}
                    <Ejecucion p={p} cat={cat} cerrado operar={operar} />
                  </div>
                ))}
            </details>
          )}
          {data.id_contratipos.map((p: any) => (
            <p key={p.id}>
              Ciclo {p.ciclo} · {p.tipo} · {p.nombre}{" "}
              {p.producto_id ? " · Producto #" + p.producto_id : ""} ·{" "}
              {p.comparacion} · {p.usuario}
            </p>
          ))}
          {s.trabajo === "CONTRATIPO" && !cerrado && (
            <Contratipo cat={cat} operar={operar} />
          )}
          {!cerrado && lista.length > 0 && lista.every((p: any) => p.fin) && (
            <form
              className={fila}
              onSubmit={(e) => operar("dictamen", campos(e))}
            >
              <label>
                Dictamen
                <select
                  name="dictamen"
                  required
                  defaultValue=""
                  className={campo}
                >
                  <option value="">Selecciona</option>
                  <option value="APROBADO">Aprobado</option>
                  <option value="RECHAZADO">Rechazado</option>
                </select>
              </label>
              <label>
                Conclusiones
                <input name="observaciones" className={campo} />
              </label>
              <button className={boton}>Cerrar ciclo</button>
            </form>
          )}
          {fin && !data.oportunidad_id && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const d = new FormData(form);
                void guardar(async () => {
                  await subir("/solicitudes/" + s.id + "/reporte", d);
                  form.reset();
                });
              }}
            >
              <label>
                Conclusiones y recomendaciones
                <textarea required name="resumen" className={campo} />
              </label>
              <input
                required
                type="file"
                name="documento"
                accept="application/pdf"
              />
              <button className={boton}>
                Cargar PDF de I+D {s.reportes.length ? "· nueva versión" : ""}
              </button>
            </form>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="p-3">
          {error}
        </p>
      )}
    </fieldset>
  );
}
