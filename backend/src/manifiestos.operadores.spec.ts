import { BadRequestException, ConflictException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth/auth.guard';
import { ManifiestosController } from './manifiestos.controller';
import { ManifiestosService } from './manifiestos.service';

describe('Alta de operadores desde manifiestos', () => {
  const operador = { id_Persona: 12, nombre: 'Ana Pérez', tipo_persona: 'OPERADOR', estatus: 'ACTIVO' };
  function preparar(coincidencias: typeof operador[] = []) {
    const personas = {
      findMany: jest.fn().mockResolvedValue(coincidencias),
      create: jest.fn().mockResolvedValue(operador),
    };
    const prisma = {
      $transaction: jest.fn(fn => fn({ personas, $executeRaw: jest.fn() })),
    };
    const service = new ManifiestosService(prisma as never, {} as never, {} as never);
    return { personas, service };
  }

  it('limita la ruta a SHyMA incluso para otras áreas de manifiestos', () => {
    const ctx = {
      getHandler: () => ManifiestosController.prototype.registrarOperador,
      getClass: () => ManifiestosController,
      switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }),
    } as unknown as ExecutionContext;
    const validar = (area: string) => new AuthGuard(
      { verificar: () => ({ area }) } as never, new Reflector(),
    ).canActivate(ctx);
    expect(validar('seguridad')).toBe(true);
    for (const area of ['logistica', 'almacen', 'contaduria', 'cliente', 'produccion'])
      expect(() => validar(area)).toThrow(ForbiddenException);
  });

  it('normaliza el nombre y fija el tipo y el estado', async () => {
    const { service, personas } = preparar();
    await expect(service.registrarOperador('  Ana   Pérez ')).resolves.toMatchObject({ creado: true });
    expect(personas.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { nombre: 'Ana Pérez', tipo_persona: 'OPERADOR', estatus: 'ACTIVO' },
    }));
  });

  it('rechaza nombres inválidos', async () => {
    const { service } = preparar();
    for (const valor of [null, {}, '   ', 'a'.repeat(151)])
      await expect(service.registrarOperador(valor)).rejects.toThrow(BadRequestException);
  });

  it('devuelve un operador activo existente sin duplicarlo', async () => {
    const { service, personas } = preparar([operador]);
    await expect(service.registrarOperador('ANA PÉREZ')).resolves.toMatchObject({ creado: false, data: operador });
    expect(personas.create).not.toHaveBeenCalled();
  });

  it('evita reactivar o asignar automáticamente homónimos', async () => {
    for (const lista of [[{ ...operador, estatus: 'INACTIVO' }], [operador, { ...operador, id_Persona: 13 }]]) {
      const { service, personas } = preparar(lista);
      await expect(service.registrarOperador(operador.nombre)).rejects.toThrow(ConflictException);
      expect(personas.create).not.toHaveBeenCalled();
    }
  });
});
