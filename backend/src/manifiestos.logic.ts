import { Prisma } from '@prisma/client';

// Se conserva el historial de la tarjeta automática de Ventas al integrarla en otro expediente.
export const PEDIDO_INTEGRADO = 'PEDIDO_INTEGRADO';
export const manifiestoVigente = { eventos: { none: { accion: PEDIDO_INTEGRADO } } } as const;

export const ETAPAS_MANIFIESTO = [
  'PEDIDO',
  'RECOLECCION',
  'EN_TRANSITO',
  'PESAJE',
  'VERIFICAR_DATOS',
  'CORRECCION_DATOS',
  'CONTADURIA',
  'RESGUARDO',
] as const;

export type EtapaManifiesto = (typeof ETAPAS_MANIFIESTO)[number];

export const ROLES_ETAPA: Record<EtapaManifiesto, string> = {
  PEDIDO: 'logistica',
  RECOLECCION: 'almacen',
  EN_TRANSITO: 'almacen',
  PESAJE: 'almacen',
  VERIFICAR_DATOS: 'seguridad',
  CORRECCION_DATOS: 'logistica',
  CONTADURIA: 'contaduria',
  RESGUARDO: 'seguridad',
};

export const ETIQUETAS_CHECKLIST = {
  razonSocial: 'Razón social de la empresa generadora',
  nombreResiduo: 'Nombre del residuo',
  gknVerificado: 'Confirmar si el manifiesto corresponde a GKN',
  transportistaAutorizacion: 'Autorización SEMARNAT del transportista',
  transportistaPlacas: 'Placas del transporte',
  transportistaRegistroSct: 'Número de registro SCT',
  destinoAutorizacion: 'Autorización SEMARNAT del destino final',
  destinoRazonSocial: 'Razón social del destino final',
  pesoDentroRango: 'Peso del pedido dentro de ±500 kg del peso de llegada',
  lineaProduccion: 'Línea de producción identificada',
  certificadoTrazable: 'Recepción de materia prima trazable a la OV',
  numeroCompra: 'Número de compra de la venta',
  registroBitacora: 'Registro en bitácora de residuos',
} as const;

export type ChecklistManifiesto = Partial<Record<keyof typeof ETIQUETAS_CHECKLIST, boolean>>;

/** La tolerancia es inclusiva: el peso puede diferir hasta 500 kg en cualquiera de los dos sentidos. */
export function pesoEnRango(
  pedido: Prisma.Decimal | number | string | null | undefined,
  llegada: Prisma.Decimal | number | string,
  tolerancia: Prisma.Decimal | number | string = 500,
): boolean {
  if (pedido == null) return true;
  const esperado = new Prisma.Decimal(pedido);
  const recibido = new Prisma.Decimal(llegada);
  const margen = new Prisma.Decimal(tolerancia);
  return recibido.gte(esperado.sub(margen)) && recibido.lte(esperado.add(margen));
}

export function pesoEsperado(
  override: Prisma.Decimal | number | string | null | undefined,
  orden: { cantidad: Prisma.Decimal | number | string; unidad: string; tipo_venta?: string } | null | undefined,
) {
  // En SERVICIO_REGENERACION, la OV expresa PT neto. No usarlo como
  // peso esperado de MP sucia que llega a Almacén. Los manifiestos históricos
  // a menudo heredaron exactamente ese número en peso_pedido.
  // Un peso de entrada esperado distinto, introducido explícitamente, sí
  // puede utilizarse como referencia documental, pero no como cantidad PT.
  if (orden?.tipo_venta === 'SERVICIO_REGENERACION') {
    if (override == null || new Prisma.Decimal(override).eq(orden.cantidad)) return null;
    return new Prisma.Decimal(override);
  }
  if (override != null) return new Prisma.Decimal(override);
  if (orden?.unidad === 'Kilogramos') return new Prisma.Decimal(orden.cantidad);
  return null;
}

export function checklistPendiente(
  checklist: ChecklistManifiesto,
  options: {
    esGkn: boolean;
    tieneOrdenVenta: boolean;
    requiereRecepcion?: boolean;
    tienePesoEsperado: boolean;
  },
): string[] {
  const keys: (keyof typeof ETIQUETAS_CHECKLIST)[] = [
    'razonSocial',
    'nombreResiduo',
    'gknVerificado',
    'destinoAutorizacion',
    'destinoRazonSocial',
    'lineaProduccion',
    'registroBitacora',
  ];
  if (!options.esGkn)
    keys.push('transportistaAutorizacion', 'transportistaPlacas', 'transportistaRegistroSct');
  if (options.tieneOrdenVenta) {
    if (options.requiereRecepcion !== false) keys.push('certificadoTrazable');
    keys.push('numeroCompra');
  }
  if (options.tienePesoEsperado) keys.push('pesoDentroRango');
  return keys.filter((key) => checklist[key] !== true).map((key) => ETIQUETAS_CHECKLIST[key]);
}

export function textoManifiesto(value: unknown, max: number): string | null {
  if (value == null || String(value).trim() === '') return null;
  const valueText = String(value).trim();
  if (valueText.length > max) throw new Error(`El texto excede ${max} caracteres.`);
  return valueText;
}
