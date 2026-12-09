const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Prisma } = require('@prisma/client');
const { ProductionService } = require('../dist/production/production.service');
const D = (x) => new Prisma.Decimal(String(x));

const opBase = () => ({
  id_Orden_Produc: 11,
  no_Orden_Produc: 'OP-AUDIT-011',
  estado_Plan: 'FINALIZADA',
  unidad: 'Kilogramos',
  fecha_Inicio_Produccion: new Date('2026-12-08'),
  fecha_Termino_Real: new Date('2026-12-09'),
  reservas_material: [{
    id: 21, lote_inventario_id: 31, cantidad: D(900), estado: 'CONSUMIDA',
    lote: { id: 31, folio: 'MP-AUDIT-31', origen: 'RECEPCION',
      recepcion_id: 41, orden_venta_id: 51, lote_produccion_id: null },
  }],
  ventas_asignadas: [{
    orden_venta_id: 51, cantidad_producto_terminado: D(800),
    orden_venta: { id: 51, folio: 'OV-AUDIT-51', estado: 'CONFIRMADA',
      cantidad: D(800), unidad: 'Kilogramos' },
  }],
  lotes_produccion: [{
    id_Lote_Produccion: 61, no_Lote: 'LP-AUDIT-61',
    orden_Produccion_id: 11, estado: 'FINALIZADO', estado_Calida: 'LIBERADO',
    fecha_inicio: new Date('2026-12-08'),
    fecha_fin: new Date('2026-12-09'),
    cantidad_Cargada: D(900),
    movimientos: [{ tipo: 'SALIDA_CONSUMO', reserva_id: 21,
      lote_inventario_id: 31, cantidad: D(900) }],
    inventario_obtenido: [{
      id: 71, folio: 'PT-AUDIT-61', origen: 'PRODUCCION',
      lote_produccion_id: 61, condicion: 'REGENERADO',
      movimientos: [{ tipo: 'ENTRADA_PRODUCCION', lote_produccion_id: 61, cantidad: D(800) }],
    }],
  }],
});

async function auditar(op, {
  contenedores=[{ id: 81, codigo: 'C-AUD-081',
    lote_inventario_id: 71, peso_inicial_kg: D(800), saldo_kg: D(800) }],
  asignaciones=[{ orden_venta_id: 51, cantidad_kg: D(800) }],
} = {}) {
  const service = Object.create(ProductionService.prototype);
  service.prisma = {
    ordenes_produccion: { findUnique: async () => op },
    inventario_contenedores: { findMany: async () => contenedores },
    crm_ov_contenedores: { findMany: async () => asignaciones },
  };
  return (await service.auditoriaCadena(11)).data;
}

test('MP → OP → LP → PT → OV completamente conciliados no genera errores', async () => {
  const audit=await auditar(opBase());
  assert.equal(audit.errores,0);
  assert.equal(audit.avisos,0);
  assert.equal(audit.lotes_produccion[0].origen_mp[0].folio,'MP-AUDIT-31');
  assert.equal(audit.lotes_produccion[0].producto_terminado[0].kg_entrada,'800');
  assert.equal(audit.ordenes_venta[0].kg_contenedores,'800');
});

test('LP PENDIENTE carece legítimamente de tanque, carga y fechas', async () => {
  const op=opBase();
  op.estado_Plan='PLANIFICADA';
  op.fecha_Inicio_Produccion=null;
  op.fecha_Termino_Real=null;
  op.lotes_produccion=[{
    id_Lote_Produccion:61,no_Lote:'LP-PEND',
    orden_Produccion_id:11,estado:'PENDIENTE',estado_Calida:'PROCESANDO',
    fecha_inicio:null,fecha_fin:null,cantidad_Cargada:null,
    movimientos:[],inventario_obtenido:[],
  }];
  op.ventas_asignadas=[];
  const audit=await auditar(op,{contenedores:[],asignaciones:[]});
  assert.equal(audit.errores,0);
  assert.ok(audit.alertas.some(x=>x.codigo==='LP_PENDIENTE' && x.nivel==='INFO'));
});

test('Detecta MP consumida fuera de la reserva, PT sin entrada y envases que no concilian', async () => {
  const op=opBase();
  const lp=op.lotes_produccion[0];
  lp.movimientos[0].reserva_id=999;
  lp.inventario_obtenido[0].movimientos=[];
  const audit=await auditar(op);
  assert.ok(audit.alertas.some(x=>x.codigo==='LP_CONSUMO_AJENO'));
  assert.ok(audit.alertas.some(x=>x.codigo==='PT_MOVIMIENTO'));
  assert.ok(audit.alertas.some(x=>x.codigo==='PT_CONTENEDORES_KG'));
  assert.ok(audit.errores>=3);
});

test('Reserva legacy en kilogramos sin contenedores físicos genera aviso', async () => {
  const audit=await auditar(opBase(),{contenedores:[],asignaciones:[]});
  assert.ok(audit.alertas.some(x=>x.codigo==='OV_KG_VS_CONTENEDORES'));
  assert.ok(audit.alertas.some(x=>x.codigo==='PT_SIN_ENVASES'));
});
