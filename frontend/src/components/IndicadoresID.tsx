"use client";
import { useState, FormEvent } from "react";
import { pedir } from "@/utils/api";
import {
  boton,
  campo,
  errorTexto,
  fila,
  hora,
  ruta,
  tipos,
} from "./SolicitudID";
import styles from "./MuestrasID.module.css";
const num = (n: number | null, unidad = "") =>
  n == null
    ? "—"
    : n.toLocaleString("es-MX", { maximumFractionDigits: 2 }) + unidad;
const hoy = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Mexico_City" }).format(
    new Date(),
  );
const titulos: Record<string, string> = {
  recibidas: "Recibidas",
  concluidas: "Concluidas",
  efectivas: "Horas efectivas",
  atencion: "Atención media (h)",
  estandar: "Dentro del estándar",
  entrega: "Entrega a tiempo",
  viabilidad: "Viabilidad comercial",
  reprocesos: "Ciclos adicionales",
  pendientes: "Solicitudes pendientes",
  muestrasPendientes: "Muestras pendientes",
  cobrables: "Recibidas cobrables",
};
export default function IndicadoresID({
  abrir,
}: {
  abrir: (id: number) => void;
}) {
  const [r, setR] = useState<any>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function consultar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const d = new FormData(e.currentTarget);
    const desde = new Date(d.get("desde") + "T00:00:00-06:00"),
      hasta = new Date(d.get("hasta") + "T00:00:00-06:00");
    hasta.setUTCDate(hasta.getUTCDate() + 1);
    try {
      const q = new URLSearchParams({
        desde: desde.toISOString(),
        hasta: hasta.toISOString(),
        horas: String(d.get("horas")),
      });
      const data = await pedir(ruta + "/bitacora?" + q, undefined, "GET");
      setR({
        ...data,
        periodo: d.get("desde") + " al " + d.get("hasta"),
        horas: d.get("horas"),
      });
    } catch (err) {
      setError(errorTexto(err));
    } finally {
      setBusy(false);
    }
  }
  async function exportar() {
    setBusy(true);
    setError("");
    try {
      const { libroID } = await import("./libroID");
      const buffer = await libroID(r);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([buffer], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      a.download = "Bitacora-ID-" + r.periodo.replaceAll(" ", "-") + ".xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (err) {
      setError(errorTexto(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <h2 className="text-lg font-semibold">
        Solicitudes, indicadores y bitácoras de I+D
      </h2>
      <form className={fila + " mt-4"} onSubmit={consultar}>
        <label>
          Desde
          <input
            className={campo}
            type="date"
            name="desde"
            defaultValue={hoy().slice(0, 7) + "-01"}
            required
          />
        </label>
        <label>
          Hasta
          <input
            className={campo}
            type="date"
            name="hasta"
            defaultValue={hoy()}
            required
          />
        </label>
        <label>
          Horas disponibles por persona en el periodo
          <input
            className={campo}
            type="number"
            step=".1"
            min=".1"
            name="horas"
            placeholder="Opcional para calcular carga"
          />
        </label>
        <button className={boton} disabled={busy}>
          Consultar
        </button>
        {r && (
          <button type="button" disabled={busy} onClick={exportar}>
            Exportar Excel
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      {r && (
        <div className="space-y-5 mt-5">
          <h3>Actividad del {r.periodo} · hora de México</h3>
          <div className={styles.stats}>
            {Object.entries(titulos).map(([k, n]) => (
              <div className={styles.stat} key={k}>
                <div>
                  <span>{n}</span>
                  <strong>
                    {num(
                      r.kpi[k],
                      ["estandar", "entrega", "viabilidad"].includes(k)
                        ? "%"
                        : "",
                    )}
                  </strong>
                </div>
              </div>
            ))}
          </div>
          <p className={styles.scope}>
            Se unen los intervalos simultáneos por persona y equipo. Los
            pendientes corresponden a las solicitudes abiertas al consultar. Las
            horas de equipo disponibles excluyen mantenimiento y calibración. Un
            guion indica que faltan datos para el cálculo.
          </p>
          <h3>
            Personal ·{" "}
            {r.horas
              ? r.horas + " h disponibles por persona"
              : "sin jornada indicada"}
          </h3>
          <div className="overflow-auto">
            <table className="w-full">
              <thead>
                <tr>
                  {[
                    "Laboratorista",
                    "Asignadas",
                    "Horas previstas",
                    "Horas efectivas",
                    "Terminadas",
                    "Análisis/h",
                    "Carga",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.personas.map((p: any) => (
                  <tr key={p.id}>
                    <td>{p.nombre}</td>
                    <td>{p.asignadas}</td>
                    <td>{num(p.previstas)}</td>
                    <td>{num(p.efectivas)}</td>
                    <td>{p.realizadas}</td>
                    <td>{num(p.productividad)}</td>
                    <td>{num(p.carga, "%")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid md:grid-cols-2 gap-6">
            <div>
              <h3>Frecuencia de ejecuciones terminadas</h3>
              {r.frecuencia.map((x: any) => (
                <div key={x.nombre} className="my-3">
                  {x.nombre} · {x.total}
                  <div
                    className="rounded h-2 mt-1 bg-cyan-500"
                    style={{
                      width: (100 * x.total) / r.frecuencia[0].total + "%",
                    }}
                  />
                </div>
              ))}
            </div>
            <div>
              <h3>Utilización de equipos</h3>
              {r.equipos.map((x: any) => (
                <div key={x.id} className="my-3">
                  {x.nombre} · {num(x.utilizacion, "%")}
                  <small>
                    {num(x.ocupadas)} h de {num(x.disponibles)} disponibles ·{" "}
                    {num(x.paro)} h de paro
                  </small>
                  <div className="bg-slate-700 rounded">
                    <div
                      className="bg-teal-400 rounded h-2 mt-1"
                      style={{ width: (x.utilizacion || 0) + "%" }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <h3>
            Solicitudes con actividad o pendientes · {r.solicitudes.length}
          </h3>
          <div className="overflow-auto max-h-96">
            <table className="w-full">
              <thead>
                <tr>
                  {[
                    "Solicitud",
                    "Cliente",
                    "Tipo",
                    "Prioridad",
                    "Muestras",
                    "Liberación",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.solicitudes.map((s: any) => (
                  <tr key={s.id}>
                    <td>
                      <button onClick={() => abrir(s.muestras[0].id_Muestra)}>
                        {s.folio}
                      </button>
                    </td>
                    <td>
                      {s.muestras[0].personas_muestras_cliente_idTopersonas
                        ?.nombre || "Interno"}
                    </td>
                    <td>{tipos[s.trabajo]}</td>
                    <td>
                      {Array.from(
                        new Set(
                          s.muestras.map((m: any) =>
                            m.id_cobrable
                              ? "AA"
                              : m.oportunidad_id
                                ? "A"
                                : s.prioridad === "BAJA"
                                  ? "C"
                                  : s.prioridad === "MEDIA"
                                    ? "B"
                                    : "A",
                          ),
                        ),
                      ).join(" / ")}
                    </td>
                    <td>{s.muestras.length}</td>
                    <td>
                      {s.liberada_en
                        ? hora(s.liberada_en)
                        : s.dictamen === "ESPERA_IRFM"
                          ? "En espera de IRFM"
                          : "Pendiente"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
