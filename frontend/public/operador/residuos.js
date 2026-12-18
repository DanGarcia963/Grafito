'use strict';
// Los nombres de la ficha coinciden con camposUST en el servidor y el PDF local.
window.residuosUST = (() => {
 const porId = id => document.getElementById(id);
 const lista = porId('renglones'), agregar = porId('agregar'), catalogo = porId('catalogo');
 const etiquetas = n => ({
  nombre: n === 1 ? 'Residuo' : 'Residuo ' + n + ' y CRETIB',
  capacidad: 'Capacidad ' + n + ' (con unidad)', tipo: 'Tipo de envase ' + n,
  cantidad: 'Cantidad declarada ' + n, unidad: 'Unidad ' + n,
 });
 const cretib = 'Características CRETIB del residuo 1';
 const claves = new Set([cretib,...[1,2,3].flatMap(n => Object.values(etiquetas(n)))]);
 function aplicar(datos, filas) {
  if (!filas) return datos;
  const copia = {...datos};
  for (const k of claves) copia[k] = '';
  filas.forEach((fila,i) => {
   const nombres = etiquetas(i + 1);
   for (const [k,label] of Object.entries(nombres)) copia[label] = fila[k];
   if (i === 0) copia[cretib] = fila.cretib;
   else copia[nombres.nombre] = [fila.nombre, fila.cretib].filter(Boolean).join(' · ');
  });
  return copia;
 }
 function leerDatos(datos,n) {
  const fila = {};
  for (const [k,label] of Object.entries(etiquetas(n))) fila[k] = datos[label] || '';
  if (n === 1) fila.cretib = datos[cretib] || '';
  else {
   const [nombre,...resto] = fila.nombre.split(' · ');
   fila.nombre = nombre;
   fila.cretib = resto.join(' · ');
  }
  return fila;
 }
 function numerar() {
  Array.from(lista.children).forEach((bloque,i) => {
   bloque.querySelector('legend').textContent = 'Residuo ' + (i + 1);
   const quitar = bloque.querySelector('button');
   if (quitar) quitar.setAttribute('aria-label','Quitar residuo ' + (i + 1));
  });
  porId('contador').textContent = lista.childElementCount + ' de 3';
  agregar.hidden = lista.childElementCount >= 3;
 }
 function insertar(fila = {}) {
  if (lista.childElementCount >= 3) return;
  const primero = !lista.childElementCount;
  const bloque = document.createElement('fieldset');
  bloque.append(document.createElement('legend'));
  const campos = document.createElement('div');
  campos.className = 'campos';
  bloque.append(campos);
  function campo(clave,titulo,ejemplo) {
   const label = document.createElement('label');
   label.textContent = titulo;
   if (clave === 'nombre' || clave === 'cretib') label.className = 'ancho';
   const selector = primero && clave === 'nombre';
   const input = document.createElement(selector ? 'select' : 'input');
   input.name = clave;
   input.required = clave !== 'cretib';
   if (selector) {
    input.add(new Option('Selecciona el residuo',''));
    for (const opcion of catalogo.options) input.add(new Option(opcion.value,opcion.value));
    if (fila.nombre && !Array.from(input.options).some(o => o.value === fila.nombre))
     input.add(new Option(fila.nombre,fila.nombre));
   } else {
    input.maxLength = 180;
    input.placeholder = ejemplo;
    input.autocomplete = 'off';
    if (clave === 'nombre') input.setAttribute('list','catalogo');
    if (clave === 'cantidad') input.inputMode = 'decimal';
   }
   input.value = fila[clave] || '';
   input.oninput = () => input.setCustomValidity('');
   label.append(input);
   campos.append(label);
  }
  campo('nombre','Nombre del residuo','Nombre o descripción');
  campo('cretib','Características CRETIB (si aplican)','Según el generador');
  campo('capacidad','Capacidad','Ej. 200 L');
  campo('tipo','Tipo de envase','Ej. Tambor');
  campo('cantidad','Cantidad total','Ej. 600');
  campo('unidad','Unidad','Ej. kg o L');
  if (!primero) {
   const quitar = document.createElement('button');
   quitar.type = 'button';
   quitar.className = 'quitar';
   quitar.textContent = 'Quitar residuo';
   quitar.onclick = () => {
    bloque.remove();
    numerar();
    lista.dispatchEvent(new Event('input'));
    agregar.focus();
   };
   bloque.append(quitar);
  }
  lista.append(bloque);
  numerar();
  return bloque;
 }
 agregar.onclick = () => {
  const bloque = insertar();
  if (!bloque) return;
  lista.dispatchEvent(new Event('input'));
  bloque.querySelector('[name=nombre]').focus();
 };
 function abrir(datos, productos, cambio) {
  lista.replaceChildren();
  catalogo.replaceChildren(...productos.map(p => new Option(p,p)));
  lista.oninput = cambio;
  insertar(leerDatos(datos,1));
  for (const n of [2,3]) {
   const previa = leerDatos(datos,n);
   if (Object.values(previa).some(Boolean)) insertar(previa);
  }
 }
 function leer() {
  if (lista.childElementCount < 1 || lista.childElementCount > 3) throw Error('Declara de uno a tres residuos.');
  return Array.from(lista.children,(bloque,i) => {
   const fila = {};
   for (const campo of bloque.querySelectorAll('input,select')) {
    let valor = campo.value.trim();
    if (campo.name === 'cantidad') valor = valor.replace(',', '.');
    let error = campo.required && !valor ? 'Completa este dato.' : '';
    if (campo.name === 'cantidad' && (!/^\d+(\.\d{1,4})?$/.test(valor) || Number(valor) <= 0))
     error = 'Escribe una cantidad positiva con hasta cuatro decimales.';
    if (i && campo.name === 'cretib' && [fila.nombre,valor].filter(Boolean).join(' · ').length > 180)
     error = 'El nombre y CRETIB juntos admiten hasta 180 caracteres.';
    campo.setCustomValidity(error);
    if (!campo.reportValidity()) throw Error('Revisa el residuo ' + (i + 1) + '.');
    fila[campo.name] = valor;
   }
   return fila;
  });
 }
 return {abrir, leer, aplicar, esResiduo: clave => claves.has(clave)};
})();
