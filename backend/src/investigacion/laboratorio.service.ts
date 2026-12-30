import { IrfmService } from '../irfm/irfm.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma, productos_materiales_UM } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { Usuario } from '../auth/auth.service';
import { EventsGateway } from '../events.gateway';
import { TrazabilidadService } from '../trazabilidad/trazabilidad.service';
import {
  abierta,
  bloquearOportunidad,
  reiniciarTecnico,
} from '../ventas/crm.workflow';
import { fechaLote } from '../irfm/irfm.logic';
import { fichaValida, texto, idValido } from './id.logic';
import {
  Tx,
  trabajos,
  etapas,
  pasosValidos,
  muestraBase,
  solicitudBase,
  ejecuciones,
  opc,
  elegir,
  cantidad,
  unidad,
  fecha,
  pdf,
  lista,
  laboratorista,
  validarLiberacion,
  liberar,
  limpiarLiberacion,
} from './laboratorio.logic';
import { bloquearGrupo, faltaIrfm } from './liberacion';
import { resumir } from './indicadores';
type Archivo = Parameters<typeof fichaValida>[0];
const ctx = (id: number) => ({
  entidad: 'MUESTRA_ID' as const,
  entidad_id: id,
});
const cerrada = (estado: string) => ['APROBADO', 'RECHAZADO'].includes(estado);
const folio = (n: number) => String(n).padStart(4, '0');
const acceso = (u: Usuario): Prisma.id_solicitudesWhereInput =>
  u.area === 'ventas'
    ? { muestras: { some: { vendedor_id: u.personaId } } }
    : {};
@Injectable()
export class LaboratorioIdService {
  constructor(
    private prisma: PrismaService,
    private tiempos: TrazabilidadService,
    private eventos: EventsGateway,
    private irfm: IrfmService,
  ) {}
  private async guardar<T>(fn: (tx: Tx) => Promise<T>, avisarIrfm = false) {
    const data = await this.prisma.$transaction(fn, { timeout: 30000 });
    this.eventos.notificar('ID_MUESTRA_ACTUALIZADA', {});
    if (avisarIrfm) this.eventos.notificar('IRFM_ACTUALIZADO', {});
    return { success: true, data };
  }
  async catalogo(u: Usuario) {
    const productos = await this.prisma.productos_materiales.findMany({
      select: {
        id_Produc_Mater: true,
        nombre_Producto: true,
        UM: true,
        ...(u.area === 'id'
          ? {
              especificaciones_producto: {
                include: { parametros_laboratorio: true },
              },
            }
          : {}),
      },
      orderBy: { nombre_Producto: 'asc' },
    });
    const analisis = await this.prisma.irfm_catalogo_analisis.findMany({
      where: { activo: true },
      orderBy: { nombre: 'asc' },
      select: { id: true, nombre: true, metodo: true },
    });
    if (u.area === 'ventas') {
      const clientes = await this.prisma.personas.findMany({
        where: {
          estatus: 'ACTIVO',
          tipo_persona: { equals: 'CLIENTE', mode: 'insensitive' },
          OR: [
            { crm_perfil_comercial: null },
            {
              crm_perfil_comercial: {
                is: {
                  activo: true,
                  OR: [
                    { vendedor_responsable_id: null },
                    { vendedor_responsable_id: u.personaId },
                  ],
                },
              },
            },
          ],
        },
        select: { nombre: true, id_Persona: true },
        orderBy: { nombre: 'asc' },
      });
      return { success: true, clientes, productos, analisis };
    }
    return {
      success: true,
      productos,
      analisis,
      personas: await this.prisma.personas.findMany({
        where: laboratorista,
        select: { nombre: true, id_Persona: true },
        orderBy: { nombre: 'asc' },
      }),
      paquetes: await this.prisma.id_paquetes.findMany({
        orderBy: { nombre: 'asc' },
      }),
      equipos: await this.prisma.id_equipos.findMany({
        orderBy: { codigo: 'asc' },
        include: {
          _count: {
            select: { tramos: { where: { tipo: 'EQUIPO', fin: null } } },
          },
        },
      }),
    };
  }
  async crear(b: any, file: Archivo, u: Usuario) {
    const trabajo = elegir(b.trabajo, trabajos),
      interno = trabajo === 'INTERNO',
      comercial = !interno && trabajo !== 'SERVICIO';
    if ((u.area === 'id') !== interno)
      throw new ForbiddenException(
        'Tipo de solicitud no disponible para tu perfil',
      );
    const token = u.area + ':' + u.personaId + ':' + texto(b.token, 80);
    const grupos = lista(b.grupos, 100).map((g) => {
      const n = idValido(g.numero),
        cobrables = Number(g.cobrables ?? 0);
      if (interno && cobrables > 0)
        throw new BadRequestException(
          'Un proyecto interno no tiene cobro al cliente',
        );
      if (
        !Number.isInteger(cobrables) ||
        cobrables < 0 ||
        cobrables > n ||
        n > 100
      )
        throw new BadRequestException(
          'Revisa el número de muestras y cobrables',
        );
      return {
        n,
        cobrables,
        producto_id: idValido(g.producto_id),
        id_cantidad: g.cantidad ? cantidad(g.cantidad) : null,
        id_unidad: g.cantidad ? unidad(g.unidad) : null,
      };
    });
    const total = grupos.reduce((n, g) => n + g.n, 0);
    if (total > 100)
      throw new BadRequestException('Máximo 100 muestras por solicitud');
    let complemento = b.complemento;
    if (typeof complemento === 'string') {
      try {
        complemento = JSON.parse(complemento);
      } catch {
        throw new BadRequestException('Complemento inválido');
      }
    }
    if (
      complemento &&
      (!Array.isArray(complemento.analisis) || !complemento.analisis.length)
    )
      throw new BadRequestException(
        'Selecciona al menos un análisis complementario.',
      );
    const f = file ? fichaValida(file) : null;
    const recoleccion = fecha(b.fecha_recoleccion);
    if (+recoleccion > Date.now())
      throw new BadRequestException(
        'La recolección no puede estar en el futuro',
      );
    return this.guardar(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${token}))::text`;
      const previo = await tx.id_solicitudes.findUnique({
        where: { token },
        select: {
          folio: true,
          muestras: {
            select: { id_Muestra: true, no_Muestra: true },
            orderBy: { id_Muestra: 'asc' },
          },
        },
      });
      if (previo) return previo;
      const o = comercial
        ? await bloquearOportunidad(tx, idValido(b.oportunidad_id), u)
        : null;
      if (o) abierta(o);
      const cliente_id = interno
        ? null
        : (o?.persona_id ?? idValido(b.cliente_id));
      const cliente = cliente_id
        ? await tx.personas.findFirst({
            where: {
              id_Persona: cliente_id,
              estatus: 'ACTIVO',
              tipo_persona: {
                in: comercial ? ['CLIENTE', 'PROSPECTO'] : ['CLIENTE'],
                mode: 'insensitive',
              },
            },
            select: { crm_perfil_comercial: true },
          })
        : null;
      const perfil = cliente?.crm_perfil_comercial;
      if (
        !interno &&
        (!cliente ||
          (perfil &&
            (!perfil.activo ||
              (perfil.vendedor_responsable_id &&
                perfil.vendedor_responsable_id !== u.personaId))))
      )
        throw new BadRequestException('Cliente no disponible para tu perfil');
      const productos = await tx.productos_materiales.count({
        where: { id_Produc_Mater: { in: grupos.map((g) => g.producto_id) } },
      });
      if (productos !== new Set(grupos.map((g) => g.producto_id)).size)
        throw new BadRequestException('Producto no encontrado');
      const v = b.viabilidad_id
        ? await tx.id_viabilidades.findFirst({
            where: { id: idValido(b.viabilidad_id), activo: true },
          })
        : null;
      if (b.viabilidad_id && !v)
        throw new BadRequestException('Viabilidad no disponible');
      const { anio } = fechaLote(new Date());
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(7423, ${anio}::int)::text`;
      const c = await tx.id_consecutivos.upsert({
        where: { anio },
        create: { anio, solicitudes: 1, muestras: total },
        update: {
          solicitudes: { increment: 1 },
          muestras: { increment: total },
        },
      });
      const origen = perfil?.origen_prospecto_tipo
        ? [perfil.origen_prospecto_tipo, perfil.origen_prospecto_detalle]
            .filter(Boolean)
            .join(' · ')
        : perfil?.origen_prospecto || opc(b.origen, 180);
      if (!interno && !origen)
        throw new BadRequestException(
          'Indica el origen del cliente. Si está registrado en CRM se recupera automáticamente.',
        );
      const s = await tx.id_solicitudes.create({
        data: {
          trabajo,
          token,
          folio: `SID-${anio}-${folio(c.solicitudes)}`,
          origen,
          creado_por: u.usuario,
          objetivo: texto(b.objetivo, 4000),
          compromiso: b.compromiso ? fecha(b.compromiso) : null,
          prioridad: o
            ? 'ALTA'
            : b.prioridad === 'A'
              ? 'ALTA'
              : b.prioridad === 'B'
                ? 'MEDIA'
                : b.prioridad === 'C'
                  ? 'BAJA'
                  : elegir(b.prioridad, ['URGENTE', 'ALTA', 'MEDIA', 'BAJA']),
        },
      });
      const muestras: { id_Muestra: number; no_Muestra: string | null }[] = [];
      let sec = c.muestras - total;
      for (const g of grupos)
        for (let j = 0; j < g.n; j++) {
          const m = await tx.muestras.create({
            data: {
              solicitud_id: s.id,
              id_anio: anio,
              id_consecutivo: ++sec,
              no_Muestra: `ID-${anio}-${folio(sec)}`,
              id_cobrable: j < g.cobrables,
              id_cantidad: g.id_cantidad,
              id_unidad: g.id_unidad,
              area_Muestra: 'INVESTIGACION_DESARROLLO',
              producto_id: g.producto_id,
              caracterizacion: trabajo,
              cliente_id,
              vendedor_id: interno ? null : u.personaId,
              oportunidad_id: o?.id,
              fecha_Toma: recoleccion,
              Hora_Toma: recoleccion,
              fecha_recoleccion: recoleccion,
              viabilidad_id: v?.id,
              viabilidad_nombre: v?.nombre,
              observaciones: opc(b.observaciones),
              cantidad_proyecto: b.cantidad_proyecto
                ? cantidad(b.cantidad_proyecto)
                : o?.cantidad_estimada,
              unidad_proyecto: b.cantidad_proyecto
                ? texto(b.unidad_proyecto, 30)
                : o?.unidad,
              ...(f && file
                ? {
                    ficha_nombre: f.nombre,
                    ficha_mime: f.mime,
                    ...(!muestras.length
                      ? { ficha_contenido: new Uint8Array(file.buffer) }
                      : {}),
                  }
                : {}),
            },
            select: { id_Muestra: true, no_Muestra: true },
          });
          muestras.push(m);
          if (complemento) {
            await this.irfm.crearEnTx(
              tx,
              {
                muestra_id_origen: m.id_Muestra,
                solicitud_token: 'grupo-id-' + m.id_Muestra,
                analisis: complemento.analisis,
                marca: complemento.marca,
                prioridad: complemento.prioridad ?? 'A',
                cobrable: false,
                observaciones: complemento.observaciones,
              },
              u,
              true,
            );
          }
          await tx.proceso_tramos.create({
            data: {
              ...ctx(m.id_Muestra),
              ciclo: 1,
              etapa: 'TRASLADO',
              inicio: recoleccion,
              activo: 'MUESTRA_ID:' + m.id_Muestra,
            },
          });
          await this.tiempos.evento(tx, ctx(m.id_Muestra), 1, 'SOLICITUD_ID', {
            usuario: u.usuario,
            folio: s.folio,
            cobrable: j < g.cobrables,
          });
        }
      if (o)
        await reiniciarTecnico(tx, o, u, 'Solicitud ' + s.folio, {
          etapa: 'MUESTRA_RECOLECTADA',
          estado_tecnico: 'PENDIENTE',
        });
      return { folio: s.folio, muestras };
    }, !!complemento);
  }
  async detalle(id: number, u: Usuario) {
    const m = await this.prisma.muestras.findFirst({
      where: {
        id_Muestra: id,
        solicitud_id: { not: null },
        ...(u.area === 'ventas' ? { vendedor_id: u.personaId } : {}),
      },
      select: {
        ...muestraBase,
        solicitud_id_lab: {
          select: {
            ...solicitudBase,
            muestras: {
              select: {
                ...muestraBase,
                solicitudes_irfm: {
                  select: {
                    id: true,
                    marca: true,
                    recibido_en: true,
                    no_muestra: true,
                    estado: true,
                  },
                },
              },
              orderBy: { id_Muestra: 'asc' },
            },
            reportes: {
              orderBy: { version: 'desc' },
              select: {
                id: true,
                nombre: true,
                resumen: true,
                version: true,
                fecha: true,
              },
            },
          },
        },
        ...(u.area === 'id'
          ? {
              id_ejecuciones: ejecuciones,
              id_contratipos: { orderBy: { id: 'desc' } },
            }
          : {}),
      },
    });
    if (!m?.solicitud_id_lab) throw new NotFoundException();
    const s = m.solicitud_id_lab;
    if (u.area === 'ventas' && !s.liberada_en) {
      s.reportes = [];
      for (const r of [m, ...s.muestras])
        if (cerrada(r.estado_Muestra)) r.estado_Muestra = 'EN_ANALISIS';
    }
    const ids = s.muestras.flatMap((x) => x.solicitudes_irfm.map((y) => y.id));
    const recibidos =
      ids.length && u.area === 'id'
        ? await this.prisma.$queryRaw<
            { muestra_id: number }[]
          >`SELECT DISTINCT muestra_id FROM irfm_reportes_pdf WHERE muestra_id IN (${Prisma.join(ids)})`
        : [];
    const comerciales = m.oportunidad_id
      ? await this.prisma.id_reportes_oportunidad.findMany({
          where: {
            oportunidad_id: m.oportunidad_id,
            ...(u.area === 'ventas' ? { estado: 'PUBLICADO' as const } : {}),
          },
          orderBy: { version: 'desc' },
          select: {
            id: true,
            version: true,
            nombre_archivo: true,
            estado: true,
            resumen: true,
          },
        })
      : [];
    const envio = s.liberada_en
      ? await this.prisma.id_envios.findFirst({
          where: m.oportunidad_id
            ? {
                comercial: true,
                reporte_id: {
                  in: comerciales
                    .filter((c) => c.estado === 'PUBLICADO')
                    .map((c) => c.id),
                },
              }
            : { comercial: false, solicitud_id: s.id },
          orderBy: { id: 'desc' },
          select: { estado: true, enviado_en: true },
        })
      : null;
    return {
      success: true,
      data: {
        ...m,
        comerciales,
        envio,
        pdf_recibidos: recibidos.map((r) => r.muestra_id),
      },
    };
  }
  async paquete(b: any, u: Usuario) {
    return this.guardar(async (tx) => {
      const pasos = (await pasosValidos(tx, b.pasos)).map(
        ({ etapa, proceso_id }) => ({ etapa, proceso_id }),
      );
      const data = {
        nombre: texto(b.nombre),
        trabajo: elegir(b.trabajo, trabajos),
        pasos,
        activo: b.activo !== false,
      };
      const p = b.id
        ? await tx.id_paquetes.update({ where: { id: idValido(b.id) }, data })
        : await tx.id_paquetes.create({ data });
      await this.tiempos.evento(tx, ctx(0), 1, 'PAQUETE_ID', {
        usuario: u.usuario,
        ...p,
      });
      return p;
    });
  }
  async equipo(b: any, u: Usuario) {
    return this.guardar(async (tx) => {
      const id = b.id ? idValido(b.id) : null;
      if (id)
        await tx.$queryRaw`SELECT id FROM id_equipos WHERE id=${id} FOR UPDATE`;
      const anterior = id
        ? await tx.id_equipos.findUnique({ where: { id } })
        : null;
      if (id && !anterior) throw new NotFoundException();
      const procesos = Array.isArray(b.procesos)
        ? [...new Set<number>(b.procesos.map(idValido))]
        : [];
      if (
        !procesos.length ||
        (await tx.id_procesos.count({ where: { id: { in: procesos } } })) !==
          procesos.length
      )
        throw new BadRequestException('Selecciona procesos válidos');
      const data = {
        nombre: texto(b.nombre),
        codigo: texto(b.codigo, 40).toUpperCase(),
        area: texto(b.area),
        marca: opc(b.marca, 80),
        modelo: opc(b.modelo, 80),
        capacidad: idValido(b.capacidad),
        procesos,
        estado: elegir(b.estado, [
          'DISPONIBLE',
          'MANTENIMIENTO',
          'CALIBRACION',
        ]),
      };
      if (data.capacidad > 100)
        throw new BadRequestException('Capacidad máxima de 100');
      if (
        id &&
        (await tx.id_ejecuciones_tramos.count({
          where: { equipo_id: id, fin: null, tipo: 'EQUIPO' },
        }))
      )
        throw new ConflictException('Equipo en uso');
      const equipo = id
        ? await tx.id_equipos.update({ where: { id }, data })
        : await tx.id_equipos.create({ data });
      if (anterior?.estado !== data.estado) {
        const ahora = new Date();
        await tx.id_ejecuciones_tramos.updateMany({
          where: { equipo_id: equipo.id, fin: null, tipo: 'INDISPONIBLE' },
          data: { fin: ahora },
        });
        if (data.estado !== 'DISPONIBLE')
          await tx.id_ejecuciones_tramos.create({
            data: {
              equipo_id: equipo.id,
              tipo: 'INDISPONIBLE',
              usuario: u.usuario,
              persona_id: u.personaId,
              inicio: ahora,
              motivo: data.estado,
            },
          });
      }
      await this.tiempos.evento(tx, ctx(0), 1, 'EQUIPO_ID', {
        usuario: u.usuario,
        ...equipo,
      });
      return equipo;
    });
  }

  async operar(mid: number, accion: string, b: any, u: Usuario) {
    return this.guardar(async (tx) => {
      const ref = await bloquearGrupo(tx, mid, u);
      if (!ref?.solicitud_id) throw new NotFoundException();
      await tx.$queryRaw`SELECT "id_Muestra" FROM muestras WHERE "id_Muestra"=${mid} FOR UPDATE`;
      const m = await tx.muestras.findUniqueOrThrow({
        where: { id_Muestra: mid },
        select: {
          ...muestraBase,
          solicitud_id_lab: true,
          id_ejecuciones: ejecuciones,
        },
      });
      const s = m.solicitud_id_lab!;
      if (!m.fecha_ingreso_laboratorio)
        throw new ConflictException('Recibe la muestra primero');
      let ciclo = m.id_ejecuciones.at(-1)?.ciclo ?? 1;
      const actuales = m.id_ejecuciones.filter((e) => e.ciclo === ciclo);
      const nuevo = accion === 'nuevo-ciclo';
      if (cerrada(m.estado_Muestra) !== nuevo)
        throw new ConflictException('Revisa el estado del ciclo');
      const ahora = new Date();
      let datos: object = {};
      if (nuevo || accion === 'plan') {
        if (!nuevo && actuales.some((e) => e.inicio))
          throw new ConflictException('El plan ya empezó');
        const entrada = lista(b.pasos);
        const omitidos = entrada
          .filter((p) => p.omitir === true)
          .map((p) => ({
            proceso_id: idValido(p.proceso_id),
            etapa: elegir(p.etapa, etapas),
            motivo: texto(p.motivo, 500),
          }));
        const pasos = await pasosValidos(
          tx,
          entrada
            .filter((p) => !p.omitir)
            .map((p) => ({ ...p, asignado_id: null })),
        );
        if (nuevo) {
          ciclo++;
          if (m.oportunidad_id)
            await reiniciarTecnico(
              tx,
              await bloquearOportunidad(tx, m.oportunidad_id, u),
              u,
              'Nuevo ciclo ' + m.no_Muestra,
            );
          await tx.id_solicitudes.update({
            where: { id: s.id },
            data: limpiarLiberacion,
          });
          await tx.muestras.update({
            where: { id_Muestra: mid },
            data: { estado_Muestra: 'PENDIENTE' },
          });
          await this.tiempos.transicion(tx, ctx(mid), 'ESPERA_ANALISIS', true);
        } else
          await tx.id_ejecuciones.deleteMany({
            where: { muestra_id: mid, ciclo },
          });
        await tx.id_ejecuciones.createMany({
          data: pasos.map((p) => ({
            ...p,
            muestra_id: mid,
            ciclo,
            disponible_desde:
              p.etapa === pasos[0].etapa
                ? nuevo
                  ? ahora
                  : m.fecha_ingreso_laboratorio
                : null,
          })),
        });
        datos = { pasos, omitidos };
      } else if (accion === 'contratipo') {
        if (s.trabajo !== 'CONTRATIPO')
          throw new ConflictException('Esta muestra no es de contratipo');
        const tipo = elegir(b.tipo, ['EQUIVALENTE', 'AJUSTE', 'DESARROLLO']);
        const base =
          tipo !== 'DESARROLLO'
            ? await tx.productos_materiales.findUnique({
                where: { id_Produc_Mater: idValido(b.producto_id) },
              })
            : null;
        if (!base && tipo !== 'DESARROLLO')
          throw new BadRequestException('Producto de referencia no encontrado');
        const nombre =
          tipo === 'EQUIVALENTE' ? base!.nombre_Producto : texto(b.nombre, 150);
        const um =
          tipo === 'EQUIVALENTE'
            ? base!.UM
            : (elegir(
                b.unidad,
                Object.values(productos_materiales_UM),
              ) as productos_materiales_UM);
        const propuesta = await tx.id_contratipos.create({
          data: {
            tipo,
            muestra_id: mid,
            ciclo,
            comparacion: texto(b.comparacion, 4000),
            nombre,
            unidad: um,
            usuario: u.usuario,
            producto_id: tipo === 'EQUIVALENTE' ? base!.id_Produc_Mater : null,
          },
        });
        datos = { propuesta: propuesta.id, referencia: base?.id_Produc_Mater };
      } else if (accion === 'dictamen') {
        if (!actuales.length || actuales.some((e) => !e.fin))
          throw new ConflictException('Termina todos los análisis del ciclo');
        const dictamen = elegir(b.dictamen, ['APROBADO', 'RECHAZADO']) as
          'APROBADO' | 'RECHAZADO';
        let producto_id: number | undefined;
        if (s.trabajo === 'CONTRATIPO' && dictamen === 'APROBADO') {
          const propuesta = await tx.id_contratipos.findFirst({
            where: { muestra_id: mid, ciclo },
            orderBy: { id: 'desc' },
          });
          if (!propuesta)
            throw new ConflictException(
              'Registra la comparación del contratipo',
            );
          if (!propuesta.producto_id) {
            const nombre = propuesta.nombre;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${nombre.toLocaleLowerCase('es-MX')}))::text`;
            const existente = await tx.productos_materiales.findFirst({
              where: {
                nombre_Producto: { equals: nombre, mode: 'insensitive' },
              },
            });
            if (existente)
              throw new ConflictException(
                'El nombre ya existe. Selecciona el equivalente existente o usa otro nombre.',
              );
            const p = await tx.productos_materiales.create({
              data: {
                nombre_Producto: nombre,
                UM: propuesta.unidad,
                categoria: 'Producto_Terminado',
                descripcion: 'Contratipo ' + m.no_Muestra + ' ciclo ' + ciclo,
              },
            });
            producto_id = p.id_Produc_Mater;
            await tx.id_contratipos.update({
              where: { id: propuesta.id },
              data: { producto_id },
            });
          } else producto_id = propuesta.producto_id;
        }
        await tx.muestras.update({
          where: { id_Muestra: mid },
          data: { estado_Muestra: dictamen },
        });
        await this.tiempos.transicion(tx, ctx(mid), null);
        datos = { dictamen, producto_id, observaciones: opc(b.observaciones) };
      } else {
        const e = actuales.find((x) => x.id === idValido(b.ejecucion_id));
        if (!e) throw new NotFoundException('Ejecución ajena al ciclo');
        const where = { id: e.id };
        if (
          e.inicio &&
          e.ejecutor_id &&
          e.ejecutor_id !== u.personaId &&
          accion !== 'validar'
        )
          throw new ForbiddenException(
            'Solo el laboratorista que tomó el trabajo puede modificar su ejecución.',
          );
        const tramo = (tipo: string) =>
          e.tramos.find((t) => t.tipo === tipo && !t.fin);
        const abrir = (tipo: string, equipo_id?: number, motivo?: string) =>
          tx.id_ejecuciones_tramos.create({
            data: {
              tipo,
              ejecucion_id: e.id,
              usuario: u.usuario,
              persona_id: u.personaId,
              equipo_id,
              motivo,
              inicio: ahora,
            },
          });
        const cerrar = (tipo: string) =>
          tx.id_ejecuciones_tramos.updateMany({
            where: { ejecucion_id: e.id, tipo, fin: null },
            data: { fin: ahora },
          });
        const ocuparEquipo = async (id: number) => {
          await tx.$queryRaw`SELECT id FROM id_equipos WHERE id=${id} FOR UPDATE`;
          const eq = await tx.id_equipos.findUnique({ where: { id } });
          if (
            !eq ||
            eq.estado !== 'DISPONIBLE' ||
            !eq.procesos.includes(e.proceso_id) ||
            (await tx.id_ejecuciones_tramos.count({
              where: { equipo_id: id, fin: null },
            })) >= eq.capacidad
          )
            throw new ConflictException(
              'Equipo no compatible, ocupado o fuera de servicio',
            );
          await abrir('EQUIPO', id);
        };
        if (accion === 'asignar' && !e.inicio) {
          const asignado_id = idValido(b.asignado_id);
          if (asignado_id !== u.personaId)
            throw new ForbiddenException(
              'Cada laboratorista toma sus propios trabajos.',
            );
          if (
            !(await tx.personas.count({
              where: { ...laboratorista, id_Persona: asignado_id },
            }))
          )
            throw new BadRequestException('Laboratorista no disponible');
          await tx.id_ejecuciones.update({ where, data: { asignado_id } });
          datos = { asignado_id };
        } else if (accion === 'iniciar' && !e.inicio && e.disponible_desde) {
          await tx.id_ejecuciones.update({
            where,
            data: {
              inicio: ahora,
              inicio_por: u.usuario,
              ejecutor_id: u.personaId,
              asignado_id: u.personaId,
            },
          });
          await abrir('PERSONA');
          const compatibles = await tx.id_equipos.findMany({
            where: { procesos: { has: e.proceso_id } },
            select: { id: true },
          });
          const instrumento = b.equipo_id
            ? idValido(b.equipo_id)
            : compatibles.length === 1
              ? compatibles[0].id
              : null;
          if (!instrumento && compatibles.length > 1)
            throw new BadRequestException(
              'Elige con qué equipo harás el análisis.',
            );
          if (instrumento) await ocuparEquipo(instrumento);
          datos = { equipo_id: instrumento };
          await tx.muestras.update({
            where: { id_Muestra: mid },
            data: { estado_Muestra: 'EN_ANALISIS' },
          });
        } else if (accion === 'validar' && e.fin && !e.validado_en) {
          await tx.id_ejecuciones.update({
            where,
            data: { validado_por: u.usuario, validado_en: ahora },
          });
        } else if (
          accion === 'formulacion' &&
          e.etapa === 'PROCESAMIENTO' &&
          e.inicio
        ) {
          const items = lista(b.materiales);
          const productos = await tx.productos_materiales.findMany({
            where: {
              id_Produc_Mater: {
                in: items.map((x) => idValido(x.producto_id)),
              },
            },
          });
          const materiales = items.map((x) => {
            const p = productos.find(
              (p) => p.id_Produc_Mater === Number(x.producto_id),
            );
            if (!p) throw new BadRequestException('Material no disponible');
            return {
              producto_id: p.id_Produc_Mater,
              nombre: p.nombre_Producto,
              tipo: elegir(x.tipo, ['BASICO', 'ADITIVO']),
              cantidad: cantidad(x.cantidad).toString(),
              unidad: unidad(x.unidad),
            };
          });
          const prueba = await tx.id_formulaciones.create({
            data: {
              ejecucion_id: e.id,
              prueba: e.pruebas.length + 1,
              materiales,
              usuario: u.usuario,
              inicial: cantidad(b.inicial),
              final: cantidad(b.final),
              unidad: unidad(b.unidad),
              resultado: texto(b.resultado, 4000),
            },
          });
          datos = { prueba: prueba.id };
        } else if (!e.inicio || e.fin)
          throw new ConflictException(
            'La ejecución no está disponible para esta acción',
          );
        else if (accion === 'pausar' && tramo('PERSONA')) {
          const motivo = texto(b.motivo, 300);
          await cerrar('PERSONA');
          await cerrar('EQUIPO');
          await abrir('ESPERA', undefined, motivo);
          datos = { motivo };
        } else if (
          accion === 'autonomo' &&
          tramo('PERSONA') &&
          tramo('EQUIPO')
        ) {
          await cerrar('PERSONA');
        } else if (accion === 'reanudar' && !tramo('PERSONA')) {
          const ultimo = e.tramos.filter((t) => t.tipo === 'EQUIPO').at(-1);
          if (
            !tramo('EQUIPO') &&
            ultimo?.equipo_id &&
            tramo('ESPERA') &&
            ultimo.fin?.getTime() === tramo('ESPERA')?.inicio.getTime()
          )
            await ocuparEquipo(ultimo.equipo_id);
          await cerrar('ESPERA');
          await abrir('PERSONA');
        } else if (
          accion === 'ocupar' &&
          tramo('PERSONA') &&
          !tramo('EQUIPO')
        ) {
          const id = idValido(b.equipo_id);
          await ocuparEquipo(id);
          datos = { equipo_id: id };
        } else if (
          accion === 'desocupar' &&
          tramo('EQUIPO') &&
          tramo('PERSONA')
        ) {
          await cerrar('EQUIPO');
        } else if (accion === 'terminar' && !tramo('ESPERA')) {
          const valor = opc(b.valor == null ? null : String(b.valor), 24);
          if (valor && !/^-?\d{1,12}(\.\d{1,8})?$/.test(valor))
            throw new BadRequestException('Valor numérico no válido');
          await tx.id_ejecuciones_tramos.updateMany({
            where: { ejecucion_id: e.id, fin: null },
            data: { fin: ahora },
          });
          await tx.id_ejecuciones.update({
            where,
            data: {
              fin: ahora,
              fin_por: u.usuario,
              resultado: opc(b.resultado),
              observaciones: opc(b.observaciones),
              valor: valor ? new Prisma.Decimal(valor) : null,
              unidad: valor ? opc(b.unidad, 40) : null,
            },
          });
          const siguiente = actuales.find((x) => x.id !== e.id && !x.fin);
          if (siguiente && !siguiente.disponible_desde)
            await tx.id_ejecuciones.updateMany({
              where: { muestra_id: mid, ciclo, etapa: siguiente.etapa },
              data: { disponible_desde: ahora },
            });
        } else
          throw new ConflictException(
            'La acción no corresponde al estado de la ejecución',
          );
        if (['iniciar', 'pausar', 'reanudar', 'terminar'].includes(accion)) {
          const pendientes = await tx.id_ejecuciones.findMany({
            where: { muestra_id: mid, ciclo, fin: null },
            select: {
              inicio: true,
              tramos: { where: { fin: null }, select: { tipo: true } },
            },
          });
          await this.tiempos.transicion(
            tx,
            ctx(mid),
            !pendientes.length
              ? 'ESPERA_DICTAMEN'
              : pendientes.some(
                    (p) =>
                      p.inicio && !p.tramos.some((t) => t.tipo === 'ESPERA'),
                  )
                ? 'ANALISIS_ID'
                : 'ESPERA_ANALISIS',
          );
        }
        datos = { ...datos, ejecucion_id: e.id };
      }
      await this.tiempos.evento(
        tx,
        ctx(mid),
        ciclo,
        'ID_' + accion.toUpperCase(),
        { usuario: u.usuario, persona_id: u.personaId, ...datos },
      );
      return { ciclo };
    });
  }
  async reporte(id: number, b: any, file: Archivo, u: Usuario) {
    const nombre = pdf(file);
    return this.guardar(async (tx) => {
      await tx.$queryRaw`SELECT id FROM id_solicitudes WHERE id=${id} FOR UPDATE`;
      const s = await tx.id_solicitudes.findUniqueOrThrow({
        where: { id },
        include: {
          muestras: {
            select: {
              id_Muestra: true,
              id_ejecuciones: {
                orderBy: { ciclo: 'desc' },
                take: 1,
                select: { ciclo: true },
              },
            },
          },
          _count: { select: { reportes: true } },
        },
      });
      if (!['SERVICIO', 'INTERNO'].includes(s.trabajo))
        throw new ConflictException(
          'Usa el reporte de la oportunidad comercial',
        );
      await validarLiberacion(tx, [id]);
      const reporte = await tx.id_reportes_solicitud.create({
        data: {
          nombre,
          solicitud_id: id,
          contenido: new Uint8Array(file!.buffer),
          version: s._count.reportes + 1,
          usuario: u.usuario,
          resumen: texto(b.resumen, 8000),
          muestras_ciclos: s.muestras.map((m) => ({
            id: m.id_Muestra,
            ciclo: m.id_ejecuciones[0].ciclo,
          })),
        },
        select: { version: true },
      });
      if (await faltaIrfm(tx, [id]))
        await tx.id_solicitudes.update({
          where: { id },
          data: { dictamen: 'ESPERA_IRFM' },
        });
      else await liberar(tx, [id], 'CONCLUIDO', u.usuario);
      return reporte;
    }, true);
  }
  async documento(id: number, u: Usuario) {
    const d = await this.prisma.id_reportes_solicitud.findFirst({
      where: {
        id,
        solicitud: {
          ...acceso(u),
          ...(u.area === 'ventas' ? { liberada_en: { not: null } } : {}),
        },
      },
      select: { nombre: true, contenido: true },
    });
    if (!d) throw new NotFoundException();
    return d;
  }
  async confirmar(id: number, u: Usuario) {
    return this.guardar(async (tx) => {
      const { count } = await tx.id_solicitudes.updateMany({
        where: {
          id,
          ...acceso(u),
          liberada_en: { not: null },
          enviada_cliente_en: null,
        },
        data: { enviada_cliente_en: new Date() },
      });
      if (!count)
        throw new ConflictException(
          'Solicitud no disponible o envío ya registrado',
        );
      const filas = await tx.muestras.findMany({
        where: { solicitud_id: id },
        select: {
          id_Muestra: true,
          id_ejecuciones: {
            orderBy: { ciclo: 'desc' },
            take: 1,
            select: { ciclo: true },
          },
        },
      });
      for (const m of filas)
        await this.tiempos.evento(
          tx,
          ctx(m.id_Muestra),
          m.id_ejecuciones[0]?.ciclo ?? 1,
          'ENVIO_CLIENTE_CONFIRMADO',
          { usuario: u.usuario },
        );
      return { id };
    });
  }
  async bitacora(q: any) {
    const inicio = fecha(q.desde),
      fin = fecha(q.hasta);
    if (+fin <= +inicio || +fin - +inicio > 366 * 86400000)
      throw new BadRequestException('Selecciona hasta 366 días');
    const solicitudes = await this.prisma.id_solicitudes.findMany({
      where: {
        creado_en: { lt: fin },
        OR: [
          { creado_en: { gte: inicio } },
          { liberada_en: null },
          { liberada_en: { gte: inicio } },
        ],
      },
      select: {
        ...solicitudBase,
        muestras: {
          select: { ...muestraBase, id_ejecuciones: ejecuciones },
          orderBy: { id_Muestra: 'asc' },
        },
      },
      orderBy: { id: 'desc' },
    });
    const equipos = await this.prisma.id_equipos.findMany({
      include: {
        tramos: {
          where: {
            inicio: { lt: fin },
            OR: [{ fin: null }, { fin: { gte: inicio } }],
          },
        },
      },
    });
    const envios = await this.prisma.id_envios.findMany({
      where: {
        estado: 'ENVIADO',
        solicitud_id: { in: solicitudes.map((x) => x.id) },
      },
      orderBy: { enviado_en: 'desc' },
      select: { solicitud_id: true, enviado_en: true },
    });
    const envio = new Map(
      envios
        .slice()
        .reverse()
        .map((e) => [e.solicitud_id, e.enviado_en]),
    );
    const porOportunidad = new Map(
      solicitudes.flatMap((s) =>
        s.muestras[0]?.oportunidad_id && envio.has(s.id)
          ? [[s.muestras[0].oportunidad_id, envio.get(s.id)] as const]
          : [],
      ),
    );
    return {
      success: true,
      solicitudes: solicitudes.map((s) => {
        const op = s.muestras[0]?.oportunidad_id,
          fecha = envio.get(s.id) ?? (op ? porOportunidad.get(op) : null);
        return {
          ...s,
          envio_ventas_en:
            s.liberada_en && fecha && fecha >= s.liberada_en ? fecha : null,
        };
      }),
      ...resumir(solicitudes, equipos, inicio, fin, Number(q.horas)),
    };
  }
}
