// npm run build && node --test test/manifiestos.emision.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { PrismaPGlite } = require('pglite-prisma-adapter');
const { PrismaClient } = require('@prisma/client');
const { siguienteFolio, siglasGeneradora, DATOS_FIJOS_UST } = require('../dist/manifiestos.emision');
const { ficha } = require('../dist/operador.controller');
const { pdfRecoleccion } = require('../dist/recoleccion.pdf');

test('las siglas usan las primeras tres letras de la generadora', () => {
  assert.equal(siglasGeneradora('  G.K.N. Driveline'), 'GKN');
  assert.equal(siglasGeneradora('123 Bár S.A.'), 'BAR');
  for (const valor of [null, '', '12 A-B']) {
    assert.throws(() => siglasGeneradora(valor), { status: 400 });
  }
});

test('las series ignoran los folios antiguos, respetan los ya emitidos y se detienen en 999', async () => {
  const pg = new PGlite();
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(pg) });
  try {
    await pg.exec(`CREATE TABLE manifiestos ("no_Manifiesto" text UNIQUE);
      INSERT INTO manifiestos VALUES (NULL), ('140826KM'), ('1045KIM'), (' 008abc '), ('999XYZ');`);
    const emitir = nombre => prisma.$transaction(async tx => {
      const folio = await siguienteFolio(tx, nombre);
      await tx.$executeRaw`INSERT INTO manifiestos VALUES (${folio})`;
      return folio;
    });
    assert.equal(await emitir('GKN Driveline'), '001GKN');
    assert.equal(await emitir('Kimex PET'), '001KIM');
    assert.equal(await emitir('GKN Driveline'), '002GKN');
    assert.equal(await emitir('Bar'), '001BAR');
    assert.equal(await emitir('ABC'), '009ABC');
    await assert.rejects(() => emitir('XYZ'), { status: 409 });
  } finally {
    await prisma.$disconnect();
    await pg.close();
  }
});

test('el PDF muestra el número y los cuatro datos fijos, sin anticipar la recepción', () => {
  const viaje = { id: 1, operador_id: 2, ...DATOS_FIJOS_UST, razon_social_generadora: 'KIMEX PET', no_Manifiesto: '001KIM' };
  const { datos, version } = ficha(viaje);
  const pdf = pdfRecoleccion(datos, version).toString('latin1');
  for (const valor of ['001KIM', DATOS_FIJOS_UST.destino_razon_social, DATOS_FIJOS_UST.destino_autorizacion,
    ...Object.values(DATOS_FIJOS_UST.formato_ust)]) {
    assert.ok(pdf.includes('(' + valor + ') Tj'), valor);
  }
  assert.equal(datos['Fecha de recepción'], '');
  assert.equal(ficha({ ...viaje, peso_llegada: 3400, fecha_recepcion_almacen: new Date() }).version, version);
});
