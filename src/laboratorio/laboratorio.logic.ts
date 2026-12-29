import { Prisma } from '@prisma/client';

// Un único criterio para la cola integrada y la posición que consultan los vendedores.
export const ordenColaLaboratorio=Prisma.sql`CASE prioridad WHEN 'AA' THEN 0 WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END,registrado_en,origen,id`;
