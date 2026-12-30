import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { fichaValida, idValido, texto } from './id.logic';
export type Tx = Prisma.TransactionClient;
export const trabajos = [
  'FILTRACION',
  'REGENERACION',
  'CONTRATIPO',
  'SERVICIO',
  'INTERNO',
];
export const etapas = ['PRELIMINAR', 'PROCESAMIENTO', 'FINAL'];
export const opc = (valor: unknown, max = 4000) =>
  valor == null || valor === '' ? null : texto(valor, max);
export function elegir(valor: unknown, opciones: string[]) {
  if (typeof valor !== 'string' || !opciones.includes(valor))
    throw new BadRequestException(
      'Elige una opción válida: ' + opciones.join(', '),
    );
  return valor;
}
export function cantidad(n: unknown) {
  if (!/^\d{1,10}(\.\d{1,4})?$/.test(String(n)) || Number(n) <= 0)
    throw new BadRequestException('Cantidad positiva con hasta 4 decimales');
  return new Prisma.Decimal(String(n));
}
export const unidad = (u: unknown) => elegir(u, ['g', 'kg', 'mL', 'L']);
export function fecha(v: unknown) {
  const f = new Date(texto(v, 40));
  if (!Number.isFinite(+f)) throw new BadRequestException('Fecha inválida');
  return f;
}
export function pdf(file: Parameters<typeof fichaValida>[0]) {
  const doc = fichaValida(file);
  if (
    doc.mime !== 'application/pdf' ||
    !file?.buffer.subarray(-2048).includes(Buffer.from('%%EOF'))
  )
    throw new BadRequestException(
      'Adjunta el reporte en PDF válido de hasta 10 MB',
    );
  return doc.nombre;
}
export function lista(v: unknown, limite = 50) {
  if (typeof v === 'string')
    try {
      v = JSON.parse(v);
    } catch {
      throw new BadRequestException('Lista inválida');
    }
  if (
    !Array.isArray(v) ||
    !v.length ||
    v.length > limite ||
    v.some((x) => !x || typeof x !== 'object' || Array.isArray(x))
  )
    throw new BadRequestException(
      'Se requieren entre 1 y ' + limite + ' registros',
    );
  return v;
}
export async function pasosValidos(tx: Tx, entrada: unknown) {
  const pasos = lista(entrada).map((x) => ({
    proceso_id: idValido(x.proceso_id),
    etapa: elegir(x.etapa, etapas),
    asignado_id: x.asignado_id ? idValido(x.asignado_id) : null,
  }));
  const procesos = await tx.id_procesos.findMany({
    where: { activo: true, id: { in: pasos.map((x) => x.proceso_id) } },
  });
  const personas = await tx.personas.findMany({
    where: {
      ...laboratorista,
      id_Persona: {
        in: pasos.flatMap((p) => (p.asignado_id ? [p.asignado_id] : [])),
      },
    },
    select: { id_Persona: true },
  });
  return pasos
    .sort((a, b) => etapas.indexOf(a.etapa) - etapas.indexOf(b.etapa))
    .map((paso, i) => {
      const p = procesos.find((c) => c.id === paso.proceso_id);
      if (
        !p ||
        (paso.asignado_id &&
          !personas.some((x) => x.id_Persona === paso.asignado_id))
      )
        throw new BadRequestException('Proceso o responsable no disponible');
      if (p.tipo === 'PROCESAMIENTO' && paso.etapa !== 'PROCESAMIENTO')
        throw new BadRequestException(
          'Los tratamientos se realizan en la etapa de procesamiento',
        );
      return {
        ...paso,
        nombre: p.nombre,
        orden: i + 1,
        estandar_segundos: p.estandar_segundos,
        estandar_version: p.version,
      };
    });
}
export const laboratorista = {
  estatus: 'ACTIVO',
  tipo_persona: { equals: 'LABORATORISTA', mode: 'insensitive' },
} satisfies Prisma.personasWhereInput;
export async function validarLiberacion(tx: Tx, ids: number[]) {
  if (!ids.length) return;
  const incompletas = await tx.muestras.count({
    where: {
      solicitud_id: { in: ids },
      OR: [
        { fecha_ingreso_laboratorio: null },
        { estado_Muestra: { notIn: ['APROBADO', 'RECHAZADO'] } },
        { id_ejecuciones: { none: {} } },
        { id_ejecuciones: { some: { fin: null } } },
      ],
    },
  });
  if (incompletas)
    throw new ConflictException(
      'Faltan dictámenes o procesos de la solicitud conjunta',
    );
}
export async function liberar(
  tx: Tx,
  ids: number[],
  dictamen: string,
  usuario: string,
) {
  if (!ids.length) return;
  const ahora = new Date();
  // El PDF se recibe antes de la liberación. Ambos laboratorios se hacen
  // visibles en la misma transacción y comparten el instante de entrega.
  const listos = await tx.irfm_muestras.findMany({
    where: {
      estado: 'LISTA_LIBERACION',
      muestra_origen: { is: { solicitud_id: { in: ids } } },
    },
    select: { id: true },
  });
  if (listos.length) {
    const claves = listos.map((m) => m.id);
    await tx.irfm_muestras.updateMany({
      where: { id: { in: claves } },
      data: { estado: 'LIBERADA', liberado_en: ahora },
    });
    await tx.proceso_tramos.updateMany({
      where: { entidad: 'MUESTRA_IRFM', entidad_id: { in: claves }, fin: null },
      data: { fin: ahora, activo: null },
    });
    await tx.proceso_eventos.createMany({
      data: claves.map((entidad_id) => ({
        entidad: 'MUESTRA_IRFM',
        entidad_id,
        fecha: ahora,
        ciclo: 1,
        accion: 'LIBERADA',
        detalle: JSON.stringify({ usuario, automatica: true, conjunta: true }),
      })),
    });
  }
  await tx.id_solicitudes.updateMany({
    where: { id: { in: ids }, liberada_en: null },
    data: { liberada_en: ahora },
  });
  await tx.id_solicitudes.updateMany({
    where: { id: { in: ids } },
    data: { dictamen },
  });
  const muestras = await tx.muestras.findMany({
    where: { solicitud_id: { in: ids } },
    select: {
      id_Muestra: true,
      solicitud_id: true,
      vendedor_id: true,
      oportunidad_id: true,
      id_ejecuciones: {
        orderBy: { ciclo: 'desc' },
        take: 1,
        select: { ciclo: true },
      },
    },
  });
  const m = muestras[0];
  if (m?.vendedor_id && m.solicitud_id) {
    const reporte = m.oportunidad_id
      ? await tx.id_reportes_oportunidad.findFirstOrThrow({
          where: { oportunidad_id: m.oportunidad_id, estado: 'PUBLICADO' },
          select: { id: true },
        })
      : await tx.id_reportes_solicitud.findFirstOrThrow({
          where: { solicitud_id: m.solicitud_id },
          orderBy: { version: 'desc' },
          select: { id: true },
        });
    const complementos = await tx.$queryRaw<{ id: number }[]>`
     SELECT DISTINCT ON (i.id) d.id FROM irfm_reportes_pdf d
      JOIN irfm_muestras i ON i.id=d.muestra_id JOIN muestras origen ON origen."id_Muestra"=i.muestra_id_origen
      WHERE i.estado='LIBERADA' AND origen.solicitud_id IN (${Prisma.join(ids)})
      ORDER BY i.id,d.version DESC`;
    await tx.id_envios.create({
      data: {
        solicitud_id: m.solicitud_id,
        comercial: !!m.oportunidad_id,
        reporte_id: reporte.id,
        documentos_irfm: complementos.map((x) => x.id),
      },
    });
  }
  await tx.proceso_eventos.createMany({
    data: muestras.map((m) => ({
      entidad: 'MUESTRA_ID',
      entidad_id: m.id_Muestra,
      fecha: ahora,
      ciclo: m.id_ejecuciones[0]?.ciclo ?? 1,
      accion: 'REPORTE_PUBLICADO',
      detalle: JSON.stringify({ usuario, dictamen }),
    })),
  });
}
export const limpiarLiberacion = {
  liberada_en: null,
  dictamen: null,
  enviada_cliente_en: null,
};
export const persona = { select: { nombre: true, id_Persona: true } };
export const muestraBase = {
  id_Muestra: true,
  no_Muestra: true,
  solicitud_id: true,
  cliente_id: true,
  vendedor_id: true,
  oportunidad_id: true,
  estado_Muestra: true,
  observaciones: true,
  fecha_recoleccion: true,
  fecha_ingreso_laboratorio: true,
  id_cobrable: true,
  id_cantidad: true,
  id_unidad: true,
  ficha_nombre: true,
  productos_materiales: { select: { nombre_Producto: true } },
  personas_muestras_cliente_idTopersonas: persona,
  personas_muestras_vendedor_idTopersonas: persona,
} satisfies Prisma.muestrasSelect;
export const ejecuciones = {
  orderBy: [{ ciclo: 'asc' }, { orden: 'asc' }],
  include: {
    asignado: persona,
    ejecutor: persona,
    tramos: {
      orderBy: { inicio: 'asc' },
      include: { equipo: { select: { nombre: true, codigo: true } } },
    },
    pruebas: { orderBy: { prueba: 'asc' } },
  },
} satisfies Prisma.id_ejecucionesFindManyArgs;
export const solicitudBase = {
  id: true,
  folio: true,
  trabajo: true,
  creado_en: true,
  objetivo: true,
  origen: true,
  prioridad: true,
  compromiso: true,
  liberada_en: true,
  enviada_cliente_en: true,
  dictamen: true,
} satisfies Prisma.id_solicitudesSelect;
