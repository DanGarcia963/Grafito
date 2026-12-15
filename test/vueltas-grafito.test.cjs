const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Prisma } = require('@prisma/client');
const { validarCarga } = require('../dist/inventario/vueltas-grafito');
const { ProductionService } = require('../dist/production/production.service');

function origen(prensa, vuelta) {
  return {
    folio: 'MP-1',
    especificaciones: { atributos: { tipo_prensa: prensa, numero_vuelta: vuelta } },
  };
}

test('un tanque acepta varios lotes de la misma prensa y vuelta', () => {
  const novena = origen('Polymaster', 9);
  assert.equal(validarCarga([novena, origen('POLYMASTER', '9VA')]).siguiente, 10);
  assert.throws(() => validarCarga([novena, origen('Polymaster', 8)]), /sola vuelta/);
  assert.throws(() => validarCarga([novena, origen('Fagor', 9)]), /sola prensa/);
  assert.throws(() => validarCarga([origen('Fagor', null)]), /Revisa/);
  assert.throws(() => validarCarga([]), /Faltan consumos/);
});

for (const prensa of ['Fagor', 'Polymaster', 'Forgemaster']) {
  test(prensa + ' bloquea la décima y las vueltas posteriores', () => {
    for (const numero of [10, '10MA', 11]) {
      assert.throws(() => validarCarga([origen(prensa, numero)]), /límite/);
    }
  });
}

for (const fe of [false, true]) {
  test('descargar conserva la prensa y ' + (fe ? 'mantiene la vuelta en F.E.' : 'avanza una sola vuelta'), async () => {
    const cantidad = new Prisma.Decimal(900);
    const configuracion_operativa = {
      campos: [{ clave: 'tipo_prensa', opciones: ['Fagor', 'Polymaster'], requerido: true }],
    };
    const lote = {
      estado: 'EN_PROCESO', tanque_id: 2, estado_Calida: fe ? 'RECHAZADO' : 'LIBERADO',
      ordenes_produccion: {
        linea_Produccion: 'GRAFITO', unidad: 'Kilogramos', ventas_asignadas: [],
        productos_materiales: { nombre_Producto: 'ORSA VFG - R', configuracion_operativa },
      },
      movimientos: [
        { tipo: 'SALIDA_CONSUMO', cantidad, lote: origen('Polymaster', 9) },
        { tipo: 'SALIDA_CONSUMO', cantidad, lote: origen('Fagor', 7), reversion: { cantidad } },
      ],
    };
    const tx = {
      $queryRaw: async () => [], $executeRaw: async () => 1,
      lotes_produccion: { findUnique: async () => lote, update: async () => ({}) },
      inventario_ubicaciones: { count: async () => 1 },
      muestras: { findFirst: async () => ({ categoria_Muestra: 'MUESTRA_AJUSTADO', estado_Muestra: 'RECHAZADO' }) },
      proceso_tramos: { count: async () => 0 },
      certificado_calidad: { findFirst: async () => ({}) },
      inventario_contenedores: {
        findMany: async () => [{ id: 1, estado: 'AGOTADO', saldo_kg: new Prisma.Decimal(0) }],
        create: async () => ({ id: 2 }),
      },
      contenedor_movimientos: { findFirst: async () => ({ tipo: 'CONSUMO' }), create: async () => ({}) },
      lotes_inventario: {
        findFirst: async () => null,
        findUnique: async () => ({ especificaciones: { contenedores: [
          { codigo: 'C1', estado_limpieza: 'LIMPIO', revision_relleno: { resultado: 'APROBADO' } },
        ] } }),
        create: async ({ data }) => ({ id: 4, ...data }),
      },
      movimientos_inventario: { create: async () => ({ id: 1 }) },
      equipos_tanques: { update: async () => ({}) },
    };
    const servicio = new ProductionService({ $transaction: fn => fn(tx) },
      { transicion: async () => null, evento: async () => {} }, { notificar() {} });
    const resultado = await servicio.descargar(1, {
      cantidad: 900, ubicacion_id: 1, destino_calidad: fe ? 'FE' : 'CONSERVAR',
      especificaciones: {
        version: 1, atributos: { tipo_prensa: 'Fagor', numero_vuelta: 3 },
        contenedores: [{ codigo: 'C1', peso_kg: 900 }],
      },
    }, { usuario: 'prueba' });
    assert.deepEqual(resultado.data.especificaciones.atributos,
      { tipo_prensa: 'Polymaster', numero_vuelta: fe ? 9 : 10 });
  });
}
