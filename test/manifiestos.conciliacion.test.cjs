// npm run build && node --test test/manifiestos.conciliacion.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { PGlite } = require('@electric-sql/pglite');
const { PrismaPGlite } = require('pglite-prisma-adapter');
const { PrismaClient } = require('@prisma/client');
const { Reflector } = require('@nestjs/core');
const { AuthGuard } = require('../dist/auth/auth.guard');
const { ManifiestosController } = require('../dist/manifiestos.controller');
const { ManifiestosService } = require('../dist/manifiestos.service');
const { ficha } = require('../dist/operador.controller');

test('solo SHyMA puede consultar las OV disponibles y conciliarlas', () => {
  for (const method of ['ordenesDisponibles', 'conciliarOV']) {
    const context = {
      getHandler: () => ManifiestosController.prototype[method],
      getClass: () => ManifiestosController,
      switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }),
    };
    const validar = area => new AuthGuard({ verificar: () => ({ area }) }, new Reflector()).canActivate(context);
    assert.equal(validar('seguridad'), true);
    for (const area of ['logistica', 'almacen', 'ventas', 'contaduria', 'cliente', 'operador'])
      assert.throws(() => validar(area), { status: 403 });
  }
});

test('conciliación de manifiestos en PostgreSQL en memoria', async t => {
  const url = 'postgresql://test:test@localhost/test';
  const schema = execFileSync(process.execPath, [
    'node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-empty',
    '--to-schema-datamodel', 'prisma/schema.prisma', '--script',
  ], { encoding: 'utf8', env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url } });
  const pg = new PGlite();
  const db = new PrismaClient({ adapter: new PrismaPGlite(pg) });
  t.after(async () => { await db.$disconnect(); await pg.close(); });
  await pg.exec("SET TIME ZONE 'UTC'");
  await pg.exec(schema);
  // Tablas UST de las actualizaciones SQL que no forman parte del modelo Prisma.
  await pg.exec(`
    CREATE TABLE manifiesto_recolecciones (manifiesto_id int PRIMARY KEY, confirmado timestamptz);
    CREATE TABLE manifiesto_versiones_ust (manifiesto_id int, motivo text);
  `);
  const service = new ManifiestosService(db, { notificar() {} }, {});
  const user = { usuario: 'QA', area: 'seguridad', personaId: 1 };
  await db.personas.createMany({ data: [
    { nombre: 'QA', tipo_persona: 'EMPLEADO' }, { nombre: 'Chofer', tipo_persona: 'OPERADOR' },
    { nombre: 'Kimex', tipo_persona: 'CLIENTE' }, { nombre: 'Bar', tipo_persona: 'CLIENTE' },
  ] });
  await db.productos_materiales.create({ data: { nombre_Producto: 'Aceite', UM: 'Kilogramos' } });
  const solicitud = { cliente_id: 3, razon_social_generadora: 'Kimex', producto_residuo_id: 1 };
  const completo = {
    ...solicitud, operador_id: 2, fecha_Expedicion: '2026-12-16', peso_llegada: '1000',
    linea_Produccion: 'Grafito', transportista: 'Transporte', transportista_autorizacion: 'QA',
    transportista_placas: 'QA123', transportista_registro_sct: 'QA',
  };
  const venta = (folio, extra = {}) => db.crm_ordenes_venta.create({ data: {
    folio, persona_id: 3, vendedor_id: 1, tipo_venta: 'PRODUCTO_NUEVO', producto_id: 1,
    servicio: 'QA', cantidad: 1000, unidad: 'Kilogramos', orden_cliente: 'OC-' + folio,
    subtotal: 1, impuestos: 0, importe_total: 1, creado_por: 'QA', ...extra,
  } });
  const automatica = orden => db.manifiestos.create({ data: {
    cliente_id: orden.persona_id, orden_venta_id: orden.id, creado_por: 'Ventas',
    razon_social_generadora: 'Kimex', numero_compra: orden.orden_cliente, peso_pedido: orden.cantidad,
    eventos: { create: { accion: 'CREADO_DESDE_ORDEN_VENTA', estado_nuevo: 'PEDIDO', actor_usuario: 'Ventas' } },
  } });
  const vincular = (m, orden) => service.conciliarOV(m.id, { orden_venta_id: orden.id }, user);

  await t.test('el cliente es obligatorio sin OV fuera de GKN y el transporte sigue siendo obligatorio', async () => {
    await assert.rejects(service.crear({ ...solicitud, cliente_id: null }, user), /cliente/);
    await assert.rejects(service.crear({ ...solicitud, cliente_id: 2 }, user), { status: 404 });
    await assert.rejects(service.crearCompleto({ ...completo, cliente_id: null }, {}, user), /cliente/);
    await assert.rejects(service.crearCompleto({ ...completo, transportista: '' }, {}, user), /Transportista/);
    const gkn = await service.crear({ es_gkn: true, producto_residuo_id: 1 }, user);
    assert.equal(gkn.data.estado, 'PEDIDO');
    assert.equal(gkn.data.no_Manifiesto, null);
    assert.equal((await service.proximoFolio('GKN')).folio, '001GKN');
    const asignado = await service.asignar(gkn.data.id, { operador_id: 2, fecha_Expedicion: '2026-12-16' }, user);
    assert.equal(asignado.data.no_Manifiesto, '001GKN');
    assert.equal(asignado.data.estado, 'RECOLECCION');
  });

  await t.test('solo se integra la tarjeta automática vacía y se conserva el pedido real', async () => {
    const { data: m } = await service.crear(solicitud, user);
    assert.equal(m.estado, 'PEDIDO');
    assert.equal(m.es_gkn, false);
    assert.equal(m.orden_venta_id, null);
    const orden = await venta('OV-1');
    const tarjeta = await automatica(orden);
    const manual = await venta('OV-2');
    await automatica(manual);
    await service.crear({ ...solicitud, orden_venta_id: manual.id }, user);
    const conDatos = await venta('OV-CON-DATOS');
    const pedido = await automatica(conDatos);
    await db.manifiestos.update({ where: { id: pedido.id }, data: { transportista: 'Transportista asignado' } });
    const excluidas = [manual, conDatos, await venta('OV-3', { estado: 'BORRADOR' }),
      await venta('OV-4', { estado: 'CANCELADA' }), await venta('OV-5', { persona_id: 4 })];
    const opciones = (await service.ordenesDisponibles(m.id)).data;
    assert.deepEqual(opciones.map(o => o.id), [orden.id]);
    assert.equal(opciones[0].pedido_automatico, true);
    for (const valor of [null, 0, true, [orden.id]])
      await assert.rejects(service.conciliarOV(m.id, { orden_venta_id: valor }, user), { status: 400 });
    for (const otra of excluidas) await assert.rejects(vincular(m, otra), { status: 409 });
    await assert.rejects(service.conciliarOV(m.id, { orden_venta_id: orden.id, actualizado: 'anterior' }, user), { status: 409 });
    const { data } = await vincular(m, orden);
    assert.equal(data.id, m.id);
    assert.equal(data.estado, 'PEDIDO');
    assert.equal(data.orden_venta_id, orden.id);
    const lista = (await service.listar(user)).data;
    assert.equal(lista.some(x => x.id === tarjeta.id), false);
    const [enlazado] = lista.filter(x => x.orden_venta_id === orden.id);
    assert.equal(enlazado.eventos.find(e => e.accion === 'OV_CONCILIADA').datos.pedido_integrado_id, tarjeta.id);
    await assert.rejects(service.asignar(tarjeta.id, completo, user), { status: 404 });
    await assert.rejects(service.crear({ ...solicitud, orden_venta_id: orden.id }, user), { status: 409 });
    await assert.rejects(vincular(m, orden), { status: 409 });
    const otra = (await service.crear(solicitud, user)).data;
    await assert.rejects(vincular(otra, orden), { status: 409 });
  });

  await t.test('permite corregir un manifiesto completo antes de recibir la OV', async () => {
    const { data: m } = await service.crearCompleto(completo, {}, user);
    assert.equal(m.estado, 'VERIFICAR_DATOS');
    assert.equal(m.orden_venta_id, null);
    await service.verificar(m.id, { checklist: {} }, user);
    await assert.rejects(service.corregir(m.id, {}, user), /SHyMA/);
    const corregido = await service.corregir(m.id, { es_gkn: false, destino:'VERIFICAR_DATOS' }, user);
    assert.equal(corregido.data.estado, 'VERIFICAR_DATOS');
    assert.equal(corregido.data.no_Manifiesto, m.no_Manifiesto);
    assert.equal(corregido.data.es_gkn, false);
    const checklist = Object.fromEntries(Object.keys(require('../dist/manifiestos.logic').ETIQUETAS_CHECKLIST).map(k=>[k,true]));
    const validado = await service.verificar(m.id, { checklist }, user);
    assert.deepEqual(validado.faltantes, []);
    assert.equal(validado.data.estado, 'CORRECCION_DATOS');
    await assert.rejects(service.firmar(m.id, user));
    assert.equal((await service.corregir(m.id, {}, user)).data.estado, 'CONTADURIA');
  });

  await t.test('en Resguardo se comprueban peso, compra y procedencia sin reescribir el documento', async () => {
    const { data: m } = await service.crearCompleto({ ...completo, destino: 'RESGUARDO' }, {}, user);
    const file = { buffer: Buffer.from('%PDF-1.4 test'), mimetype: 'application/pdf', originalname: 'QA.pdf', size: 13 };
    await service.resguardar(m.id, file, user);
    const leer = () => db.manifiestos.findUniqueOrThrow({ where: { id: m.id }, include: { operador: true } });
    const antes = await leer();
    await assert.rejects(vincular(m, await venta('OV-6', { cantidad: 1501 })), /500 kg/);
    await assert.rejects(vincular(m, await venta('OV-7', { orden_cliente: null })), /número de compra/);
    await assert.rejects(vincular(m, await venta('OV-8', { tipo_venta: 'SERVICIO_REGENERACION' })), /recepción/);
    assert.deepEqual(await leer(), antes);
    const orden = await venta('OV-9', { cantidad: 1500 });
    await vincular(m, orden);
    const despues = await leer();
    assert.equal(ficha(antes).version, ficha(despues).version);
    assert.deepEqual(despues, { ...antes, actualizado_en: despues.actualizado_en, orden_venta_id: orden.id });
  });

  await t.test('folio manual en registro completo y asignación, con la misma serie automática', async () => {
    const registrar = folio => service.crearCompleto({
      ...completo, folio_automatico: 'false', no_Manifiesto: folio,
    }, {}, user);
    for (const folio of [undefined, '', '000KIM', '9KIM', '010GKN', '1000KIM'])
      await assert.rejects(registrar(folio), { status: 400 });
    const primero = await registrar(' 025kim ');
    assert.equal(primero.data.no_Manifiesto, '025KIM');
    const { data: pedido } = await service.crear(solicitud, user);
    assert.equal(pedido.no_Manifiesto, null);
    assert.equal((await service.proximoFolio('KIM')).folio, '026KIM');
    const asignar = folio => service.asignar(pedido.id, {
      ...completo, folio_automatico: false, no_Manifiesto: folio,
    }, user);
    await assert.rejects(asignar('025KIM'), { status: 409 });
    assert.equal((await asignar('020KIM')).data.no_Manifiesto, '020KIM');
    await assert.rejects(registrar('020kim'), { status: 409 });
    const automatico = await service.crearCompleto({
      ...completo, folio_automatico: 'true', no_Manifiesto: '050KIM',
    }, {}, user);
    assert.equal(automatico.data.no_Manifiesto, '026KIM');
    const otro = (await service.crear(solicitud, user)).data;
    await db.manifiestos.update({where:{id:otro.id},data:{no_Manifiesto:'030KIM'}});
    await assert.rejects(service.asignar(otro.id, {
      ...completo, folio_automatico:'false', no_Manifiesto:'031KIM',
    },user),{status:409});
    assert.equal((await service.asignar(otro.id,completo,user)).data.no_Manifiesto,'030KIM');
  });
});
