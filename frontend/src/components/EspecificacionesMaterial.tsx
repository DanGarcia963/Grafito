"use client";
import { useEffect, useState } from "react";
import { pedir } from "@/utils/api";

type Config = {
  campos?: {
    clave: string;
    etiqueta: string;
    opciones: string[];
    requerido?: boolean;
  }[];
  peso_min_kg?: number;
  peso_max_kg?: number;
};
export default function EspecificacionesMaterial({
  config,
  unidad,
  contenedoresObligatorios = false,
  productoTerminado = false,
  cicloAutomatico = false,
}: {
  config?: Config | null;
  unidad?: string;
  contenedoresObligatorios?: boolean;
  productoTerminado?: boolean;
  cicloAutomatico?: boolean;
}) {
  const [elegibles, setElegibles] = useState<{ codigo: string; estado: string }[]>([]);
  const [errorContenedores, setErrorContenedores] = useState("");
  const requiereReutilizacion = productoTerminado && contenedoresObligatorios;
  useEffect(() => {
    if (!requiereReutilizacion) return;
    pedir("/api/calidad/contenedores-grafito", undefined, "GET")
      .then((r) => setElegibles((r.result ?? [])
        .filter((c: any) => c.estado === "LISTO_PARA_RELLENAR" && c.trazabilidad_fisica)
        .map((c: any) => ({ codigo: c.codigo, estado: c.estado }))))
      .catch((e) => setErrorContenedores(e instanceof Error ? e.message : String(e)));
  }, [requiereReutilizacion]);
  const [atributos, setAtributos] = useState<Record<string, string>>({});
  const [contenedores, setContenedores] = useState<
    { codigo: string; peso_kg: string }[]
  >(() => (contenedoresObligatorios ? [{ codigo: "", peso_kg: "" }] : []));
  return (
    <section className="border border-slate-500 rounded-xl p-4 grid gap-3">
      <h3 className="font-bold">Especificaciones del material</h3>
      <input
        type="hidden"
        name="especificaciones"
        value={JSON.stringify({ version: 1, atributos, contenedores })}
      />
      {(config?.campos ?? []).filter(c =>
        !cicloAutomatico || !["tipo_prensa", "numero_vuelta"].includes(c.clave)
      ).map((c) => (
        <label key={c.clave}>
          {c.etiqueta}
          <select
            className="block w-full p-2 bg-transparent border rounded"
            required={c.requerido}
            value={atributos[c.clave] ?? ""}
            onChange={(e) =>
              setAtributos({ ...atributos, [c.clave]: e.target.value })
            }
          >
            <option value="">Selecciona</option>
            {c.opciones.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      ))}
      {unidad === "Kilogramos" && (
        <>
          <p>
            {productoTerminado
              ? "Registra los contenedores que realmente salieron del proceso y el peso de cada uno. Su suma debe coincidir con la cantidad obtenida; puede ser menor que la carga al tanque."
              : "Registra el peso real de cada contenedor en kg. Su suma debe coincidir con la cantidad total. El saldo de inventario se calcula con los movimientos registrados."}
          </p>
          {requiereReutilizacion && <p className="text-sm text-amber-700">
            Selecciona únicamente envases que ya se vaciaron, limpiaron y aprobaron en el checklist de reutilización.
            No se permite inventar códigos nuevos para un producto descargado.
          </p>}
          {errorContenedores && <p role="alert" className="text-red-700">{errorContenedores}</p>}
          {requiereReutilizacion && !elegibles.length && <p className="text-amber-700">
            No hay envases listos para rellenar. Revisa la pestaña Contenedores de Calidad.
          </p>}
          {contenedores.map((c, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              {requiereReutilizacion ? <select
                aria-label={`Identificador contenedor ${i + 1}`}
                required
                className="border bg-transparent p-2"
                value={c.codigo}
                onChange={(e) => setContenedores(contenedores.map((x,j) =>
                  j === i ? { ...x, codigo: e.target.value } : x))}>
                <option value="">Selecciona envase vacío validado</option>
                {elegibles.map((item) => <option key={item.codigo} value={item.codigo}
                  disabled={contenedores.some((x,j) => j !== i && x.codigo === item.codigo)}>
                  {item.codigo}
                </option>)}
              </select> : <input
                aria-label={`Identificador contenedor ${i + 1}`}
                placeholder="Identificador"
                required
                maxLength={100}
                className="border bg-transparent p-2"
                value={c.codigo}
                onChange={(e) =>
                  setContenedores(
                    contenedores.map((x, j) =>
                      j === i ? { ...x, codigo: e.target.value } : x,
                    ),
                  )
                }
              />}
              <input
                aria-label={`Peso kg contenedor ${i + 1}`}
                placeholder="Peso kg"
                required
                type="number"
                step="0.0001"
                min={
                  productoTerminado ? 0.0001 : (config?.peso_min_kg ?? 0.0001)
                }
                max={config?.peso_max_kg}
                className="border bg-transparent p-2"
                value={c.peso_kg}
                onChange={(e) =>
                  setContenedores(
                    contenedores.map((x, j) =>
                      j === i ? { ...x, peso_kg: e.target.value } : x,
                    ),
                  )
                }
              />
              <button
                type="button"
                onClick={() =>
                  setContenedores(contenedores.filter((_, j) => j !== i))
                }
              >
                Quitar
              </button>
            </div>
          ))}
          <p>
            {contenedores.length} contenedores ·{" "}
            {contenedores
              .reduce((a, c) => a + Number(c.peso_kg), 0)
              .toLocaleString("es-MX")}{" "}
            kg
          </p>
          <button
            type="button"
            disabled={contenedores.length >= 500 || (requiereReutilizacion && contenedores.length >= elegibles.length)}
            className="border p-2 rounded"
            onClick={() =>
              setContenedores([
                ...contenedores,
                { codigo: requiereReutilizacion ? "" : `C${contenedores.length + 1}`, peso_kg: "" },
              ])
            }
          >
            Añadir contenedor
          </button>
        </>
      )}
    </section>
  );
}
