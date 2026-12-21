import { BadRequestException, ConflictException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth/auth.guard';
import { ManifiestosController } from './manifiestos.controller';
import { ManifiestosService } from './manifiestos.service';

describe('Destino del manifiesto completo', () => {
  const usuario = { usuario: 'QA', personaId: 7, area: 'seguridad' } as never;
  const formulario = {
    es_gkn: 'true', cliente_id: '2', operador_id: '3', producto_residuo_id: '4',
    fecha_Expedicion: '2026-12-15', peso_llegada: '1000',
    razon_social_generadora: 'GKN Driveline', linea_Produccion: 'Grafito',
  };

  function preparar(estado?: string) {
    const guardar = jest.fn(({ data }) => ({ id: 10, ...data }));
    const evento = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ ultimo: 0 }]),
      personas: {
        findFirst: jest.fn().mockResolvedValue({ id_Persona: 2 }),
        findUnique: jest.fn().mockResolvedValue({ estatus: 'ACTIVO', tipo_persona: 'OPERADOR' }),
      },
      productos_materiales: { findUnique: jest.fn().mockResolvedValue({ nombre_Producto: 'Aceite' }) },
      crm_ordenes_venta: { findFirst: jest.fn().mockResolvedValue({ id: 5, persona_id: 2, cantidad: 1000, unidad: 'Kilogramos' }) },
      manifiestos: {
        findFirst: jest.fn().mockResolvedValueOnce(estado ? { id: 10, estado } : null).mockResolvedValue(null),
        create: guardar, update: guardar,
      },
      manifiesto_eventos: { create: evento },
    };
    const prisma = { $transaction: jest.fn(fn => fn(tx)) };
    const service = new ManifiestosService(prisma as never, { notificar: jest.fn() } as never, {} as never);
    return { service, guardar, evento };
  }

  it.each(['VERIFICAR_DATOS', 'CONTADURIA', 'RESGUARDO'])('envía a %s y audita sin acreditar pasos omitidos', async destino => {
    const { service, evento } = preparar();
    const { data } = await service.crearCompleto({ ...formulario, destino }, {}, usuario);
    expect(data.estado).toBe(destino);
    expect(data).toMatchObject({
      no_Manifiesto: '001GKN', destino_razon_social: 'US Technologies, S.A. de C.V.',
      destino_autorizacion: '15-VI-24-18',
    });
    for (const campo of ['checklist', 'firmado_en', 'firmado_por_persona_id', 'resguardado_en', 'resguardado_por_persona_id'])
      expect(data).not.toHaveProperty(campo);
    expect(evento).toHaveBeenCalledTimes(1);
    expect(evento.mock.calls[0][0].data).toMatchObject({
      estado_anterior: null, estado_nuevo: destino, actor_usuario: 'QA',
      accion: 'REGISTRO_COMPLETO_POR_SHYMA', datos: { destino, no_Manifiesto: '001GKN' },
    });
  });

  it('ignora el folio y los datos fijos que envíe una captura anterior', async () => {
    const { service } = preparar();
    const { data } = await service.crearCompleto({
      ...formulario, no_Manifiesto: '666XXX', destino_razon_social: 'Otro', destino_autorizacion: 'ABC',
      ust_instrucciones: 'Otra instrucción', ust_direccion_destinatario: 'Otra dirección', ust_ruta: 'Ruta QA',
    }, {}, usuario);
    expect(data).toMatchObject({
      no_Manifiesto: '001GKN', destino_razon_social: 'US Technologies, S.A. de C.V.',
      destino_autorizacion: '15-VI-24-18',
      formato_ust: {
        instrucciones: 'Uso del equipo de seguridad personal Zapatos y guantes',
        direccion_destinatario: 'Av. Independencian No 28 col. Independencia Tultitlan Edo. Mex',
        ruta: 'Ruta QA',
      },
    });
  });

  it('conserva la validación por defecto', async () => {
    const { service } = preparar();
    expect((await service.crearCompleto(formulario, {}, usuario)).data.estado).toBe('VERIFICAR_DATOS');
  });

  it('actualiza el pedido de una OV y registra el estado anterior', async () => {
    const { service, evento, guardar } = preparar('PEDIDO');
    await service.crearCompleto({ ...formulario, orden_venta_id: 5, destino: 'CONTADURIA' }, {}, usuario);
    expect(guardar.mock.calls[0][0]).toMatchObject({ where: { id: 10 }, data: { estado: 'CONTADURIA' } });
    expect(evento.mock.calls[0][0].data.estado_anterior).toBe('PEDIDO');
  });

  it('no cambia la etapa de una OV en proceso', async () => {
    const { service, guardar } = preparar('VERIFICAR_DATOS');
    await expect(service.crearCompleto({ ...formulario, orden_venta_id: 5, destino: 'RESGUARDO' }, {}, usuario))
      .rejects.toThrow(ConflictException);
    expect(guardar).not.toHaveBeenCalled();
  });

  it('rechaza destinos ajenos y conserva los controles de peso y datos', async () => {
    const { service, guardar } = preparar();
    for (const cambios of [{ destino: 'PEDIDO' }, { destino: ['RESGUARDO'] }, { destino: null }, { destino: '' },
      { destino: 'RESGUARDO', peso_pedido: '2000' }, { destino: 'CONTADURIA', linea_Produccion: '' }])
      await expect(service.crearCompleto({ ...formulario, ...cambios }, {}, usuario)).rejects.toThrow(BadRequestException);
    expect(guardar).not.toHaveBeenCalled();
  });

  it.each(['crearCompleto', 'firmar', 'resguardar'] as const)('solo permite %s a SHyMA', accion => {
    const ctx = {
      getHandler: () => ManifiestosController.prototype[accion],
      getClass: () => ManifiestosController,
      switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }),
    } as unknown as ExecutionContext;
    const validar = (area: string) => new AuthGuard(
      { verificar: () => ({ area }) } as never, new Reflector(),
    ).canActivate(ctx);
    expect(validar('seguridad')).toBe(true);
    for (const area of ['logistica', 'almacen', 'contaduria', 'cliente', 'ventas', 'produccion'])
      expect(() => validar(area)).toThrow(ForbiddenException);
  });
});
