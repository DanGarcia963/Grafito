const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Prisma } = require('@prisma/client');
const { rastrearRecepcionOV } = require('../dist/manifiestos.trazabilidad');
const { pesoEsperado, checklistPendiente } = require('../dist/manifiestos.logic');

const order = { id: 34, persona_id: 12, producto_id: 6, tipo_venta: 'SERVICIO_REGENERACION' };
const mp = { id: 376, folio: 'MP-QA-REC-261209-001-G1', recepcion_id: 140,
  recepcion: { id: 140, no_lote: 'QA-REC-261209-001' } };
const pt = { id: 377, lote_produccion_id: 85,
  lote_produccion: { orden_Produccion_id: 79, estado: 'FINALIZADO', estado_Calida: 'LIBERADO' } };

function db({ directo=false, reservasValidas=true, mpValida=true, envases=true }={}) {
  const transacciones = [47,48,49,50];
  return {
    lotes_inventario: {
      findMany: async args => {
        if ('orden_venta_id' in args.where) return directo && mpValida ? [mp] : [];
        if (args.where.origen === 'PRODUCCION') return [pt];
        return mpValida ? [mp] : [];
      },
    },
    crm_ov_contenedores: {
      findMany: async () => envases ? transacciones.map(contenedor_id => ({
        contenedor_id, orden_produccion_id: 79,
        contenedor: { lote_inventario_id: 377 },
      })) : [],
    },
    crm_ordenes_venta_produccion: {
      findMany: async () => [{ orden_produccion_id: 79 }],
    },
    movimientos_inventario: {
      findMany: async args => args.where.tipo === 'SALIDA_CONSUMO'
        ? [{ lote_inventario_id: 376, lote_produccion_id: 85, reserva_id: 34 }]
        : [{ lote_inventario_id: 376, cantidad: new Prisma.Decimal(4000) }],
    },
    inventario_reservas: {
      findMany: async () => [{ id: 34, lote_inventario_id: 376,
        orden_produccion_id: reservasValidas ? 79 : 888 }],
    },
  };
}

test('OV 34 encuentra recepción 140 vía 4 contenedores PT, LP85, consumo y reserva34 aunque MP376 no tenga orden_venta_id',async()=>{
  const traza=await rastrearRecepcionOV(db(),order);
  assert.equal(traza.valida,true);
  assert.equal(traza.directa,false);
  assert.equal(traza.por_consumo,true);
  assert.deepEqual(traza.recepciones.map(x=>x.id),[140]);
  assert.equal(traza.recepciones[0].kg_entrada,'4000');
  assert.equal(traza.pruebas[0].materia_prima_id,376);
  assert.equal(traza.pruebas[0].lote_produccion_id,85);
  assert.equal(traza.pruebas[0].orden_produccion_id,79);
  assert.equal(traza.pruebas[0].producto_terminado_id,377);
  assert.deepEqual(traza.pruebas[0].contenedores_pt_ids,[47,48,49,50]);
});
test('vínculo directo válido también acredita una recepción antes de producir PT',async()=>{
  const traza=await rastrearRecepcionOV(db({directo:true,envases:false}),order);
  assert.equal(traza.valida,true);
  assert.equal(traza.directa,true);
  assert.equal(traza.por_consumo,false);
});
test('mismo cliente u OP no autorizan trazabilidad sin PT reservado, reserva correcta y checklist',async()=>{
  for(const config of [{envases:false},{reservasValidas:false},{mpValida:false}]){
    const traza=await rastrearRecepcionOV(db(config),order);
    assert.equal(traza.valida,false);
  }
});
test('pesaje de MP de regeneración no se compara automáticamente con la cantidad de PT en OV',()=>{
  assert.equal(pesoEsperado(new Prisma.Decimal(3400),
    {cantidad:new Prisma.Decimal(3400),unidad:'Kilogramos',tipo_venta:'SERVICIO_REGENERACION'}),null);
  assert.equal(pesoEsperado(null,
    {cantidad:new Prisma.Decimal(3400),unidad:'Kilogramos',tipo_venta:'SERVICIO_REGENERACION'}),null);
  assert.equal(pesoEsperado(new Prisma.Decimal(4000),
    {cantidad:new Prisma.Decimal(3400),unidad:'Kilogramos',tipo_venta:'SERVICIO_REGENERACION'}).toString(),'4000');
  assert.equal(pesoEsperado(null,
    {cantidad:new Prisma.Decimal(3400),unidad:'Kilogramos',tipo_venta:'VENTA_PRODUCTO_NUEVO'}).toString(),'3400');
});
test('OV de venta nueva no exige recepción de MP en el checklist',()=>{
  const faltantes=checklistPendiente({},{
    tieneOrdenVenta:true,requiereRecepcion:false,tienePesoEsperado:false,esGkn:true,
  });
  assert.equal(faltantes.some(x=>x.includes('Recepción de materia prima')),false);
  assert.equal(faltantes.some(x=>x.includes('Número de compra')),true);
});

test('no certifica automáticamente un manifiesto con dos recepciones posibles de la misma OV',async()=>{
  const tx=db({directo:true,envases:false});
  tx.lotes_inventario.findMany=async args =>
    ('orden_venta_id' in args.where)
      ? [mp,{id:378,folio:'MP-OTRA-RECEPCION',recepcion_id:141,
          recepcion:{id:141,no_lote:'RECEPCION-141'}}]
      : [];
  const traza=await rastrearRecepcionOV(tx,order);
  assert.equal(traza.valida,false);
  assert.equal(traza.ambigua,true);
  assert.deepEqual(traza.recepciones.map(x=>x.id).sort((a,b)=>a-b),[140,141]);
});
