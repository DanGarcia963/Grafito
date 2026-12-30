"use client";
import { useState, useEffect, FormEvent } from "react";
import { apiFetch, API_URL, pedir } from "@/utils/api";
import FloatingModal from "./FloatingModal";
export const ruta = "/api/investigacion/laboratorio";
export const tipos: Record<string, string> = {
  FILTRACION: "Filtración",
  REGENERACION: "Regeneración",
  CONTRATIPO: "Contratipo",
  SERVICIO: "Servicio técnico",
  INTERNO: "Proyecto interno",
};
export const campo = "block w-full mt-1 rounded-lg border border-slate-300 p-2";
export const fila = "flex flex-wrap gap-3 items-end";
export const grid = "grid gap-3 sm:grid-cols-2";
export const boton =
  "bg-teal-700 hover:bg-teal-800 rounded-md px-3 py-2 text-white font-medium disabled:opacity-50";
export const hora = (v: string) =>
  v
    ? new Date(v).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })
    : "—";
export const errorTexto = (e: unknown) =>
  e instanceof Error ? e.message : "No se pudo completar la operación";
export async function subir(path: string, body: FormData) {
  const r = await apiFetch(API_URL + ruta + path, { method: "POST", body });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || "No se pudo guardar");
  return j.data;
}
export function Productos({
  productos,
  nombre = "producto_id",
  valor,
}: {
  productos: any[];
  nombre?: string;
  valor?: number;
}) {
  return (
    <select className={campo} required name={nombre} defaultValue={valor || ""}>
      <option value="">Selecciona un producto</option>
      {productos.map((p) => (
        <option key={p.id_Produc_Mater} value={p.id_Produc_Mater}>
          {p.nombre_Producto} · {p.UM}
        </option>
      ))}
    </select>
  );
}
export function Unidad({ nombre = "unidad" }: { nombre?: string }) {
  return (
    <select name={nombre} className={campo}>
      {["mL", "L", "g", "kg"].map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  );
}
export default function SolicitudID({
  area,
  oportunidad,
  viabilidades,
  cerrar,
  registrada,
}: {
  area: string;
  oportunidad?: {
    id: number;
    nombre: string;
    producto_id?: number;
    cantidad_estimada?: string;
    unidad?: string;
    necesidad?: string;
    prioridad?: string;
  };
  viabilidades: any[];
  cerrar: () => void;
  registrada: (id: number) => void;
}) {
  const [catalogo, setCatalogo] = useState<any>({
      clientes: [],
      productos: [],
    }),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [grupos, setGrupos] = useState([0]),
    [token] = useState(() => crypto.randomUUID());
  const [conjunta, setConjunta] = useState(false);
  const [tipo, setTipo] = useState(
    oportunidad ? "REGENERACION" : area === "id" ? "INTERNO" : "SERVICIO",
  );
  const [producto, setProducto] = useState(""),
    [um, setUm] = useState("Litros");
  useEffect(() => {
    pedir(ruta + "/catalogo", undefined, "GET")
      .then(setCatalogo)
      .catch((e) => setError(errorTexto(e)));
  }, []);
  async function registrar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    d.set("token", token);
    d.set("trabajo", tipo);
    if (conjunta)
      d.set(
        "complemento",
        JSON.stringify({
          marca: d.get("laboratorio"),
          prioridad: d.get("prioridad_lab"),
          analisis: d.getAll("analisis"),
          observaciones: d.get("nota_lab"),
        }),
      );
    if (oportunidad) d.set("oportunidad_id", String(oportunidad.id));
    for (const k of ["fecha_recoleccion", "compromiso"])
      if (d.get(k)) d.set(k, new Date(String(d.get(k))).toISOString());
    d.set(
      "grupos",
      JSON.stringify(
        grupos.map((n) =>
          Object.fromEntries(
            ["producto_id", "numero", "cobrables"].map((k) => [
              k,
              d.get(k + n),
            ]),
          ),
        ),
      ),
    );
    setBusy(true);
    setError("");
    try {
      const s = await subir("/solicitudes", d);
      registrada(s.muestras[0].id_Muestra);
    } catch (err) {
      setError(errorTexto(err));
      setBusy(false);
    }
  }
  async function agregar() {
    setBusy(true);
    setError("");
    try {
      const { data: p } = await pedir("/api/investigacion/productos", {
        nombre: producto,
        UM: um,
      });
      setCatalogo({ ...catalogo, productos: [p, ...catalogo.productos] });
      setProducto("");
    } catch (e) {
      setError(errorTexto(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <FloatingModal
      title={oportunidad ? "Solicitar análisis a I+D" : tipos[tipo]}
      description={
        oportunidad
          ? oportunidad.nombre +
            " · Prioridad de laboratorio A o AA para muestras cobrables"
          : area === "ventas"
            ? "Para clientes existentes. No genera una oportunidad comercial."
            : "Investigación de UST sin cliente ni vendedor."
      }
      onClose={cerrar}
      closeDisabled={busy}
      size="xl"
    >
      <form className="space-y-5 text-sm text-slate-800" onSubmit={registrar}>
        <div className={grid}>
          {oportunidad ? (
            <label>
              Trabajo
              <select
                className={campo}
                value={tipo}
                onChange={(e) => setTipo(e.target.value)}
              >
                {["FILTRACION", "REGENERACION", "CONTRATIPO"].map((t) => (
                  <option key={t} value={t}>
                    {tipos[t]} · aceite {t === "CONTRATIPO" ? "nuevo" : "usado"}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              {area === "ventas" && (
                <label>
                  Cliente · aceite usado
                  <select required name="cliente_id" className={campo}>
                    <option value="">Selecciona un cliente</option>
                    {catalogo.clientes.map((c: any) => (
                      <option key={c.id_Persona} value={c.id_Persona}>
                        {c.nombre}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Prioridad
                <select className={campo} name="prioridad" defaultValue="B">
                  {["A", "B", "C"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {area === "ventas" && (
            <label>
              Origen si falta en CRM
              <input
                name="origen"
                maxLength={180}
                className={campo}
                placeholder="Ej. Referencia de otro cliente"
              />
            </label>
          )}
          <label>
            Recolección
            <input
              required
              type="datetime-local"
              name="fecha_recoleccion"
              className={campo}
            />
          </label>
          <label>
            Entrega comprometida
            <input type="datetime-local" name="compromiso" className={campo} />
          </label>
          <label>
            Objetivo
            <textarea
              name="objetivo"
              required
              defaultValue={oportunidad?.necesidad || ""}
              maxLength={4000}
              className={campo}
            />
          </label>
          <label>
            Observaciones
            <textarea name="observaciones" maxLength={4000} className={campo} />
          </label>
          {oportunidad && (
            <>
              <label>
                Cantidad del proyecto
                <input
                  type="number"
                  min=".0001"
                  step=".0001"
                  name="cantidad_proyecto"
                  defaultValue={oportunidad.cantidad_estimada || ""}
                  className={campo}
                />
              </label>
              <label>
                Unidad del proyecto
                <input
                  className={campo}
                  name="unidad_proyecto"
                  defaultValue={oportunidad.unidad || ""}
                />
              </label>
              <label>
                Viabilidad preliminar
                <select className={campo} name="viabilidad_id">
                  <option value="">Por evaluar</option>
                  {viabilidades
                    .filter((v) => v.activo)
                    .map((v) => (
                      <option value={v.id} key={v.id}>
                        {v.nombre}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          <label>
            Ficha técnica opcional · PDF o Word, hasta 10 MB
            <input
              type="file"
              className={campo}
              name="ficha"
              accept=".pdf,.doc,.docx"
            />
          </label>
        </div>
        <section className="space-y-3 rounded-xl border border-teal-200 p-4 bg-teal-50 text-slate-900">
          <label className="font-semibold">
            <input
              type="checkbox"
              checked={conjunta}
              onChange={(e) => setConjunta(e.target.checked)}
            />{" "}
            Solicitud conjunta con IRFM o UST
          </label>
          {conjunta && (
            <>
              <p className="text-sm">
                Se pedirá el mismo complemento por cada muestra. Cada
                laboratorio registra su recepción. La entrega espera todos los
                análisis e informes de la solicitud.
              </p>
              <div className={grid}>
                <label>
                  Laboratorio
                  <select className={campo} name="laboratorio">
                    <option>IRFM</option>
                    <option>UST</option>
                  </select>
                </label>
                <label>
                  Prioridad del complemento
                  <select className={campo} name="prioridad_lab">
                    <option>A</option>
                    <option>B</option>
                    <option>C</option>
                  </select>
                </label>
              </div>
              <h3 className="font-semibold">Análisis complementarios</h3>
              <div className={grid + " max-h-56 overflow-auto"}>
                {catalogo.analisis?.map((x: any) => (
                  <label key={x.id}>
                    <input name="analisis" type="checkbox" value={x.id} />{" "}
                    {x.nombre} {x.metodo}
                  </label>
                ))}
              </div>
              <label>
                Indicaciones para el laboratorio
                <input name="nota_lab" maxLength={4000} className={campo} />
              </label>
            </>
          )}
        </section>
        <h3 className="font-bold">Muestras por producto</h3>
        <p>
          {tipo !== "INTERNO"
            ? "Las primeras muestras cobrables de cada grupo tienen prioridad AA en I+D. "
            : ""}
          Cada muestra recibe un folio anual individual.
        </p>
        {grupos.map((n) => (
          <fieldset
            key={n}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end rounded-lg p-3 bg-slate-50"
          >
            <label className="lg:col-span-2">
              Producto
              <Productos
                nombre={"producto_id" + n}
                productos={catalogo.productos}
                valor={oportunidad?.producto_id}
              />
            </label>
            <label>
              Muestras
              <input
                type="number"
                name={"numero" + n}
                required
                min={1}
                max={100}
                defaultValue={1}
                className={campo}
              />
            </label>
            <label>
              Cobrables
              <input
                type="number"
                name={"cobrables" + n}
                disabled={tipo === "INTERNO"}
                min={0}
                max={100}
                defaultValue={0}
                className={campo}
              />
            </label>
            {n !== 0 && (
              <button
                type="button"
                className="text-red-700"
                onClick={() => setGrupos(grupos.filter((g) => g !== n))}
              >
                Quitar grupo
              </button>
            )}
          </fieldset>
        ))}
        <button
          type="button"
          className="text-blue-700 font-semibold"
          onClick={() => setGrupos([...grupos, Math.max(...grupos) + 1])}
        >
          + Otro producto
        </button>
        {area === "ventas" && (
          <details>
            <summary className="cursor-pointer">
              Agregar producto al catálogo
            </summary>
            <div className={fila}>
              <label>
                Nombre
                <input
                  value={producto}
                  className={campo}
                  onChange={(e) => setProducto(e.target.value)}
                />
              </label>
              <label>
                Unidad
                <select
                  value={um}
                  className={campo}
                  onChange={(e) => setUm(e.target.value)}
                >
                  {["Litros", "Kilogramos", "Piezas"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy || !producto.trim()}
                onClick={agregar}
              >
                Guardar en catálogo
              </button>
            </div>
          </details>
        )}
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        <div className={fila}>
          <button disabled={busy} className={boton}>
            Registrar solicitud
          </button>
          <button type="button" disabled={busy} onClick={cerrar}>
            Cancelar
          </button>
        </div>
      </form>
    </FloatingModal>
  );
}
