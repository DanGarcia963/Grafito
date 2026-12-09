import { Prisma } from '@prisma/client';

/**
 * Evidencia física de que MP de una recepción terminó atendiendo una OV.
 *
 * Dos rutas válidas y deliberadamente independientes:
 *   (1) MP de cliente recibida con orden_venta_id = OV.
 *   (2) OV -> envase PT reservado -> LP final -> SALIDA_CONSUMO
 *       -> reserva de la OP -> lote MP -> recepción con checklist.
 *
 * Jamás infiere procedencia por compartir cliente, prensa, producto, folio
 * de pedido o por enlazar una OP a OV sin evidencia de consumo y PT físico.
 * Es una consulta; NO llena ni altera lotes_inventario.orden_venta_id.
 */
export async function rastrearRecepcionOV(
  tx: Prisma.TransactionClient,
  orden: { id: number; persona_id: number; producto_id: number; tipo_venta: string },
) {
  type Prueba = {
    via: 'DIRECTA' | 'CONSUMO_PRODUCCION';
    materia_prima_id: number;
    materia_prima_folio: string;
    recepcion_id: number;
    recepcion_folio: string;
    orden_produccion_id: number | null;
    lote_produccion_id: number | null;
    producto_terminado_id: number | null;
    contenedores_pt_ids: number[];
  };
  const pruebas: Prueba[] = [];
  const whereMP = {
    origen: 'RECEPCION' as const,
    propiedad: 'DE_CLIENTE' as const,
    propietario_id: orden.persona_id,
    estado_calidad_recepcion: 'LIBERADO' as const,
    recepcion: {
      is: {
        remitente_id: orden.persona_id,
        estado_recepcion: 'CONFIRMADA' as const,
        estado_checklist: 'COMPLETADO' as const,
      },
    },
  };
  const recibidos = await tx.lotes_inventario.findMany({
    where: { ...whereMP, orden_venta_id: orden.id },
    select: {
      id: true, folio: true, recepcion_id: true,
      recepcion: { select: { id: true, no_lote: true } },
    },
  });
  for (const mp of recibidos)
    if (mp.recepcion && mp.recepcion_id != null)
      pruebas.push({
        via: 'DIRECTA', materia_prima_id: mp.id,
        materia_prima_folio: mp.folio,
        recepcion_id: mp.recepcion.id, recepcion_folio: mp.recepcion.no_lote,
        orden_produccion_id: null, lote_produccion_id: null,
        producto_terminado_id: null, contenedores_pt_ids: [],
      });

  if (orden.tipo_venta === 'SERVICIO_REGENERACION') {
    const [asignaciones, opsVenta] = await Promise.all([
      tx.crm_ov_contenedores.findMany({
        where: { orden_venta_id: orden.id, estado: 'ACTIVA' },
        select: {
          orden_produccion_id: true, contenedor_id: true,
          contenedor: { select: { lote_inventario_id: true } },
        },
      }),
      tx.crm_ordenes_venta_produccion.findMany({
        where: { orden_venta_id: orden.id },
        select: { orden_produccion_id: true },
      }),
    ]);
    const opsValidas = new Set(opsVenta.map(op => op.orden_produccion_id));
    const ptIds = [...new Set(asignaciones.map(x => x.contenedor.lote_inventario_id))];
    const pts = ptIds.length ? await tx.lotes_inventario.findMany({
      where: {
        id: { in: ptIds }, origen: 'PRODUCCION',
        producto_id: orden.producto_id,
      },
      select: {
        id: true, lote_produccion_id: true,
        lote_produccion: { select: {
          orden_Produccion_id: true, estado: true, estado_Calida: true,
        } },
      },
    }) : [];
    const ptPorId = new Map(pts.map(pt => [pt.id, pt]));
    const lpPorId = new Map<number, {
      opId: number; ptId: number; envases: Set<number>;
    }>();
    for (const a of asignaciones) {
      const pt = ptPorId.get(a.contenedor.lote_inventario_id);
      const lp = pt?.lote_produccion;
      if (!pt?.lote_produccion_id || !lp ||
          lp.orden_Produccion_id !== a.orden_produccion_id ||
          lp.estado !== 'FINALIZADO' || lp.estado_Calida !== 'LIBERADO' ||
          !opsValidas.has(a.orden_produccion_id)) continue;
      const existente = lpPorId.get(pt.lote_produccion_id);
      if (existente && existente.ptId !== pt.id) continue;
      const detalle = existente ?? {
        opId: a.orden_produccion_id, ptId: pt.id,
        envases: new Set<number>(),
      };
      detalle.envases.add(a.contenedor_id);
      lpPorId.set(pt.lote_produccion_id, detalle);
    }

    if (lpPorId.size) {
      const consumos = await tx.movimientos_inventario.findMany({
        where: {
          tipo: 'SALIDA_CONSUMO',
          lote_produccion_id: { in: [...lpPorId.keys()] },
          reserva_id: { not: null },
          cantidad: { gt: 0 },
          reversion: { is: null },
        },
        select: {
          lote_inventario_id: true, lote_produccion_id: true,
          reserva_id: true,
        },
      });
      const idsReserva = [...new Set(consumos.flatMap(m =>
        m.reserva_id == null ? [] : [m.reserva_id]))];
      const reservas = idsReserva.length ? await tx.inventario_reservas.findMany({
        where: { id: { in: idsReserva } },
        select: { id: true, lote_inventario_id: true, orden_produccion_id: true },
      }) : [];
      const reservaPorId = new Map(reservas.map(r => [r.id, r]));
      const idsMP = [...new Set(consumos.map(m => m.lote_inventario_id))];
      const mpEncontrados = idsMP.length ? await tx.lotes_inventario.findMany({
        where: { ...whereMP, id: { in: idsMP } },
        select: {
          id: true, folio: true, recepcion_id: true,
          recepcion: { select: { id: true, no_lote: true } },
        },
      }) : [];
      const mpPorId = new Map(mpEncontrados.map(mp => [mp.id, mp]));
      const vistos = new Set<string>();
      for (const mov of consumos) {
        const lpId = mov.lote_produccion_id;
        const lp = lpId == null ? undefined : lpPorId.get(lpId);
        const reserva = mov.reserva_id == null ? undefined : reservaPorId.get(mov.reserva_id);
        const mp = mpPorId.get(mov.lote_inventario_id);
        if (!lp || !reserva || !mp?.recepcion ||
            reserva.orden_produccion_id !== lp.opId ||
            reserva.lote_inventario_id !== mp.id) continue;
        const llave = `${lpId}:${mp.id}`;
        if (vistos.has(llave)) continue;
        vistos.add(llave);
        pruebas.push({
          via: 'CONSUMO_PRODUCCION',
          materia_prima_id: mp.id, materia_prima_folio: mp.folio,
          recepcion_id: mp.recepcion.id, recepcion_folio: mp.recepcion.no_lote,
          orden_produccion_id: lp.opId, lote_produccion_id: lpId,
          producto_terminado_id: lp.ptId,
          contenedores_pt_ids: [...lp.envases].sort((a,b) => a-b),
        });
      }
    }
  }

  const materiasPrimas = [...new Set(pruebas.map(x => x.materia_prima_id))];
  const movimientosEntrada = materiasPrimas.length
    ? await tx.movimientos_inventario.findMany({
        where: {
          tipo: 'ENTRADA_RECEPCION',
          lote_inventario_id: { in: materiasPrimas },
          reversion: { is: null },
        },
        select: { lote_inventario_id: true, cantidad: true },
      })
    : [];
  const kgPorMP = new Map<number, Prisma.Decimal>();
  for (const m of movimientosEntrada)
    kgPorMP.set(m.lote_inventario_id,
      (kgPorMP.get(m.lote_inventario_id) ?? new Prisma.Decimal(0)).add(m.cantidad));
  const listaRecepciones = new Map<number, {
    id: number; folio: string; lotes_mp_ids: number[];
    kg_entrada: Prisma.Decimal;
  }>();
  for (const p of pruebas) {
    const item = listaRecepciones.get(p.recepcion_id) ?? {
      id: p.recepcion_id, folio: p.recepcion_folio,
      lotes_mp_ids: [], kg_entrada: new Prisma.Decimal(0),
    };
    if (!item.lotes_mp_ids.includes(p.materia_prima_id)) {
      item.lotes_mp_ids.push(p.materia_prima_id);
      item.kg_entrada = item.kg_entrada.add(kgPorMP.get(p.materia_prima_id) ?? 0);
    }
    listaRecepciones.set(p.recepcion_id, item);
  }
  return {
    // Un manifiesto representa una recepción documental concreta; si la OV
    // deriva de varias recepciones, hay que identificar cuál corresponde al
    // documento en vez de acreditar arbitrariamente cualquiera de ellas.
    valida: pruebas.length > 0 && listaRecepciones.size === 1,
    ambigua: listaRecepciones.size > 1,
    directa: pruebas.some(p => p.via === 'DIRECTA'),
    por_consumo: pruebas.some(p => p.via === 'CONSUMO_PRODUCCION'),
    pruebas,
    recepciones: [...listaRecepciones.values()].map(r => ({
      ...r, kg_entrada: r.kg_entrada.toString(),
    })),
  };
}
