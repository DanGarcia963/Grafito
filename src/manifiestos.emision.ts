import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

// Se guarda una copia al emitir. Una nueva versión de la plantilla no debe
// modificar los datos con los que ya se firmó un traslado.
export const DESTINO_UST = {
  destino_razon_social: 'US Technologies, S.A. de C.V.',
  destino_autorizacion: '15-VI-24-18',
} as const;

export const FORMATO_FIJO_UST = {
  direccion_destinatario: 'Av. Independencian No 28 col. Independencia Tultitlan Edo. Mex',
  instrucciones: 'Uso del equipo de seguridad personal Zapatos y guantes',
} as const;

export const DATOS_FIJOS_UST = { ...DESTINO_UST, formato_ust: FORMATO_FIJO_UST } as const;

export function siglasGeneradora(razonSocial: string | null | undefined) {
  const siglas = (razonSocial ?? '').normalize('NFD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  if (siglas.length !== 3)
    throw new BadRequestException('La razón social generadora debe contener al menos tres letras para asignar el folio.');
  return siglas;
}

async function bloquearSerie(tx: Prisma.TransactionClient, siglas: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'manifiesto:' + siglas}))::text`;
}

export async function asignarFolio(
  tx: Prisma.TransactionClient, razon: string | null | undefined,
  previo: string | null | undefined, body: Record<string, unknown>,
) {
  const modo = body.folio_automatico;
  if (modo === undefined || modo === true || modo === 'true')
    return previo ?? siguienteFolio(tx, razon);
  if (modo !== false && modo !== 'false')
    throw new BadRequestException('Selecciona el modo de asignación del folio.');
  const siglas = siglasGeneradora(razon);
  const folio = typeof body.no_Manifiesto === 'string' ? body.no_Manifiesto.trim().toUpperCase() : '';
  if (!/^(?!000)[0-9]{3}[A-Z]{3}$/.test(folio) || !folio.endsWith(siglas))
    throw new BadRequestException(`Escribe un folio entre 001${siglas} y 999${siglas}.`);
  if (previo) {
    if (previo.trim().toUpperCase() === folio) return previo;
    throw new ConflictException(`Este pedido ya tiene el folio ${previo}. Se debe conservar.`);
  }
  await bloquearSerie(tx, siglas);
  const [duplicado] = await tx.$queryRaw<{ ocupado: number }[]>`
    SELECT 1 AS ocupado FROM manifiestos WHERE upper(btrim("no_Manifiesto")) = ${folio} LIMIT 1
  `;
  if (duplicado) throw new ConflictException(`El folio ${folio} ya está registrado. Elige otro o activa la numeración automática.`);
  return folio;
}

/** Se llama en la transacción que guarda el manifiesto y su evento. */
export async function siguienteFolio(tx: Prisma.TransactionClient, razonSocial: string | null | undefined) {
  const siglas = siglasGeneradora(razonSocial);
  // El folio completo es único, incluso si dos empresas coinciden en sus siglas.
  // Leer el último en otra sentencia, después de obtener el bloqueo, permite
  // ver el número que haya confirmado una solicitud simultánea.
  await bloquearSerie(tx, siglas);
  return consultarFolio(tx, siglas);
}

// La consulta de pantalla no reserva ni consume el consecutivo.
export async function consultarFolio(tx: Prisma.TransactionClient, serieSolicitada: string) {
  const siglas = siglasGeneradora(serieSolicitada);
  const [serie] = await tx.$queryRaw<{ ultimo: number }[]>`
    SELECT coalesce(max(left(btrim("no_Manifiesto"), 3)::int), 0) AS ultimo
    FROM manifiestos
    WHERE upper(btrim("no_Manifiesto")) ~ ${'^[0-9]{3}' + siglas + '$'}
  `;
  if (serie.ultimo >= 999)
    throw new ConflictException(`La serie ${siglas} ya llegó a 999. No se puede emitir otro folio con tres dígitos.`);
  return String(serie.ultimo + 1).padStart(3, '0') + siglas;
}
