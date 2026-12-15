import { BadRequestException, ConflictException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth/auth.guard';
import { ManifiestosController } from './manifiestos.controller';
import { ManifiestosService } from './manifiestos.service';

describe('Alta de clientes desde manifiestos', () => {
  const cliente = {
    id_Persona: 42, nombre: 'Cliente QA', tipo_persona: 'CLIENTE', estatus: 'ACTIVO',
    crm_perfil_comercial: { correo: 'qa@example.org' },
  };
  function preparar(registros: unknown[] = []) {
    const personas = {
      findMany: jest.fn().mockResolvedValue(registros),
      create: jest.fn().mockResolvedValue(cliente),
    };
    const prisma = {
      $transaction: jest.fn(fn => fn({ personas, $queryRaw: jest.fn() })),
    };
    const service = new ManifiestosService(prisma as never, {} as never, {} as never);
    return { personas, service };
  }

  it('solo permite altas a SHyMA', () => {
    const ctx = {
      getHandler: () => ManifiestosController.prototype.registrarCliente,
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

  it.each(['qa@example.org', ''])('crea persona y perfil en una operación con correo "%s"', async correo => {
    const { service, personas } = preparar();
    await expect(service.registrarCliente(' Cliente   QA ', correo)).resolves.toMatchObject({ creado: true });
    expect(personas.create).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        nombre: cliente.nombre, tipo_persona: 'CLIENTE', estatus: 'ACTIVO',
        crm_perfil_comercial: { create: { estado_comercial: 'CLIENTE', correo: correo || null } },
      },
    }));
  });

  it('rechaza nombres y correos inválidos', async () => {
    const { service } = preparar();
    for (const valor of [null, {}, '   ', 'a'.repeat(151)])
      await expect(service.registrarCliente(valor)).rejects.toThrow(BadRequestException);
    for (const correo of [{}, 'sin-arroba', 'a@b.com,c@d.com', 'a'.repeat(181) + '@b.org'])
      await expect(service.registrarCliente(cliente.nombre, correo)).rejects.toThrow(BadRequestException);
  });

  it.each(['CLIENTE', 'PROSPECTO'])('reutiliza %s sin cambiar su tipo', async tipo_persona => {
    const data = { ...cliente, tipo_persona };
    const { service, personas } = preparar([data]);
    await expect(service.registrarCliente('cliente qa')).resolves.toMatchObject({ creado: false, data });
    expect(personas.create).not.toHaveBeenCalled();
  });

  it('bloquea conflictos sin duplicar ni sobrescribir datos', async () => {
    for (const registros of [[cliente, cliente], [{ ...cliente, estatus: 'INACTIVO' }],
      [{ ...cliente, tipo_persona: 'OPERADOR' }], [{ ...cliente, crm_perfil_comercial: null }], [cliente]]) {
      const { service, personas } = preparar(registros);
      await expect(service.registrarCliente(cliente.nombre, 'otro@example.org')).rejects.toThrow(ConflictException);
      expect(personas.create).not.toHaveBeenCalled();
    }
  });
});
