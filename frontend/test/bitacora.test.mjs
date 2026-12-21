// node --test test/bitacora.test.mjs (Node 24)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {libroBitacora,movimientos} from '../src/app/manifiestos/bitacora.ts';
const m={id:1,estado:'VERIFICAR_DATOS',nombre_residuo:'ORSA VFG - R',no_Manifiesto:'001GKN',peso_llegada:'950',
 fecha_recepcion_almacen:'2026-11-07T02:00:00Z',formato_ust:{cantidad_1:'1',unidad_1:'t',residuo_2:'Aceite de temple · T',cantidad_2:'50',unidad_2:'kg'}};
test('el pesaje mixto se reparte por captura real, una sola vez', async()=>{
 const libro=libroBitacora([{...m,formato_ust:{...m.formato_ust,pesaje_kg_1:'900',pesaje_kg_2:'50'}}]);
 const [a,b]=libro.worksheets;
 assert.equal(a.getCell('E4').result,900);
 assert.equal(b.getCell('E4').result,50);
 assert.equal(b.getCell('E5').result,950);
 assert.equal(a.getCell('F5').result,-100);
 assert.equal(a.getCell('C8').value.toISOString().slice(0,10),'2026-11-06');
 assert.equal(b.getCell('A8').value,'Aceite de temple');
 assert.ok((await libro.xlsx.writeBuffer()).byteLength>5000);
});
test('un pesaje sin desglose no se duplica ni se prorratea',()=>{
 const {filas,pendientes}=movimientos([m]);
 assert.equal(pendientes.length,1);
 assert.ok(filas.every(x=>x.recibida===null));
 assert.equal(libroBitacora([m]).worksheets[0].getCell('E5').result,950);
});
test('no cuenta pesos rechazados, previstos ni litros como kg',()=>{
 const {filas}=movimientos([{...m,estado:'PESAJE'},{...m,peso_llegada:null},{...m,peso_pedido:'990',formato_ust:{cantidad_1:'100',unidad_1:'L'}}]);
 assert.equal(filas.length,1);
 assert.equal(filas[0].declarada,'100 L');
});
