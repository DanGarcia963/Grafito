import { cicloDeConsumos, cicloGrafito, controlaVueltas, validarCarga } from '../inventario/vueltas-grafito';
import type { ConfiguracionOperativa } from '../inventario/especificaciones.logic';
import {
  aptitudMaterial,
  especificacionesValidas,
} from '../inventario/especificaciones.logic';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { Usuario } from '../auth/auth.service';
import { texto, idValido } from '../investigacion/id.logic';
import { decimalCrm } from '../ventas/crm.workflow';
import {
  consumido,
  bloquearMaterial,
  crearOrdenProduccion,
  existencias,
} from '../inventario/inventario.logic';
import { TrazabilidadService } from '../trazabilidad/trazabilidad.service';
import { EventsGateway } from '../events.gateway';
import { calcularBalanceProduccion } from './production.logic';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import {
  equipos_tanques_tipo,
  equipos_tanques_estatus_proceso,
  lotes_produccion_estado_Calida,
  muestras_estado_Muestra,
  muestras_etapa_Muestra,
  muestras_categoria_Muestra,
} from '@prisma/client'; // <-- 1. Importar el Enum de Prisma

const condicionesProductoTerminado = ['REGENERADO', 'TERMINADO'] as const;

function cantidadSalidaProducida(inventario: any) {
  return (inventario.movimientos ?? [])
    .filter((movimiento: any) => movimiento.tipo === 'ENTRADA_PRODUCCION')
    .reduce(
      (total: Prisma.Decimal, movimiento: any) =>
        total
          .add(movimiento.cantidad)
          .sub(movimiento.reversion?.cantidad ?? 0),
      new Prisma.Decimal(0),
    );
}

function compatibleConOV(op: any, ov: any) {
  if (op.producto_id !== ov.producto_id || op.unidad !== ov.unidad)
    return false;
  return op.propietario_id
    ? ov.tipo_venta === 'SERVICIO_REGENERACION' &&
        ov.persona_id === op.propietario_id
    : ov.tipo_venta !== 'SERVICIO_REGENERACION';
}

@Injectable()
export class ProductionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tiempos: TrazabilidadService,
    private readonly eventos: EventsGateway,
  ) {}

  /**
   * La interfaz NO es una barrera de autorización: cada operación que el
   * operador de tanques puede efectuar comprueba además su línea Grafito.
   * El responsable general mantiene todos sus permisos existentes.
   */
  async exigirAlcanceTanques(
    usuario: Usuario,
    recurso: 'TANQUE' | 'LP',
    id: number,
  ) {
    if (usuario.area !== 'operador_tanques') return;
    if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0)
      throw new ForbiddenException('Recurso de tanques inválido.');
    const disponible = recurso === 'TANQUE'
      ? await this.prisma.equipos_tanques.count({
          where: { id_Equipos_Tanques: Number(id), tipo: 'GRAFITO' },
        })
      : await this.prisma.lotes_produccion.count({
          where: {
            id_Lote_Produccion: Number(id),
            ordenes_produccion: { is: {
              linea_Produccion: { equals: 'GRAFITO', mode: 'insensitive' },
            } },
          },
        });
    if (!disponible)
      throw new ForbiddenException('El operador solo puede gestionar tanques y lotes de la línea Grafito.');
  }

  async obtenerTodasLasOrdenesGrafito() {
    const result = await this.prisma.ordenes_produccion.findMany({
      where: { linea_Produccion: { equals: 'GRAFITO', mode: 'insensitive' } },
      include: {
        propietario: { select: { nombre: true } },
        productos_materiales: true,
        responsable: { select: { nombre: true } },
        ventas_asignadas: {
          include: {
            orden_venta: {
              include: { cliente: { select: { nombre: true } } },
            },
          },
        },
        reservas_material: {
          include: {
            lote: { include: { producto: true } },
            ubicacion: true,
            movimientos: { include: { reversion: true } },
          },
        },
        lotes_produccion: {
          include: {
            movimientos: { include: { reversion: true, lote: { select: { folio: true, especificaciones: true } } } },
            inventario_obtenido: true,
          },
          orderBy: { id_Lote_Produccion: 'asc' },
        },
      },
      orderBy: { creado_en: 'desc' },
    });
    const ordenesOrdenadas = [...result].sort(
      (a, b) =>
        Number(b.ventas_asignadas.length > 0) -
          Number(a.ventas_asignadas.length > 0) ||
        b.creado_en.getTime() - a.creado_en.getTime(),
    );
    const ids = result.flatMap((o) =>
      o.lotes_produccion.map((l) => l.id_Lote_Produccion),
    );
    const bitacora = await this.prisma.proceso_eventos.findMany({
      where: { lote_id: { in: ids } },
      orderBy: { id: 'desc' },
      take: 500,
    });
    const idReservas = [...new Set(ordenesOrdenadas.flatMap(o =>
      o.reservas_material.map(r => r.lote_inventario_id)))];
    const contenedoresFisicos = idReservas.length
      ? await this.prisma.inventario_contenedores.findMany({
          where: { lote_inventario_id: { in: idReservas }, saldo_kg: { gt: 0 } },
          orderBy: { id: 'asc' },
        })
      : [];
    return {
      success: true,
      result: ordenesOrdenadas.map((o) => ({
        ...o,
        reservas_material: o.reservas_material.map((r) => ({
          ...r,
          ciclo: controlaVueltas(r.lote.producto) || controlaVueltas(o.productos_materiales)
            ? cicloGrafito([r.lote]) : null,
          pendiente: r.cantidad.sub(consumido(r.movimientos)),
          contenedores_fisicos: contenedoresFisicos.filter(x =>
            x.lote_inventario_id === r.lote_inventario_id &&
            x.ubicacion_id === r.ubicacion_id),
        })),
        lotes_produccion: o.lotes_produccion.map((l) => {
          const cantidad_cargada =
            l.cantidad_Cargada ?? consumido(l.movimientos);
          const cantidad_producida = l.movimientos
            .filter((m) => m.tipo === 'ENTRADA_PRODUCCION')
            .reduce(
              (a, m) => a.add(m.cantidad).sub(m.reversion?.cantidad ?? 0),
              new Prisma.Decimal(0),
            );
          const balance = calcularBalanceProduccion(
            cantidad_cargada,
            cantidad_producida,
          );
          const contenedores_producidos = l.inventario_obtenido.reduce(
            (total, inventario) => {
              const especificaciones = inventario.especificaciones as
                | Prisma.JsonObject
                | null;
              const contenedores = especificaciones?.contenedores;
              return total + (Array.isArray(contenedores) ? contenedores.length : 0);
            },
            0,
          );
          return {
            ...l,
            movimientos: l.movimientos.map(({ lote, ...movimiento }) => movimiento),
            ciclo: l.estado === 'EN_PROCESO' && controlaVueltas(o.productos_materiales)
              ? cicloGrafito(cicloDeConsumos(l.movimientos)) : null,
            cantidad_consumida: consumido(l.movimientos),
            cantidad_cargada,
            cantidad_producida,
            ...balance,
            contenedores_producidos,
          };
        }),
      })),
      bitacora,
    };
  }

  async ordenesVentaDisponibles() {
    const data = await this.prisma.crm_ordenes_venta.findMany({
      where: { estado: 'CONFIRMADA' },
      select: {
        id: true,
        folio: true,
        persona_id: true,
        producto_id: true,
        cantidad: true,
        unidad: true,
        tipo_venta: true,
        cliente: { select: { nombre: true } },
        producto: { select: { nombre_Producto: true } },
      },
      orderBy: { fecha_confirmacion: 'desc' },
    });
    return { success: true, data };
  }

  /** OP cerradas con salida liberada que aún puede asignarse a ventas. */
  async asignacionesProductoOV() {
    const [ordenes, ventas, existenciasActuales] = await Promise.all([
      this.prisma.ordenes_produccion.findMany({
        where: { estado_Plan: 'FINALIZADA' },
        include: {
          productos_materiales: { select: { nombre_Producto: true } },
          propietario: { select: { nombre: true } },
          lotes_produccion: {
            where: { estado: 'FINALIZADO', estado_Calida: 'LIBERADO' },
            include: {
              inventario_obtenido: {
                where: { condicion: { in: [...condicionesProductoTerminado] } },
                include: { movimientos: { include: { reversion: true } } },
              },
            },
          },
          ventas_asignadas: {
            include: {
              orden_venta: { include: { cliente: { select: { nombre: true } } } },
            },
          },
        },
        orderBy: { fecha_Termino_Real: 'desc' },
      }),
      this.prisma.crm_ordenes_venta.findMany({
        where: { estado: 'CONFIRMADA' },
        include: {
          cliente: { select: { nombre: true } },
          producto: { select: { nombre_Producto: true } },
          produccion_asignada: {
            select: { cantidad_producto_terminado: true },
          },
        },
        orderBy: { fecha_confirmacion: 'asc' },
      }),
      existencias(this.prisma),
    ]);

    // Los kg comerciales no identifican un envase. Se consulta el kardex
    // individual y la reserva ACTIVA exclusiva de cada contenedor.
    const inventariosProducto = ordenes.flatMap(op =>
      op.lotes_produccion.flatMap(lp => lp.inventario_obtenido.map(li => li.id)));
    const contenedoresProducto = inventariosProducto.length
      ? await this.prisma.inventario_contenedores.findMany({
          where: { lote_inventario_id: { in: inventariosProducto }, saldo_kg: { gt: 0 }, estado: 'VERIFICADO' },
          orderBy: [{ lote_inventario_id: 'asc' }, { codigo: 'asc' }],
        })
      : [];
    const reservadosFisicos = contenedoresProducto.length
      ? await this.prisma.crm_ov_contenedores.findMany({
          where: { contenedor_id: { in: contenedoresProducto.map(x => x.id) }, estado: 'ACTIVA' },
          select: { contenedor_id: true, orden_venta_id: true },
        })
      : [];
    const porEnvase = new Map(reservadosFisicos.map(x => [x.contenedor_id, x.orden_venta_id]));
    const candidatos = ordenes
      .map((op) => {
        const salidaLotes = op.lotes_produccion.flatMap((lote) =>
          lote.inventario_obtenido
            .map((inventario) => ({
              id_Lote_Produccion: lote.id_Lote_Produccion,
              no_Lote: lote.no_Lote,
              id_inventario: inventario.id,
              folio_inventario: inventario.folio,
              condicion: inventario.condicion,
              cantidad: cantidadSalidaProducida(inventario),
            }))
            .filter((salida) => salida.cantidad.gt(0)),
        );
        const cantidadProducida = salidaLotes.reduce(
          (total, salida) => total.add(salida.cantidad),
          new Prisma.Decimal(0),
        );
        const cantidadAsignada = op.ventas_asignadas.reduce(
          (total, asignacion) =>
            total.add(asignacion.cantidad_producto_terminado),
          new Prisma.Decimal(0),
        );
        const idsInventario = new Set(
          salidaLotes.map((salida) => salida.id_inventario),
        );
        const cantidadDisponible = existenciasActuales
          .filter((stock) => idsInventario.has(stock.lote_inventario_id))
          .reduce(
            (total, stock) => total.add(stock.disponible),
            new Prisma.Decimal(0),
          );
        if (cantidadProducida.lte(0)) return null;

        const ventasVinculadas = new Set(
          op.ventas_asignadas.map((asignacion) => asignacion.orden_venta_id),
        );
        const ventasCompatibles = ventas
          .filter(
            (ov) => ventasVinculadas.has(ov.id) && compatibleConOV(op, ov),
          )
          .map((ov) => {
            const actual = op.ventas_asignadas.find(
              (a) => a.orden_venta_id === ov.id,
            );
            const asignadoEnOV = ov.produccion_asignada.reduce(
              (total, asignacion) =>
                total.add(asignacion.cantidad_producto_terminado),
              new Prisma.Decimal(0),
            );
            return {
              id: ov.id,
              folio: ov.folio,
              persona_id: ov.persona_id,
              cliente: ov.cliente.nombre,
              producto_id: ov.producto_id,
              producto: ov.producto.nombre_Producto,
              tipo_venta: ov.tipo_venta,
              cantidad: ov.cantidad,
              cantidad_asignada: asignadoEnOV,
              cantidad_pendiente: Prisma.Decimal.max(
                ov.cantidad.sub(asignadoEnOV),
                0,
              ),
              cantidad_asignada_desde_esta_op:
                actual?.cantidad_producto_terminado ??
                new Prisma.Decimal(0),
              contenedores_asignados_desde_esta_op: contenedoresProducto
                .filter(c => idsInventario.has(c.lote_inventario_id)
                  && porEnvase.get(c.id) === ov.id)
                .map(c => c.id),
              tolerancia_entrega_kg: ov.tolerancia_entrega_kg,
              unidad: ov.unidad,
            };
          });

        return {
          id_Orden_Produc: op.id_Orden_Produc,
          no_Orden_Produc: op.no_Orden_Produc,
          linea_Produccion: op.linea_Produccion,
          producto_id: op.producto_id,
          producto: op.productos_materiales.nombre_Producto,
          unidad: op.unidad,
          propietario_id: op.propietario_id,
          propietario: op.propietario?.nombre ?? null,
          fecha_Termino_Real: op.fecha_Termino_Real,
          cantidad_producida_liberada: cantidadProducida,
          cantidad_producto_terminado_asignada: cantidadAsignada,
          cantidad_producto_terminado_disponible: Prisma.Decimal.max(
            cantidadDisponible,
            0,
          ),
          sobreasignada: cantidadAsignada.gt(cantidadProducida),
          lotes: salidaLotes,
          contenedores_disponibles: contenedoresProducto
            .filter(c => idsInventario.has(c.lote_inventario_id))
            .map(c => ({
              id: c.id,
              codigo: c.codigo,
              lote_inventario_id: c.lote_inventario_id,
              saldo_kg: c.saldo_kg,
              ubicacion_id: c.ubicacion_id,
              reserva_ov_id: porEnvase.get(c.id) ?? null,
            })),
          ventas_asignadas: op.ventas_asignadas.map((asignacion) => ({
            orden_venta_id: asignacion.orden_venta_id,
            folio: asignacion.orden_venta.folio,
            cliente: asignacion.orden_venta.cliente.nombre,
            cantidad_producto_terminado:
              asignacion.cantidad_producto_terminado,
            asignada_por: asignacion.cantidad_asignada_por,
            asignada_en: asignacion.cantidad_asignada_en,
          })),
          ventas_compatibles: ventasCompatibles,
        };
      })
      .filter((op): op is NonNullable<typeof op> => op !== null);

    return { success: true, data: candidatos };
  }

  async asignarProductoTerminadoOV(id: number, b: any, u: Usuario) {
    const ventaId = idValido(b.orden_venta_id);
    if (!Array.isArray(b.contenedor_ids) || b.contenedor_ids.length > 500)
      throw new BadRequestException('Selecciona los contenedores físicos que respaldan esta OV.');
    const idsContenedores: number[] = b.contenedor_ids.map((x:unknown) => idValido(x));
    if (new Set(idsContenedores).size !== idsContenedores.length)
      throw new BadRequestException('Hay contenedores repetidos en la selección.');
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Orden_Produc" FROM ordenes_produccion WHERE "id_Orden_Produc"=${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM crm_ordenes_venta WHERE id=${ventaId} FOR UPDATE`;
      const [op, ov] = await Promise.all([
        tx.ordenes_produccion.findUnique({
          where: { id_Orden_Produc: id },
          include: {
            lotes_produccion: {
              where: { estado: 'FINALIZADO', estado_Calida: 'LIBERADO' },
              include: { inventario_obtenido: { select: { id: true } } },
            },
            ventas_asignadas: {
              select: {
                orden_venta_id: true,
                cantidad_producto_terminado: true,
              },
            },
          },
        }),
        tx.crm_ordenes_venta.findUnique({ where: { id: ventaId } }),
      ]);
      if (!op || !ov) throw new NotFoundException('Orden no encontrada');
      if (op.estado_Plan !== 'FINALIZADA')
        throw new BadRequestException(
          'Cierra la OP antes de asignar producto terminado a una OV',
        );
      if (ov.estado !== 'CONFIRMADA')
        throw new BadRequestException('La OV debe estar confirmada');
      if (!compatibleConOV(op, ov))
        throw new BadRequestException(
          'Producto, unidad o propietario incompatible con la OV',
        );
      if (
        !op.ventas_asignadas.some(
          (asignacion) => asignacion.orden_venta_id === ventaId,
        )
      )
        throw new BadRequestException(
          'Primero vincula esta OV a la OP desde Órdenes y lotes',
        );

      const idsLotesProduccion = op.lotes_produccion.map(
        (lote) => lote.id_Lote_Produccion,
      );
      if (idsLotesProduccion.length)
        await tx.$queryRaw`SELECT "id_Lote_Produccion" FROM lotes_produccion WHERE "id_Lote_Produccion" IN (${Prisma.join(idsLotesProduccion.sort((a, b) => a - b))}) ORDER BY "id_Lote_Produccion" FOR UPDATE`;
      const idsInventario = op.lotes_produccion.flatMap((lote) =>
        lote.inventario_obtenido.map((inventario) => inventario.id),
      );
      await bloquearMaterial(tx, idsInventario);
      const inventario = idsInventario.length
        ? await tx.lotes_inventario.findMany({
            where: {
              id: { in: idsInventario },
              condicion: { in: [...condicionesProductoTerminado] },
            },
            include: { movimientos: { include: { reversion: true } } },
          })
        : [];
      const cantidadProducida = inventario.reduce(
        (total, lote) => total.add(cantidadSalidaProducida(lote)),
        new Prisma.Decimal(0),
      );
      if (cantidadProducida.lte(0))
        throw new BadRequestException(
          'La OP no tiene producto terminado liberado disponible para asignar',
        );

      // La cantidad comercial se deriva exclusivamente de los saldos físicos
      // y no de un campo manual, para que nadie reserve kg inexistentes.
      const contenedoresActuales = idsContenedores.length
        ? await tx.inventario_contenedores.findMany({ where: { id: { in: idsContenedores } } })
        : [];
      if (contenedoresActuales.length !== idsContenedores.length)
        throw new BadRequestException('Uno o más contenedores no existen.');
      for (const contenedorId of [...idsContenedores].sort((a,b)=>a-b))
        await tx.$queryRaw`SELECT id FROM inventario_contenedores WHERE id=${contenedorId} FOR UPDATE`;
      const contenedoresRecargados = idsContenedores.length
        ? await tx.inventario_contenedores.findMany({ where: { id: { in: idsContenedores } } })
        : [];
      if (contenedoresRecargados.some(c =>
        !idsInventario.includes(c.lote_inventario_id) ||
        c.estado !== 'VERIFICADO' || c.saldo_kg.lte(0)))
        throw new ConflictException('Solo puedes asignar contenedores verificados, con producto liberado, de esta OP.');
      const ajenas = idsContenedores.length
        ? await tx.crm_ov_contenedores.findMany({
            where: {
              contenedor_id: { in: idsContenedores }, estado: 'ACTIVA',
              NOT: { orden_venta_id: ventaId, orden_produccion_id: id },
            },
            select: { contenedor_id: true },
          }) : [];
      if (ajenas.length)
        throw new ConflictException('Un contenedor ya está reservado para otra OV.');
      const cantidad = contenedoresRecargados.reduce(
        (sum, c) => sum.add(c.saldo_kg), new Prisma.Decimal(0));
      const llave = {
        orden_venta_id_orden_produccion_id: {
          orden_venta_id: ventaId,
          orden_produccion_id: id,
        },
      };
      const existente = await tx.crm_ordenes_venta_produccion.findUnique({
        where: llave,
      });
      if (cantidad.isZero() && !existente)
        throw new BadRequestException(
          'La cantidad debe ser positiva para crear la asignación',
        );

      const existenciasActuales = await existencias(tx);
      const cantidadSinAsignar = existenciasActuales
        .filter((stock) => idsInventario.includes(stock.lote_inventario_id))
        .reduce(
          (total, stock) => total.add(stock.disponible),
          new Prisma.Decimal(0),
        );
      const maximoDisponibleOP = cantidadSinAsignar.add(
        existente?.cantidad_producto_terminado ?? 0,
      );
      const asignadoAOtrasOP = await tx.crm_ordenes_venta_produccion.aggregate({
        where: {
          orden_venta_id: ventaId,
          orden_produccion_id: { not: id },
        },
        _sum: { cantidad_producto_terminado: true },
      });
      const maximoPendienteOV = ov.cantidad.add(ov.tolerancia_entrega_kg).sub(
        asignadoAOtrasOP._sum.cantidad_producto_terminado ?? 0,
      );
      const cantidadActual =
        existente?.cantidad_producto_terminado ?? new Prisma.Decimal(0);
      if (cantidad.gt(maximoDisponibleOP) && cantidad.gt(cantidadActual))
        throw new ConflictException(
          `La OP solo tiene ${Prisma.Decimal.max(cantidadSinAsignar, 0).toString()} ${op.unidad} de producto terminado físicamente disponible sin asignar`,
        );
      if (cantidad.gt(maximoPendienteOV) && cantidad.gt(cantidadActual))
        throw new ConflictException(
          `La OV solo requiere ${Prisma.Decimal.max(maximoPendienteOV, 0).toString()} ${ov.unidad} adicionales`,
        );

      const anterioresEnvases = await tx.crm_ov_contenedores.findMany({
        where: { orden_venta_id: ventaId, orden_produccion_id: id, estado: 'ACTIVA' },
      });
      const seleccion = new Set(idsContenedores);
      const quitados = anterioresEnvases.filter(x => !seleccion.has(x.contenedor_id));
      if (quitados.length) {
        // Una carga preparada, incluso histórica, no se reasigna silenciosamente.
        const enEntrega = await tx.entrega_contenedores.count({
          where: { contenedor_id: { in: quitados.map(x => x.contenedor_id) } },
        });
        if (enEntrega)
          throw new ConflictException('No puedes desasignar un envase utilizado por una entrega. Cancela y concilia documentalmente.');
      }
      const yaAsignados = new Set(anterioresEnvases.map(x => x.contenedor_id));
      const nuevos = contenedoresRecargados.filter(x => !yaAsignados.has(x.id));
      const ahora = new Date();
      if (quitados.length)
        await tx.crm_ov_contenedores.updateMany({
          where: { id: { in: quitados.map(x => x.id) }, estado: 'ACTIVA' },
          data: { estado: 'LIBERADA', desasignado_por: u.usuario, desasignado_en: ahora },
        });
      if (nuevos.length)
        await tx.crm_ov_contenedores.createMany({
          data: nuevos.map(x => ({
            orden_venta_id: ventaId, orden_produccion_id: id,
            contenedor_id: x.id, cantidad_kg: x.saldo_kg,
            estado: 'ACTIVA', creado_por: u.usuario,
          })),
        });
      const asignacion = existente
        ? await tx.crm_ordenes_venta_produccion.update({
            where: llave,
            data: {
              cantidad_producto_terminado: cantidad,
              cantidad_asignada_por: u.usuario,
              cantidad_asignada_en: ahora,
            },
          })
        : await tx.crm_ordenes_venta_produccion.create({
            data: {
              orden_venta_id: ventaId,
              orden_produccion_id: id,
              cantidad_producto_terminado: cantidad,
              creado_por: u.usuario,
              cantidad_asignada_por: u.usuario,
              cantidad_asignada_en: ahora,
            },
          });
      await tx.proceso_eventos.create({
        data: {
          entidad: 'OP',
          entidad_id: id,
          ciclo: 1,
          fecha: ahora,
          accion: 'ASIGNAR_PRODUCTO_TERMINADO_OV',
          detalle: JSON.stringify({
            orden_venta_id: ventaId,
            cantidad_producto_terminado: cantidad.toString(),
            contenedor_ids: idsContenedores,
            contenedores_desasignados: quitados.map(x => x.contenedor_id),
            unidad: op.unidad,
            realizado_por: u.usuario,
          }),
        },
      });
      return asignacion;
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }

  async tanquesAreaProduccion(tipo: string) {
    try {
      const tipoNormalizado = String(tipo ?? '')
        .trim()
        .toUpperCase();
      if (
        !Object.values(equipos_tanques_tipo).includes(
          tipoNormalizado as equipos_tanques_tipo,
        )
      ) {
        throw new BadRequestException('Tipo de tanque inválido');
      }
      const tanques = await this.prisma.equipos_tanques.findMany({
        where: { tipo: tipoNormalizado as equipos_tanques_tipo },
        select: {
          id_Equipos_Tanques: true,
          codigo_Equipo: true,
          nombre_Equipo: true,
          status: true,
          estatus_proceso: true,
          capacidad: true,
          unidad_capacidad: true,
        },
        orderBy: { id_Equipos_Tanques: 'asc' },
      });

      return { success: true, result: tanques };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  async actualizarTanque({
    idLoteProduccion,
    tanqueId,
  }: {
    idLoteProduccion: number;
    tanqueId: number | null;
  }) {
    const id = this.tiempos.id(idLoteProduccion);
    const destino = tanqueId == null ? null : this.tiempos.id(tanqueId);
    await this.prisma.$transaction(async (tx) => {
      // Orden de bloqueo consistente con las transiciones de tanque.
      await tx.$queryRaw`SELECT "id_Equipos_Tanques" FROM equipos_tanques ORDER BY "id_Equipos_Tanques" FOR UPDATE`;
      const lote = await tx.lotes_produccion.findUnique({
        where: { id_Lote_Produccion: id },
      });
      if (!lote) throw new NotFoundException('Lote no encontrado');
      if (lote.tanque_id === destino) return;
      if (lote.estado !== 'EN_PROCESO')
        throw new BadRequestException(
          'Solo se pueden trasladar lotes en proceso',
        );
      if (!destino)
        throw new BadRequestException(
          'Registra la descarga y su cantidad obtenida para vaciar el tanque',
        );
      if (destino) {
        const tanque = await tx.equipos_tanques.findUnique({
          where: { id_Equipos_Tanques: destino },
        });
        if (!tanque || tanque.status !== 'OPERATIVO')
          throw new BadRequestException('Tanque no disponible');
        const op = await tx.ordenes_produccion.findUniqueOrThrow({
          where: { id_Orden_Produc: Number(lote.orden_Produccion_id) },
        });
        if (op.linea_Produccion?.toUpperCase() !== tanque.tipo)
          throw new BadRequestException('Tanque de otra línea de producción');
        const ms = await tx.movimientos_inventario.findMany({
          where: { lote_produccion_id: id },
          include: { lote: true, reversion: true },
        });
        if (
          ms.some(
            (m) =>
              m.tipo === 'SALIDA_CONSUMO' &&
              m.lote.unidad !== tanque.unidad_capacidad,
          ) ||
          consumido(ms).gt(tanque.capacidad)
        )
          throw new BadRequestException(
            'Unidad o capacidad de tanque incompatible',
          );
        if (
          await tx.lotes_produccion.findFirst({
            where: { tanque_id: destino, id_Lote_Produccion: { not: id } },
          })
        )
          throw new BadRequestException('El tanque ya tiene otro lote');
      }
      if (lote.tanque_id) {
        await this.tiempos.transicion(
          tx,
          {
            entidad: 'TANQUE',
            entidad_id: lote.tanque_id,
            lote_id: id,
            tanque_id: lote.tanque_id,
          },
          null,
        );
        await tx.equipos_tanques.update({
          where: { id_Equipos_Tanques: lote.tanque_id },
          data: { estatus_proceso: 'VACIO' },
        });
      }
      await tx.lotes_produccion.update({
        where: { id_Lote_Produccion: id },
        data: { tanque_id: destino },
      });
      if (destino) {
        await tx.equipos_tanques.update({
          where: { id_Equipos_Tanques: destino },
          data: { estatus_proceso: 'CARGANDO_TANQUE' },
        });
        await this.tiempos.transicion(
          tx,
          {
            entidad: 'TANQUE',
            entidad_id: destino,
            lote_id: id,
            tanque_id: destino,
          },
          'CARGANDO_TANQUE',
          true,
        );
      }
      const ctx = {
        entidad: 'TANQUE' as const,
        entidad_id: destino ?? lote.tanque_id!,
        lote_id: id,
        tanque_id: destino ?? lote.tanque_id,
      };
      const ultimo = await this.tiempos.ultimo(tx, ctx);
      await this.tiempos.evento(
        tx,
        ctx,
        ultimo?.ciclo ?? 1,
        'ASIGNACION_LOTE',
        { origen: lote.tanque_id, destino },
      );
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', { idLoteProduccion: id });
    return { idLoteProduccion: id, tanqueId: destino };
  }

  async agregarRegistroBitacora({
    idLoteProduccion,
    registro,
  }: {
    idLoteProduccion: number;
    registro: any;
  }) {
    const id = this.tiempos.id(idLoteProduccion);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Lote_Produccion" FROM lotes_produccion WHERE "id_Lote_Produccion" = ${id} FOR UPDATE`;
      const lote = await tx.lotes_produccion.findUnique({
        where: { id_Lote_Produccion: id },
      });
      if (!lote) throw new NotFoundException('Lote no encontrado');
      if (
        !registro ||
        typeof registro.observaciones !== 'string' ||
        !registro.observaciones.trim()
      )
        throw new BadRequestException('Escribe una observación');
      await tx.proceso_eventos.create({
        data: {
          entidad: 'LOTE',
          entidad_id: id,
          lote_id: id,
          tanque_id: lote.tanque_id,
          ciclo: 1,
          accion: 'NOTA_BITACORA',
          fecha: new Date(),
          detalle: JSON.stringify({
            observaciones: texto(registro.observaciones, 4000),
          }),
        },
      });
      const bitacora = await tx.proceso_eventos.findMany({
        where: { lote_id: id },
        orderBy: { id: 'desc' },
      });
      return { id_Lote_Produccion: id, bitacora };
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', { idLoteProduccion: id });
    return result;
  }

  async actualizarEstatusTanque({
    tanqueId,
    estatus_proceso,
    categoria_Muestra,
  }: {
    tanqueId: number;
    estatus_proceso: string;
    categoria_Muestra?: string;
    idVentaOrigen?: number;
  }) {
    const id = this.tiempos.id(tanqueId);
    const estado = String(estatus_proceso ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');
    if (
      !Object.values(equipos_tanques_estatus_proceso).includes(
        estado as equipos_tanques_estatus_proceso,
      )
    )
      throw new BadRequestException('Etapa de tanque inválida');
    const categoriaMuestra = String(categoria_Muestra ?? 'MUESTRA_INICIAL')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');
    if (
      estado === 'MUESTREO' &&
      !Object.values(muestras_categoria_Muestra).includes(
        categoriaMuestra as muestras_categoria_Muestra,
      )
    )
      throw new BadRequestException('Categoría de muestra inválida');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Equipos_Tanques" FROM equipos_tanques WHERE "id_Equipos_Tanques" = ${id} FOR UPDATE`;
      const tanque = await tx.equipos_tanques.findUnique({
        where: { id_Equipos_Tanques: id },
      });
      if (!tanque) throw new NotFoundException('Tanque no encontrado');
      const lote = await tx.lotes_produccion.findFirst({
        where: { tanque_id: id },
        include: {
          ordenes_produccion: {
            include: {
              ventas_asignadas: {
                include: {
                  orden_venta: {
                    select: { persona_id: true, tipo_venta: true },
                  },
                },
              },
              productos_materiales: true,
            },
          },
        },
      });
      if (lote)
        await tx.$queryRaw`SELECT "id_Lote_Produccion" FROM lotes_produccion WHERE "id_Lote_Produccion"=${lote.id_Lote_Produccion} FOR UPDATE`;
      if (estado === 'LIBERADO_CALIDAD' && lote?.estado_Calida !== 'LIBERADO')
        throw new BadRequestException('Calidad debe liberar el lote');
      if (estado !== 'VACIO' && !lote)
        throw new BadRequestException('Asigna un lote al tanque primero');
      if (estado === 'VACIO' && lote)
        throw new BadRequestException(
          'Usa Vaciar para retirar el lote del tanque',
        );
      if (tanque.estatus_proceso === estado)
        return { muestraId: null, cambio: false };
      const ctx = {
        entidad: 'TANQUE' as const,
        entidad_id: id,
        tanque_id: id,
        lote_id: lote?.id_Lote_Produccion,
      };
      const tramo = await this.tiempos.transicion(
        tx,
        ctx,
        estado === 'VACIO' ? null : estado,
      );
      await this.tiempos.evento(tx, ctx, tramo?.ciclo ?? 1, 'CAMBIO_PROCESO', {
        anterior: tanque.estatus_proceso,
        nuevo: estado,
      });
      let muestraId: number | null = null;
      if (estado === 'MUESTREO' && lote) {
        // Repetir la petición/etapa no crea otra muestra ni reinicia el reloj.
        const pendiente = await tx.muestras.findFirst({
          where: {
            tanque_id: id,
            lote_id: lote.id_Lote_Produccion,
            estado_Muestra: { notIn: ['APROBADO', 'RECHAZADO'] },
          },
        });
        if (pendiente && pendiente.categoria_Muestra !== (categoriaMuestra as muestras_categoria_Muestra))
          throw new ConflictException('Ya existe una muestra pendiente de otra categoría para este tanque/lote.');
        if (!pendiente) {
          // La muestra siempre necesita un producto real. Si el LP aún no tiene OP,
          // se toma del material de inventario que fue consumido para cargarlo.
          const consumos = await tx.movimientos_inventario.findMany({
            where: {
              lote_produccion_id: lote.id_Lote_Produccion,
              tipo: 'SALIDA_CONSUMO',
            },
            include: { lote: true },
            orderBy: { id_Movi_Invent: 'asc' },
          });
          const productosEntrada = [
            ...new Set(consumos.map((m) => m.lote.producto_id)),
          ];
          const productoOrden = lote.ordenes_produccion?.producto_id ?? null;
          if (
            productosEntrada.length > 1 ||
            (productoOrden != null &&
              productosEntrada.some(
                (productoId) => productoId !== productoOrden,
              ))
          )
            throw new BadRequestException(
              'Los materiales consumidos no coinciden en producto con el LP/OP',
            );
          const productoId = productoOrden ?? productosEntrada[0] ?? null;
          if (!productoId)
            throw new BadRequestException(
              'No se puede crear la muestra: vincula una OP o registra el consumo de inventario del LP para identificar el producto',
            );

          const propietariosEntrada = [
            ...new Set(
              consumos
                .filter((m) => m.lote.propiedad === 'DE_CLIENTE')
                .map((m) => m.lote.propietario_id)
                .filter((owner): owner is number => owner != null),
            ),
          ];
          if (propietariosEntrada.length > 1)
            throw new BadRequestException(
              'El LP contiene materiales de distintos clientes',
            );
          const clientesVenta = [
            ...new Set(
              (lote.ordenes_produccion?.ventas_asignadas ?? []).map(
                (asignacion) => asignacion.orden_venta.persona_id,
              ),
            ),
          ];
          const clienteId =
            lote.ordenes_produccion?.propietario_id ??
            (clientesVenta.length === 1 ? clientesVenta[0] : null) ??
            propietariosEntrada[0] ??
            null;
          if (
            propietariosEntrada.length &&
            clienteId !== propietariosEntrada[0]
          )
            throw new BadRequestException(
              'El propietario del material no coincide con la OP/venta',
            );
          const muestraData: Prisma.muestrasUncheckedCreateInput = {
            no_Muestra: lote.no_Lote,
            fecha_Toma: new Date(),
            Hora_Toma: new Date(),
            tanque_id: id,
            lote_id: lote.id_Lote_Produccion,
            producto_id: productoId,
            cliente_id: clienteId,
            categoria_Muestra: categoriaMuestra as muestras_categoria_Muestra,
          };
          const muestra = await tx.muestras.create({
            data: muestraData,
          });
          await tx.lotes_produccion.update({
            where: { id_Lote_Produccion: lote.id_Lote_Produccion },
            data: { estado_Calida: 'ESPERANDO_MUESTRA' },
          });
          muestraId = muestra.id_Muestra;
          const mctx = {
            entidad: 'MUESTRA' as const,
            entidad_id: muestraId,
            tanque_id: id,
            lote_id: lote.id_Lote_Produccion,
          };
          await this.tiempos.transicion(tx, mctx, 'TRASLADO');
          await this.tiempos.evento(tx, mctx, 1, 'TOMA_MUESTRA');
        }
      }
      if (estado === 'ESPERA_CALIDAD' && lote)
        await tx.lotes_produccion.update({
          where: { id_Lote_Produccion: lote.id_Lote_Produccion },
          data: { estado_Calida: 'ESPERANDO_MUESTRA' },
        });
      // La recepción y el inicio de análisis los confirma Laboratorio.
      await tx.equipos_tanques.update({
        where: { id_Equipos_Tanques: id },
        data: { estatus_proceso: estado as equipos_tanques_estatus_proceso },
      });
      return { muestraId, cambio: true };
    });
    if (result.cambio)
      this.eventos.notificar('ESTATUS_TANQUE_CAMBIADO', {
        tanqueId: id,
        estatus: estado,
        estatus_proceso: estado,
      });
    if (result.muestraId)
      this.eventos.notificar('MUESTRA_CREADA', {
        id_Muestra: result.muestraId,
      });
    return result;
  }
  /**
   * Inventario de apertura: captura una existencia física previa a la
   * digitalización, sin fingir recepción reciente ni generar una muestra nueva.
   */
  async registrarApertura(b: any, u: Usuario) {
    const folio = texto(b.folio, 100);
    const cantidad = decimalCrm(b.cantidad, 4);
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`apertura:${folio}`}))::text`;
      const previo = await tx.lotes_inventario.findUnique({ where: { folio } });
      if (previo)
        throw new ConflictException(
          `Ya existe el lote de inventario ${previo.folio} (ID ${previo.id}). Consulta su kardex antes de registrar otra apertura.`,
        );
      const producto = await tx.productos_materiales.findUnique({
        where: { id_Produc_Mater: idValido(b.producto_id) },
      });
      if (!producto) throw new BadRequestException('Producto inválido');
      const propiedad = b.propiedad;
      if (!['PROPIO', 'DE_CLIENTE'].includes(propiedad))
        throw new BadRequestException('Propiedad inválida');
      const propietarioId =
        propiedad === 'DE_CLIENTE' ? idValido(b.propietario_id) : null;
      if (propiedad === 'DE_CLIENTE' && !propietarioId)
        throw new BadRequestException('Selecciona el propietario del material');
      if (propietarioId) {
        const propietario = await tx.personas.findUnique({
          where: { id_Persona: propietarioId },
          select: { estatus: true, tipo_persona: true },
        });
        if (!propietario || propietario.estatus !== 'ACTIVO' ||
            !['CLIENTE','PROSPECTO'].includes(propietario.tipo_persona.toUpperCase()))
          throw new BadRequestException('El propietario de material ajeno debe ser un cliente o prospecto activo.');
      }
      if (propiedad === 'PROPIO' && b.propietario_id)
        throw new BadRequestException(
          'El inventario propio no lleva cliente propietario',
        );
      const condicion = b.condicion;
      const condiciones = [
        'NUEVO',
        'SUCIO',
        'REZAGADO',
        'FUERA_DE_ESPECIFICACION',
        'INTERMEDIO',
        'REGENERADO',
        'TERMINADO',
        'INSUMO',
      ];
      if (!condiciones.includes(condicion))
        throw new BadRequestException('Condición de apertura inválida');
      const estadoCalidad = b.estado_calidad_recepcion;
      if (
        !['CUARENTENA', 'LIBERADO', 'BLOQUEADO', 'RECHAZADO'].includes(
          estadoCalidad,
        )
      )
        throw new BadRequestException('Estado de Calidad inválido');
      if (
        condicion === 'FUERA_DE_ESPECIFICACION'
          ? estadoCalidad !== 'RECHAZADO'
          : estadoCalidad === 'RECHAZADO'
      )
        throw new BadRequestException(
          'F.E. debe conservarse como rechazado; usa esa condición solo para producto rechazado por Calidad',
        );
      const ubicacionId = idValido(b.ubicacion_id);
      if (
        !(await tx.inventario_ubicaciones.count({
          where: { id: ubicacionId, activo: true, tipo: { not: 'TANQUE' } },
        }))
      )
        throw new BadRequestException('Ubicación inválida');
      const especificaciones = especificacionesValidas(
        b.especificaciones,
        producto.configuracion_operativa,
        producto.UM,
        cantidad,
      );
      const observaciones = texto(b.observaciones, 4000);
      if (!observaciones)
        throw new BadRequestException(
          'Describe el origen o corte del inventario inicial',
        );
      const lote = await tx.lotes_inventario.create({
        data: {
          folio,
          producto_id: producto.id_Produc_Mater,
          unidad: producto.UM,
          propiedad,
          propietario_id: propietarioId,
          condicion,
          estado_calidad_recepcion: estadoCalidad,
          origen: 'APERTURA',
          especificaciones,
          observaciones,
          liberado_en: estadoCalidad === 'LIBERADO' ? new Date() : null,
          liberado_por: estadoCalidad === 'LIBERADO' ? u.usuario : null,
        },
      });
      await tx.movimientos_inventario.create({
        data: {
          folio_Movi: `INI-${randomUUID()}`,
          clave_evento: `apertura:${folio}`,
          tipo: 'APERTURA',
          cantidad,
          lote_inventario_id: lote.id,
          ubicacion_destino_id: ubicacionId,
          realizado_por: u.usuario,
          motivo: observaciones,
        },
      });
      return lote;
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }
  /**
   * Auditoría de lectura: muestra la cadena real de trazabilidad sin fabricar
   * relaciones redundantes ni cambiar estados. No considera la ausencia de
   * tanque/datos de arranque como error en un LP PENDIENTE.
   */
  async auditoriaCadena(opId: number) {
    const op = await this.prisma.ordenes_produccion.findUnique({
      where: { id_Orden_Produc: opId },
      include: {
        reservas_material: {
          include: {
            lote: { select: {
              id: true, folio: true, origen: true,
              recepcion_id: true, orden_venta_id: true, lote_produccion_id: true,
            } },
          },
        },
        ventas_asignadas: {
          include: { orden_venta: { select: {
            id: true, folio: true, estado: true, cantidad: true, unidad: true,
          } } },
        },
        lotes_produccion: {
          include: {
            inventario_obtenido: {
              include: { movimientos: { select: {
                tipo: true, cantidad: true, lote_produccion_id: true,
              } } },
            },
            movimientos: { select: {
              tipo: true, cantidad: true, reserva_id: true, lote_inventario_id: true,
            } },
          },
        },
      },
    });
    if (!op) throw new NotFoundException('OP no encontrada.');
    const alertas: Array<{ nivel: 'ERROR' | 'AVISO' | 'INFO'; codigo: string; detalle: string }> = [];
    const marcar = (nivel: 'ERROR' | 'AVISO' | 'INFO', codigo: string, detalle: string) =>
      alertas.push({ nivel, codigo, detalle });
    const finalizada = op.estado_Plan === 'FINALIZADA';
    const reservaIds = new Set(op.reservas_material.map(x => x.id));
    if (!op.reservas_material.length)
      marcar('ERROR', 'OP_SIN_MP', 'La OP no tiene reservas que identifiquen la materia prima de origen.');
    if (!op.lotes_produccion.length)
      marcar(finalizada ? 'ERROR' : 'INFO', 'OP_SIN_LP',
        'La OP aún no tiene LP relacionados. Se completará cuando inicie producción.');
    if (finalizada && (!op.fecha_Inicio_Produccion || !op.fecha_Termino_Real))
      marcar('ERROR', 'OP_FECHAS', 'La OP finalizada carece de fechas de inicio o término.');
    const entradas = op.lotes_produccion.flatMap(lp => lp.inventario_obtenido);
    const envases = entradas.length
      ? await this.prisma.inventario_contenedores.findMany({
          where: { lote_inventario_id: { in: entradas.map(pt => pt.id) } },
          select: {
            id: true, codigo: true, lote_inventario_id: true,
            peso_inicial_kg: true, saldo_kg: true,
          },
        }) : [];
    const detalleLotes = op.lotes_produccion.map(lp => {
      const consumos = lp.movimientos.filter(m => m.tipo === 'SALIDA_CONSUMO');
      const fuenteMP = consumos.map(m => op.reservas_material.find(r =>
        r.id === m.reserva_id && r.lote_inventario_id === m.lote_inventario_id));
      if (lp.estado === 'PENDIENTE') {
        marcar('INFO', 'LP_PENDIENTE', `LP ${lp.no_Lote}: puede carecer de tanque, carga y fecha hasta su arranque.`);
      } else if (!lp.fecha_inicio || lp.cantidad_Cargada == null || lp.cantidad_Cargada.lte(0)) {
        marcar('ERROR', 'LP_ARRANQUE_INCOMPLETO', `LP ${lp.no_Lote}: faltan fecha o kg cargados.`);
      }
      if (lp.estado !== 'PENDIENTE' && !consumos.length)
        marcar('ERROR', 'LP_SIN_CONSUMOS', `LP ${lp.no_Lote}: no hay SALIDA_CONSUMO ligada a MP.`);
      if (fuenteMP.some(x => !x))
        marcar('ERROR', 'LP_CONSUMO_AJENO', `LP ${lp.no_Lote}: al menos un consumo no proviene de una reserva de esta OP.`);
      if (lp.estado === 'FINALIZADO' && !lp.fecha_fin)
        marcar('ERROR', 'LP_SIN_FIN', `LP ${lp.no_Lote}: estado FINALIZADO sin fecha de término.`);
      if (lp.estado === 'FINALIZADO' && lp.inventario_obtenido.length !== 1)
        marcar('ERROR', 'LP_PT_CARDINALIDAD',
          `LP ${lp.no_Lote}: debe generar un solo lote PT/F.E.; actualmente tiene ${lp.inventario_obtenido.length}.`);
      const salida = lp.inventario_obtenido.map(pt => {
        const eventosEntrada = pt.movimientos.filter(m =>
          m.tipo === 'ENTRADA_PRODUCCION' && m.lote_produccion_id === lp.id_Lote_Produccion);
        const kgEntradas = eventosEntrada.reduce((n,m) => n.add(m.cantidad), new Prisma.Decimal(0));
        const fisicos = envases.filter(c => c.lote_inventario_id === pt.id);
        const kgEnvases = fisicos.reduce((n,c) => n.add(c.peso_inicial_kg), new Prisma.Decimal(0));
        if (pt.origen !== 'PRODUCCION' || pt.lote_produccion_id !== lp.id_Lote_Produccion)
          marcar('ERROR', 'PT_ORIGEN', `PT ${pt.folio}: origen/LP no coinciden.`);
        if (eventosEntrada.length !== 1 || kgEntradas.lte(0))
          marcar('ERROR', 'PT_MOVIMIENTO', `PT ${pt.folio}: se esperaba una ENTRADA_PRODUCCION positiva.`);
        if (op.unidad === 'Kilogramos' && fisicos.length && !kgEnvases.eq(kgEntradas))
          marcar('ERROR', 'PT_CONTENEDORES_KG', `PT ${pt.folio}: envases iniciales ${kgEnvases} kg, entrada ${kgEntradas} kg.`);
        if (op.unidad === 'Kilogramos' && !fisicos.length)
          marcar('AVISO', 'PT_SIN_ENVASES', `PT ${pt.folio}: no tiene contenedores individualizados (revisar si es registro histórico).`);
        return { id: pt.id, folio: pt.folio, condicion: pt.condicion,
          origen: pt.origen, kg_entrada: kgEntradas.toString(),
          kg_contenedores_iniciales: kgEnvases.toString(),
          contenedores: fisicos.map(c => ({ id: c.id, codigo: c.codigo, saldo_kg: c.saldo_kg.toString() })) };
      });
      return {
        id: lp.id_Lote_Produccion, folio: lp.no_Lote, estado: lp.estado,
        calidad: lp.estado_Calida, cantidad_cargada: lp.cantidad_Cargada?.toString() ?? null,
        origen_mp: consumos.map(m => ({
          lote_inventario_id: m.lote_inventario_id,
          folio: op.reservas_material.find(r => r.lote_inventario_id === m.lote_inventario_id)?.lote.folio ?? null,
          reserva_id: m.reserva_id, kg_consumidos: m.cantidad.toString(),
        })),
        producto_terminado: salida,
      };
    });
    const asignacionesFisicas = await this.prisma.crm_ov_contenedores.findMany({
      where: { orden_produccion_id: opId, estado: 'ACTIVA' },
      select: { orden_venta_id: true, cantidad_kg: true },
    });
    const detalleOV = op.ventas_asignadas.map(a => {
      const kgFisicos = asignacionesFisicas.filter(x => x.orden_venta_id === a.orden_venta_id)
        .reduce((n,x) => n.add(x.cantidad_kg), new Prisma.Decimal(0));
      if (!kgFisicos.eq(a.cantidad_producto_terminado))
        marcar('AVISO', 'OV_KG_VS_CONTENEDORES',
          `OV ${a.orden_venta.folio}: OP registra ${a.cantidad_producto_terminado} kg asignados, pero ${kgFisicos} kg de envases físicos. Revisar reserva legacy o discrepancia.`);
      return { id: a.orden_venta_id, folio: a.orden_venta.folio,
        kg_asignados: a.cantidad_producto_terminado.toString(),
        kg_contenedores: kgFisicos.toString() };
    });
    return { success: true, data: {
      op: { id: op.id_Orden_Produc, folio: op.no_Orden_Produc, estado: op.estado_Plan },
      materia_prima: op.reservas_material.map(r => ({
        id: r.lote_inventario_id, folio: r.lote.folio, origen: r.lote.origen,
        recepcion_id: r.lote.recepcion_id, origen_lp_id: r.lote.lote_produccion_id,
        ov_material_entrada_id: r.lote.orden_venta_id,
        reserva_id: r.id, kg_reservados: r.cantidad.toString(), estado_reserva: r.estado,
      })),
      lotes_produccion: detalleLotes, ordenes_venta: detalleOV,
      alertas, errores: alertas.filter(a => a.nivel === 'ERROR').length,
      avisos: alertas.filter(a => a.nivel === 'AVISO').length,
    } };
  }

  async catalogos() {
    const [productos, personas, ubicaciones] = await Promise.all([
      this.prisma.productos_materiales.findMany({
        select: {
          id_Produc_Mater: true,
          nombre_Producto: true,
          UM: true,
          configuracion_operativa: true,
        },
        orderBy: { nombre_Producto: 'asc' },
      }),
      this.prisma.personas.findMany({
        where: { estatus: 'ACTIVO' },
        select: { id_Persona: true, nombre: true, tipo_persona: true },
        orderBy: { nombre: 'asc' },
      }),
      this.prisma.inventario_ubicaciones.findMany({
        where: { activo: true, tipo: { not: 'TANQUE' } },
      }),
    ]);
    // La función de cada selector es distinta. "personas" se conserva por
    // compatibilidad; las pantallas nuevas usan únicamente listas tipificadas.
    const clientes = personas.filter(p =>
      ['CLIENTE','PROSPECTO'].includes(p.tipo_persona.toUpperCase()));
    const remitentes = personas.filter(p =>
      ['CLIENTE','PROSPECTO','PROVEEDOR','GENERADOR','TRANSPORTISTA'].includes(p.tipo_persona.toUpperCase()));
    const responsables_produccion = personas.filter(p =>
      ['EMPLEADO','PERSONAL','PRODUCCION','OPERADOR_PRODUCCION','RESPONSABLE_PRODUCCION','JEFE_PRODUCCION'].includes(p.tipo_persona.toUpperCase()));
    const laboratoristas = personas.filter(p => p.tipo_persona.toUpperCase() === 'LABORATORISTA');
    return { success: true, productos, personas, clientes, remitentes,
      responsables_produccion, laboratoristas, ubicaciones };
  }
  async stock(ovId?: string) {
    if (!ovId) return { success: true, data: await existencias(this.prisma) };
    const id = idValido(ovId);
    const ov = await this.prisma.crm_ordenes_venta.findUnique({ where: { id } });
    if (!ov || ov.estado !== 'CONFIRMADA')
      throw new BadRequestException('Selecciona una OV confirmada.');
    // Incluye exclusivamente material propio o material de este cliente/OV.
    return { success: true, data: await existencias(this.prisma, ov) };
  }
  async crearOrden(b: any, u: Usuario) {
    const ventaId = b.orden_venta_id ? idValido(b.orden_venta_id) : undefined;
    return {
      success: true,
      data: await this.prisma.$transaction((tx) =>
        crearOrdenProduccion(tx, b, u, ventaId),
      ),
    };
  }
  async lotesPendientes(soloGrafito = false) {
    const data = await this.prisma.lotes_produccion.findMany({
      where: {
        estado: 'PENDIENTE',
        ...(soloGrafito ? {
          ordenes_produccion: { is: {
            linea_Produccion: { equals: 'GRAFITO', mode: 'insensitive' as const },
          } },
        } : {}),
      },
      include: {
        ordenes_produccion: {
          select: {
            id_Orden_Produc: true,
            no_Orden_Produc: true,
            linea_Produccion: true,
            estado_Plan: true,
            productos_materiales: { select: { nombre_Producto: true } },
          },
        },
      },
      orderBy: { id_Lote_Produccion: 'desc' },
    });
    return { success: true, data };
  }

  async crearLotePendiente(b: any, u: Usuario) {
    const folio = texto(b.no_Lote, 50);
    if (!folio) throw new BadRequestException('Captura el folio del lote');
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`lp-pendiente:${folio}`}))::text`;
      const existente = await tx.lotes_produccion.findUnique({
        where: { no_Lote: folio },
      });
      if (existente)
        throw new ConflictException(
          `Ya existe el LP ${existente.no_Lote} (ID ${existente.id_Lote_Produccion}, estado ${existente.estado}). Utiliza Vincular OP o Iniciar lote; no crees otro registro.`,
        );
      const lote = await tx.lotes_produccion.create({
        data: {
          no_Lote: folio,
          estado: 'PENDIENTE',
          estado_Calida: 'PROCESANDO',
          observaciones: texto(b.observaciones, 4000) || null,
        },
      });
      await tx.proceso_eventos.create({
        data: {
          entidad: 'LOTE',
          entidad_id: lote.id_Lote_Produccion,
          ciclo: 1,
          fecha: new Date(),
          accion: 'CREAR_LOTE_PENDIENTE',
          detalle: JSON.stringify({ realizado_por: u.usuario }),
        },
      });
      return lote;
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }

  async vincularLoteOrden(id: number, b: any, u: Usuario) {
    const opId = idValido(b.orden_produccion_id);
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Equipos_Tanques" FROM equipos_tanques ORDER BY "id_Equipos_Tanques" FOR UPDATE`;
      await tx.$queryRaw`SELECT "id_Orden_Produc" FROM ordenes_produccion WHERE "id_Orden_Produc"=${opId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id_Lote_Produccion" FROM lotes_produccion WHERE "id_Lote_Produccion"=${id} FOR UPDATE`;
      const [lote, op] = await Promise.all([
        tx.lotes_produccion.findUnique({
          where: { id_Lote_Produccion: id },
          include: { movimientos: true, muestras: true },
        }),
        tx.ordenes_produccion.findUnique({ where: { id_Orden_Produc: opId } }),
      ]);
      if (!lote || !op) throw new NotFoundException('Lote u OP no encontrado');
      if (
        lote.estado !== 'PENDIENTE' ||
        lote.tanque_id ||
        lote.movimientos.length ||
        lote.muestras.length
      )
        throw new ConflictException(
          'Solo se puede asignar una OP a un lote pendiente aún no iniciado',
        );
      if (lote.orden_Produccion_id === opId) return lote;
      if (lote.orden_Produccion_id)
        throw new ConflictException('El lote ya pertenece a otra OP');
      if (
        op.linea_Produccion?.toUpperCase() !== 'GRAFITO' ||
        !['PLANIFICADA', 'EN_PROCESO'].includes(op.estado_Plan)
      )
        throw new BadRequestException('La OP no está disponible para Grafito');
      const actualizado = await tx.lotes_produccion.update({
        where: { id_Lote_Produccion: id },
        data: { orden_Produccion_id: opId },
      });
      await tx.proceso_eventos.create({
        data: {
          entidad: 'LOTE',
          entidad_id: id,
          ciclo: 1,
          fecha: new Date(),
          accion: 'VINCULAR_OP',
          detalle: JSON.stringify({
            orden_produccion_id: opId,
            realizado_por: u.usuario,
          }),
        },
      });
      return actualizado;
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }

  async iniciarLote(b: any, u: Usuario) {
    const opId = idValido(b.orden_produccion_id),
      tanqueId = idValido(b.tanque_id),
      folio = texto(b.no_Lote, 50);
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Equipos_Tanques" FROM equipos_tanques ORDER BY "id_Equipos_Tanques" FOR UPDATE`;
      await tx.$queryRaw`SELECT "id_Orden_Produc" FROM ordenes_produccion WHERE "id_Orden_Produc"=${opId} FOR UPDATE`;
      const op = await tx.ordenes_produccion.findUnique({
        where: { id_Orden_Produc: opId },
        include: { productos_materiales: true },
      });
      if (
        !op ||
        op.linea_Produccion?.toUpperCase() !== 'GRAFITO' ||
        !['PLANIFICADA', 'EN_PROCESO'].includes(op.estado_Plan)
      )
        throw new BadRequestException('Orden no disponible');
      const existente = await tx.lotes_produccion.findUnique({
        where: { no_Lote: folio },
      });
      if (existente) {
        if (existente.orden_Produccion_id !== opId)
          throw new BadRequestException(
            'Folio ocupado o lote pendiente sin vincular a esta OP',
          );
        if (existente.estado !== 'PENDIENTE')
          throw new ConflictException(
            `El LP ${existente.no_Lote} ya fue iniciado (estado ${existente.estado}). No se crea un segundo lote.`,
          );
        if (existente.tanque_id)
          throw new ConflictException(
            'El lote pendiente ya está asignado a un tanque',
          );
      }
      const tanque = await tx.equipos_tanques.findUnique({
        where: { id_Equipos_Tanques: tanqueId },
      });
      if (
        !tanque ||
        tanque.tipo !== 'GRAFITO' ||
        tanque.status !== 'OPERATIVO' ||
        tanque.estatus_proceso !== 'VACIO' ||
        (await tx.lotes_produccion.count({ where: { tanque_id: tanqueId } }))
      )
        throw new BadRequestException('Tanque no disponible');
      if (!Array.isArray(b.consumos) || !b.consumos.length)
        throw new BadRequestException(
          'Selecciona materiales reservados para este lote',
        );
      const consumos: {
        id: number; cantidad: Prisma.Decimal;
        contenedores: Array<{ id: number; cantidad: Prisma.Decimal }>;
      }[] = b.consumos.map((c: any) => ({
        id: idValido(c.reserva_id),
        cantidad: decimalCrm(c.cantidad, 4),
        contenedores: Array.isArray(c.contenedores) ? c.contenedores.map((x:any) => ({
          id: idValido(x.id), cantidad: decimalCrm(x.cantidad, 4),
        })) : [],
      }));
      if (new Set(consumos.map((c) => c.id)).size !== consumos.length)
        throw new BadRequestException('Reserva duplicada');
      let reservas = await tx.inventario_reservas.findMany({
        where: {
          orden_produccion_id: opId,
          id: { in: consumos.map((c) => c.id) },
        },
        include: {
          lote: {
            include: {
              producto: { select: { nombre_Producto: true, configuracion_operativa: true } },
              lote_produccion: true,
              recepcion: { select: { estado_checklist: true } },
              muestras: { where: { area_Muestra: 'CALIDAD', categoria_Muestra: 'MUESTRA_INICIAL' },
                select: { categoria_Muestra: true, estado_Muestra: true } },
            },
          },
          movimientos: { include: { reversion: true } },
        },
      });
      if (reservas.length !== consumos.length)
        throw new BadRequestException('Reserva ajena a la orden');
      await bloquearMaterial(
        tx,
        reservas.map((r) => r.lote_inventario_id),
      );
      reservas = await tx.inventario_reservas.findMany({
        where: {
          orden_produccion_id: opId,
          id: { in: consumos.map((c) => c.id) },
        },
        include: {
          lote: {
            include: {
              producto: { select: { nombre_Producto: true, configuracion_operativa: true } },
              lote_produccion: true,
              recepcion: { select: { estado_checklist: true } },
              muestras: { where: { area_Muestra: 'CALIDAD', categoria_Muestra: 'MUESTRA_INICIAL' },
                select: { categoria_Muestra: true, estado_Muestra: true } },
            },
          },
          movimientos: { include: { reversion: true } },
        },
      });
      if (reservas.some(r => r.lote.producto_id !== op.producto_id && controlaVueltas(r.lote.producto))) {
        throw new BadRequestException('El producto de grafito de la reserva debe coincidir con la OP.');
      }
      if (controlaVueltas(op.productos_materiales)) {
        validarCarga(reservas.map(r => r.lote));
      }
      let carga = new Prisma.Decimal(0);
      for (const c of consumos) {
        const r = reservas.find((r) => r.id === c.id)!;
        if (
          r.estado !== 'ACTIVA' ||
          r.cantidad.sub(consumido(r.movimientos)).lt(c.cantidad)
        )
          throw new BadRequestException('Reserva insuficiente');
        const aptitud = aptitudMaterial(r.lote);
        if (!(op.es_reproceso ? aptitud.reprocesable : aptitud.venta))
          throw new BadRequestException(
            'Material bloqueado o caducado para esta operación',
          );
        if (r.lote.unidad !== tanque.unidad_capacidad)
          throw new BadRequestException(
            'Unidad incompatible con capacidad del tanque',
          );
        carga = carga.add(c.cantidad);
      }
      if (carga.gt(tanque.capacidad))
        throw new BadRequestException(
          'La carga excede la capacidad del tanque',
        );
      const lote = existente
        ? await tx.lotes_produccion.update({
            where: { id_Lote_Produccion: existente.id_Lote_Produccion },
            data: {
              orden_Produccion_id: opId,
              tanque_id: tanqueId,
              cantidad_Cargada: carga,
              estado: 'EN_PROCESO',
              fecha_inicio: new Date(),
            },
          })
        : await tx.lotes_produccion.create({
            data: {
              no_Lote: folio,
              orden_Produccion_id: opId,
              tanque_id: tanqueId,
              cantidad_Cargada: carga,
              estado: 'EN_PROCESO',
              fecha_inicio: new Date(),
            },
          });
      for (const c of consumos) {
        const r = reservas.find((r) => r.id === c.id)!;
        const movConsumo = await tx.movimientos_inventario.create({
          data: {
            folio_Movi: `CON-${randomUUID()}`,
            clave_evento: `consumo:${lote.id_Lote_Produccion}:${r.id}`,
            tipo: 'SALIDA_CONSUMO',
            lote_inventario_id: r.lote_inventario_id,
            ubicacion_origen_id: r.ubicacion_id,
            lote_produccion_id: lote.id_Lote_Produccion,
            reserva_id: r.id,
            cantidad: c.cantidad,
            realizado_por: u.usuario,
          },
        });
        // Los contenedores físicos rastreados requieren selección EXPLÍCITA
        // para evitar atribuir un consumo FIFO como si fuera un conteo real.
        const fisicos = await tx.inventario_contenedores.findMany({
          where: { lote_inventario_id: r.lote_inventario_id, ubicacion_id: r.ubicacion_id },
          orderBy: { id: 'asc' },
        });
        if (fisicos.length) {
          if (!c.contenedores.length || new Set(c.contenedores.map(x => x.id)).size !== c.contenedores.length) {
            throw new BadRequestException('Selecciona explícitamente los contenedores físicos que cargarás en el tanque.');
          }
          const suma = c.contenedores.reduce((t,x) => t.add(x.cantidad), new Prisma.Decimal(0));
          if (!suma.eq(c.cantidad)) throw new ConflictException('La suma de contenedores no coincide con la cantidad cargada.');
          for (const elegido of [...c.contenedores].sort((a,b)=>a.id-b.id)) {
            await tx.$queryRawUnsafe('SELECT id FROM inventario_contenedores WHERE id=$1 FOR UPDATE', elegido.id);
            const item = await tx.inventario_contenedores.findUnique({ where: { id: elegido.id } });
            if (!item || item.lote_inventario_id !== r.lote_inventario_id ||
                item.ubicacion_id !== r.ubicacion_id || item.saldo_kg.lt(elegido.cantidad) ||
                (item.estado !== 'VERIFICADO' &&
                  !(r.lote.condicion === 'FUERA_DE_ESPECIFICACION' && item.estado === 'INCIDENCIA'))) {
              throw new ConflictException('Contenedor no disponible o incompatible con la reserva.');
            }
            const restante = item.saldo_kg.sub(elegido.cantidad);
            await tx.inventario_contenedores.update({
              where: { id: item.id },
              data: { saldo_kg: restante, ...(restante.isZero()?{ estado: 'AGOTADO' }:{}) },
            });
            await tx.contenedor_movimientos.create({
              data: {
                contenedor_id: item.id, movimiento_inventario_id: movConsumo.id_Movi_Invent,
                tipo: 'CONSUMO', cantidad: elegido.cantidad, actor: u.usuario,
              },
            });
          }
        } else if (c.contenedores.length) {
          throw new BadRequestException('La reserva es histórica y no tiene contenedores individualizados.');
        }
        if (consumido(r.movimientos).add(c.cantidad).eq(r.cantidad))
          await tx.inventario_reservas.update({
            where: { id: r.id },
            data: {
              estado: 'CONSUMIDA',
              cerrado_en: new Date(),
              motivo_cierre: 'Material consumido',
            },
          });
      }
      await tx.ordenes_produccion.update({
        where: { id_Orden_Produc: opId },
        data: {
          estado_Plan: 'EN_PROCESO',
          fecha_Inicio_Produccion: op.fecha_Inicio_Produccion ?? new Date(),
        },
      });
      await tx.equipos_tanques.update({
        where: { id_Equipos_Tanques: tanqueId },
        data: { estatus_proceso: 'CARGANDO_TANQUE' },
      });
      const ctx = {
        entidad: 'TANQUE' as const,
        entidad_id: tanqueId,
        tanque_id: tanqueId,
        lote_id: lote.id_Lote_Produccion,
      };
      const tramo = await this.tiempos.transicion(
        tx,
        ctx,
        'CARGANDO_TANQUE',
        true,
      );
      await this.tiempos.evento(tx, ctx, tramo!.ciclo, 'INICIO_LOTE', {
        realizado_por: u.usuario,
        consumos: b.consumos,
      });
      return lote;
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }
  async descargar(id: number, b: any, u: Usuario) {
    const cantidad = decimalCrm(b.cantidad, 4),
      ubicacion = idValido(b.ubicacion_id);
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Equipos_Tanques" FROM equipos_tanques ORDER BY "id_Equipos_Tanques" FOR UPDATE`;
      await tx.$queryRaw`SELECT "id_Lote_Produccion" FROM lotes_produccion WHERE "id_Lote_Produccion"=${id} FOR UPDATE`;
      const lote = await tx.lotes_produccion.findUnique({
        where: { id_Lote_Produccion: id },
        include: {
          movimientos: {
            where: { tipo: 'SALIDA_CONSUMO' },
            include: { reversion: true, lote: { select: { folio: true, especificaciones: true } } },
          },
          ordenes_produccion: {
            include: {
              ventas_asignadas: {
                include: {
                  orden_venta: {
                    select: { persona_id: true, tipo_venta: true },
                  },
                },
              },
              productos_materiales: true,
            },
          },
        },
      });
      if (!lote) throw new NotFoundException('Lote no encontrado');
      const previo = await tx.lotes_inventario.findFirst({
        where: { lote_produccion_id: id },
      });
      if (previo)
        throw new ConflictException(
          `Este LP ya tiene un PT registrado (${previo.folio}, inventario ID ${previo.id}). Consulta la descarga existente; no vuelvas a descargarlo.`,
        );
      if (lote.estado !== 'EN_PROCESO' || !lote.tanque_id)
        throw new BadRequestException('Lote no disponible para descarga');
      if (
        !(await tx.inventario_ubicaciones.count({
          where: { id: ubicacion, activo: true, tipo: { not: 'TANQUE' } },
        }))
      )
        throw new BadRequestException(
          'Selecciona una ubicación de destino activa',
        );
      const op = lote.ordenes_produccion;
      if (!op) {
        throw new BadRequestException(
          'La orden de producción asociada al lote no está disponible',
        );
      }
      const ov = op.ventas_asignadas.find(
        (asignacion) =>
          asignacion.orden_venta.tipo_venta === 'SERVICIO_REGENERACION',
      )?.orden_venta;
      const cliente =
        op.propietario_id ??
        (ov?.tipo_venta === 'SERVICIO_REGENERACION' ? ov.persona_id : null);
      const fe = b.destino_calidad === 'FE';
      if (fe) {
        const ultima = await tx.muestras.findFirst({
          where: { lote_id: id, area_Muestra: 'CALIDAD' },
          orderBy: { id_Muestra: 'desc' },
        });
        if (
          lote.estado_Calida !== 'RECHAZADO' ||
          !ultima ||
          ultima.categoria_Muestra !== 'MUESTRA_AJUSTADO' ||
          ultima.estado_Muestra !== 'RECHAZADO'
        )
          throw new BadRequestException(
            'F.E. requiere la última muestra ajustada rechazada',
          );
        const abierto = await tx.proceso_tramos.count({
          where: {
            entidad: 'MUESTRA',
            entidad_id: ultima.id_Muestra,
            fin: null,
          },
        });
        if (abierto)
          throw new BadRequestException('Hay una revisión de Calidad abierta');
      } else if (
        ['RECHAZADO', 'FUERA_DE_ESPECIFICACION'].includes(lote.estado_Calida) ||
        (b.destino_calidad === 'LIBERADO' && lote.estado_Calida !== 'LIBERADO')
      ) {
        throw new BadRequestException(
          'Libera el lote o descarga explícitamente como F.E. tras el rechazo final',
        );
      }
      if (!fe && op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO') {
        if (lote.estado_Calida !== 'LIBERADO') {
          throw new BadRequestException('El producto no se puede descargar como terminado sin liberación final de Calidad.');
        }
        const certificado = await tx.certificado_calidad.findFirst({
          where: {
            lote_id: id, estatus: 'EMITIDO', estatus_Calidad: 'APROBADO',
            documento_contenido: { not: null },
          },
          select: { id_Certif_Calidad: true },
        });
        if (!certificado) {
          throw new ConflictException('Falta el certificado digital aprobado de Calidad. No se permite descargar producto comercial sin expediente.');
        }
      }
      const config = op.productos_materiales.configuracion_operativa;
      const ciclo = op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO' && controlaVueltas(op.productos_materiales)
        ? validarCarga(cicloDeConsumos(lote.movimientos)) : null;
      let entrada = b.especificaciones;
      if (ciclo) {
        const atributos = { ...entrada?.atributos };
        delete atributos.numero_vuelta;
        delete atributos.tipo_prensa;
        const campo = (config as ConfiguracionOperativa | null)?.campos?.find(c => c.clave === 'tipo_prensa');
        if (campo) atributos.tipo_prensa = campo.opciones.find(p => p.toLowerCase() === ciclo.prensa.toLowerCase()) ?? ciclo.prensa;
        entrada = { ...entrada, atributos };
      }
      let especificaciones = especificacionesValidas(
        entrada,
        config,
        op.unidad,
        cantidad,
        {
          permitirContenedorParcial:
            op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO',
        },
      );
      if (ciclo && especificaciones) {
        especificaciones = {
          ...especificaciones,
          atributos: {
            ...(especificaciones.atributos as Prisma.InputJsonObject),
            tipo_prensa: ciclo.prensa,
            numero_vuelta: fe ? ciclo.vuelta : ciclo.siguiente,
          },
        };
      }
      const contenedores = (especificaciones as any)?.contenedores;
      if (
        op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO' &&
        op.unidad === 'Kilogramos' &&
        (!Array.isArray(contenedores) || contenedores.length === 0)
      )
        throw new BadRequestException(
          'Registra cada contenedor y su peso real para descargar el producto obtenido',
        );
      // Cada código identifica el MISMO envase físico durante sus ciclos.
      // El registro inventario_contenedores sigue siendo la ocupación material
      // del envase en ese lote. No se permiten envases nuevos/sin limpiar
      // al descargar Grafito, ni reutilizar envases despachados al cliente.
      const reutilizaciones = new Map<string, { anteriorId: number; raizId: number }>();
      if (op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO' &&
          op.unidad === 'Kilogramos' && Array.isArray(contenedores)) {
        for (const envase of [...contenedores].sort((a:any,b:any) =>
          String(a.codigo).localeCompare(String(b.codigo)))) {
          const codigo = String(envase.codigo ?? '').trim().toUpperCase();
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'envase:' + codigo}))::text`;
          const ocupaciones = await tx.inventario_contenedores.findMany({
            where: { codigo: { equals: codigo, mode: 'insensitive' } },
            orderBy: { id: 'desc' },
          });
          const anterior = ocupaciones[0];
          if (!anterior || ocupaciones.some(x => x.saldo_kg.gt(0)) ||
              !anterior.saldo_kg.isZero() || anterior.estado !== 'AGOTADO') {
            throw new ConflictException('El contenedor ' + codigo +
              ' no está vacío y disponible en el inventario físico.');
          }
          await tx.$queryRaw`SELECT id FROM inventario_contenedores WHERE id=${anterior.id} FOR UPDATE`;
          const ultimo = await tx.contenedor_movimientos.findFirst({
            where: { contenedor_id: anterior.id, tipo: { in: ['CONSUMO','DESPACHO'] } },
            orderBy: { id: 'desc' },
          });
          if (ultimo?.tipo !== 'CONSUMO')
            throw new ConflictException('El contenedor ' + codigo +
              ' no consta como vaciado en un tanque (o ya salió en una entrega).');
          const materialAnterior = await tx.lotes_inventario.findUnique({
            where: { id: anterior.lote_inventario_id },
            select: { propietario_id: true, especificaciones: true },
          });
          if (materialAnterior?.propietario_id != null &&
              materialAnterior.propietario_id !== cliente)
            throw new ConflictException('El contenedor ' + codigo + ' pertenece a otro cliente.');
          const historial = (materialAnterior?.especificaciones as any)?.contenedores;
          const ficha = Array.isArray(historial)
            ? historial.find((x:any) => String(x.codigo??'').trim().toUpperCase()===codigo)
            : null;
          if (ficha?.estado_limpieza !== 'LIMPIO' ||
              ficha?.revision_relleno?.resultado !== 'APROBADO') {
            throw new ConflictException('El contenedor ' + codigo +
              ' necesita limpieza e inspección de Calidad aprobada antes del rellenado.');
          }
          const raiz = Number(ficha?.contenedor_fisico_raiz_id);
          reutilizaciones.set(codigo, {
            anteriorId: anterior.id,
            raizId: Number.isSafeInteger(raiz) && raiz > 0 ? raiz : anterior.id,
          });
        }
      }
      const especificacionesTrazables = reutilizaciones.size
        ? {
            ...(especificaciones ?? {}),
            contenedores: (contenedores as any[]).map((envase:any) => ({
              ...envase,
              origen_contenedor_id: reutilizaciones.get(String(envase.codigo).trim().toUpperCase())!.anteriorId,
              contenedor_fisico_raiz_id: reutilizaciones.get(String(envase.codigo).trim().toUpperCase())!.raizId,
              // El nuevo contenido obliga a una nueva limpieza tras vaciarlo.
              estado_limpieza: 'SUCIO',
            })),
          } as Prisma.InputJsonObject
        : especificaciones;
      const material = await tx.lotes_inventario.create({
        data: {
          folio: `PT-${lote.no_Lote}`,
          producto_id: op.producto_id,
          unidad: op.unidad,
          propiedad: cliente ? 'DE_CLIENTE' : 'PROPIO',
          propietario_id: cliente,
          condicion: fe
            ? 'FUERA_DE_ESPECIFICACION'
            : cliente
              ? 'REGENERADO'
              : 'TERMINADO',
          especificaciones: especificacionesTrazables,
          origen: 'PRODUCCION',
          lote_produccion_id: id,
        },
      });
      const entradaProduccion = await tx.movimientos_inventario.create({
        data: {
          folio_Movi: `PRO-${randomUUID()}`,
          clave_evento: `produccion:${id}`,
          tipo: 'ENTRADA_PRODUCCION',
          lote_inventario_id: material.id,
          lote_produccion_id: id,
          ubicacion_destino_id: ubicacion,
          cantidad,
          realizado_por: u.usuario,
        },
      });
      // Identidad física de cada contenedor obtenido, sin duplicar kilos en el kardex.
      if (op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO' &&
          op.unidad === 'Kilogramos' && Array.isArray(contenedores)) {
        for (const envase of contenedores) {
          const codigo = String(envase.codigo ?? '').trim();
          const kg = new Prisma.Decimal(String(envase.peso_kg));
          const item = await tx.inventario_contenedores.create({
            data: {
              lote_inventario_id: material.id, codigo, peso_inicial_kg: kg,
              saldo_kg: kg, ubicacion_id: ubicacion, estado: fe ? 'INCIDENCIA' : 'VERIFICADO',
              verificado_por: fe ? null : u.usuario,
              verificado_en: fe ? null : new Date(),
            },
          });
          await tx.contenedor_movimientos.create({
            data: {
              contenedor_id: item.id, movimiento_inventario_id: entradaProduccion.id_Movi_Invent,
              tipo: 'PRODUCCION', cantidad: kg, actor: u.usuario,
              observaciones: reutilizaciones.has(codigo.toUpperCase())
                ? 'Relleno del mismo envase físico. Ocupación anterior: ' +
                  reutilizaciones.get(codigo.toUpperCase())!.anteriorId
                : null,
            },
          });
        }
      }
      await tx.lotes_produccion.update({
        where: { id_Lote_Produccion: id },
        data: {
          estado: 'FINALIZADO',
          fecha_fin: new Date(),
          tanque_id: null,
          ...(fe ? { estado_Calida: 'FUERA_DE_ESPECIFICACION' } : {}),
        },
      });
      const ctx = {
        entidad: 'TANQUE' as const,
        entidad_id: lote.tanque_id,
        tanque_id: lote.tanque_id,
        lote_id: id,
      };
      const tramo = await this.tiempos.transicion(tx, ctx, null);
      await this.tiempos.evento(tx, ctx, tramo?.ciclo ?? 1, 'DESCARGA_LOTE', {
        cantidad: cantidad.toString(),
        destino_calidad: fe ? 'FE' : lote.estado_Calida,
        ubicacion,
        realizado_por: u.usuario,
      });
      await tx.equipos_tanques.update({
        where: { id_Equipos_Tanques: lote.tanque_id },
        data: { estatus_proceso: 'VACIO' },
      });
      return material;
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }
  async ubicacion(b: any) {
    const codigo = texto(b.codigo, 50).toUpperCase();
    const nombre = texto(b.nombre, 150);
    const data = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'ubicacion:' + codigo}))::text`;
      const previa = await tx.inventario_ubicaciones.findFirst({
        where: {
          OR: [
            { codigo: { equals: codigo, mode: 'insensitive' } },
            { nombre: { equals: nombre, mode: 'insensitive' } },
          ],
        },
        select: { id: true, codigo: true, nombre: true },
      });
      if (previa)
        throw new ConflictException(
          `Ya existe la ubicación ${previa.codigo} — ${previa.nombre} (ID ${previa.id}). Selecciónala en el catálogo antes de crear otra.`,
        );
      return tx.inventario_ubicaciones.create({
        data: { codigo, nombre, tipo: 'ALMACEN' },
      });
    });
    return { success: true, data };
  }
  async recibirMaterial(b: any, u: Usuario) {
    const folio = texto(b.folio, 80),
      cantidad = decimalCrm(b.cantidad, 4);
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`recepcion:${folio}`}))::text`;
      const previo = await tx.lotes_llegada.findUnique({
        where: { no_lote: folio },
      });
      if (previo)
        throw new ConflictException(
          `Ya existe la recepción ${previo.no_lote} (ID ${previo.id}). Abre su checklist en lugar de dar de alta otra llegada.`,
        );
      const remitente = idValido(b.remitente_id),
        producto = await tx.productos_materiales.findUnique({
          where: { id_Produc_Mater: idValido(b.producto_id) },
        });
      if (!producto) throw new BadRequestException('Producto inválido');
      const personaRemitente = await tx.personas.findUnique({
        where: { id_Persona: remitente },
        select: { id_Persona: true, estatus: true, tipo_persona: true },
      });
      if (!personaRemitente || personaRemitente.estatus !== 'ACTIVO' ||
          !['CLIENTE','PROSPECTO','PROVEEDOR','GENERADOR','TRANSPORTISTA'].includes(personaRemitente.tipo_persona.toUpperCase()))
        throw new BadRequestException('Selecciona un cliente o proveedor remitente activo. No se permite personal interno o laboratoristas como remitentes.');
      if (b.propiedad === 'DE_CLIENTE' &&
          !['CLIENTE','PROSPECTO'].includes(personaRemitente.tipo_persona.toUpperCase()))
        throw new BadRequestException('La propiedad de cliente debe vincularse a una persona de tipo CLIENTE o PROSPECTO.');
      if (!['PROPIO', 'DE_CLIENTE'].includes(b.propiedad))
        throw new BadRequestException('Propiedad inválida');
      const ov = b.orden_venta_id
        ? await tx.crm_ordenes_venta.findUnique({
            where: { id: idValido(b.orden_venta_id) },
          })
        : null;
      if (
        b.orden_venta_id &&
        (!ov ||
          ov.estado !== 'CONFIRMADA' ||
          ov.persona_id !== remitente ||
          ov.tipo_venta !== 'SERVICIO_REGENERACION' ||
          b.propiedad !== 'DE_CLIENTE')
      )
        throw new BadRequestException(
          'Orden de venta incompatible con el propietario',
        );
      const ubicacion = idValido(b.ubicacion_id);
      if (
        !(await tx.inventario_ubicaciones.count({
          where: { id: ubicacion, activo: true, tipo: { not: 'TANQUE' } },
        }))
      )
        throw new BadRequestException('Ubicación inválida');
      if (b.condicion && !['SUCIO', 'INSUMO', 'REZAGADO'].includes(b.condicion))
        throw new BadRequestException('Condición de recepción inválida');

      const config = producto.configuracion_operativa as any;
      const esGrafitoPorPrensa =
        producto.UM === 'Kilogramos' &&
        Array.isArray(config?.campos) &&
        config.campos.some((campo: any) => campo.clave === 'tipo_prensa');

      type GrupoRecepcion = {
        especificaciones: Prisma.InputJsonObject | undefined;
        cantidad: Prisma.Decimal;
      };
      const grupos: GrupoRecepcion[] = [];
      if (esGrafitoPorPrensa) {
        if (!Array.isArray(b.grupos_grafito) || !b.grupos_grafito.length ||
            b.grupos_grafito.length > 50)
          throw new BadRequestException(
            'Registra entre 1 y 50 grupos de prensa y número de vuelta para el grafito',
          );
        const combinaciones = new Set<string>();
        const codigos = new Set<string>();
        let contenedoresTotales = 0;
        for (const item of b.grupos_grafito) {
          if (!item || typeof item !== 'object' || Array.isArray(item))
            throw new BadRequestException('Grupo de recepción inválido');
          const prensa = String(item.tipo_prensa ?? '').trim();
          const vuelta = Number(item.numero_vuelta);
          if (!Number.isSafeInteger(vuelta) || vuelta < 1 || vuelta > 99 ||
              String(item.numero_vuelta).trim() === '')
            throw new BadRequestException('Número de vuelta: utiliza un entero entre 1 y 99');
          const clave = `${prensa.toUpperCase()}:${vuelta}`;
          if (combinaciones.has(clave))
            throw new BadRequestException('Agrupa en un solo renglón la misma prensa y vuelta');
          combinaciones.add(clave);
          if (!Array.isArray(item.contenedores) || !item.contenedores.length)
            throw new BadRequestException('Cada grupo debe tener al menos un contenedor');
          contenedoresTotales += item.contenedores.length;
          if (contenedoresTotales > 500)
            throw new BadRequestException('Una recepción admite máximo 500 contenedores');
          const totalGrupo = item.contenedores.reduce(
            (total: Prisma.Decimal, envase: any) => {
              const codigo = String(envase?.codigo ?? '').trim().toUpperCase();
              if (!codigo || codigos.has(codigo))
                throw new BadRequestException('Cada contenedor debe tener un código único en toda la recepción');
              codigos.add(codigo);
              return total.add(decimalCrm(envase.peso_kg, 4));
            },
            new Prisma.Decimal(0),
          );
          const especificacion = especificacionesValidas({
            version: 1,
            atributos: { tipo_prensa: prensa },
            contenedores: item.contenedores,
          }, producto.configuracion_operativa, producto.UM, totalGrupo);
          if (!especificacion)
            throw new BadRequestException('Especificaciones de grupo inválidas');
          grupos.push({
            cantidad: totalGrupo,
            especificaciones: {
              ...especificacion,
              atributos: { tipo_prensa: prensa, numero_vuelta: vuelta },
            },
          });
        }
        const suma = grupos.reduce((acc, g) => acc.add(g.cantidad), new Prisma.Decimal(0));
        if (!suma.eq(cantidad))
          throw new BadRequestException('La suma de los grupos no coincide con la cantidad total recibida');
      } else {
        if (b.grupos_grafito != null)
          throw new BadRequestException('Los grupos por prensa solo están disponibles para grafito');
        const especificaciones = especificacionesValidas(
          b.especificaciones, producto.configuracion_operativa, producto.UM, cantidad,
        );
        grupos.push({ cantidad, especificaciones });
      }
      const recepcion = await tx.lotes_llegada.create({
        data: {
          no_lote: folio,
          remitente_id: remitente,
          creado_por: u.usuario,
          confirmado_por: u.usuario,
          confirmado_en: new Date(),
          estado_recepcion: 'CONFIRMADA',
        },
      });
      for (const [indice, grupo] of grupos.entries()) {
        const sufijo = esGrafitoPorPrensa ? `-G${indice + 1}` : '';
        const folioInventario = `MP-${folio}${sufijo}`;
        if (folioInventario.length > 100)
          throw new BadRequestException('Folio demasiado largo para los grupos de inventario');
        const lote = await tx.lotes_inventario.create({
          data: {
            folio: folioInventario,
            producto_id: producto.id_Produc_Mater,
            unidad: producto.UM,
            propiedad: b.propiedad,
            propietario_id: b.propiedad === 'DE_CLIENTE' ? remitente : null,
            condicion: b.condicion || (b.propiedad === 'DE_CLIENTE' ? 'SUCIO' : 'INSUMO'),
            especificaciones: grupo.especificaciones,
            origen: 'RECEPCION',
            recepcion_id: recepcion.id,
            orden_venta_id: ov?.id,
            estado_calidad_recepcion: 'CUARENTENA',
          },
        });
        const movEntrada = await tx.movimientos_inventario.create({
          data: {
            folio_Movi: `REC-${randomUUID()}`,
            clave_evento: esGrafitoPorPrensa
              ? `recepcion:${recepcion.id}:grupo:${indice + 1}`
              : `recepcion:${recepcion.id}`,
            tipo: 'ENTRADA_RECEPCION',
            cantidad: grupo.cantidad,
            lote_inventario_id: lote.id,
            ubicacion_destino_id: ubicacion,
            realizado_por: u.usuario,
          },
        });
        // Recepción: contenedores físicos en espera de checklist y aprobación.
        const detalles = (grupo.especificaciones as any)?.contenedores;
        if (producto.UM === 'Kilogramos' && Array.isArray(detalles)) {
          for (const envase of detalles) {
            const codigo = String(envase.codigo).trim().toUpperCase();
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'envase:' + codigo}))::text`;
            const ocupado = await tx.inventario_contenedores.findFirst({
              where: {
                codigo: { equals: codigo, mode: 'insensitive' },
                saldo_kg: { gt: 0 },
              },
            });
            if (ocupado) throw new ConflictException('El envase ' + codigo +
              ' ya conserva material en otro lote; no se puede dar de alta como segundo envase.');
            const ultimoUso = await tx.inventario_contenedores.findFirst({
              where: { codigo: { equals: codigo, mode: 'insensitive' } },
              orderBy: { id: 'desc' },
            });
            if (ultimoUso) {
              const ultimoMovimiento = await tx.contenedor_movimientos.findFirst({
                where: {
                  contenedor_id: ultimoUso.id,
                  tipo: { in: ['CONSUMO', 'DESPACHO'] },
                },
                orderBy: { id: 'desc' },
              });
              if (ultimoMovimiento?.tipo !== 'DESPACHO')
                throw new ConflictException('El envase ' + codigo +
                  ' ya está dentro de planta. No registres una segunda recepción; utiliza su trazabilidad.');
            }
            const kg = new Prisma.Decimal(String(envase.peso_kg));
            const item = await tx.inventario_contenedores.create({
              data: {
                lote_inventario_id: lote.id, codigo,
                peso_inicial_kg: kg, saldo_kg: kg, ubicacion_id: ubicacion,
                estado: 'POR_VERIFICAR',
              },
            });
            await tx.contenedor_movimientos.create({
              data: {
                contenedor_id: item.id, movimiento_inventario_id: movEntrada.id_Movi_Invent,
                tipo: 'RECEPCION', cantidad: kg, actor: u.usuario,
              },
            });
          }
        }
        // La llegada registra material y contenedores, sin fabricar una muestra.
        // El checklist de recepción es la autorización para su consumo posterior.
      }
      return recepcion;
    });
    this.eventos.notificar('INVENTARIO_CONTENEDORES_ACTUALIZADO', {});
    return { success: true, data };
  }
  async vincularVenta(id: number, b: any, u: Usuario) {
    const ventaId = idValido(b.orden_venta_id);
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_ordenes_venta WHERE id=${ventaId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id_Orden_Produc" FROM ordenes_produccion WHERE "id_Orden_Produc"=${id} FOR UPDATE`;
      const [ov, op] = await Promise.all([
        tx.crm_ordenes_venta.findUnique({ where: { id: ventaId } }),
        tx.ordenes_produccion.findUnique({
          where: { id_Orden_Produc: id },
          include: {
            reservas_material: { include: { lote: true } },
            lotes_produccion: { include: { inventario_obtenido: true } },
            ventas_asignadas: {
              select: { orden_venta_id: true },
            },
          },
        }),
      ]);
      if (!ov || !op) throw new NotFoundException('Orden no encontrada');
      if (ov.estado !== 'CONFIRMADA' || op.estado_Plan === 'CANCELADA')
        throw new BadRequestException('Orden cancelada');
      if (op.producto_id !== ov.producto_id || op.unidad !== ov.unidad)
        throw new BadRequestException('Producto o unidad incompatible');
      const insumos = op.reservas_material.map((r) => r.lote);
      const salidas = op.lotes_produccion.flatMap((l) => l.inventario_obtenido);
      await bloquearMaterial(
        tx,
        [...insumos, ...salidas].map((l) => l.id),
      );
      const propietario = op.propietario_id;
      if (
        (ov.tipo_venta === 'SERVICIO_REGENERACION' &&
          propietario !== ov.persona_id) ||
        (ov.tipo_venta !== 'SERVICIO_REGENERACION' && propietario != null) ||
        insumos.some(
          (l) =>
            l.propiedad === 'DE_CLIENTE' && l.propietario_id !== propietario,
        ) ||
        salidas.some((l) => l.propietario_id !== propietario)
      )
        throw new BadRequestException(
          'La venta no corresponde al propietario del material',
        );

      const llave = {
        orden_venta_id_orden_produccion_id: {
          orden_venta_id: ventaId,
          orden_produccion_id: id,
        },
      };
      const existente = await tx.crm_ordenes_venta_produccion.findUnique({
        where: llave,
      });
      if (existente) return op;
      await tx.crm_ordenes_venta_produccion.create({
        data: {
          orden_venta_id: ventaId,
          orden_produccion_id: id,
          creado_por: u.usuario,
        },
      });
      await tx.proceso_eventos.create({
        data: {
          entidad: 'OP',
          entidad_id: id,
          ciclo: 1,
          fecha: new Date(),
          accion: 'VINCULAR_VENTA',
          detalle: JSON.stringify({
            orden_venta_id: ventaId,
            realizado_por: u.usuario,
          }),
        },
      });
      return tx.ordenes_produccion.findUniqueOrThrow({
        where: { id_Orden_Produc: id },
        include: {
          ventas_asignadas: {
            include: {
              orden_venta: {
                include: { cliente: { select: { nombre: true } } },
              },
            },
          },
        },
      });
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }

  async marcarRezagado(id: number, b: any, u: Usuario) {
    const motivo = texto(b.motivo, 4000);
    return this.prisma.$transaction(async (tx) => {
      let lote = await tx.lotes_inventario.findUnique({ where: { id } });
      if (!lote) throw new NotFoundException('Material no encontrado');
      let ordenProduccionId: number | null = null;
      if (
        lote.lote_produccion_id &&
        ['REGENERADO', 'TERMINADO'].includes(lote.condicion)
      ) {
        const produccionOrigen = await tx.lotes_produccion.findUnique({
          where: { id_Lote_Produccion: lote.lote_produccion_id },
          select: { orden_Produccion_id: true },
        });
        if (produccionOrigen?.orden_Produccion_id == null)
          throw new BadRequestException('El LP no tiene OP de origen');
        ordenProduccionId = produccionOrigen.orden_Produccion_id;
        await tx.$queryRaw`SELECT "id_Orden_Produc" FROM ordenes_produccion WHERE "id_Orden_Produc" = ${ordenProduccionId} FOR UPDATE`;
        await tx.$queryRaw`SELECT "id_Lote_Produccion" FROM lotes_produccion WHERE "id_Lote_Produccion" = ${lote.lote_produccion_id} FOR UPDATE`;
      }
      await bloquearMaterial(tx, [id]);
      lote = await tx.lotes_inventario.findUnique({ where: { id } });
      if (!lote) throw new NotFoundException('Material no encontrado');
      if (['FUERA_DE_ESPECIFICACION', 'RESIDUO'].includes(lote.condicion))
        throw new BadRequestException('F.E. y residuos conservan su condición');
      if (
        lote.lote_produccion_id &&
        ['REGENERADO', 'TERMINADO'].includes(lote.condicion)
      ) {
        if (ordenProduccionId == null)
          throw new BadRequestException('El LP no tiene OP de origen');
        const op = await tx.ordenes_produccion.findUnique({
          where: { id_Orden_Produc: ordenProduccionId },
          include: {
            ventas_asignadas: {
              select: { cantidad_producto_terminado: true },
            },
            lotes_produccion: {
              where: {
                estado: 'FINALIZADO',
                estado_Calida: 'LIBERADO',
                id_Lote_Produccion: { not: lote.lote_produccion_id },
              },
              include: {
                inventario_obtenido: {
                  where: { condicion: { in: [...condicionesProductoTerminado] } },
                  include: { movimientos: { include: { reversion: true } } },
                },
              },
            },
          },
        });
        if (!op) throw new NotFoundException('OP de origen no encontrada');
        const comprometido = op.ventas_asignadas.reduce(
          (total, asignacion) =>
            total.add(asignacion.cantidad_producto_terminado),
          new Prisma.Decimal(0),
        );
        const otrasSalidas = op.lotes_produccion
          .flatMap((lp) => lp.inventario_obtenido)
          .reduce(
            (total, inventario) =>
              total.add(cantidadSalidaProducida(inventario)),
            new Prisma.Decimal(0),
          );
        if (comprometido.gt(otrasSalidas))
          throw new ConflictException(
            'Este producto está comprometido con una OV. Reduce la asignación o conserva suficiente producto liberado en esta OP antes de marcarlo como rezagado.',
          );
      }
      await tx.proceso_eventos.create({
        data: {
          entidad: 'INVENTARIO',
          entidad_id: id,
          ciclo: 1,
          fecha: new Date(),
          accion: 'MARCAR_REZAGADO',
          detalle: JSON.stringify({
            motivo,
            anterior: lote.condicion,
            realizado_por: u.usuario,
          }),
        },
      });
      return {
        success: true,
        data: await tx.lotes_inventario.update({
          where: { id },
          data: { condicion: 'REZAGADO' },
        }),
      };
    });
  }

  async cerrarOrden(id: number, b: any, u: Usuario) {
    const estado = b.estado;
    if (!['FINALIZADA', 'CANCELADA'].includes(estado))
      throw new BadRequestException('Estado inválido');
    const data = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id_Orden_Produc" FROM ordenes_produccion WHERE "id_Orden_Produc"=${id} FOR UPDATE`;
      const op = await tx.ordenes_produccion.findUnique({
        where: { id_Orden_Produc: id },
        include: {
          lotes_produccion: {
            include: {
              inventario_obtenido: { include: { movimientos: true } },
              movimientos: { select: { tipo: true, reserva_id: true, lote_inventario_id: true } },
            },
          },
          reservas_material: true,
        },
      });
      if (!op) throw new NotFoundException('Orden no encontrada');
      if (op.estado_Plan === estado) return op;
      if (['FINALIZADA', 'CANCELADA'].includes(op.estado_Plan))
        throw new BadRequestException('Orden cerrada');
      if (
        op.lotes_produccion.some((l) =>
          ['PENDIENTE', 'EN_PROCESO'].includes(l.estado),
        )
      )
        throw new BadRequestException(
          'Termina los lotes abiertos antes de cerrar la orden',
        );
      if (estado === 'FINALIZADA' && !op.fecha_Inicio_Produccion)
        throw new BadRequestException('La orden aún no inició');
      if (estado === 'FINALIZADA' &&
          op.linea_Produccion?.trim().toUpperCase() === 'GRAFITO') {
        if (!op.lotes_produccion.length)
          throw new ConflictException('No puedes finalizar una OP sin LP relacionados. Inicia al menos un lote.');
        const reservasOP = new Set(op.reservas_material.map(r => r.id));
        for (const lp of op.lotes_produccion) {
          if (lp.orden_Produccion_id !== op.id_Orden_Produc ||
              lp.estado !== 'FINALIZADO' || !lp.fecha_inicio || !lp.fecha_fin ||
              lp.cantidad_Cargada == null || lp.cantidad_Cargada.lte(0))
            throw new ConflictException(
              `El LP ${lp.no_Lote} está incompleto: revisa OP, fechas, carga y estado FINALIZADO.`);
          const consumos = lp.movimientos.filter(m =>
            m.tipo === 'SALIDA_CONSUMO' && m.reserva_id != null &&
            reservasOP.has(m.reserva_id));
          if (!consumos.length)
            throw new ConflictException(
              `El LP ${lp.no_Lote} no tiene movimientos de consumo vinculados a reservas de esta OP.`);
          if (lp.inventario_obtenido.length !== 1)
            throw new ConflictException(
              `El LP ${lp.no_Lote} debe tener exactamente una salida de inventario (PT o F.E.); encontradas: ${lp.inventario_obtenido.length}.`);
          const pt = lp.inventario_obtenido[0];
          if (pt.origen !== 'PRODUCCION' || pt.lote_produccion_id !== lp.id_Lote_Produccion ||
              !pt.movimientos.some(m => m.tipo === 'ENTRADA_PRODUCCION' &&
                m.lote_produccion_id === lp.id_Lote_Produccion && m.cantidad.gt(0)))
            throw new ConflictException(
              `El PT ${pt.folio} no tiene un movimiento de entrada vinculado a su LP ${lp.no_Lote}.`);
        }
      }
      const motivo = texto(b.motivo, 4000);
      await bloquearMaterial(
        tx,
        op.reservas_material.map((r) => r.lote_inventario_id),
      );
      await tx.inventario_reservas.updateMany({
        where: { orden_produccion_id: id, estado: 'ACTIVA' },
        data: {
          estado: 'CANCELADA',
          cerrado_en: new Date(),
          motivo_cierre: motivo,
        },
      });
      await tx.proceso_eventos.create({
        data: {
          entidad: 'OP',
          entidad_id: id,
          ciclo: 1,
          accion: 'CIERRE_OP',
          fecha: new Date(),
          detalle: JSON.stringify({ estado, motivo, realizado_por: u.usuario }),
        },
      });
      return tx.ordenes_produccion.update({
        where: { id_Orden_Produc: id },
        data: {
          estado_Plan: estado,
          ...(estado === 'FINALIZADA'
            ? { fecha_Termino_Real: new Date() }
            : { motivo_cancelacion: motivo }),
        },
      });
    });
    this.eventos.notificar('TANQUE_ACTUALIZADO', {});
    return { success: true, data };
  }
}
