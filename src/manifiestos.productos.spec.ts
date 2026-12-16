import { BadRequestException, ConflictException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth/auth.guard';
import { ManifiestosController } from './manifiestos.controller';
import { ManifiestosService } from './manifiestos.service';

describe('Productos como residuos de manifiestos', () => {
  const producto = { id_Produc_Mater: 18, nombre_Producto: 'Aceite QA', UM: 'Litros' };
  const usuario = { area: 'seguridad', usuario: 'QA', personaId: 1 } as never;
  function preparar(registros: typeof producto[] = []) {
    const productos = {
      findMany: jest.fn().mockResolvedValue(registros),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(registros[0]),
      create: jest.fn().mockResolvedValue(producto),
    };
    const manifiestos = {
      create: jest.fn().mockResolvedValue({ id: 1 }),
      update: jest.fn().mockResolvedValue({ id: 1 }),
      findUnique: jest.fn().mockResolvedValue({ id: 1, estado: 'PEDIDO', razon_social_generadora: 'Kimex PET', nombre_residuo: 'Texto histórico' }),
      findFirst: jest.fn().mockResolvedValue(null),
    };
    const tx = {
      productos_materiales: productos, manifiestos,
      personas: { findUnique: jest.fn().mockResolvedValue({ estatus: 'ACTIVO', tipo_persona: 'OPERADOR' }) },
      manifiesto_eventos: { create: jest.fn() }, $queryRaw: jest.fn().mockResolvedValue([{ ultimo: 0 }]),
    };
    const prisma = { $transaction: jest.fn(fn => fn(tx)) };
    const service = new ManifiestosService(prisma as never, { notificar: jest.fn() } as never, {} as never);
    return { productos, manifiestos, service };
  }

  it('reserva el alta a SHyMA', () => {
    const ctx = {
      getHandler: () => ManifiestosController.prototype.registrarProducto,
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

  it('registra solo nombre y unidad del producto', async () => {
    const { service, productos } = preparar();
    await expect(service.registrarProducto(' Aceite   QA ', 'Litros')).resolves.toMatchObject({ creado: true, data: producto });
    expect(productos.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { nombre_Producto: 'Aceite QA', UM: 'Litros' },
    }));
  });

  it('rechaza unidades y nombres inválidos', async () => {
    const { service } = preparar();
    for (const nombre of [null, {}, '  ', 'a'.repeat(151)])
      await expect(service.registrarProducto(nombre, 'Kilogramos')).rejects.toThrow(BadRequestException);
    await expect(service.registrarProducto('Aceite', 'Otro')).rejects.toThrow(BadRequestException);
  });

  it('reutiliza coincidencias y bloquea unidades distintas o nombres ambiguos', async () => {
    const { service, productos } = preparar([producto]);
    await expect(service.registrarProducto('ACEITE QA', 'Litros')).resolves.toMatchObject({ creado: false, data: producto });
    await expect(service.registrarProducto('Aceite QA', 'Piezas')).rejects.toThrow(ConflictException);
    productos.findMany.mockResolvedValue([producto, producto]);
    await expect(service.registrarProducto('Aceite QA', 'Litros')).rejects.toThrow(ConflictException);
    expect(productos.create).not.toHaveBeenCalled();
  });

  it('guarda el nombre del catálogo a partir del ID seleccionado', async () => {
    const { service, manifiestos, productos } = preparar([producto]);
    await service.crear({ es_gkn: true, producto_residuo_id: '18', nombre_residuo: 'Texto distinto' }, usuario);
    expect(productos.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id_Produc_Mater: 18 } }));
    expect(manifiestos.create.mock.calls[0][0].data.nombre_residuo).toBe(producto.nombre_Producto);
    expect(manifiestos.create.mock.calls[0][0].data.no_Manifiesto).toBe('001GKN');
  });

  it('rechaza productos inexistentes y texto libre nuevo', async () => {
    const { service, manifiestos } = preparar();
    for (const datos of [{ producto_residuo_id: 999 }, { producto_residuo_id: 'actual' }, { nombre_residuo: 'Libre' }])
      await expect(service.crear({ es_gkn: true, ...datos }, usuario)).rejects.toThrow(BadRequestException);
    expect(manifiestos.create).not.toHaveBeenCalled();
  });

  it('conserva el nombre histórico en asignación sin crear productos', async () => {
    const { service, manifiestos, productos } = preparar();
    await service.asignar(1, { no_Manifiesto: 'QA', fecha_Expedicion: '2026-12-15', operador_id: 4,
      producto_residuo_id: 'actual' }, usuario);
    expect(manifiestos.update.mock.calls[0][0].data.nombre_residuo).toBe('Texto histórico');
    expect(manifiestos.update.mock.calls[0][0].data.no_Manifiesto).toBe('001KIM');
    expect(productos.create).not.toHaveBeenCalled();
  });
});
