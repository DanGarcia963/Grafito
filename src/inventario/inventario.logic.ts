import { cicloGrafito, controlaVueltas, validarCarga } from './vueltas-grafito';
import {
  aptitudMaterial,
  saldosContenedoresRestantes,
} from './especificaciones.logic';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Usuario } from '../auth/auth.service';
import { idValido, texto } from '../investigacion/id.logic';
import { decimalCrm } from '../ventas/crm.workflow';
type Tx = Prisma.TransactionClient;
export async function existencias(
  tx: Tx,
  ov?: { persona_id: number; tipo_venta: string; id: number },
) {
  const lotes = await tx.lotes_inventario.findMany({
    where: ov
      ? {
          OR: [
            { propiedad: 'PROPIO' },
            ...(ov.tipo_venta === 'SERVICIO_REGENERACION'
              ? [
                  {
                    propiedad: 'DE_CLIENTE' as const,
                    propietario_id: ov.persona_id,
                    OR: [{ orden_venta_id: null }, { orden_venta_id: ov.id }],
                  },
                ]
              : []),
          ],
        }
      : {},
    orderBy: { id: 'asc' },
    include: {
      producto: true,
      recepcion: { select: { estado_checklist: true } },
      muestras: { where: { area_Muestra: 'CALIDAD', categoria_Muestra: 'MUESTRA_INICIAL' },
        select: { categoria_Muestra: true, estado_Muestra: true } },
      lote_produccion: {
        include: {
          ordenes_produccion: {
            include: {
              ventas_asignadas: {
                select: { cantidad_producto_terminado: true },
              },
            },
          },
        },
      },
      movimientos: true,
      reservas: {
        where: { estado: 'ACTIVA' },
        include: { movimientos: { include: { reversion: true } } },
      },
    },
  });
  const ubicaciones = await tx.inventario_ubicaciones.findMany({
    where: { activo: true },
    orderBy: { id: 'asc' },
  });
  const productoVentaPendientePorOP = new Map<number, Prisma.Decimal>();
  return lotes
    .flatMap((l) => {
      const saldoFisicoLote = l.movimientos.reduce(
        (a, m) =>
          a
            .add(m.ubicacion_destino_id == null ? 0 : m.cantidad)
            .sub(m.ubicacion_origen_id == null ? 0 : m.cantidad),
        new Prisma.Decimal(0),
      );
      const contenedores_restantes = saldosContenedoresRestantes(
        l.especificaciones,
        saldoFisicoLote,
      );
      const saldosUbicacion = ubicaciones.map((u) => {
        const fisico = l.movimientos.reduce(
          (a, m) =>
            a
              .add(m.ubicacion_destino_id === u.id ? m.cantidad : 0)
              .sub(m.ubicacion_origen_id === u.id ? m.cantidad : 0),
          new Prisma.Decimal(0),
        );
        const reservado = l.reservas
          .filter((r) => r.ubicacion_id === u.id)
          .reduce(
            (a, r) => a.add(r.cantidad.sub(consumido(r.movimientos))),
            new Prisma.Decimal(0),
          );
        return { ubicacion: u, fisico, reservado };
      });

      const op = l.lote_produccion?.ordenes_produccion;
      const opId = l.lote_produccion?.orden_Produccion_id;
      if (op && opId != null && !productoVentaPendientePorOP.has(opId)) {
        productoVentaPendientePorOP.set(
          opId,
          op.ventas_asignadas.reduce(
            (total, asignacion) =>
              total.add(asignacion.cantidad_producto_terminado),
            new Prisma.Decimal(0),
          ),
        );
      }
      const esProductoAsignable =
        l.origen === 'PRODUCCION' &&
        ['REGENERADO', 'TERMINADO'].includes(l.condicion) &&
        l.lote_produccion?.estado === 'FINALIZADO' &&
        l.lote_produccion.estado_Calida === 'LIBERADO' &&
        opId != null;
      const productoVentaPorUbicacion = new Map<number, Prisma.Decimal>();
      if (esProductoAsignable) {
        let pendiente = productoVentaPendientePorOP.get(opId!)!;
        for (const saldo of saldosUbicacion) {
          const fisicoNoReservado = Prisma.Decimal.max(
            saldo.fisico.sub(saldo.reservado),
            0,
          );
          const reservadoVenta = Prisma.Decimal.min(
            pendiente,
            fisicoNoReservado,
          );
          productoVentaPorUbicacion.set(saldo.ubicacion.id, reservadoVenta);
          pendiente = pendiente.sub(reservadoVenta);
        }
        productoVentaPendientePorOP.set(opId!, pendiente);
      }

      return saldosUbicacion.map(({ ubicacion: u, fisico, reservado }) => {
        const reservadoVenta =
          productoVentaPorUbicacion.get(u.id) ?? new Prisma.Decimal(0);
        const aptitud = aptitudMaterial(l);
        return {
          lote_inventario_id: l.id,
          folio: l.folio,
          producto_id: l.producto_id,
          producto: l.producto.nombre_Producto,
          unidad: l.unidad,
          propiedad: l.propiedad,
          propietario_id: l.propietario_id,
          condicion: l.condicion,
          origen: l.origen,
          estado_calidad_recepcion: l.estado_calidad_recepcion,
          especificaciones: l.especificaciones,
          ciclo: controlaVueltas(l.producto) ? cicloGrafito([l]) : null,
          contenedores_restantes,
          orden_venta_id: l.orden_venta_id,
          ubicacion_id: u.id,
          ubicacion: u.nombre,
          fisico,
          reservado: reservado.add(reservadoVenta),
          reservado_producto_venta: reservadoVenta,
          disponible: aptitud.venta
            ? fisico.sub(reservado).sub(reservadoVenta)
            : new Prisma.Decimal(0),
          disponible_reproceso: aptitud.reprocesable
            ? fisico.sub(reservado).sub(reservadoVenta)
            : new Prisma.Decimal(0),
          liberado: aptitud.liberado,
        };
      });
    })
    .filter((x) => !x.fisico.isZero() || !x.reservado.isZero());
}
export function consumido(
  ms: {
    tipo: string;
    cantidad: Prisma.Decimal;
    reversion?: { cantidad: Prisma.Decimal } | null;
  }[],
) {
  return ms.reduce(
    (a, m) =>
      m.tipo === 'SALIDA_CONSUMO'
        ? a.add(m.cantidad).sub(m.reversion?.cantidad ?? 0)
        : m.tipo === 'REVERSION'
          ? a.sub(m.cantidad)
          : a,
    new Prisma.Decimal(0),
  );
}
export async function bloquearMaterial(tx: Tx, ids: number[]) {
  if (ids.length)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM lotes_inventario WHERE id IN (${Prisma.join([...new Set(ids)].sort((a, b) => a - b))}) ORDER BY id FOR UPDATE`,
    );
}
export async function crearOrdenProduccion(
  tx: Tx,
  b: any,
  u: Usuario,
  ventaId?: number,
) {
  const folio = texto(b.no_Orden_Produc, 50);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`op:${folio}`}))::text`;
  if (ventaId)
    await tx.$queryRaw`SELECT id FROM crm_ordenes_venta WHERE id=${ventaId} FOR UPDATE`;
  const ov = ventaId
    ? await tx.crm_ordenes_venta.findFirst({
        where: {
          id: ventaId,
          ...(u.area === 'ventas' ? { vendedor_id: u.personaId } : {}),
        },
      })
    : null;
  if (ventaId && !ov)
    throw new NotFoundException('Orden de venta no encontrada');
  if (ov && ov.estado !== 'CONFIRMADA')
    throw new ConflictException('La OV debe estar confirmada para reservar su material.');
  const anterior = await tx.ordenes_produccion.findUnique({
    where: { no_Orden_Produc: folio },
  });
  if (anterior)
    throw new ConflictException(
      `Ya existe la OP ${anterior.no_Orden_Produc} (ID ${anterior.id_Orden_Produc}). Consulta y vincula esa OP, o utiliza un folio distinto; no se creó ninguna orden nueva.`,
    );
  const producto = await tx.productos_materiales.findUnique({
    where: { id_Produc_Mater: ov?.producto_id ?? idValido(b.producto_id) },
  });
  if (!producto) throw new BadRequestException('Producto inválido');
  const responsableId = idValido(b.responsable_id);
  const responsable = await tx.personas.findUnique({
    where: { id_Persona: responsableId },
    select: { id_Persona: true, nombre: true, tipo_persona: true, estatus: true },
  });
  if (!responsable || responsable.estatus !== 'ACTIVO' ||
      ['CLIENTE','PROSPECTO','PROVEEDOR','LABORATORISTA'].includes(responsable.tipo_persona.toUpperCase()))
    throw new BadRequestException(
      'Selecciona a una persona activa del personal de Producción, no a un cliente, proveedor o laboratorista.',
    );
  const cantidad = decimalCrm(b.cantidad, 4);
  if (
    !Array.isArray(b.materiales) ||
    !b.materiales.length ||
    b.materiales_completos !== true
  )
    throw new BadRequestException(
      'Selecciona y confirma todos los materiales necesarios',
    );
  const materiales: {
    lote: number;
    ubicacion: number;
    cantidad: Prisma.Decimal;
  }[] = b.materiales.map((m: any) => ({
    lote: idValido(m.lote_inventario_id),
    ubicacion: idValido(m.ubicacion_id),
    cantidad: decimalCrm(m.cantidad, 4),
  }));
  if (
    new Set(materiales.map((m) => `${m.lote}:${m.ubicacion}`)).size !==
    materiales.length
  )
    throw new BadRequestException('Material duplicado');
  await bloquearMaterial(
    tx,
    materiales.map((m) => m.lote),
  );
  const stocks = await existencias(tx, ov ?? undefined);
  const reproceso = b.es_reproceso === true;
  const motivo = reproceso ? texto(b.motivo_reproceso, 4000) : null;
  const propietarios = new Set<number>();
  for (const m of materiales) {
    const stock = stocks.find(
      (s) => s.lote_inventario_id === m.lote && s.ubicacion_id === m.ubicacion,
    );
    if (
      !stock ||
      (reproceso ? stock.disponible_reproceso : stock.disponible).lt(m.cantidad)
    )
      throw new ConflictException(
        'Existencia liberada insuficiente; actualiza los materiales',
      );
    if (String(b.linea_Produccion).trim().toUpperCase() === 'GRAFITO' && (stock.ciclo || controlaVueltas(producto))) {
      // Una OP puede reservar distintas vueltas para lotes de producción separados.
      validarCarga([stock]);
    }
    if (stock.orden_venta_id && stock.orden_venta_id !== ov?.id)
      throw new BadRequestException('Material comprometido con otra venta');
    if (stock.propiedad === 'DE_CLIENTE')
      propietarios.add(stock.propietario_id!);
  }
  if (propietarios.size > 1)
    throw new BadRequestException('No mezcles material de distintos clientes');
  const propietario = [...propietarios][0] ?? null;
  if (
    ov &&
    propietario &&
    (ov.tipo_venta !== 'SERVICIO_REGENERACION' || ov.persona_id !== propietario)
  )
    throw new BadRequestException('Venta incompatible con el propietario');
  if (ov) {
    if (
      ov.tipo_venta === 'SERVICIO_REGENERACION' &&
      !materiales.some((m) =>
        stocks.some(
          (s) =>
            s.lote_inventario_id === m.lote &&
            s.propiedad === 'DE_CLIENTE' &&
            s.propietario_id === ov.persona_id,
        ),
      )
    )
      throw new BadRequestException(
        'Reserva el material recibido de este cliente',
      );
  }
  return tx.ordenes_produccion.create({
    data: {
      no_Orden_Produc: folio,
      es_reproceso: reproceso,
      motivo_reproceso: motivo,
      propietario_id: propietario,
      producto_id: producto.id_Produc_Mater,
      cantidad_Planificada: cantidad,
      unidad: ov?.unidad ?? producto.UM,
      tipo_Operacion: texto(b.tipo_Operacion, 100),
      linea_Produccion: texto(b.linea_Produccion, 50),
      responsable_id: responsableId,
      creado_por: u.usuario,
      ...(ov
        ? {
            ventas_asignadas: {
              create: {
                orden_venta_id: ov.id,
                creado_por: u.usuario,
              },
            },
          }
        : {}),
      reservas_material: {
        create: materiales.map((m) => ({
          lote_inventario_id: m.lote,
          ubicacion_id: m.ubicacion,
          cantidad: m.cantidad,
          creado_por: u.usuario,
        })),
      },
    },
  });
}
