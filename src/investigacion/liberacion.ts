import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { Usuario } from '../auth/auth.service';
import {
  bloquearOportunidad,
  cerradas,
  eventoCrm,
} from '../ventas/crm.workflow';
import { liberar, Tx } from './laboratorio.logic';

// El mismo bloqueo se toma antes de agregar complementos, dictaminar o cargar
// cualquiera de los dos PDF. Así el segundo cierre observa el primero.
export async function bloquearGrupo(tx: Tx, mid: number, u: Usuario) {
  const m = await tx.muestras.findUnique({
    where: { id_Muestra: mid },
    select: { solicitud_id: true, oportunidad_id: true },
  });
  if (!m?.solicitud_id) return null;
  if (m.oportunidad_id) await bloquearOportunidad(tx, m.oportunidad_id, u);
  const id = m.solicitud_id;
  await tx.$queryRaw`SELECT id FROM id_solicitudes WHERE id=${id} FOR UPDATE`;
  return m;
}
export async function faltaIrfm(tx: Tx, ids: number[]) {
  if (!ids.length) return false;
  // Una orden cancelada sin reemplazo jamás equivale a un PDF recibido.
  const pendientes = await tx.$queryRaw<{ id: number }[]>`
  SELECT i.id FROM irfm_muestras i JOIN muestras m ON i.muestra_id_origen=m."id_Muestra"
  WHERE m.solicitud_id IN (${Prisma.join(ids)}) AND
   ((i.estado<>'CANCELADA' AND (i.estado NOT IN ('LISTA_LIBERACION','LIBERADA') OR NOT EXISTS
     (SELECT 1 FROM irfm_reportes_pdf d WHERE d.muestra_id=i.id)))
   OR (i.estado='CANCELADA' AND NOT EXISTS (SELECT 1 FROM irfm_muestras r
     WHERE r.muestra_id_origen=i.muestra_id_origen AND r.id>i.id AND r.marca=i.marca AND r.estado<>'CANCELADA')))
  LIMIT 1`;
  return pendientes.length > 0;
}
export async function publicarComercial(
  tx: Tx,
  oportunidadId: number,
  reporteId: number,
  ids: number[],
  u: Usuario,
) {
  const o = await bloquearOportunidad(tx, oportunidadId, u);
  if (o.etapa === 'GANADA')
    throw new ConflictException('La venta ya fue confirmada');
  const r = await tx.id_reportes_oportunidad.update({
    where: { id: reporteId, oportunidad_id: o.id, estado: 'BORRADOR' },
    data: { estado: 'PUBLICADO', publicado_en: new Date() },
    select: { resultado: true, version: true, creado_por: true },
  });
  await liberar(tx, ids, r.resultado, r.creado_por);
  await eventoCrm(
    tx,
    o,
    u,
    'REPORTE_ID_PUBLICADO',
    `Reporte v${r.version}: ${r.resultado} · I+D y complementos completos`,
    {
      estado_tecnico: r.resultado,
      ...(cerradas.includes(o.etapa)
        ? {}
        : {
            etapa: r.resultado === 'VIABLE' ? 'COTIZACION' : 'EN_ANALISIS_ID',
          }),
    },
  );
}
export async function concluirDesdeIrfm(
  tx: Tx,
  mid: number | null,
  u: Usuario,
) {
  if (!mid) return;
  const m = await bloquearGrupo(tx, mid, u);
  if (!m?.solicitud_id) return;
  const solicitud = await tx.id_solicitudes.findUniqueOrThrow({
    where: { id: m.solicitud_id },
  });
  if (solicitud.dictamen !== 'ESPERA_IRFM' || solicitud.liberada_en) return;
  if (!m.oportunidad_id) {
    if (!(await faltaIrfm(tx, [solicitud.id])))
      await liberar(tx, [solicitud.id], 'CONCLUIDO', u.usuario);
    return;
  }
  const ids = (
    await tx.id_solicitudes.findMany({
      where: { muestras: { some: { oportunidad_id: m.oportunidad_id } } },
      select: { id: true },
    })
  ).map((s) => s.id);
  if (await faltaIrfm(tx, ids)) return;
  const r = await tx.id_reportes_oportunidad.findFirst({
    where: { oportunidad_id: m.oportunidad_id, estado: 'BORRADOR' },
    orderBy: { version: 'desc' },
    select: { id: true },
  });
  if (r) await publicarComercial(tx, m.oportunidad_id, r.id, ids, u);
}
