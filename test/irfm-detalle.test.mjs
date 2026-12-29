import {test} from 'node:test';
import assert from 'node:assert/strict';
import {crearControlDetalle} from '../src/utils/irfmDetalle.ts';
test('selección rápida: la respuesta anterior no reemplaza la muestra activa',()=>{
 const guard=crearControlDetalle();
 guard.abrir(11);const a=guard.iniciar(11);
 guard.abrir(22);const b=guard.iniciar(22);
 assert.equal(guard.vigente(11,a),false);
 assert.equal(guard.vigente(22,b),true);
 assert.equal(guard.iniciar(11),null);
});
test('refresco en curso y cierre: sólo la última solicitud vigente se aplica',()=>{
 const guard=crearControlDetalle();
 guard.abrir(11);const abrir=guard.iniciar(11);const refrescar=guard.iniciar(11);
 assert.equal(guard.vigente(11,abrir),false);
 assert.equal(guard.vigente(11,refrescar),true);
 guard.cerrar();assert.equal(guard.vigente(11,refrescar),false);
 guard.abrir(11);const reabrir=guard.iniciar(11);
 assert.equal(guard.vigente(11,refrescar),false);
 assert.equal(guard.vigente(11,reabrir),true);
});
