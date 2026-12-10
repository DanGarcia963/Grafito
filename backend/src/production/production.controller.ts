import { UseGuards } from '@nestjs/common';
import { AuthGuard, Areas } from '../auth/auth.guard';
import {
  Controller,
  Post,
  Body,
  Get,
  Put,
  Query,
  Req,
  Param,
  ParseIntPipe,
} from '@nestjs/common';

import { ProductionService } from './production.service';

@UseGuards(AuthGuard)
@Areas('produccion', 'calidad')
@Controller('api/produccion')
export class ProductionController {
  constructor(private readonly productionService: ProductionService) {}

  @Areas('produccion', 'calidad', 'ventas', 'operador_tanques')
  @Get('catalogos')
  async catalogos(@Req() r: any) {
    const catalogos = await this.productionService.catalogos();
    // El operador solo necesita ubicaciones de descarga y configuración de PT.
    // No exponer el catálogo completo de personas, clientes ni remitentes.
    if (r.usuario.area === 'operador_tanques')
      return { success: true, ubicaciones: catalogos.ubicaciones, productos: catalogos.productos };
    return catalogos;
  }
  @Areas('produccion') @Get('existencias') stock(@Query('ovId') ovId?: string) {
    return this.productionService.stock(ovId);
  }
  @Areas('produccion')
  @Get('ordenes-venta-disponibles')
  ordenesVentaDisponibles() {
    return this.productionService.ordenesVentaDisponibles();
  }
  @Areas('produccion')
  @Get('asignaciones-producto-ov')
  asignacionesProductoOV() {
    return this.productionService.asignacionesProductoOV();
  }
  @Areas('produccion')
  @Post('ordenes/:id/asignar-producto-ov')
  asignarProductoTerminadoOV(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.asignarProductoTerminadoOV(id, b, r.usuario);
  }
  @Areas('produccion', 'calidad')
  @Get('ordenes/:id/auditoria-cadena')
  auditoriaCadena(@Param('id', ParseIntPipe) id: number) {
    return this.productionService.auditoriaCadena(id);
  }
  @Areas('produccion') @Post('ordenes') crearOrden(
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.crearOrden(b, r.usuario);
  }
  @Areas('produccion', 'operador_tanques')
  @Get('lotes-pendientes') lotesPendientes(@Req() r: any) {
    return this.productionService.lotesPendientes(r.usuario.area === 'operador_tanques');
  }
  @Areas('produccion') @Post('lotes/pendiente') lotePendiente(
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.crearLotePendiente(b, r.usuario);
  }
  @Areas('produccion') @Post('lotes/:id/vincular-orden') vincularLoteOrden(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.vincularLoteOrden(id, b, r.usuario);
  }
  @Areas('produccion', 'operador_tanques') @Post('lotes') iniciar(@Body() b: any, @Req() r: any) {
    return this.productionService.iniciarLote(b, r.usuario);
  }
  @Areas('produccion', 'operador_tanques')
  @Post('lotes/:id/descargar')
  async descargar(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @Req() r: any,
  ) {
    await this.productionService.exigirAlcanceTanques(r.usuario, 'LP', id);
    return this.productionService.descargar(id, b, r.usuario);
  }
  @Areas('produccion') @Post('ubicaciones') ubicacion(@Body() b: any) {
    return this.productionService.ubicacion(b);
  }
  @Areas('produccion') @Post('inventario/apertura') apertura(
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.registrarApertura(b, r.usuario);
  }
  @Areas('produccion') @Post('recepciones') recibirMaterial(
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.recibirMaterial(b, r.usuario);
  }
  @Areas('produccion') @Post('ordenes/:id/vincular-venta') vincular(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.vincularVenta(id, b, r.usuario);
  }
  @Areas('produccion') @Post('inventario/:id/rezagado') rezagado(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.marcarRezagado(id, b, r.usuario);
  }
  @Areas('produccion') @Post('ordenes/:id/cerrar') cerrar(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.productionService.cerrarOrden(id, b, r.usuario);
  }
  @Areas('produccion', 'calidad', 'operador_tanques')
  @Get('test')
  async test() {
    return this.productionService.obtenerTodasLasOrdenesGrafito();
  }

  @Areas('produccion', 'calidad', 'operador_tanques')
  @Get('tanques')
  async getTanques(@Query('tipo') tipo: string, @Req() r: any) {
    // Ignorar el tipo enviado por el navegador para el operador restringido.
    return this.productionService.tanquesAreaProduccion(
      r.usuario.area === 'operador_tanques' ? 'GRAFITO' : tipo,
    );
  }

  @Areas('produccion', 'operador_tanques')
  @Put('actualizar')
  async actualizar(
    @Body() body: { idLoteProduccion: number; tanqueId: number | null },
    @Req() r: any,
  ) {
    await this.productionService.exigirAlcanceTanques(r.usuario, 'LP', body.idLoteProduccion);
    if (body.tanqueId != null)
      await this.productionService.exigirAlcanceTanques(r.usuario, 'TANQUE', body.tanqueId);
    const result = await this.productionService.actualizarTanque(body);

    return {
      success: true,
      data: result,
    };
  }

  @Areas('produccion', 'operador_tanques')
  @Put('actualizarEstatusTanque')
  async actualizarEstatusTanque(
    @Body()
    body: {
      tanqueId: number;
      estatus_proceso: string;
      categoria_Muestra?: string;
      idVentaOrigen?: number;
    },
    @Req() r: any,
  ) {
    await this.productionService.exigirAlcanceTanques(r.usuario, 'TANQUE', body.tanqueId);
    const result = await this.productionService.actualizarEstatusTanque(body);

    return {
      success: true,
      data: result,
    };
  }

  // La bitácora operativa no concede acceso a inventario ni a otras líneas.
  @Areas('produccion', 'calidad', 'operador_tanques')
  @Post('guardarBitacora')
  async guardarBitacora(
    @Body() body: { idLoteProduccion: number; registro: any },
    @Req() r: any,
  ) {
    await this.productionService.exigirAlcanceTanques(r.usuario, 'LP', body.idLoteProduccion);
    const result = await this.productionService.agregarRegistroBitacora(body);

    return {
      success: true,
      data: result,
    };
  }
}
