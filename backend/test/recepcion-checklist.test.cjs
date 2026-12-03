const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aptitudMaterial } = require('../dist/inventario/especificaciones.logic');

const sucio = (estado, checklist, muestras=[]) => ({
  origen: 'RECEPCION',
  condicion: 'SUCIO',
  fecha_caducidad: null,
  estado_calidad_recepcion: estado,
  recepcion: { estado_checklist: checklist },
  lote_produccion: null,
  muestras,
});

test('El checklist es necesario y autoriza el material recibido sin crear muestra inicial', () => {
  assert.equal(aptitudMaterial(sucio('CUARENTENA','PENDIENTE')).reprocesable, false);
  assert.equal(aptitudMaterial(sucio('CUARENTENA','COMPLETADO')).reprocesable, false);
  assert.equal(aptitudMaterial(sucio('LIBERADO','COMPLETADO')).reprocesable, true);
  assert.equal(aptitudMaterial(sucio('LIBERADO','COMPLETADO')).venta, false);
});

test('Las incidencias y bloqueos prohíben reservar material sucio', () => {
  assert.equal(aptitudMaterial(sucio('LIBERADO','CON_INCIDENCIAS')).reprocesable, false);
  assert.equal(aptitudMaterial(sucio('BLOQUEADO','COMPLETADO')).reprocesable, false);
  assert.equal(aptitudMaterial(sucio('RECHAZADO','COMPLETADO')).reprocesable, false);
});

test('Una muestra histórica pendiente no fuerza un bloqueo adicional a checklist liberado', () => {
  const muestra=[{categoria_Muestra:'MUESTRA_INICIAL',estado_Muestra:'PENDIENTE'}];
  assert.equal(aptitudMaterial(sucio('LIBERADO','COMPLETADO',muestra)).reprocesable, true);
});

test('Una recepción nunca es automáticamente producto de venta', () => {
  const l=sucio('LIBERADO','COMPLETADO');
  const res=aptitudMaterial(l);
  assert.equal(l.origen,'RECEPCION');
  assert.equal(res.liberado,false);
  assert.equal(res.venta,false);
  assert.equal(res.reprocesable,true);
});
