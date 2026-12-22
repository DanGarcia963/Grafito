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


test('GKN histórico queda como ORSA VFG - R, conserva folios y desglosa recepciones sin duplicarlas',()=>{
 const a={...m,estado:'PEDIDO',es_gkn:true,nombre_residuo:'ACEITE GRAFITADO SUCIO',no_Manifiesto:'030-2026F',
  peso_llegada:'20680',formato_ust:{referencia_historica:{tipo:'CENTRO_ACOPIO_GENERADOR',
    folios_relacionados:['UST 26/31','UST 26/32'],recepciones:[
      {fecha_recepcion:'2026-04-24',peso_kg:10340,folio_transferencia:'UST 26/31'},
      {fecha_recepcion:'2026-04-28',peso_kg:10340,folio_transferencia:'UST 26/32'}]}}};
 const b={...a,es_gkn:false,razon_social_generadora:'US TECHNOLOGIES',no_Manifiesto:'UST 26/31',peso_llegada:'10340',
  formato_ust:{referencia_historica:{tipo:'TRANSFERENCIA_INTERNA_UST',folios_relacionados:['030-2026F']}}};
 const c={...a,es_gkn:false,razon_social_generadora:'OTRO CLIENTE',no_Manifiesto:'123ABC',peso_llegada:'120',formato_ust:{}};
 const {filas}=movimientos([a,b,c]);
 assert.deepEqual(filas.filter(x=>x.folio==='030-2026F').map(x=>[x.nombre,x.fecha,x.recibida,x.relacionados]),[
  ['ORSA VFG - R','2026-04-24',10340,'UST 26/31'],['ORSA VFG - R','2026-04-28',10340,'UST 26/32']]);
 assert.equal(filas.find(x=>x.folio==='123ABC').nombre,'ACEITE GRAFITADO SUCIO');
 const [grafito,otros,traslados]=libroBitacora([a,b,c]).worksheets;
 assert.equal(grafito.getCell('E4').result,20680);
 assert.equal(otros.getCell('E4').result,120);
 assert.equal(traslados.getCell('E4').result,10340);
 assert.equal(traslados.getCell('E5').result,20800);
 assert.equal(grafito.getCell('A8').value,'ORSA VFG - R');
 assert.equal(grafito.getCell('G8').value,'UST 26/31');
 assert.equal(traslados.getCell('G8').value,'030-2026F');
});

test('las declaraciones, diferencias, totales y grupos conservan fórmulas Excel incluso si faltan datos',async()=>{
 const ExcelJS=(await import('exceljs')).default;
 const libro=libroBitacora([{...m,formato_ust:{cantidad_1:'100',unidad_1:'L'}}]);
 const [a,b,c]=libro.worksheets;
 assert.equal(a.getCell('D8').result,'');
 assert.equal(a.getCell('H8').value,100);
 assert.equal(a.getCell('I8').value,'L');
 assert.match(a.getCell('D8').formula,/ISNUMBER\(H8\)/);
 assert.match(a.getCell('F8').formula,/COUNT\(D8:E8\)/);
 assert.match(a.getCell('E4').formula,/TablaGrafito\[Recibido \(kg\)\]/);
 assert.match(a.getCell('D4').formula,/COUNT\(/);
 assert.match(b.getCell('D8').formula,/ISNUMBER/);
 assert.match(c.getCell('F8').formula,/COUNT/);
 const buffer=await libro.xlsx.writeBuffer();
 const reabierto=new ExcelJS.Workbook();
 await reabierto.xlsx.load(buffer);
 assert.equal(reabierto.worksheets.length,3);
 assert.ok(reabierto.worksheets[0].getTable('TablaGrafito'));
 assert.match(reabierto.worksheets[0].getCell('E4').formula,/TablaGrafito/);
 assert.equal(reabierto.worksheets[0].getCell('E5').result,950);
 assert.match(reabierto.worksheets[0].getCell('F8').formula,/COUNT/);
});
