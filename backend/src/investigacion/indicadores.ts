import type {
  id_ejecuciones_tramos as Tramo,
  id_equipos,
  Prisma,
} from '@prisma/client';
import { ejecuciones, muestraBase, solicitudBase } from './laboratorio.logic';

type Solicitud = Prisma.id_solicitudesGetPayload<{
  select: typeof solicitudBase & {
    muestras: {
      select: typeof muestraBase & { id_ejecuciones: typeof ejecuciones };
    };
  };
}>;
type Intervalo = Pick<Tramo, 'inicio' | 'fin'>;
export function segundos(tramos: Intervalo[], desde: number, hasta: number) {
  const intervalos = tramos
    .map((t) => [
      Math.max(+t.inicio, desde),
      Math.min(t.fin ? +t.fin : hasta, hasta),
    ])
    .filter(([a, b]) => a < b)
    .sort((a, b) => a[0] - b[0]);
  let total = 0,
    ultimo = desde;
  for (const [inicio, fin] of intervalos) {
    total += Math.max(0, fin - Math.max(ultimo, inicio));
    ultimo = Math.max(ultimo, fin);
  }
  return total / 1000;
}
const porcentaje = (n: number, d: number) => (d > 0 ? (n * 100) / d : null);
export function resumir(
  solicitudes: Solicitud[],
  equipos: (id_equipos & { tramos: Tramo[] })[],
  inicio: Date,
  fin: Date,
  horas: number,
) {
  const desde = +inicio,
    hasta = Math.min(+fin, Date.now());
  const dentro = (d: Date | null) => d != null && +d >= desde && +d < hasta;
  const muestras = solicitudes.flatMap((s) => s.muestras);
  const tareas = muestras.flatMap((m) => m.id_ejecuciones);
  const terminadas = tareas.filter((e) => dentro(e.fin));
  const comparables = terminadas.filter(
    (e) => e.estandar_segundos != null && e.inicio,
  );
  const cumplen = comparables.filter(
    (e) =>
      (+e.fin! - +e.inicio!) / 1000 -
        segundos(
          e.tramos.filter((t) => t.tipo === 'ESPERA'),
          +e.inicio!,
          +e.fin!,
        ) <=
      e.estandar_segundos!,
  );
  const entregadas = solicitudes.filter((s) => dentro(s.liberada_en));
  const atenciones = entregadas.flatMap((s) =>
    s.muestras.flatMap((m) =>
      m.fecha_ingreso_laboratorio
        ? [(+s.liberada_en! - +m.fecha_ingreso_laboratorio) / 3600000]
        : [],
    ),
  );
  const compromisos = solicitudes.filter(
    (s) =>
      s.compromiso &&
      (dentro(s.liberada_en) || (!s.liberada_en && dentro(s.compromiso))),
  );
  const comerciales = entregadas.filter((s) =>
    ['FILTRACION', 'REGENERACION', 'CONTRATIPO'].includes(s.trabajo),
  );
  const nombres = new Map<number, string>();
  for (const e of tareas)
    for (const p of [e.asignado, e.ejecutor])
      if (p) nombres.set(p.id_Persona, p.nombre);
  const tramos = tareas.flatMap((t) =>
    t.tramos.filter((x) => x.tipo === 'PERSONA'),
  );
  for (const t of tramos)
    if (!nombres.has(t.persona_id)) nombres.set(t.persona_id, t.usuario);
  const personas = Array.from(nombres, ([id, nombre]) => {
    const asignadas = tareas.filter(
      (e) =>
        e.asignado_id === id &&
        (!e.fin || +e.fin >= desde) &&
        (!e.disponible_desde || +e.disponible_desde < hasta),
    );
    const efectivas =
      segundos(
        tramos.filter((t) => t.persona_id === id),
        desde,
        hasta,
      ) / 3600;
    const realizadas = terminadas.filter((e) => e.ejecutor_id === id).length;
    const previstas = asignadas.some((e) => !e.estandar_segundos)
      ? null
      : asignadas.reduce((n, e) => n + e.estandar_segundos!, 0) / 3600;
    return {
      id,
      nombre,
      asignadas: asignadas.length,
      previstas,
      efectivas,
      realizadas,
      carga: previstas == null ? null : porcentaje(previstas, horas),
      productividad: efectivas ? realizadas / efectivas : null,
    };
  });
  const frecuencia = new Map<string, number>();
  for (const t of terminadas)
    frecuencia.set(t.nombre, (frecuencia.get(t.nombre) ?? 0) + 1);
  return {
    personas,
    frecuencia: Array.from(frecuencia, ([nombre, total]) => ({
      nombre,
      total,
    })).sort((a, b) => b.total - a.total),
    equipos: equipos.map((e) => {
      const ini = Math.max(desde, +e.alta);
      const ocupadas =
        segundos(
          e.tramos.filter((t) => t.tipo === 'EQUIPO'),
          ini,
          hasta,
        ) / 3600;
      const paro =
        segundos(
          e.tramos.filter((t) => t.tipo === 'INDISPONIBLE'),
          ini,
          hasta,
        ) / 3600;
      const disponibles = Math.max(0, (hasta - ini) / 3600000 - paro);
      return {
        id: e.id,
        nombre: e.codigo + ' · ' + e.nombre,
        ocupadas,
        paro,
        disponibles,
        utilizacion: porcentaje(ocupadas, disponibles),
      };
    }),
    kpi: {
      recibidas: muestras.filter((m) => dentro(m.fecha_ingreso_laboratorio))
        .length,
      concluidas: atenciones.length,
      efectivas: personas.reduce((n, p) => n + p.efectivas, 0),
      atencion: atenciones.length
        ? atenciones.reduce((a, b) => a + b, 0) / atenciones.length
        : null,
      estandar: porcentaje(cumplen.length, comparables.length),
      entrega: porcentaje(
        compromisos.filter(
          (s) => s.liberada_en && s.liberada_en <= s.compromiso!,
        ).length,
        compromisos.length,
      ),
      viabilidad: porcentaje(
        comerciales.filter((s) => s.dictamen === 'VIABLE').length,
        comerciales.length,
      ),
      pendientes: solicitudes.filter((s) => !s.liberada_en).length,
      muestrasPendientes: solicitudes
        .filter((s) => !s.liberada_en)
        .reduce((n, s) => n + s.muestras.length, 0),
      reprocesos: muestras.reduce(
        (n, m) =>
          n +
          new Set(
            m.id_ejecuciones
              .filter((e) => e.ciclo > 1 && dentro(e.inicio))
              .map((e) => e.ciclo),
          ).size,
        0,
      ),
      cobrables: muestras.filter(
        (m) => m.id_cobrable && dentro(m.fecha_ingreso_laboratorio),
      ).length,
    },
  };
}
