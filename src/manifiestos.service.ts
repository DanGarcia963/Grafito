import { ficha, trazo } from './operador.controller';
import { esCampoResiduo } from './manifiestos.residuos';
import { createHash, randomUUID } from 'node:crypto';
import { camposUST, pdfRecoleccion, type Datos, type Firma } from './recoleccion.pdf';
import { DATOS_FIJOS_UST, DESTINO_UST, FORMATO_FIJO_UST, asignarFolio, consultarFolio, siglasGeneradora } from './manifiestos.emision';
type RegistroUST={operador:Firma;generador:Firma;pdf:Uint8Array;huella:string;version:string;datos:Datos};
function formatoUST(body:Record<string,unknown>, previo:Prisma.JsonValue={}, admitirResiduos=true):Datos {
 const d: Datos = { ...((previo || {}) as Datos), ...FORMATO_FIJO_UST };
 for(const k of [...Object.keys(camposUST),'observaciones']){
  if (Object.hasOwn(FORMATO_FIJO_UST, k)) continue;
  if (!admitirResiduos && esCampoResiduo(k)) continue;
  const value=body['ust_'+k];if(typeof value!=='string')continue;
  const v=value.trim();
  if(v.length>180)throw new BadRequestException('El campo '+k+' supera 180 caracteres.');
  d[k]=v;
 }
 if (!admitirResiduos) return d;
 for(const i of [1,2,3]){
  const cantidad=d['cantidad_'+i];
  if(cantidad&&(!/^\d+(\.\d{1,4})?$/.test(cantidad)||Number(cantidad)<=0))throw new BadRequestException('Cantidad incorrecta en el renglón '+i);
  if(i>1&&[d['capacidad_'+i],d['tipo_'+i],cantidad,d['unidad_'+i],d['residuo_'+i]].some(Boolean)&&
   !(d['residuo_'+i]&&d['capacidad_'+i]&&d['tipo_'+i]&&cantidad&&d['unidad_'+i]))throw new BadRequestException('Completa todos los campos del residuo '+i);
 }
 if((d.residuo_2||d.residuo_3)&&(!d.cantidad_1||!d.unidad_1))throw new BadRequestException('Desglosa la cantidad y unidad del primer residuo.');
 return d;
}
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, manifiestos, productos_materiales_UM } from '@prisma/client';
import { EventsGateway } from './events.gateway';
import { rastrearRecepcionOV } from './manifiestos.trazabilidad';
import { PrismaService } from './prisma.service';
import { Usuario } from './auth/auth.service';
import { escaparHtmlCorreo, logoCorreoHtml, MailjetService } from './correo/mailjet.service';
import {
  ChecklistManifiesto,
  checklistPendiente,
  manifiestoVigente,
  PEDIDO_INTEGRADO,
  pesoEnRango,
  pesoEsperado,
} from './manifiestos.logic';

const camposProducto = { id_Produc_Mater: true, nombre_Producto: true, UM: true } as const;
const tiposOperador = ['OPERADOR','CHOFER','CONDUCTOR','TRANSPORTISTA','OPERADOR_TRANSPORTE'];
const filtroOperadores: Prisma.personasWhereInput = {
  OR: [
    { tipo_persona: { in: tiposOperador, mode: 'insensitive' } },
    { manifiestos_como_operador: { some: {} } },
  ],
};
const camposOperador = { id_Persona: true, nombre: true, tipo_persona: true } as const;
const tiposCliente: Prisma.personasWhereInput = {
  tipo_persona: { in: ['CLIENTE', 'PROSPECTO'], mode: 'insensitive' },
};

type Archivo = Express.Multer.File;
const longitud = {
  razon_social_generadora: 200,
  nombre_residuo: 200,
  transportista: 200,
  transportista_autorizacion: 100,
  transportista_placas: 40,
  transportista_registro_sct: 80,
  linea_Produccion: 80,
  numero_compra: 100,
} as const;
type CampoDatos = keyof typeof longitud;

@Injectable()
export class ManifiestosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventos: EventsGateway,
    private readonly correo: MailjetService,
  ) {}

  private texto(value: unknown, max: number, field: string, required = false) {
    if (value == null || String(value).trim() === '') {
      if (required) throw new BadRequestException(`${field} es obligatorio.`);
      return null;
    }
    const valueText = String(value).trim();
    if (valueText.length > max)
      throw new BadRequestException(`${field} no puede exceder ${max} caracteres.`);
    return valueText;
  }

  private async validarOperador(tx: Prisma.TransactionClient, operadorId: number) {
    const operador = await tx.personas.findUnique({
      where: { id_Persona: operadorId },
      select: { id_Persona: true, estatus: true, tipo_persona: true },
    });
    if (!operador || operador.estatus !== 'ACTIVO')
      throw new BadRequestException('Selecciona un operador de transporte activo.');
    const tipo = operador.tipo_persona.toUpperCase();
    const claseValida = tiposOperador.includes(tipo);
    const utilizadoAnteriormente = claseValida ? true : Boolean(
      await tx.manifiestos.count({ where: { operador_id: operadorId } }));
    if (!claseValida && !utilizadoAnteriormente)
      throw new BadRequestException('La persona seleccionada no es operador de transporte. Registra/corrige su categoría antes de asignar manifiestos.');
    return operador;
  }

  private entero(value: unknown, field: string, required = false): number | null {
    if (value == null || value === '') {
      if (required) throw new BadRequestException(`${field} es obligatorio.`);
      return null;
    }
    const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isSafeInteger(n) || n <= 0 || n > 2147483647)
      throw new BadRequestException(`${field} no es válido.`);
    return n;
  }

  private decimal(value: unknown, field: string, required = true) {
    if (value == null || value === '') {
      if (required) throw new BadRequestException(`${field} es obligatorio.`);
      return null;
    }
    try {
      const n = new Prisma.Decimal(String(value));
      if (!n.isFinite() || n.lte(0)) throw new Error();
      return n;
    } catch {
      throw new BadRequestException(`${field} debe ser un número mayor a cero.`);
    }
  }

  private desglosePesaje(formato: Datos, body: Record<string, unknown>, total: Prisma.Decimal) {
    const indices = [1,2,3].filter(i => i === 1 || formato['residuo_'+i]);
    const datos: Datos = {};
    if (indices.length === 1) return datos;
    let suma = new Prisma.Decimal(0);
    for (const i of indices) {
      const clave = 'pesaje_kg_'+i;
      const kg = this.decimal(body[clave], 'Peso recibido del residuo '+i)!;
      if (kg.decimalPlaces() > 4) throw new BadRequestException('Usa hasta cuatro decimales por residuo.');
      suma = suma.plus(kg);
      datos[clave] = kg.toString();
    }
    if (!suma.eq(total))
      throw new BadRequestException(`El desglose suma ${suma} kg. Debe coincidir con el pesaje de ${total} kg.`);
    return datos;
  }

  private fecha(value: unknown, field: string) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      throw new BadRequestException(`${field} debe ser una fecha válida.`);
    const result = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value)
      throw new BadRequestException(`${field} debe ser una fecha válida.`);
    return result;
  }

  private datos(body: Record<string, unknown>) {
    const result: Partial<Record<CampoDatos, string | null>> = {};
    for (const key of Object.keys(longitud) as CampoDatos[]) {
      if (Object.hasOwn(body, key))
        result[key] = this.texto(body[key], longitud[key], key);
    }
    return { ...result, ...DESTINO_UST };
  }

  private validarCamposCompletos(
    values: Partial<Record<CampoDatos, string | null>> & typeof DESTINO_UST,
    esGkn: boolean,
  ) {
    const required: [string | null | undefined, string][] = [
      [values.razon_social_generadora, 'Razón social de la empresa generadora'],
      [values.nombre_residuo, 'Nombre del residuo'],
      [values.destino_autorizacion, 'Autorización SEMARNAT del destino final'],
      [values.destino_razon_social, 'Razón social del destino final'],
      [values.linea_Produccion, 'Línea de producción'],
      ...(!esGkn
        ? ([
            [values.transportista, 'Transportista'],
            [values.transportista_autorizacion, 'Autorización del transportista'],
            [values.transportista_placas, 'Placas del transporte'],
            [values.transportista_registro_sct, 'Número de registro SCT'],
          ] as [string | null | undefined, string][])
        : []),
    ];
    const missing = required.filter(([value]) => !value).map(([, label]) => label);
    if (missing.length)
      throw new BadRequestException(`Completa los datos obligatorios: ${missing.join(', ')}.`);
  }

  private async obtener(tx: Prisma.TransactionClient, id: number) {
    const item = await tx.manifiestos.findUnique({ where: { id, ...manifiestoVigente } });
    if (!item) throw new NotFoundException('Manifiesto no encontrado.');
    return item;
  }

  private async pedidoDeOrden(tx: Prisma.TransactionClient, ordenId: number) {
    // Logística también podría estar numerando la misma tarjeta desde /asignar.
    await tx.$queryRaw`SELECT id FROM manifiestos WHERE orden_venta_id = ${ordenId} FOR UPDATE`;
    const existente = await tx.manifiestos.findFirst({
      where: { orden_venta_id: ordenId },
      select: {
        id: true, estado: true, no_Manifiesto: true, nombre_residuo: true, formato_ust: true,
        eventos: { where: { accion: 'OV_CONCILIADA' }, select: { id: true }, take: 1 },
      },
    });
    if (existente && (existente.estado !== 'PEDIDO' || existente.eventos?.length))
      throw new ConflictException('La orden de venta ya tiene un manifiesto en proceso.');
    return existente;
  }

  private async auditar(
    tx: Prisma.TransactionClient,
    item: Pick<manifiestos, 'id' | 'estado'>,
    anterior: string | null,
    accion: string,
    user: Usuario,
    datos?: Prisma.InputJsonObject,
  ) {
    await tx.manifiesto_eventos.create({
      data: {
        manifiesto_id: item.id,
        estado_anterior: anterior,
        estado_nuevo: item.estado,
        accion,
        actor_persona_id: user.personaId,
        actor_usuario: user.usuario,
        ...(datos ? { datos } : {}),
      },
    });
  }

  private notificar(id: number) {
    this.eventos.notificar('MANIFIESTO_ACTUALIZADO', { id });
  }

  async listar(user: Usuario) {
    const filas = await this.prisma.manifiestos.findMany({
      where: manifiestoVigente,
      omit: {
        documento_llegada_contenido: true,
        documento_manifiesto_contenido: true,
      },
      include: {
        orden_venta: {
          select: {
            id: true,
            folio: true,
            cantidad: true,
            unidad: true,
            orden_cliente: true,
            estado: true,
            tipo_venta: true,
            cliente: {
              select: {
                id_Persona: true,
                nombre: true,
                crm_perfil_comercial: { select: { correo: true } },
              },
            },
            producto: { select: { nombre_Producto: true } },
            materiales_recibidos: { select: { id: true } },
          },
        },
        cliente: {
          select: {
            id_Persona: true,
            nombre: true,
            crm_perfil_comercial: { select: { correo: true } },
          },
        },
        operador: { select: { id_Persona: true, nombre: true } },
        firmado_por: { select: { id_Persona: true, nombre: true } },
        resguardado_por: { select: { id_Persona: true, nombre: true } },
        eventos: {
          orderBy: { creado_en: 'desc' },
          take: 30,
          include: { actor: { select: { nombre: true } } },
        },
      },
      orderBy: [{ actualizado_en: 'desc' }, { id: 'desc' }],
    });
    const firmados=new Set((await this.prisma.$queryRaw<{manifiesto_id:number}[]>`select manifiesto_id from manifiesto_recolecciones where confirmado is not null`).map(x=>x.manifiesto_id));
    const data=filas.map(m=>({...m,firmas_ust:firmados.has(m.id)}));
    if (user.area === 'seguridad') return { success: true, data };
    const ocultarCorreo = (persona: any) => persona
      ? {
          ...persona,
          crm_perfil_comercial: persona.crm_perfil_comercial
            ? { ...persona.crm_perfil_comercial, correo: null }
            : null,
        }
      : persona;
    return {
      success: true,
      data: data.map((manifest) => ({
        ...manifest,
        cliente: ocultarCorreo(manifest.cliente),
        orden_venta: manifest.orden_venta
          ? { ...manifest.orden_venta, cliente: ocultarCorreo(manifest.orden_venta.cliente) }
          : null,
      })),
    };
  }

  /**
   * Mapa en tiempo real del manifiesto y las recepciones que respaldan la OV.
   * Puede demostrar procedencia indirecta por consumo de MP sin cambiar
   * la FK opcional de inventario a venta (una MP puede servir a varias OV).
   */
  async trazabilidad(id: number) {
    const manifiesto = await this.prisma.manifiestos.findUnique({
      where: { id, ...manifiestoVigente },
      select: {
        id: true, no_Manifiesto: true, orden_venta_id: true,
        peso_pedido: true, peso_llegada: true,
        orden_venta: {
          select: {
            id: true, folio: true, persona_id: true, producto_id: true,
            tipo_venta: true, cantidad: true,
          },
        },
      },
    });
    if (!manifiesto) throw new NotFoundException('Manifiesto no encontrado.');
    const orden = manifiesto.orden_venta;
    const origen = orden
      ? await rastrearRecepcionOV(this.prisma, orden)
      : { valida: false, directa: false, por_consumo: false, pruebas: [], recepciones: [] };
    // Una recepción de 4000 kg y PT de 3400 kg NO deben equipararse.
    // La diferencia de almacén vs manifiesto no se modifica automáticamente.
    const recepcionUnica = origen.recepciones.length === 1 ? origen.recepciones[0] : null;
    const diferencia = recepcionUnica && manifiesto.peso_llegada != null
      ? new Prisma.Decimal(recepcionUnica.kg_entrada).sub(manifiesto.peso_llegada).toString()
      : null;
    return { success: true, data: {
      manifiesto: {
        id: manifiesto.id, folio: manifiesto.no_Manifiesto,
        orden_venta_id: manifiesto.orden_venta_id,
        orden_venta_folio: orden?.folio ?? null,
        tipo_venta: orden?.tipo_venta ?? null,
        cantidad_comercial_kg: orden?.cantidad.toString() ?? null,
        peso_referencia_manifiesto_kg: manifiesto.peso_pedido?.toString() ?? null,
        peso_declarado_llegada_kg: manifiesto.peso_llegada?.toString() ?? null,
      },
      ...origen,
      diferencia_almacen_menos_manifiesto_kg: diferencia,
      aviso_pesaje: diferencia !== null && new Prisma.Decimal(diferencia).abs().gt(0)
        ? 'Existe diferencia entre el peso asentado en Almacén y el del manifiesto. Conciliar contra el comprobante; no se puede corregir por inferencia.'
        : null,
    } };
  }

  async registrarProducto(valor: unknown, unidad: unknown) {
    const nombre = typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
    if (!nombre || nombre.length > 150)
      throw new BadRequestException('Escribe el nombre del producto (máximo 150 caracteres).');
    const UM = Object.values(productos_materiales_UM).find(u => u === unidad);
    if (!UM) throw new BadRequestException('Selecciona una unidad de medida válida.');

    return this.prisma.$transaction(async tx => {
      // La misma clave que el alta de productos de I+D evita duplicados concurrentes.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${nombre.toLocaleLowerCase('es-MX')}))::text`;
      const existentes = await tx.productos_materiales.findMany({
        where: { nombre_Producto: { equals: nombre, mode: 'insensitive' } },
        select: camposProducto,
        take: 2,
      });
      if (existentes.length > 1)
        throw new ConflictException('Hay varios productos con ese nombre. Selecciona uno del catálogo.');
      const producto = existentes[0];
      if (producto) {
        if (producto.UM !== UM)
          throw new ConflictException(`El producto ya está registrado en ${producto.UM}. Revisa la unidad.`);
        return { success: true, data: producto, creado: false };
      }
      const data = await tx.productos_materiales.create({
        data: { nombre_Producto: nombre, UM },
        select: camposProducto,
      });
      return { success: true, data, creado: true };
    });
  }

  private async nombreResiduo(tx: Prisma.TransactionClient, body: Record<string, unknown>, actual?: string | null) {
    const id = body.producto_residuo_id;
    if (id === 'actual' && actual) return actual;
    // Los formularios anteriores enviaban el nombre. Solo se conserva texto libre histórico sin cambios.
    if (id == null && actual && (body.nombre_residuo == null || body.nombre_residuo === actual)) return actual;
    const nombre = typeof body.nombre_residuo === 'string' ? body.nombre_residuo.trim() : '';
    if (id == null && nombre) {
      const producto = await tx.productos_materiales.findFirst({
        where: { nombre_Producto: { equals: nombre, mode: 'insensitive' } },
        select: { nombre_Producto: true },
      });
      if (producto) return producto.nombre_Producto;
    } else if (typeof id === 'string' || typeof id === 'number') {
      const producto = await tx.productos_materiales.findUnique({
        where: { id_Produc_Mater: this.entero(id, 'Producto', true)! },
        select: { nombre_Producto: true },
      });
      if (producto) return producto.nombre_Producto;
    }
    throw new BadRequestException('Selecciona un producto del catálogo como nombre del residuo.');
  }

  async registrarCliente(valor: unknown, email?: unknown) {
    const nombre = typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
    if (!nombre || nombre.length > 150)
      throw new BadRequestException('Escribe el nombre o razón social (máximo 150 caracteres).');
    const correo = typeof email === 'string' ? email.trim() || null : null;
    if ((email != null && typeof email !== 'string') ||
        (correo && (correo.length > 180 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(correo))))
      throw new BadRequestException('Escribe un correo válido o deja el campo vacío.');

    const campos = {
      id_Persona: true, nombre: true,
      crm_perfil_comercial: { select: { correo: true } },
    } as const;
    return this.prisma.$transaction(async tx => {
      // Comparte la clave de bloqueo con guardarCuenta de Ventas.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${nombre.toLocaleLowerCase('es-MX')}))::text`;
      const registros = await tx.personas.findMany({
        where: { nombre: { equals: nombre, mode: 'insensitive' } },
        select: { ...campos, estatus: true, tipo_persona: true },
        take: 2,
      });
      if (registros.length > 1)
        throw new ConflictException('Hay varias personas con ese nombre. Revisa el catálogo con Ventas.');
      const persona = registros[0];
      if (persona) {
        if (persona.estatus !== 'ACTIVO')
          throw new ConflictException('La persona está inactiva. Solicita su revisión a Ventas.');
        if (!['CLIENTE', 'PROSPECTO'].includes(persona.tipo_persona.toUpperCase()) || !persona.crm_perfil_comercial)
          throw new ConflictException('Ya existe una persona con ese nombre. Solicita a Ventas revisar su perfil.');
        if (correo && correo.toLowerCase() !== persona.crm_perfil_comercial.correo?.toLowerCase())
          throw new ConflictException('La cuenta ya existe con otro correo o sin correo. Selecciónala del catálogo o solicita la actualización a Ventas.');
        return { success: true, data: persona, creado: false };
      }
      const data = await tx.personas.create({
        data: {
          nombre, tipo_persona: 'CLIENTE', estatus: 'ACTIVO',
          crm_perfil_comercial: { create: { estado_comercial: 'CLIENTE', correo } },
        },
        select: campos,
      });
      return { success: true, data, creado: true };
    });
  }

  async registrarOperador(valor: unknown) {
    const nombre = typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
    if (!nombre || nombre.length > 150)
      throw new BadRequestException('Escribe el nombre del operador (máximo 150 caracteres).');

    return this.prisma.$transaction(async tx => {
      // Serializa altas simultáneas del mismo nombre sin bloquear otros operadores.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(lower(${nombre}), 0))`;
      const coincidencias = await tx.personas.findMany({
        where: { ...filtroOperadores, nombre: { equals: nombre, mode: 'insensitive' } },
        select: { ...camposOperador, estatus: true },
      });
      const activos = coincidencias.filter(p => p.estatus === 'ACTIVO');
      if (activos.length > 1)
        throw new ConflictException('Hay varios operadores con ese nombre. Selecciona uno del catálogo.');
      if (activos.length) return { success: true, data: activos[0], creado: false };
      if (coincidencias.length)
        throw new ConflictException('El operador está inactivo. Solicita su reactivación.');
      const data = await tx.personas.create({
        data: { nombre, tipo_persona: 'OPERADOR', estatus: 'ACTIVO' },
        select: camposOperador,
      });
      return { success: true, data, creado: true };
    });
  }

  async catalogos(user: Usuario) {
    const [operadores, ordenes, clientes, productos] = await Promise.all([
      this.prisma.personas.findMany({
        where: { ...filtroOperadores, estatus: 'ACTIVO' },
        select: camposOperador,
        orderBy: { nombre: 'asc' },
      }),
      this.prisma.crm_ordenes_venta.findMany({
        where: { estado: 'CONFIRMADA' },
        select: {
          id: true,
          folio: true,
          cantidad: true,
          unidad: true,
          orden_cliente: true,
          cliente: {
            select: {
              id_Persona: true,
              nombre: true,
              crm_perfil_comercial: { select: { correo: true } },
            },
          },
          producto: { select: { nombre_Producto: true } },
        },
        orderBy: { fecha_confirmacion: 'desc' },
        take: 200,
      }),
      this.prisma.personas.findMany({
        where: {
          estatus: 'ACTIVO',
          ...tiposCliente,
          crm_perfil_comercial: { isNot: null },
        },
        select: {
          id_Persona: true,
          nombre: true,
          crm_perfil_comercial: { select: { correo: true } },
        },
        orderBy: { nombre: 'asc' },
        take: 500,
      }),
      this.prisma.productos_materiales.findMany({
        select: camposProducto,
        orderBy: [{ nombre_Producto: 'asc' }, { id_Produc_Mater: 'asc' }],
      }),
    ]);
    return {
      success: true,
      datos_fijos_ust: DATOS_FIJOS_UST,
      operadores,
      productos,
      ordenes: user.area === 'seguridad'
        ? ordenes
        : ordenes.map((order) => ({
            ...order,
            cliente: {
              ...order.cliente,
              crm_perfil_comercial: order.cliente.crm_perfil_comercial
                ? { ...order.cliente.crm_perfil_comercial, correo: null }
                : null,
            },
          })),
      clientes: user.area === 'seguridad' ? clientes : [],
    };
  }

  private async pendienteDeOV(tx: Prisma.TransactionClient, id: number) {
    const m = await tx.manifiestos.findUnique({
      where: { id, ...manifiestoVigente },
      select: {
        id: true, estado: true, cliente_id: true, orden_venta_id: true, actualizado_en: true,
        numero_compra: true, peso_pedido: true, peso_llegada: true, formato_ust: true,
      },
    });
    if (!m) throw new NotFoundException('Manifiesto no encontrado.');
    if (m.orden_venta_id) throw new ConflictException('El manifiesto ya tiene una OV asignada.');
    if (!m.cliente_id) throw new BadRequestException('Se requiere un cliente registrado para conciliar la OV.');
    return { ...m, cliente_id: m.cliente_id };
  }

  // El selector y la transacción usan los mismos criterios. Solo se puede absorber
  // el pedido automático de Ventas mientras nadie haya trabajado en él.
  private async opcionesOV(tx: Prisma.TransactionClient, clienteId: number, ordenId?: number) {
    const automatico: Prisma.manifiestosWhereInput = {
      estado: 'PEDIDO', es_gkn: false, no_Manifiesto: null, operador_id: null,
      OR: [{ cliente_id: clienteId }, { cliente_id: null }],
      nombre_residuo: null, fecha_Expedicion: null, fecha_recepcion_almacen: null, peso_llegada: null,
      transportista: null, transportista_autorizacion: null, transportista_placas: null,
      transportista_registro_sct: null, linea_Produccion: null, motivo_correccion: null,
      firmado_por_persona_id: null, resguardado_por_persona_id: null, checklist: { equals: Prisma.DbNull },
      firmado_en: null, resguardado_en: null, documento_llegada_nombre: null, documento_manifiesto_nombre: null,
      documento_llegada_contenido: null, documento_manifiesto_contenido: null,
      eventos: {
        some: {},
        every: { accion: { in: ['CREADO_DESDE_ORDEN_VENTA', 'CREADO_DESDE_ORDEN_EXISTENTE'] } },
      },
    };
    const ordenes = await tx.crm_ordenes_venta.findMany({
      where: {
        id: ordenId, persona_id: clienteId, estado: 'CONFIRMADA',
        manifiestos: { every: automatico },
      },
      select: {
        id: true, folio: true, persona_id: true, producto_id: true, tipo_venta: true,
        cantidad: true, unidad: true, orden_cliente: true, fecha_confirmacion: true,
        producto: { select: { nombre_Producto: true } },
        manifiestos: { select: { id: true, _count: { select: { eventos: true } } } },
      },
      orderBy: [{ fecha_confirmacion: 'desc' }, { id: 'desc' }],
    });
    return ordenes.filter(({ manifiestos }) => !manifiestos.length ||
      (manifiestos.length === 1 && manifiestos[0]._count.eventos === 1));
  }

  async ordenesDisponibles(id: number) {
    const m = await this.pendienteDeOV(this.prisma, id);
    const ordenes = await this.opcionesOV(this.prisma, m.cliente_id);
    return {
      success: true,
      data: ordenes.map(({ manifiestos, ...orden }) => ({ ...orden, pedido_automatico: !!manifiestos.length })),
    };
  }

  async conciliarOV(id: number, body: Record<string, unknown>, user: Usuario) {
    const ordenId = this.entero(body.orden_venta_id, 'Orden de venta', true)!;
    const resultado = await this.prisma.$transaction(async tx => {
      // Mismo orden de bloqueo que en el alta con OV. También serializa contra
      // Logística si asigna un operador desde una tarjeta abierta anteriormente.
      await tx.$queryRaw`SELECT id FROM crm_ordenes_venta WHERE id = ${ordenId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} OR orden_venta_id = ${ordenId} ORDER BY id FOR UPDATE`;
      const m = await this.pendienteDeOV(tx, id);
      if (body.actualizado != null && body.actualizado !== m.actualizado_en.toISOString())
        throw new ConflictException('El manifiesto cambió. Actualiza el tablero y revisa los datos antes de conciliar.');
      const [orden] = await this.opcionesOV(tx, m.cliente_id, ordenId);
      if (!orden)
        throw new ConflictException('Selecciona una OV confirmada del mismo cliente que no tenga otro manifiesto en proceso.');

      // Al vincular después del pesaje o del checklist, comprobar aquí los
      // controles de la OV que las etapas anteriores todavía no podían aplicar.
      const esperado = pesoEsperado(m.peso_pedido, orden);
      if (esperado && m.estado !== 'PESAJE' && m.peso_llegada != null && !pesoEnRango(esperado, m.peso_llegada))
        throw new BadRequestException('El peso de llegada queda fuera de la tolerancia de ±500 kg. Revisa la OV.');
      const posterior = m.estado === 'CONTADURIA' || m.estado === 'RESGUARDO' ||
        (m.formato_ust as Datos)?.destino_firmas === 'CONTADURIA';
      if (posterior && !m.numero_compra && !orden.orden_cliente)
        throw new BadRequestException('Falta el número de compra de la venta para conciliar esta OV.');
      const origen = posterior && orden.tipo_venta === 'SERVICIO_REGENERACION'
        ? await rastrearRecepcionOV(tx, orden) : null;
      if (origen && !origen.valida)
        throw new BadRequestException(origen.ambigua
          ? 'Hay varias recepciones posibles. Revisa la procedencia con Almacén antes de conciliar.'
          : 'Falta una recepción de materia prima liberada y trazable a la OV. Revisa el vínculo con Almacén.');

      const pedido = orden.manifiestos[0];
      const referencia = { orden_venta_id: orden.id, folio_orden: orden.folio, cliente_id: m.cliente_id };
      if (pedido) {
        const integrado = await tx.manifiestos.update({
          where: { id: pedido.id },
          data: { orden_venta_id: null, cliente_id: null },
          select: { id: true, estado: true },
        });
        await this.auditar(tx, integrado, integrado.estado, PEDIDO_INTEGRADO, user, {
          ...referencia, manifiesto_destino_id: id,
        });
      }
      // El folio, la compra capturada, el peso y los demás campos firmados son inmutables aquí.
      const vinculado = await tx.manifiestos.update({
        where: { id }, data: { orden_venta_id: orden.id },
        select: { id: true, estado: true, orden_venta_id: true, no_Manifiesto: true },
      });
      await this.auditar(tx, vinculado, m.estado, 'OV_CONCILIADA', user, {
        ...referencia, pedido_integrado_id: pedido?.id ?? null,
        recepciones_verificadas: origen?.recepciones.map(r => r.id) ?? [],
      });
      return { success: true, data: vinculado, mensaje: `Manifiesto vinculado a ${orden.folio}.` };
    });
    this.notificar(id);
    return resultado;
  }

  async crear(body: Record<string, unknown>, user: Usuario) {
    const ordenId = this.entero(body.orden_venta_id, 'Orden de venta');
    const clienteId = this.entero(body.cliente_id, 'Cliente');
    const esGkn = body.es_gkn === true || body.es_gkn === 'true';
    if (!ordenId && !esGkn && !clienteId)
      throw new BadRequestException('Selecciona el cliente para conciliar la OV posteriormente.');
    const values = this.datos(body);
    const item = await this.prisma.$transaction(async (tx) => {
      // El formato externo de GKN no pasa por la firma del generador en el portal.
      if (esGkn) values.nombre_residuo = await this.nombreResiduo(tx, body);
      if (ordenId)
        await tx.$queryRaw`SELECT id FROM crm_ordenes_venta WHERE id = ${ordenId} FOR UPDATE`;
      const orden = ordenId
        ? await tx.crm_ordenes_venta.findFirst({
            where: { id: ordenId, estado: 'CONFIRMADA' },
            include: { cliente: { select: { id_Persona: true, nombre: true } } },
          })
        : null;
      if (ordenId && !orden) throw new NotFoundException('Orden de venta no disponible.');
      if (orden && clienteId && clienteId !== orden.persona_id)
        throw new BadRequestException('El cliente debe coincidir con la orden de venta.');
      if (!orden && clienteId) {
        const cliente = await tx.personas.findFirst({
          where: { id_Persona: clienteId, estatus: 'ACTIVO', ...tiposCliente },
          select: { id_Persona: true },
        });
        if (!cliente) throw new NotFoundException('Cliente no encontrado o inactivo.');
      }
      const existente = orden ? await this.pedidoDeOrden(tx, orden.id) : null;
      const generadora = values.razon_social_generadora ?? orden?.cliente.nombre ?? (esGkn ? 'GKN' : null);
      const numero = existente?.no_Manifiesto ?? null;
      const data: Prisma.manifiestosUncheckedCreateInput = {
        ...DATOS_FIJOS_UST,
        no_Manifiesto: numero,
        estado: 'PEDIDO',
        es_gkn: esGkn,
        ...(orden ? { orden_venta_id: orden.id, cliente_id: orden.persona_id } : {}),
        ...(!orden && clienteId ? { cliente_id: clienteId } : {}),
        razon_social_generadora: generadora,
        nombre_residuo: esGkn ? values.nombre_residuo : existente?.nombre_residuo ?? null,
        ...(!esGkn && existente ? { formato_ust: formatoUST({}, existente.formato_ust, false) } : {}),
        numero_compra: values.numero_compra ?? orden?.orden_cliente ?? null,
        peso_pedido: this.decimal(body.peso_pedido, 'Peso del pedido', false),
        creado_por: user.usuario,
      };
      const created = existente
        ? await tx.manifiestos.update({ where: { id: existente.id }, data })
        : await tx.manifiestos.create({ data });
      const accion = orden ? 'PEDIDO_ACTUALIZADO' : 'PEDIDO_SIN_OV';
      await this.auditar(tx, created, existente?.estado ?? null, accion, user, {
        es_gkn: esGkn,
        no_Manifiesto: numero,
        orden_venta_id: orden?.id ?? null,
      });
      return created;
    });
    this.notificar(item.id);
    return { success: true, data: item, mensaje: item.no_Manifiesto
      ? `Manifiesto ${item.no_Manifiesto} conservado en Pedido.`
      : 'Pedido guardado. El folio se asignará cuando Logística lo envíe a Recolección.' };
  }

  async crearCompleto(
    body: Record<string, unknown>,
    archivos: { documento_manifiesto?: Archivo[]; documento_llegada?: Archivo[] },
    user: Usuario,
  ) {
    const destino = body.destino === undefined ? 'VERIFICAR_DATOS' : body.destino;
    if (destino !== 'VERIFICAR_DATOS' && destino !== 'CONTADURIA' && destino !== 'RESGUARDO')
      throw new BadRequestException('Selecciona un destino válido para el manifiesto completo.');

    const ordenId = this.entero(body.orden_venta_id, 'Orden de venta');
    const clienteId = this.entero(body.cliente_id, 'Cliente');
    const operadorId = this.entero(body.operador_id, 'Operador', true)!;
    const fecha = this.fecha(body.fecha_Expedicion, 'Fecha de expedición');
    const pesoLlegada = this.decimal(body.peso_llegada, 'Peso de llegada')!;
    const pesoPedidoIngresado = this.decimal(body.peso_pedido, 'Peso del pedido', false);
    const esGkn = body.es_gkn === true || body.es_gkn === 'true';
    const values = this.datos(body);
    const documento = archivos.documento_manifiesto?.[0];
    const llegada = archivos.documento_llegada?.[0];
    this.validarPdf(documento);
    this.validarPdf(llegada);
    if (!ordenId && !clienteId)
      throw new BadRequestException('Selecciona el cliente registrado para poder enviarle el manifiesto después.');

    const item = await this.prisma.$transaction(async (tx) => {
      values.nombre_residuo = await this.nombreResiduo(tx, body);
      this.validarCamposCompletos(values, esGkn);
      if (ordenId)
        await tx.$queryRaw`SELECT id FROM crm_ordenes_venta WHERE id = ${ordenId} FOR UPDATE`;
      const orden = ordenId
        ? await tx.crm_ordenes_venta.findFirst({
            where: { id: ordenId, estado: 'CONFIRMADA' },
            include: { cliente: { select: { id_Persona: true, nombre: true } } },
          })
        : null;
      if (ordenId && !orden) throw new NotFoundException('Orden de venta no disponible.');
      if (orden && clienteId && clienteId !== orden.persona_id)
        throw new BadRequestException('El cliente debe coincidir con la orden de venta.');
      const clienteFinal = orden?.persona_id ?? clienteId!;
      const cliente = await tx.personas.findFirst({
        where: { id_Persona: clienteFinal, estatus: 'ACTIVO', ...(orden ? {} : tiposCliente) },
        select: { id_Persona: true },
      });
      if (!cliente) throw new NotFoundException('Cliente no encontrado o inactivo.');
      const operador = await this.validarOperador(tx, operadorId);
      if (!operador) throw new NotFoundException('Operador no encontrado o inactivo.');

      const existente = orden ? await this.pedidoDeOrden(tx, orden.id) : null;

      const esperado = pesoEsperado(
        pesoPedidoIngresado,
        orden ? { cantidad: orden.cantidad, unidad: orden.unidad, tipo_venta: orden.tipo_venta } : null,
      );
      if (esperado && !pesoEnRango(esperado, pesoLlegada))
        throw new BadRequestException('El peso de llegada difiere más de 500 kg del peso del pedido. Usa el flujo de pesaje para revisarlo.');

      const formato = formatoUST(body);
      const numero = await asignarFolio(tx, values.razon_social_generadora, existente?.no_Manifiesto, body);
      const data: Prisma.manifiestosUncheckedCreateInput = {
        formato_ust: { ...formato, ...this.desglosePesaje(formato, body, pesoLlegada) },
        fecha_Expedicion: fecha,
        // Enviar a una etapa no acredita el checklist, la firma ni el resguardo del PDF.
        estado: destino,
        ...(orden ? { orden_venta_id: orden.id } : {}),
        cliente_id: clienteFinal,
        operador_id: operadorId,
        es_gkn: esGkn,
        ...values,
        no_Manifiesto: numero,
        numero_compra: values.numero_compra ?? orden?.orden_cliente ?? null,
        peso_pedido: esperado,
        peso_llegada: pesoLlegada,
        fecha_recepcion_almacen: new Date(),
        ...(documento ? {
          documento_manifiesto_nombre: this.nombreArchivo(documento.originalname),
          documento_manifiesto_mime: 'application/pdf',
          documento_manifiesto_contenido: new Uint8Array(documento.buffer),
        } : {}),
        ...(llegada ? {
          documento_llegada_nombre: this.nombreArchivo(llegada.originalname),
          documento_llegada_mime: 'application/pdf',
          documento_llegada_contenido: new Uint8Array(llegada.buffer),
        } : {}),
        creado_por: user.usuario,
      };
      const created = existente
        ? await tx.manifiestos.update({ where: { id: existente.id }, data })
        : await tx.manifiestos.create({ data });
      await this.auditar(tx, created, existente?.estado ?? null, 'REGISTRO_COMPLETO_POR_SHYMA', user, {
        no_Manifiesto: numero,
        modo_folio: existente?.no_Manifiesto ? 'CONSERVADO' : String(body.folio_automatico) === 'false' ? 'MANUAL' : 'AUTOMATICO',
        orden_venta_id: orden?.id ?? null,
        destino,
        documento_manifiesto: Boolean(documento),
        documento_llegada: Boolean(llegada),
      });
      return created;
    });
    this.notificar(item.id);
    const mensajes = {
      VERIFICAR_DATOS: 'Manifiesto registrado y enviado a SHyMA para validar los datos.',
      CONTADURIA: 'Manifiesto registrado y enviado a Firma y sello.',
      RESGUARDO: 'Manifiesto enviado directamente a Resguardo. Falta confirmar el PDF final.',
    };
    return { success: true, data: item, mensaje: `Folio ${item.no_Manifiesto}. ${mensajes[destino]}` };
  }

  async proximoFolio(siglas: string) {
    if (typeof siglas !== 'string' || !/^[A-Z]{3}$/.test(siglas))
      throw new BadRequestException('Se requieren tres letras de la empresa generadora.');
    return { success: true, folio: await consultarFolio(this.prisma, siglas) };
  }

  async asignar(id: number, body: Record<string, unknown>, user: Usuario) {
    const fecha = this.fecha(body.fecha_Expedicion, 'Fecha de expedición');
    const operadorId = this.entero(body.operador_id, 'Operador', true)!;
    const values = this.datos(body);
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, 'PEDIDO');
      values.nombre_residuo = current.nombre_residuo;
      await this.validarOperador(tx, operadorId);
      values.razon_social_generadora ??= current.razon_social_generadora;
      const numero = await asignarFolio(tx, values.razon_social_generadora, current.no_Manifiesto, body);
      const updated = await tx.manifiestos.update({
        where: { id },
        data: {
          formato_ust: formatoUST(body,current.formato_ust,false),
          no_Manifiesto: numero,
          fecha_Expedicion: fecha,
          operador_id: operadorId,
          ...values,
          estado: 'RECOLECCION',
          motivo_correccion: null,
        },
      });
      await this.auditar(tx, updated, current.estado, 'NUMERO_ASIGNADO', user, {
        no_Manifiesto: numero,
        modo_folio: current.no_Manifiesto ? 'CONSERVADO' : String(body.folio_automatico) === 'false' ? 'MANUAL' : 'AUTOMATICO',
      });
      return updated;
    });
    this.notificar(id);
    return { success: true, data: item, mensaje: `Manifiesto ${item.no_Manifiesto} enviado a Recolección.` };
  }

  async recibir(id: number, user: Usuario) {
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, current.es_gkn ? 'RECOLECCION' : 'EN_TRANSITO');
      if (!current.es_gkn) {
        const faltantes: string[] = [];
        if (!current.no_Manifiesto?.trim()) faltantes.push('número de manifiesto');
        if (current.fecha_Expedicion == null) faltantes.push('fecha de expedición');
        if (current.operador_id == null) faltantes.push('operador');
        if (faltantes.length)
          throw new BadRequestException(`Para recibir el manifiesto completa: ${faltantes.join(', ')}.`);
      }
      const updated = await tx.manifiestos.update({
        where: { id },
        data: { estado: 'PESAJE', fecha_recepcion_almacen: new Date() },
      });
      await this.auditar(tx, updated, current.estado, 'RECEPCION_ALMACEN', user);
      return updated;
    });
    this.notificar(id);
    return { success: true, data: item };
  }

  async pesar(id: number, body: Record<string, unknown>, file: Archivo | undefined, user: Usuario) {
    const peso = this.decimal(body.peso_llegada, 'Peso de llegada')!;
    this.validarPdf(file);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, 'PESAJE');
      const formato = { ...((current.formato_ust ?? {}) as Datos) };
      if (current.es_gkn && body.declarado_gkn != null && body.declarado_gkn !== '') {
        formato.cantidad_1 = this.decimal(body.declarado_gkn, 'Peso declarado en el manifiesto GKN')!.toString();
        formato.unidad_1 = 'kg';
      }
      const desglose = this.desglosePesaje(formato, body, peso);
      const orden = current.orden_venta_id
        ? await tx.crm_ordenes_venta.findUnique({
            where: { id: current.orden_venta_id },
            select: { cantidad: true, unidad: true, tipo_venta: true },
          })
        : null;
      // En regeneración la cantidad de la OV es PT, no materia prima de llegada.
      const esperado = pesoEsperado(current.peso_pedido, orden);
      const enRango = esperado ? pesoEnRango(esperado, peso) : true;
      const updated = await tx.manifiestos.update({
        where: { id },
        data: {
          // Las observaciones de recepción no pueden alterar los campos ya firmados.
          formato_ust: {
            ...formato, ...desglose,
            ...(typeof body.ust_observaciones === 'string'
              ? { observaciones: this.texto(body.ust_observaciones, 180, 'Observaciones') ?? '' }
              : {}),
          },
          peso_llegada: peso,
          ...(file ? {
            documento_llegada_nombre: this.nombreArchivo(file.originalname),
            documento_llegada_mime: 'application/pdf',
            documento_llegada_contenido: new Uint8Array(file.buffer),
          } : {}),
          ...(enRango ? { estado: 'VERIFICAR_DATOS', motivo_correccion: null } : {}),
        },
      });
      await this.auditar(tx, updated, current.estado, enRango ? 'PESAJE_REGISTRADO' : 'PESAJE_FUERA_DE_RANGO', user, {
        peso_llegada: peso.toString(), ...desglose,
        peso_pedido: esperado?.toString() ?? null,
        tolerancia_kg: 500,
      });
      return { item: updated, enRango, esperado: esperado?.toString() ?? null };
    });
    this.notificar(id);
    return {
      success: true,
      data: result.item,
      en_rango: result.enRango,
      peso_pedido: result.esperado,
      mensaje: result.enRango
        ? 'Pesaje registrado. El manifiesto pasó a verificación de datos.'
        : 'El peso se guardó, pero la diferencia supera 500 kg. Corrige la captura o revisa la cantidad del pedido antes de continuar.',
    };
  }

  async verificar(id: number, body: Record<string, unknown>, user: Usuario) {
    const raw = (body.checklist && typeof body.checklist === 'object' ? body.checklist : {}) as Record<string, unknown>;
    const validKeys = new Set([
      'razonSocial', 'nombreResiduo', 'gknVerificado', 'transportistaAutorizacion',
      'transportistaPlacas', 'transportistaRegistroSct', 'destinoAutorizacion',
      'destinoRazonSocial', 'pesoDentroRango', 'lineaProduccion', 'certificadoTrazable',
      'numeroCompra', 'registroBitacora',
    ]);
    const checklist: ChecklistManifiesto = Object.fromEntries(
      Object.entries(raw).filter(([key, value]) => validKeys.has(key) && typeof value === 'boolean'),
    ) as ChecklistManifiesto;
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, 'VERIFICAR_DATOS');
      const orden = current.orden_venta_id
        ? await tx.crm_ordenes_venta.findUnique({
            where: { id: current.orden_venta_id },
            select: {
              id: true,
              persona_id: true,
              producto_id: true,
              tipo_venta: true,
              cantidad: true,
              unidad: true,
              orden_cliente: true,
            },
          })
        : null;
      if (current.orden_venta_id && !orden)
        throw new NotFoundException('La OV del manifiesto ya no está disponible.');
      const origen = orden ? await rastrearRecepcionOV(tx, orden) : null;
      const requiereRecepcion = orden?.tipo_venta === 'SERVICIO_REGENERACION';
      const esperado = pesoEsperado(current.peso_pedido, orden);
      const enRango = !esperado || (current.peso_llegada != null && pesoEnRango(esperado, current.peso_llegada));
      if (esperado) checklist.pesoDentroRango = enRango;
      const faltantes = checklistPendiente(checklist, {
        esGkn: current.es_gkn,
        tieneOrdenVenta: current.orden_venta_id != null,
        requiereRecepcion,
        tienePesoEsperado: esperado != null,
      });
      const datosObligatorios: [string | null, string][] = [
        [current.razon_social_generadora, 'Razón social de la empresa generadora'],
        [current.nombre_residuo, 'Nombre del residuo'],
        [current.destino_autorizacion, 'Autorización SEMARNAT del destino final'],
        [current.destino_razon_social, 'Razón social del destino final'],
        [current.linea_Produccion, 'Línea de producción'],
        ...(!current.es_gkn ? [
          [current.transportista, 'Transportista'],
          [current.transportista_autorizacion, 'Autorización SEMARNAT del transportista'],
          [current.transportista_placas, 'Placas del transporte'],
          [current.transportista_registro_sct, 'Número de registro SCT'],
        ] as [string | null, string][] : []),
      ];
      for (const [value, label] of datosObligatorios)
        if (!value) faltantes.push(`${label}: falta capturar el dato.`);
      if (requiereRecepcion && !origen?.valida)
        throw new BadRequestException(origen?.ambigua
          ? 'La OV tiene varias recepciones de materia prima posibles. Para este manifiesto no es seguro elegir una automáticamente: concilia la documentación con Almacén y vincula la recepción específica.'
          : 'No se encontró una recepción de materia prima liberada y trazable a esta OV. SHyMA acepta vínculo directo o la cadena comprobada OV → contenedor PT → LP → consumo de MP → recepción con checklist completo. Revisa los vínculos antes de crear otra recepción.',
        );
      if (current.orden_venta_id && !current.numero_compra && !orden?.orden_cliente)
        faltantes.push('Número de compra de la venta: falta capturar el dato.');
      const next = 'CORRECCION_DATOS';
      const updated = await tx.manifiestos.update({
        where: { id },
        data: {
          checklist: checklist as Prisma.InputJsonObject,
          estado: next,
          motivo_correccion: faltantes.length ? faltantes.join('\n') : null,
        },
      });
      await this.auditar(tx, updated, current.estado, faltantes.length ? 'CHECKLIST_REQUIERE_CORRECCION' : 'CHECKLIST_VALIDADO', user, {
        faltantes,
        ...(origen?.valida ? {
          trazabilidad_tipo: origen.directa ? 'DIRECTA' : 'CONSUMO_PRODUCCION',
          recepciones_id: origen.recepciones.map(x => x.id),
          materia_prima_id: [...new Set(origen.pruebas.map(x => x.materia_prima_id))],
        } : {}),
      });
      return { item: updated, faltantes };
    });
    this.notificar(id);
    return {
      success: true,
      data: result.item,
      faltantes: result.faltantes,
      mensaje: result.faltantes.length
        ? 'Se encontraron datos pendientes; el manifiesto pasó a Corrección de datos.'
        : 'Checklist validado. Logística revisará el manifiesto en Corrección de datos.',
    };
  }

  async corregir(id: number, body: Record<string, unknown>, user: Usuario) {
    const values = this.datos(body);
    const destino = String(body.destino ?? 'CONTADURIA');
    if (!['VERIFICAR_DATOS', 'CONTADURIA'].includes(destino))
      throw new BadRequestException('El destino debe ser validación SHyMA o Firma y sello.');
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, 'CORRECCION_DATOS');
      if ((current.formato_ust as Datos)?.destino_firmas)
        throw new ConflictException('Faltan las firmas del generador y del operador para terminar la corrección.');
      const [registro]=await tx.$queryRaw<RegistroUST[]>`select * from manifiesto_recolecciones where manifiesto_id=${id} and confirmado is not null`;
      values.nombre_residuo = registro ? current.nombre_residuo : await this.nombreResiduo(tx, body, current.nombre_residuo);
      const esGkn = Object.hasOwn(body, 'es_gkn')
        ? body.es_gkn === true || body.es_gkn === 'true'
        : current.es_gkn;
      if (!current.orden_venta_id && !esGkn && !current.cliente_id)
        throw new BadRequestException('Un manifiesto sin OV requiere un cliente para poder conciliarlo.');
      const formato_ust=formatoUST(body,current.formato_ust,!registro);
      const merged = { ...current, ...values, es_gkn: esGkn, formato_ust };
      if (current.no_Manifiesto && /^\d{3}[A-Z]{3}$/.test(current.no_Manifiesto) &&
          current.razon_social_generadora !== merged.razon_social_generadora &&
          !current.no_Manifiesto.endsWith(siglasGeneradora(merged.razon_social_generadora)))
        throw new BadRequestException('La corrección debe conservar las siglas de la empresa del folio emitido.');
      const required: [string | null, string][] = [
        [merged.razon_social_generadora, 'Razón social de la empresa generadora'],
        [merged.nombre_residuo, 'Nombre del residuo'],
        [merged.destino_autorizacion, 'Autorización del destino final'],
        [merged.destino_razon_social, 'Razón social del destino final'],
        [merged.linea_Produccion, 'Línea de producción'],
        ...(!merged.es_gkn ? [
          [merged.transportista, 'Transportista'],
          [merged.transportista_autorizacion, 'Autorización del transportista'],
          [merged.transportista_placas, 'Placas del transporte'],
          [merged.transportista_registro_sct, 'Registro SCT'],
        ] as [string | null, string][] : []),
      ];
      const faltantes = required.filter(([value]) => !value).map(([, label]) => label);
      if (faltantes.length)
        throw new BadRequestException(`Completa los datos antes de enviar el manifiesto: ${faltantes.join(', ')}.`);

      let requiereFirmas = false;
      if(registro){
        if(esGkn!==current.es_gkn) throw new BadRequestException('Un traslado firmado no puede reclasificarse como externo.');
        const operador=await tx.personas.findUnique({where:{id_Persona:current.operador_id!},select:{nombre:true}});
        requiereFirmas = body.revisar_residuos==='on' || body.revisar_residuos===true || ficha({...merged,operador}).version!==registro.version;
      }
      let checklistCorregido: ChecklistManifiesto | undefined;
      if (destino === 'CONTADURIA') {
        const checklistActual = current.checklist && typeof current.checklist === 'object' && !Array.isArray(current.checklist)
          ? current.checklist as ChecklistManifiesto
          : {};
        const orden = current.orden_venta_id
          ? await tx.crm_ordenes_venta.findUnique({
              where: { id: current.orden_venta_id },
              select: {
                id: true,
                persona_id: true,
                producto_id: true,
                tipo_venta: true,
                cantidad: true,
                unidad: true,
                orden_cliente: true,
              },
            })
          : null;
        const origen = orden ? await rastrearRecepcionOV(tx, orden) : null;
        const requiereRecepcion = orden?.tipo_venta === 'SERVICIO_REGENERACION';
        const esperado = pesoEsperado(current.peso_pedido, orden);
        const dentroDelRango = !esperado || (
          current.peso_llegada != null && pesoEnRango(esperado, current.peso_llegada)
        );
        const pendientes: string[] = [];
        if (checklistActual.gknVerificado !== true)
          pendientes.push('SHyMA debe confirmar la clasificación GKN del manifiesto.');
        if (checklistActual.registroBitacora !== true)
          pendientes.push('SHyMA debe confirmar el registro en la bitácora de residuos.');
        if (requiereRecepcion && !origen?.valida)
          pendientes.push(origen?.ambigua
            ? 'Hay varias recepciones de MP relacionadas: concilia y selecciona la que corresponde a este manifiesto.'
            : 'La OV no tiene recepción de materia prima documentada por vínculo directo ni por consumos reales de LP con PT asignado.');
        if (!dentroDelRango)
          pendientes.push('El peso de llegada debe estar dentro de ±500 kg del peso pedido.');
        checklistCorregido = {
          ...checklistActual,
          razonSocial: Boolean(merged.razon_social_generadora),
          nombreResiduo: Boolean(merged.nombre_residuo),
          destinoAutorizacion: Boolean(merged.destino_autorizacion),
          destinoRazonSocial: Boolean(merged.destino_razon_social),
          lineaProduccion: Boolean(merged.linea_Produccion),
          ...(esGkn ? {} : {
            transportistaAutorizacion: Boolean(merged.transportista_autorizacion),
            transportistaPlacas: Boolean(merged.transportista_placas),
            transportistaRegistroSct: Boolean(merged.transportista_registro_sct),
          }),
          ...(current.orden_venta_id ? {
            ...(requiereRecepcion ? {
              certificadoTrazable: Boolean(origen?.valida && checklistActual.certificadoTrazable === true),
            } : {}),
            numeroCompra: Boolean(merged.numero_compra ?? orden?.orden_cliente),
          } : {}),
          ...(esperado ? { pesoDentroRango: dentroDelRango } : {}),
        };
        pendientes.push(...checklistPendiente(checklistCorregido, {
          esGkn,
          tieneOrdenVenta: current.orden_venta_id != null,
          requiereRecepcion,
          tienePesoEsperado: esperado != null,
        }));
        if (pendientes.length)
          throw new BadRequestException(`No se puede enviar a Firma y sello hasta que SHyMA valide: ${pendientes.join('; ')}.`);

      }
      if (requiereFirmas) {
        const [archivo] = await tx.$queryRaw<{id:number}[]>`insert into manifiesto_versiones_ust(manifiesto_id,motivo,pdf,huella,version,evidencia)
          select manifiesto_id,'Corrección de datos firmados',pdf,huella,version,jsonb_build_object('operador',operador,'generador',generador,'datos',datos)
          from manifiesto_recolecciones where manifiesto_id=${id} returning id`;
        await tx.$executeRaw`delete from manifiesto_recolecciones where manifiesto_id=${id}`;
        const actualizado = await tx.manifiestos.update({
          where: { id },
          data: {
            ...values,
            formato_ust: { ...formato_ust, revision: randomUUID(), destino_firmas: destino },
            estado: 'CORRECCION_DATOS',
            checklist: checklistCorregido ?? Prisma.DbNull,
            motivo_correccion: 'Firmas del generador y del operador pendientes. No se repite el viaje.',
          },
        });
        await this.auditar(tx, actualizado, current.estado, 'RECTIFICACION_REQUIERE_FIRMAS', user, { archivo: archivo.id, destino });
        return actualizado;
      }
      if (checklistCorregido) {
        const updated = await tx.manifiestos.update({
          where: { id },
          data: {
            ...values, formato_ust,
            ...(esGkn ? {
              transportista: null,
              transportista_autorizacion: null,
              transportista_placas: null,
              transportista_registro_sct: null,
            } : {}),
            es_gkn: esGkn,
            checklist: checklistCorregido as Prisma.InputJsonObject,
            estado: 'CONTADURIA',
            motivo_correccion: null,
          },
        });
        await this.auditar(tx, updated, current.estado, 'DATOS_CORREGIDOS_A_CONTADURIA', user, {
          destino,
          validaciones_actualizadas: true,
        });
        return updated;
      }

      const updated = await tx.manifiestos.update({
        where: { id },
        data: {
          ...values, formato_ust,
          ...(esGkn ? {
            transportista: null,
            transportista_autorizacion: null,
            transportista_placas: null,
            transportista_registro_sct: null,
          } : {}),
          es_gkn: esGkn,
          estado: 'VERIFICAR_DATOS',
          checklist: Prisma.DbNull,
          motivo_correccion: null,
        },
      });
      await this.auditar(
        tx,
        updated,
        current.estado,
        'DATOS_CORREGIDOS',
        user,
        { destino },
      );
      return updated;
    });
    this.notificar(id);
    return {
      success: true,
      data: item,
      mensaje: item.estado==='CORRECCION_DATOS'?'Se archivó el PDF anterior. Solicita ambas firmas para la rectificación.':item.estado === 'CONTADURIA'
        ? 'Datos corregidos. El manifiesto pasó a Firma y sello.'
        : 'Datos corregidos. El manifiesto volvió a validación SHyMA.',
    };
  }

  async firmar(id: number, user: Usuario, body:Record<string,unknown>={}) {
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, 'CONTADURIA');
      const [r]=await tx.$queryRaw<RegistroUST[]>`select * from manifiesto_recolecciones where manifiesto_id=${id} and confirmado is not null`;
      let archivo:Prisma.manifiestosUncheckedUpdateInput={};
      let huella='';
      if(!current.es_gkn&&r){
        const nombre=String(body.nombre||'').trim(),cargo=String(body.cargo||'').trim();
        if(body.acepto!==true||!nombre||nombre.length>150||!cargo||cargo.length>100)throw new BadRequestException('Confirma el nombre, cargo y autorización del destinatario.');
        const imagen=trazo(body.imagen),sello=trazo(body.sello);
        if([r.operador.imagen,r.generador.imagen,sello].includes(imagen))throw new BadRequestException('La firma del destinatario debe ser independiente.');
        const ahora=new Date().toISOString();
        const firma={nombre,cargo,imagen,metodo:body.metodo==='PNG'?'PNG':'TRAZO',fecha:ahora,recibido:ahora};
        const operador=await tx.personas.findUnique({where:{id_Persona:current.operador_id!},select:{nombre:true}});
        const f=ficha({...current,operador});
        if(f.version!==r.version||!current.fecha_recepcion_almacen||current.peso_llegada==null||body.actualizado!==current.actualizado_en.toISOString())throw new ConflictException('Actualiza el manifiesto y revisa los datos antes de firmar.');
        const pdf=pdfRecoleccion(f.datos,f.version,r.operador,r.generador,firma,sello);
        huella=createHash('sha256').update(pdf).digest('hex');
        await tx.$executeRaw`insert into manifiesto_versiones_ust(manifiesto_id,motivo,pdf,huella,version,evidencia) values(${id},'Firma del destinatario',${pdf},${huella},${f.version},${JSON.stringify({firma,sello,datos:f.datos,persona:user.personaId})}::jsonb)`;
        archivo={documento_manifiesto_nombre:'Manifiesto-UST-'+id+'.pdf',documento_manifiesto_mime:'application/pdf',documento_manifiesto_contenido:new Uint8Array(pdf)};
      }
      const updated = await tx.manifiestos.update({
        where: { id },
        data: { ...archivo, estado: 'RESGUARDO', firmado_por_persona_id: user.personaId, firmado_en: new Date() },
      });
      await this.auditar(tx, updated, current.estado, 'FIRMA_CONTADURIA', user,huella?{huella}:undefined);
      return updated;
    });
    this.notificar(id);
    return { success: true, data: item };
  }

  async resguardar(id: number, file: Archivo | undefined, user: Usuario) {
    this.validarPdf(file);
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM manifiestos WHERE id = ${id} FOR UPDATE`;
      const current = await this.obtener(tx, id);
      this.exigirEstado(current, 'RESGUARDO');
      if(file&&(await tx.$queryRaw<unknown[]>`select 1 from manifiesto_versiones_ust where manifiesto_id=${id} and motivo='Firma del destinatario'`).length)throw new ConflictException('El PDF firmado se conserva sin sustituciones.');
      if (!file && !current.documento_manifiesto_contenido)
        throw new BadRequestException('Adjunta el documento PDF final del manifiesto.');
      const updated = await tx.manifiestos.update({
        where: { id },
        data: {
          ...(file ? {
            documento_manifiesto_nombre: this.nombreArchivo(file.originalname),
            documento_manifiesto_mime: 'application/pdf',
            documento_manifiesto_contenido: new Uint8Array(file.buffer),
          } : {}),
          resguardado_por_persona_id: user.personaId,
          resguardado_en: new Date(),
        },
      });
      await this.auditar(tx, updated, current.estado, 'DOCUMENTO_RESGUARDADO', user, {
        nombre: updated.documento_manifiesto_nombre!,
      });
      return updated;
    });
    this.notificar(id);
    return { success: true, data: item };
  }

  async enviarCorreo(id: number, user: Usuario) {
    const item = await this.prisma.manifiestos.findUnique({
      where: { id, ...manifiestoVigente },
      include: {
        cliente: {
          select: {
            id_Persona: true,
            nombre: true,
            crm_perfil_comercial: { select: { correo: true } },
          },
        },
        orden_venta: {
          select: {
            folio: true,
            orden_cliente: true,
            cliente: {
              select: {
                id_Persona: true,
                nombre: true,
                crm_perfil_comercial: { select: { correo: true } },
              },
            },
          },
        },
      },
    });
    if (!item) throw new NotFoundException('Manifiesto no encontrado.');
    if (item.estado !== 'RESGUARDO' || !item.resguardado_en || !item.documento_manifiesto_contenido)
      throw new ConflictException('El PDF debe estar resguardado antes de enviarlo al cliente.');
    const cliente = item.cliente ?? item.orden_venta?.cliente;
    const destinatario = cliente?.crm_perfil_comercial?.correo?.trim();
    if (!cliente || !destinatario)
      throw new BadRequestException('El cliente no tiene correo registrado en su perfil comercial.');

    const folio = item.no_Manifiesto ?? `Manifiesto #${item.id}`;
    const orden = item.orden_venta?.folio ?? 'Recepción independiente';
    const peso = item.peso_llegada ? `${item.peso_llegada.toString()} kg` : 'No registrado';
    const nombre = escaparHtmlCorreo(cliente.nombre);
    const documento = item.documento_manifiesto_nombre ?? `Manifiesto-${item.id}.pdf`;
    const html = `
      <div style="margin:0;background:#f1f5f9;padding:32px 12px;font-family:Arial,sans-serif;color:#0f172a">
        <div style="max-width:640px;margin:0 auto;overflow:hidden;border:1px solid #dbe4ee;border-radius:16px;background:#fff">
          <div style="background:#082f49;padding:24px 28px;color:#ecfeff">
            <div style="margin-bottom:14px">${logoCorreoHtml()}</div>
            <div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#67e8f9">US Technologies · SHyMA</div>
            <h1 style="margin:8px 0 0;font-size:24px">Manifiesto resguardado</h1>
          </div>
          <div style="padding:28px">
            <p>Hola ${nombre},</p>
            <p>Adjuntamos el manifiesto final correspondiente a la recepción de su material.</p>
            <table style="width:100%;border-collapse:collapse;margin:20px 0">
              <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#64748b">No. de manifiesto</td><td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:700">${escaparHtmlCorreo(folio)}</td></tr>
              <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#64748b">Orden de venta</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escaparHtmlCorreo(orden)}</td></tr>
              <tr><td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#64748b">Residuo</td><td style="padding:10px;border-bottom:1px solid #e2e8f0">${escaparHtmlCorreo(item.nombre_residuo ?? '—')}</td></tr>
              <tr><td style="padding:10px;color:#64748b">Peso de llegada</td><td style="padding:10px">${escaparHtmlCorreo(peso)}</td></tr>
            </table>
            <p style="font-size:13px;color:#475569">Este correo fue enviado manualmente desde el módulo de Manifiestos. El documento se adjunta en formato PDF.</p>
          </div>
          <div style="border-top:1px solid #e2e8f0;padding:16px 28px;color:#64748b;font-size:11px">US Technologies · Seguimiento y resguardo de manifiestos</div>
        </div>
      </div>`;
    await this.correo.enviar({
      destinatario,
      asunto: `Manifiesto ${folio} · US Technologies`,
      texto: `Hola ${cliente.nombre},\n\nAdjuntamos el manifiesto ${folio} correspondiente a ${item.nombre_residuo ?? 'la recepción de su material'}. Peso de llegada: ${peso}.\nOrden de venta: ${orden}.`,
      html,
      adjuntos: [{
        nombre: documento,
        mime: item.documento_manifiesto_mime ?? 'application/pdf',
        contenido: item.documento_manifiesto_contenido,
      }],
    });
    await this.prisma.manifiesto_eventos.create({
      data: {
        manifiesto_id: id,
        estado_anterior: 'RESGUARDO',
        estado_nuevo: 'RESGUARDO',
        accion: 'CORREO_MANIFIESTO_ENVIADO',
        actor_persona_id: user.personaId,
        actor_usuario: user.usuario,
        datos: { documento },
      },
    });
    this.notificar(id);
    return { success: true, mensaje: `Manifiesto enviado manualmente a ${destinatario}.`, destinatario };
  }

  async documento(id: number, tipo: 'manifiesto' | 'llegada') {
    const item = tipo === 'manifiesto'
      ? await this.prisma.manifiestos.findUnique({
          where: { id, ...manifiestoVigente },
          select: { documento_manifiesto_nombre: true, documento_manifiesto_mime: true, documento_manifiesto_contenido: true },
        })
      : await this.prisma.manifiestos.findUnique({
          where: { id, ...manifiestoVigente },
          select: { documento_llegada_nombre: true, documento_llegada_mime: true, documento_llegada_contenido: true },
        });
    if (!item) throw new NotFoundException('Manifiesto no encontrado.');
    const nombre = 'documento_manifiesto_nombre' in item ? item.documento_manifiesto_nombre : item.documento_llegada_nombre;
    const mime = 'documento_manifiesto_mime' in item ? item.documento_manifiesto_mime : item.documento_llegada_mime;
    const bytes = 'documento_manifiesto_contenido' in item ? item.documento_manifiesto_contenido : item.documento_llegada_contenido;
    if (!bytes || !nombre) throw new NotFoundException('El documento todavía no está disponible.');
    return { nombre, mime: mime ?? 'application/pdf', buffer: Buffer.from(bytes) };
  }

  private exigirEstado(item: manifiestos, expected: string) {
    if (item.estado !== expected)
      throw new ConflictException(`El manifiesto está en ${item.estado === 'CONTADURIA' ? 'Firma y sello' : item.estado}. La acción requiere ${expected === 'CONTADURIA' ? 'Firma y sello' : expected}.`);
  }

  private validarPdf(file: Archivo | undefined, required = false) {
    if (!file) {
      if (required) throw new BadRequestException('Adjunta el documento PDF del manifiesto.');
      return;
    }
    if (file.mimetype !== 'application/pdf' || !file.buffer?.subarray(0, 5).equals(Buffer.from('%PDF-')))
      throw new BadRequestException('El documento debe ser un PDF válido.');
    if (file.size > 10 * 1024 * 1024)
      throw new BadRequestException('El archivo no puede exceder 10 MB.');
  }

  private nombreArchivo(value: string) {
    const clean = value.replace(/[\r\n\x00-\x1F\x7F]/g, '').trim();
    if (!clean.toLowerCase().endsWith('.pdf'))
      throw new BadRequestException('El nombre del archivo debe terminar en .pdf.');
    return clean.slice(0, 255) || 'documento.pdf';
  }
}
