const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PortalClienteService } = require('../dist/portal-cliente/portal-cliente.service');

test('las entradas históricas se acreditan al cliente por fecha de llegada y excluyen reversiones', async () => {
  const llegada = new Date('2026-01-05T17:00:00Z');
  const captura = new Date('2026-11-25T17:00:00Z');
  const consultas = [];
  const prisma = {
    personas: { findUnique: async () => ({ id_Persona: 12, tipo_persona: 'CLIENTE', nombre: 'GKN' }) },
    movimientos_inventario: { findMany: async ({ where }) => {
      consultas.push(where);
      if (where.tipo === 'REVERSION') return [{ reversa_de_id: 3 }];
      return ['Fagor', null, 'Forgemaster'].map((prensa, i) => ({
        id_Movi_Invent: i + 1, cantidad: 900, fecha: captura,
        lote: { recepcion: { fecha_llegada: llegada }, especificaciones: { atributos: { tipo_prensa: prensa } } },
      }));
    } },
  };
  const servicio = new PortalClienteService(prisma);
  const resumen = await servicio.movimientosSemanales({ area: 'cliente', personaId: 12 }, { anio: '2026' }, 'ENTRADA_RECEPCION');
  const [entrada, reversa] = consultas;
  assert.equal(entrada.tipo, 'ENTRADA_RECEPCION');
  assert.equal(entrada.lote.origen, 'RECEPCION');
  assert.equal(entrada.lote.propietario_id, 12);
  assert.equal(entrada.lote.recepcion.remitente_id, 12);
  assert.equal(entrada.lote.recepcion.estado_checklist, 'COMPLETADO');
  assert.ok(entrada.lote.recepcion.OR.every(periodo => periodo.fecha_llegada));
  assert.deepEqual(reversa.reversa_de_id.in, [1, 2, 3]);
  assert.equal(resumen.semanas[1].Fagor, 900);
  assert.equal(resumen.semanas[1].sinIdentificar, 900);
  assert.equal(resumen.semanas[1].total, 1800);
  assert.equal(resumen.acumuladoAnual.total, 1800);
  assert.equal(resumen.movimientosAnuales, 2);
  assert.equal(resumen.fuente, 'ENTRADA_RECEPCION');
});
