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
      return ['Fagor', null, 'Forgemaster', 'Polymaster'].map((prensa, i) => ({
        id_Movi_Invent: i + 1, cantidad: 900, fecha: captura,
        lote: { recepcion: i === 3 ? null : { fecha_llegada: llegada, estado_checklist: 'PENDIENTE' }, especificaciones: { atributos: { tipo_prensa: prensa } } },
      }));
    } },
  };
  const servicio = new PortalClienteService(prisma);
  const resumen = await servicio.movimientosSemanales({ area: 'cliente', personaId: 12 }, { anio: '2026' }, 'ENTRADA_RECEPCION');
  const [entrada, reversa] = consultas;
  assert.equal(entrada.tipo, 'ENTRADA_RECEPCION');
  assert.equal(entrada.lote.propietario_id, 12);
  assert.doesNotMatch(JSON.stringify(entrada), /estado_checklist|estado_recepcion/);
  assert.ok(entrada.OR.some(r => r.lote.recepcion?.fecha_llegada));
  assert.ok(entrada.OR.some(r => r.fecha && r.lote.recepcion_id === null));
  assert.deepEqual(reversa.reversa_de_id.in, [1, 2, 3, 4]);
  assert.equal(resumen.semanas[47].Polymaster, 900);
  assert.equal(resumen.semanas[1].Fagor, 900);
  assert.equal(resumen.semanas[1].sinIdentificar, 900);
  assert.equal(resumen.semanas[1].total, 1800);
  assert.equal(resumen.acumuladoAnual.total, 2700);
  assert.equal(resumen.movimientosAnuales, 3);
  assert.equal(resumen.fuente, 'ENTRADA_RECEPCION');
});
