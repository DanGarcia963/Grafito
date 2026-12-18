import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { baseUST } from './plantilla-ust';
import { pdfSimulacion, vistasSimulacion } from './manifiestos.simulacion';
import { coordenadasUST } from './recoleccion.pdf';
import { AuthGuard } from './auth/auth.guard';
import { ManifiestosController } from './manifiestos.controller';
import { DESTINO_UST, siglasGeneradora } from './manifiestos.emision';
import { ETAPAS_MANIFIESTO, pesoEnRango } from './manifiestos.logic';

describe('Simulación de manifiestos', () => {
  // Sin servicio, Prisma, correo ni sockets. La respuesta sale del JSON empaquetado.
  const controller = new ManifiestosController(undefined as never);
  const { casos, eventos, destino, plantilla } = controller.simulacion().data;

  it('usa la hoja UST en blanco y las coordenadas del PDF de producción', () => {
    // Al sustituir baseUST, renderizar la hoja sin campos a 216 ppp (1836 × 2376)
    // y actualizar el WebP en plantilla-ust-vista.ts y la huella de la plantilla original.
    expect(createHash('sha256').update(Buffer.from(baseUST, 'base64')).digest('hex'))
      .toBe('020293c8f59d5608f255a0dfcc21862f4d31f9c0837fe0ee72dc368bf5bb746e');
    const fondo = Buffer.from(plantilla.fondo, 'base64');
    expect(fondo.toString('ascii', 8, 12)).toBe('WEBP');
    expect(plantilla.campos).toBe(coordenadasUST);
    expect(plantilla.autorizacion).toBe(DESTINO_UST.destino_autorizacion);
    expect(plantilla.direccion).toBeTruthy();
    for (const [x, y, derecha, abajo] of Object.values(plantilla.campos))
      expect(x >= 0 && x < derecha && derecha <= 612 && y >= 0 && y < abajo && abajo <= 792).toBe(true);
  });

  it('permite la lectura exclusivamente a SHyMA', () => {
    const context = {
      getHandler: () => ManifiestosController.prototype.simulacion,
      getClass: () => ManifiestosController,
      switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }),
    } as unknown as ExecutionContext;
    const autorizar = (area: string) => new AuthGuard(
      { verificar: () => ({ area }) } as never, new Reflector(),
    ).canActivate(context);
    expect(autorizar('seguridad')).toBe(true);
    for (const area of ['logistica', 'almacen', 'contaduria', 'operador', 'cliente', 'ventas', 'operador_tanques'])
      expect(() => autorizar(area)).toThrow(ForbiddenException);
  });

  it.each(casos)('$nombre usa datos ficticios y pasa por las etapas del módulo', caso => {
    const pasos = caso.pasos.map(id => eventos[id as keyof typeof eventos]);
    expect(destino).toBe(DESTINO_UST.destino_razon_social);
    expect(caso.folio).toMatch(/^\d{3}[A-Z]{3}$/);
    expect(caso.folio.slice(3)).toBe(siglasGeneradora(caso.cliente));
    expect(pesoEnRango(caso.previsto, caso.recibido)).toBe(true);
    const etapas = pasos.map(p => p.estado);
    for (const etapa of etapas) expect(ETAPAS_MANIFIESTO).toContain(etapa);
    expect(pasos.map(p => p.hora)).toEqual(pasos.map(p => p.hora).sort());
    expect(etapas.slice(-5)).toEqual(['VERIFICAR_DATOS', 'CORRECCION_DATOS', 'CONTADURIA', 'RESGUARDO', 'RESGUARDO']);
    expect(pasos.at(-1)).toBe(eventos.archivo);
    if (caso.id === 'gkn') {
      expect(caso.orden).toBeNull();
      expect(etapas.slice(0, 3)).toEqual(['PEDIDO', 'RECOLECCION', 'PESAJE']);
      expect(etapas).not.toContain('EN_TRANSITO');
    } else {
      expect(caso.orden).toMatch(/^OV-DEMO-/);
      expect(etapas.slice(0, 4)).toEqual(['PEDIDO', 'RECOLECCION', 'RECOLECCION', 'EN_TRANSITO']);
      const vistas=vistasSimulacion()[caso.id];
      for (const vista of vistas.slice(0,2)) {
        expect(vista.campos.residuo_1).toBe('');
        expect(vista.campos.cantidad_1).toBe('');
      }
      expect(vistas[2].marcas).toEqual(['generador']);
      expect(vistas[3].marcas).toEqual(['generador','operador']);
      caso.residuos?.forEach((fila,i)=>{
        expect(vistas[2].campos['residuo_'+(i+1)]).toBe(fila.nombre);
        expect(vistas[2].campos['cantidad_'+(i+1)]).toBe(fila.cantidad);
      });
    }
  });

  it('concilia en tránsito y conserva las firmas. La rectificación sí vuelve a pedirlas', () => {
    const sinOV = casos.find(c => c.id === 'sin-ov')!;
    expect(sinOV.pasos.slice(0, 5)).toEqual(['solicitud', 'asignar', 'declarar', 'traslado', 'conciliar']);
    expect(eventos.conciliar.estado).toBe(eventos.traslado.estado);
    expect(eventos.conciliar.cambios).toEqual({ vinculada: true });
    const correccion = casos.find(c => c.id === 'correccion')!;
    expect(correccion.pasos.slice(6, 9)).toEqual(['observacion', 'rectificacion', 'revalidar']);
    expect(eventos.rectificacion.estado).toBe('CORRECCION_DATOS');
    expect(eventos.rectificacion.cambios.firmasTraslado).toBe(false);
    expect(eventos.revalidar.cambios.firmasTraslado).toBe(true);
    expect(eventos.revalidar.estado).toBe('VERIFICAR_DATOS');
    expect(correccion.pasos.filter(p => p === 'pesado')).toHaveLength(1);
  });
  it('prepara cada vista con el mismo contenido de la etapa y mantiene la rectificación', () => {
    const vistas=vistasSimulacion();
    expect(vistas.gkn).toBeUndefined();
    const c=casos.find(x=>x.id==='correccion')!;
    const v=vistas.correccion;
    expect(v).toHaveLength(c.pasos.length);
    expect(v[0].campos.manifiesto||'').toBe('');
    expect(v[1].campos.manifiesto).toBe(c.folio);
    const paso=(id:string)=>v[c.pasos.indexOf(id)];
    expect(paso('traslado').marcas).toEqual(['generador','operador']);
    expect(paso('llegada').campos.fecha_recepcion).toBeTruthy();
    expect(paso('pesado').campos.residuos_recibidos).toBe(c.recibido+' kg');
    expect(paso('rectificacion').campos.placas).toBe(c.placasCorregidas);
    expect(paso('rectificacion').marcas).toEqual([]);
    expect(paso('revalidar').marcas).toEqual(['generador','operador']);
    expect(paso('revalidar').campos.residuos_recibidos).toBe(paso('pesado').campos.residuos_recibidos);
    expect(paso('revalidar').campos.residuo_3).toBe(paso('declarar').campos.residuo_3);
    expect(v.at(-1)?.marcas).toEqual(['generador','operador','destinatario','sello']);
    const p=pdfSimulacion(c,c.pasos.length-1).toString('latin1');
    expect(p.startsWith('%PDF-')).toBe(true);
    expect(p).toContain('SIMULACION - SIN VALIDEZ');
    expect(p).toContain(c.folio);
  });

  it('no emite el PDF externo de GKN ni permite índices fuera del recorrido', () => {
    expect(()=>controller.simulacionPDF('gkn',0)).toThrow();
    expect(()=>controller.simulacionPDF('correccion',1000)).toThrow();
    expect(()=>controller.simulacionPDF('inexistente',0)).toThrow();
  });
});
