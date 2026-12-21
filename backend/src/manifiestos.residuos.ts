import { BadRequestException } from '@nestjs/common';
import type { Datos } from './recoleccion.pdf';

export const esCampoResiduo = (clave: string) =>
  /^(?:cretib|(?:residuo|capacidad|tipo|cantidad|unidad)_[123])$/.test(clave);

// La sección 5 se sustituye completa. Una fila retirada no debe reaparecer en el PDF.
export function declararResiduos(filas: unknown, previo: Datos) {
  if (!Array.isArray(filas) || filas.length < 1 || filas.length > 3)
    throw new BadRequestException('Declara de uno a tres residuos antes de firmar.');
  const formato = Object.fromEntries(Object.entries(previo).filter(([clave]) => !esCampoResiduo(clave)));
  let principal = '';
  for (const [posicion, fila] of filas.entries()) {
    const n = posicion + 1;
    if (!fila || typeof fila !== 'object' || Array.isArray(fila))
      throw new BadRequestException('Revisa el residuo ' + n + '.');
    const campo = (clave: string, etiqueta: string, limite = 180) => {
      const valor: unknown = fila[clave];
      if (clave === 'cretib' && valor == null) return '';
      if (typeof valor !== 'string' || (!valor.trim() && clave !== 'cretib') ||
          valor.trim().length > limite || /[\r\n\t\0]/.test(valor))
        throw new BadRequestException('Revisa ' + etiqueta + ' del residuo ' + n + '.');
      return valor.trim();
    };
    const nombre = campo('nombre', 'el nombre', n === 1 ? 200 : 180);
    const cretib = campo('cretib', 'las características CRETIB');
    const cantidad = campo('cantidad', 'la cantidad');
    if (!/^\d+(\.\d{1,4})?$/.test(cantidad) || !Number.isFinite(Number(cantidad)) || Number(cantidad) <= 0)
      throw new BadRequestException('La cantidad del residuo ' + n + ' debe ser positiva y tener hasta cuatro decimales.');
    if (n === 1) {
      principal = nombre;
      formato.cretib = cretib;
    } else {
      const descripcion = [nombre, cretib].filter(Boolean).join(' · ');
      if (descripcion.length > 180)
        throw new BadRequestException('El nombre y CRETIB del residuo ' + n + ' superan los 180 caracteres.');
      formato['residuo_' + n] = descripcion;
    }
    formato['capacidad_' + n] = campo('capacidad', 'la capacidad');
    formato['tipo_' + n] = campo('tipo', 'el tipo de envase');
    formato['cantidad_' + n] = cantidad;
    formato['unidad_' + n] = campo('unidad', 'la unidad');
  }
  // Un nuevo orden o composición invalida la asignación anterior del pesaje.
  if (['residuo_2','residuo_3'].some(k=>formato[k]!==previo[k]))
    for (const i of [1,2,3]) delete formato['pesaje_kg_'+i];
  return { nombre_residuo: principal, formato_ust: formato };
}
