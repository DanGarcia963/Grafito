"use client";

import { useEffect, useState } from "react";
import { tipos } from "./SolicitudID";

type Muestra = {
  id_Muestra: number;
  no_Muestra: string | null;
  estado_Muestra: string;
  prioridad_id?: string;
  id_cobrable?: boolean;
  caracterizacion?: string | null;
  solicitud_id_lab?: {
    folio: string;
    trabajo: string;
    creado_en?: string;
    liberada_en?: string | null;
    dictamen?: string | null;
  } | null;
  productos_materiales?: { nombre_Producto: string } | null;
  personas_muestras_cliente_idTopersonas?: { nombre: string } | null;
  registrado_laboratorio_en?: string | null;
  fecha_ingreso_laboratorio?: string | null;
  procesos_id?: { ciclo: number; fin?: string | null }[];
  cantidad_proyecto?: string | null;
  unidad_proyecto?: string | null;
  viabilidad_nombre?: string | null;
};

const colores: Record<string, string> = {
  AA: "bg-purple-100 text-purple-900",
  A: "bg-red-100 text-red-800",
  B: "bg-amber-100 text-amber-800",
  C: "bg-slate-100 text-slate-700",
};

export const botonID =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50";
export const primarioID =
  "rounded-md bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50";
export const tarjetaID = "rounded-xl border border-slate-200 bg-white p-4";
export const fechaID = (x?: string | null) =>
  x
    ? new Date(x).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })
    : "—";

export function estadoID(m: Muestra) {
  const s = m.solicitud_id_lab;
  if (s?.liberada_en)
    return {
      texto: s.trabajo === "INTERNO" ? "Concluida" : "Liberada",
      color: "bg-emerald-100 text-emerald-800",
    };
  if (s?.dictamen === "ESPERA_IRFM")
    return {
      texto: "En espera de informes",
      color: "bg-amber-100 text-amber-900",
    };
  if (["APROBADO", "RECHAZADO"].includes(m.estado_Muestra)) {
    const aprobado = m.estado_Muestra === "APROBADO";
    return {
      texto: s
        ? aprobado
          ? "Dictamen aprobado"
          : "Dictamen rechazado"
        : aprobado
          ? "Aprobada"
          : "Rechazada",
      color: aprobado
        ? "bg-emerald-100 text-emerald-800"
        : "bg-rose-100 text-rose-800",
    };
  }
  if (m.estado_Muestra === "EN_ANALISIS")
    return { texto: "En análisis", color: "bg-blue-100 text-blue-800" };
  return m.fecha_ingreso_laboratorio
    ? { texto: "Recibida · en espera", color: "bg-teal-100 text-teal-900" }
    : { texto: "Pendiente de recepción", color: "bg-slate-100 text-slate-700" };
}

export function EstadoMuestraID({ muestra }: { muestra: Muestra }) {
  const { texto, color } = estadoID(muestra);
  return (
    <span
      className={`inline-block rounded-full px-2 py-1 text-xs font-semibold ${color}`}
    >
      {texto}
    </span>
  );
}

export function PrioridadMuestraID({ muestra }: { muestra: Muestra }) {
  const prioridad = muestra.prioridad_id || "—";
  return (
    <>
      <span
        className={`inline-block rounded-full px-2 py-1 text-xs font-semibold ${colores[prioridad] || "bg-slate-100 text-slate-700"}`}
      >
        {prioridad}
      </span>
      {muestra.id_cobrable && (
        <p className="mt-1 text-xs text-slate-500">Cobrable</p>
      )}
    </>
  );
}

function tiempoRecepcion(m: Muestra, now: number) {
  if (!m.fecha_ingreso_laboratorio) return "—";
  // Las muestras históricas no tienen necesariamente una fecha de liberación.
  // No seguir acumulando horas después de un dictamen histórico.
  if (
    !m.solicitud_id_lab &&
    ["APROBADO", "RECHAZADO"].includes(m.estado_Muestra)
  )
    return "—";
  const fin = m.solicitud_id_lab?.liberada_en
    ? Date.parse(m.solicitud_id_lab.liberada_en)
    : now;
  const horas = (fin - Date.parse(m.fecha_ingreso_laboratorio)) / 3600000;
  return Number.isFinite(horas) && horas >= 0 ? horas.toFixed(1) + " h" : "—";
}

export default function ColaMuestrasID({
  muestras,
  abrir,
  seleccionado,
  cargando,
  error,
  comercial,
}: {
  muestras: Muestra[];
  abrir: (id: number) => void;
  seleccionado?: number;
  cargando: boolean;
  error: boolean;
  comercial: boolean;
}) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="overflow-x-auto" aria-busy={cargando}>
      <table className="w-full min-w-[940px] text-left text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            {[
              "Folio / solicitud",
              "Cliente / producto",
              "Trabajo",
              "Prioridad",
              "Estado",
              "Registro / recepción",
              ...(!comercial ? ["Avance", "Tiempo desde recepción"] : []),
              "Acción",
            ].map((x) => (
              <th scope="col" key={x} className="whitespace-nowrap p-3">
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!cargando &&
            !error &&
            muestras.map((m) => {
              const procesos = m.procesos_id || [];
              const ciclo = procesos.at(-1)?.ciclo;
              const actuales = procesos.filter((p) => p.ciclo === ciclo);
              const terminados = actuales.filter((p) => p.fin).length;
              const activa = seleccionado === m.id_Muestra;
              return (
                <tr
                  key={m.id_Muestra}
                  className={`border-t border-slate-200 align-top hover:bg-slate-50 ${activa ? "bg-teal-50" : ""}`}
                >
                  <td className="p-3">
                    <button
                      type="button"
                      className="break-all border-0 bg-transparent p-0 text-left font-semibold text-teal-900 hover:bg-transparent hover:underline"
                      aria-label={`Abrir detalle de ${m.no_Muestra || m.id_Muestra}`}
                      onClick={() => abrir(m.id_Muestra)}
                    >
                      {m.no_Muestra || "Muestra #" + m.id_Muestra}
                    </button>
                    <p className="mt-1 text-xs text-slate-500">
                      {m.solicitud_id_lab?.folio || "Registro anterior"}
                    </p>
                  </td>
                  <td className="p-3">
                    {m.personas_muestras_cliente_idTopersonas?.nombre ||
                      (m.solicitud_id_lab?.trabajo === "INTERNO"
                        ? "UST interno"
                        : "—")}
                    <p className="mt-1 text-xs text-slate-500">
                      {m.productos_materiales?.nombre_Producto ||
                        "Sin producto"}
                    </p>
                  </td>
                  <td className="p-3">
                    {tipos[
                      m.solicitud_id_lab?.trabajo || m.caracterizacion || ""
                    ] ||
                      m.caracterizacion ||
                      "—"}
                    {m.cantidad_proyecto != null && (
                      <p className="mt-1 text-xs text-slate-500">
                        {m.cantidad_proyecto} {m.unidad_proyecto}
                      </p>
                    )}
                    {m.viabilidad_nombre && (
                      <p className="mt-1 text-xs text-slate-500">
                        {m.viabilidad_nombre}
                      </p>
                    )}
                  </td>
                  <td className="p-3">
                    <PrioridadMuestraID muestra={m} />
                  </td>
                  <td className="p-3">
                    <EstadoMuestraID muestra={m} />
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    {fechaID(
                      m.solicitud_id_lab?.creado_en ||
                        m.registrado_laboratorio_en,
                    )}
                    <p className="mt-1 text-xs text-slate-500">
                      {m.fecha_ingreso_laboratorio
                        ? "Rec. " + fechaID(m.fecha_ingreso_laboratorio)
                        : "Sin recepción"}
                    </p>
                  </td>
                  {!comercial && (
                    <>
                      <td className="p-3 whitespace-nowrap tabular-nums">
                        {actuales.length ? (
                          <>
                            <span>
                              {terminados}/{actuales.length}
                            </span>
                            <progress
                              className="mt-1 block h-1.5 w-16 accent-teal-700"
                              value={terminados}
                              max={actuales.length}
                              aria-label="Procesos terminados"
                            />
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap tabular-nums">
                        {tiempoRecepcion(m, now)}
                      </td>
                    </>
                  )}
                  <td className="p-3">
                    <button
                      type="button"
                      className={botonID}
                      aria-label={`Ver muestra ${m.no_Muestra || m.id_Muestra}`}
                      onClick={() => abrir(m.id_Muestra)}
                    >
                      {activa ? "Abierta" : "Ver"}
                    </button>
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
      {cargando ? (
        <p role="status" className="p-6 text-center text-slate-500">
          Cargando muestras…
        </p>
      ) : error ? (
        <p className="p-6 text-center text-slate-600">
          No se pudo consultar el listado. Usa Actualizar para reintentar.
        </p>
      ) : (
        !muestras.length && (
          <p className="p-6 text-center text-slate-500">
            No hay muestras en esta vista.
          </p>
        )
      )}
    </div>
  );
}
