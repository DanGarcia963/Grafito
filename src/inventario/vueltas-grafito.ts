import { BadRequestException } from '@nestjs/common';
import { identificarPrensa, identificarVuelta } from '../portal-cliente/portal-cliente-graficas.logic';
import type { Prisma } from '@prisma/client';
import type { ConfiguracionOperativa } from './especificaciones.logic';

type Origen = { folio: string; especificaciones: unknown };
type Producto = { nombre_Producto: string; configuracion_operativa: unknown };

export function controlaVueltas(producto: Producto) {
  const config = producto.configuracion_operativa as ConfiguracionOperativa | null;
  return /ORSA\s*VFG/i.test(producto.nombre_Producto) ||
    Boolean(config?.campos?.some(c => c.clave === 'tipo_prensa'));
}

export function cicloGrafito(lotes: Origen[]) {
  let prensa: string | null = null;
  let vuelta: number | null = null;
  for (const lote of lotes) {
    const tipo = identificarPrensa(lote.especificaciones);
    const numero = identificarVuelta(lote.especificaciones);
    if (!tipo || !numero)
      return { error: `Revisa la prensa y la vuelta del lote ${lote.folio} en inventario.` };
    if (numero >= 10)
      return { error: `${lote.folio} · ${tipo} · vuelta ${numero}. Se alcanzó el límite de regeneración.` };
    if (prensa && prensa !== tipo)
      return { error: 'Selecciona una sola prensa para el tanque. Separa las otras prensas en otro lote.' };
    if (vuelta && vuelta !== numero)
      return { error: 'Selecciona una sola vuelta para el tanque. Procesa cada vuelta en un lote separado.' };
    prensa = tipo;
    vuelta = numero;
  }
  if (!prensa || !vuelta) return { error: 'Faltan consumos de origen para determinar la prensa y la vuelta.' };
  return { prensa, vuelta, siguiente: vuelta + 1 };
}

export function validarCarga(lotes: Origen[]) {
  const ciclo = cicloGrafito(lotes);
  if (ciclo.error !== undefined) throw new BadRequestException(ciclo.error);
  return ciclo;
}

export function cicloDeConsumos(movimientos: Array<{
  tipo: string; cantidad: Prisma.Decimal; reversion: { cantidad: Prisma.Decimal } | null; lote: Origen;
}>) {
  return movimientos.filter(m => m.tipo === 'SALIDA_CONSUMO' &&
    m.cantidad.gt(m.reversion?.cantidad ?? 0)).map(m => m.lote);
}
