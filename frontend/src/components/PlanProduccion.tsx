"use client";
import { useEffect, useState } from "react";
import { pedir } from "@/utils/api";
export default function PlanProduccion({
  venta,
  onDone,
  onClose,
}: {
  venta?: any;
  onDone: () => void;
  onClose: () => void;
}) {
  const [reproceso, setReproceso] = useState(!venta || venta?.tipo_venta === "SERVICIO_REGENERACION");
  const [ventaSeleccionada, setVentaSeleccionada] = useState("");
  const [ventasDisponibles, setVentasDisponibles] = useState<any[]>([]);
  const [stock, setStock] = useState<any[]>([]),
    [cat, setCat] = useState<any>({ productos: [], responsables_produccion: [] }),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!venta) {
      pedir("/api/produccion/ordenes-venta-disponibles", undefined, "GET")
        .then((r) => setVentasDisponibles(r.data ?? []))
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    }
  }, [venta]);
  useEffect(() => {
    Promise.all([
      pedir(
        venta
          ? `/api/ventas/crm/ordenes/${venta.id}/materiales`
          : "/api/produccion/existencias" + (ventaSeleccionada ? `?ovId=${encodeURIComponent(ventaSeleccionada)}` : ""),
        undefined,
        "GET",
      ),
      pedir("/api/produccion/catalogos", undefined, "GET"),
    ])
      .then(([s, c]) => {
        // Una OP sin OV no debe ofrecer material ya comprometido
        // comercialmente. Se vuelve visible al seleccionar su OV confirmada.
        setStock(venta || ventaSeleccionada ? s.data : (s.data ?? []).filter((item: any) => !item.orden_venta_id));
        setCat(c);
      })
      .catch((e) => setError(e.message));
  }, [venta, ventaSeleccionada]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-4" role="presentation">
    <section role="dialog" aria-modal="true" aria-labelledby="titulo-crear-op" className="my-auto max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-300 bg-white p-5 text-slate-900 shadow-2xl">
      <h2 id="titulo-crear-op" className="font-bold">
        Crear orden de producción{" "}
        {venta ? `para OV #${venta.id}` : "independiente"}
      </h2>
      <p>
        Reserva todos los materiales requeridos. Cada ejecución del tanque
        consumirá parte de esta reserva.
      </p>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setBusy(true);
          setError("");
          try {
            await pedir(
              venta
                ? `/api/ventas/crm/ordenes/${venta.id}/produccion`
                : "/api/produccion/ordenes",
              {
                ...Object.fromEntries(f),
                materiales_completos: true,
                es_reproceso: reproceso,
                materiales: stock
                  .map((s, i) => ({ ...s, cantidad: f.get(`material-${i}`) }))
                  .filter((s) => Number(s.cantidad) > 0),
              },
            );
            onDone();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy} className="grid gap-3 mt-3">
          <label>
            Folio OP{" "}
            <input
              required
              name="no_Orden_Produc"
              maxLength={50}
              className="border p-2"
            />
          </label>
          {!venta && (
            <label>
              OV relacionada (opcional)
              <select name="orden_venta_id" value={ventaSeleccionada}
                onChange={(e) => setVentaSeleccionada(e.target.value)} className="block w-full border p-2">
                <option value="">OP independiente, sin reservar para una OV</option>
                {ventasDisponibles.map((ov: any) => <option key={ov.id} value={ov.id}>
                  {ov.folio} · {ov.cliente?.nombre} · {ov.producto?.nombre_Producto}
                </option>)}
              </select>
              <span className="block text-xs text-slate-500">
                Si el material fue registrado para una OV, selecciónala aquí antes de reservar.
                El producto y el cliente quedan vinculados a esa misma orden.
              </span>
            </label>
          )}
          {!venta && !ventaSeleccionada && (
            <label>
              Producto{" "}
              <select required name="producto_id" className="border p-2">
                <option value="">Selecciona</option>
                {cat.productos.map((p: any) => (
                  <option key={p.id_Produc_Mater} value={p.id_Produc_Mater}>
                    {p.nombre_Producto} · {p.UM}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Cantidad planificada {venta?.unidad}
            <input
              required
              type="number"
              step="0.0001"
              min="0.0001"
              name="cantidad"
              className="border p-2"
            />
          </label>
          <label>
            Operación técnica{" "}
            <input
              required
              name="tipo_Operacion"
              maxLength={100}
              className="border p-2"
            />
          </label>
          <label>
            Línea{" "}
            <input
              required
              name="linea_Produccion"
              defaultValue="GRAFITO"
              className="border p-2"
            />
          </label>
          <label>
            Responsable de Producción{" "}
            <select required name="responsable_id" className="border p-2">
              <option value="">Selecciona personal activo de Producción</option>
              {(cat.responsables_produccion ?? []).map((p: any) => (
                <option key={p.id_Persona} value={p.id_Persona}>
                  {p.nombre} · {p.tipo_persona}
                </option>
              ))}
            </select>
            {!cat.responsables_produccion?.length && (
              <span className="block text-sm text-amber-700">
                No hay personal de Producción habilitado. Revisa la clasificación de personas
                antes de crear la OP; los clientes y laboratoristas no pueden ser responsables.
              </span>
            )}
          </label>
          <div>
            <label>
              <input
                type="checkbox"
                checked={reproceso}
                onChange={(e) => setReproceso(e.target.checked)}
              />{" "}
              Esta OP regenerará o reprocesará material
            </label>
            <p className="text-sm text-slate-600">
              Al activarlo se muestran existencias SUCIAS aptas para regeneración
              y material F.E. rechazado. El material reservado no se descuenta
              físicamente hasta que inicies un lote de producción en un tanque.
            </p>
          </div>
          {reproceso && (
            <label>
              Motivo del reproceso
              <textarea
                required
                name="motivo_reproceso"
                className="border p-2"
              />
            </label>
          )}
          <p>
            La OP puede iniciar sin venta. El propietario se conserva desde los
            materiales; no se permiten mezclas de clientes.
          </p>
          <h3 className="font-bold">
            Materiales disponibles para esta operación
          </h3>
          {stock.map(
            (s, i) =>
              Number(reproceso ? s.disponible_reproceso : s.disponible) > 0 && (
                <label key={`${s.lote_inventario_id}:${s.ubicacion_id}`}>
                  {s.folio} · {s.producto} · {s.ubicacion} · {s.propiedad} ·
                  {s.ciclo?.prensa && <strong>{s.ciclo.prensa} · vuelta {s.ciclo.vuelta} · </strong>}
                  {s.ciclo?.error && <span className="block text-red-700">{s.ciclo.error}</span>}
                  {s.condicion} · disponible{" "}
                  {reproceso ? s.disponible_reproceso : s.disponible} {s.unidad}
                  <input
                    disabled={Boolean(s.ciclo?.error)}
                    aria-label={`Reservar ${s.folio}`}
                    name={`material-${i}`}
                    type="number"
                    min="0"
                    max={reproceso ? s.disponible_reproceso : s.disponible}
                    step="0.0001"
                    defaultValue="0"
                    className="border p-2 ml-2"
                  />
                </label>
              ),
          )}
          {!stock.length && (
            <p>
              No hay materiales disponibles para esta operación. Revisa la
              condición, el estado de Calidad, la ubicación y las reservas activas.
            </p>
          )}
          <label>
            <input required type="checkbox" /> Confirmo que la selección incluye
            todos los materiales necesarios.
          </label>
          <div>
            <button disabled={!stock.length} className="border p-2">
              {busy ? "Guardando…" : "Crear y reservar"}
            </button>
            <button type="button" onClick={onClose} className="border p-2 ml-2">
              Cerrar
            </button>
          </div>
        </fieldset>
      </form>
    </section>
    </div>
  );
}
