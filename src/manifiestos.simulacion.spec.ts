import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { baseUST } from './plantilla-ust';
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
    expect(etapas.slice(-3)).toEqual(['CONTADURIA', 'RESGUARDO', 'RESGUARDO']);
    expect(pasos.at(-1)).toBe(eventos.archivo);
    if (caso.id === 'gkn') {
      expect(caso.orden).toBeNull();
      expect(etapas.slice(0, 2)).toEqual(['RECOLECCION', 'PESAJE']);
      expect(etapas).not.toContain('EN_TRANSITO');
    } else {
      expect(caso.orden).toMatch(/^OV-DEMO-/);
      expect(etapas.slice(0, 3)).toEqual(['PEDIDO', 'RECOLECCION', 'EN_TRANSITO']);
    }
  });

  it('concilia en tránsito y conserva las firmas. La rectificación sí vuelve a pedirlas', () => {
    const sinOV = casos.find(c => c.id === 'sin-ov')!;
    expect(sinOV.pasos.slice(0, 4)).toEqual(['solicitud', 'asignar', 'traslado', 'conciliar']);
    expect(eventos.conciliar.estado).toBe(eventos.traslado.estado);
    expect(eventos.conciliar.cambios).toEqual({ vinculada: true });
    const correccion = casos.find(c => c.id === 'correccion')!;
    expect(correccion.pasos.slice(5, 8)).toEqual(['observacion', 'rectificacion', 'revalidar']);
    expect(eventos.rectificacion.cambios.firmasTraslado).toBe(false);
    expect(eventos.revalidar.cambios.firmasTraslado).toBe(true);
    expect(eventos.revalidar.estado).toBe('VERIFICAR_DATOS');
    expect(correccion.pasos.filter(p => p === 'pesado')).toHaveLength(1);
  });
});
