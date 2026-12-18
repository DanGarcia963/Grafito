import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Query,
  Param,
  ParseIntPipe,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthGuard, Areas } from './auth/auth.guard';
import { ManifiestosService } from './manifiestos.service';
import { DESTINO_UST, FORMATO_FIJO_UST } from './manifiestos.emision';
import { coordenadasUST } from './recoleccion.pdf';
import { vistaUST } from './plantilla-ust-vista';
import simulacion from './manifiestos.simulacion.json';
import { pdfSimulacion, trazosSimulacion, vistasSimulacion } from './manifiestos.simulacion';

const pdf = (field: string) => FileInterceptor(field, {
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (file.mimetype !== 'application/pdf')
      return callback(new BadRequestException('Solo se permiten archivos PDF.'), false);
    callback(null, true);
  },
});
const pdfs = () => FileFieldsInterceptor(
  [
    { name: 'documento_manifiesto', maxCount: 1 },
    { name: 'documento_llegada', maxCount: 1 },
  ],
  {
    limits: { fileSize: 10 * 1024 * 1024, files: 2 },
    fileFilter: (_request, file, callback) => {
      if (file.mimetype !== 'application/pdf')
        return callback(new BadRequestException('Solo se permiten archivos PDF.'), false);
      callback(null, true);
    },
  },
);

@UseGuards(AuthGuard)
@Areas('seguridad', 'logistica', 'almacen', 'contaduria')
@Controller('api/manifiestos')
export class ManifiestosController {
  constructor(private readonly service: ManifiestosService) {}

  @Get('siguiente-folio')
  @Areas('logistica')
  @Header('Cache-Control', 'private, no-store')
  proximoFolio(@Query('siglas') siglas: string) {
    return this.service.proximoFolio(siglas);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  listar(@Req() request: any) {
    return this.service.listar(request.usuario);
  }

  // Ejemplos estáticos. Nunca se consulta un expediente ni se reserva un folio.
  @Get('simulacion')
  @Areas('seguridad')
  @Header('Cache-Control', 'private, no-store')
  simulacion() {
    return {
      success: true,
      data: {
        ...simulacion,
        documentos: vistasSimulacion(),
        trazos: trazosSimulacion,
        destino: DESTINO_UST.destino_razon_social,
        instrucciones: FORMATO_FIJO_UST.instrucciones,
        plantilla: {
          fondo: vistaUST,
          campos: coordenadasUST,
          direccion: FORMATO_FIJO_UST.direccion_destinatario,
          autorizacion: DESTINO_UST.destino_autorizacion,
        },
      },
    };
  }

  @Get('simulacion/:caso/:paso/pdf')
  @Areas('seguridad')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  simulacionPDF(@Param('caso') casoId:string, @Param('paso', ParseIntPipe) paso:number) {
    const caso=simulacion.casos.find(c=>c.id===casoId);
    if(!caso || caso.id==='gkn' || paso<0 || paso>=caso.pasos.length)
      throw new BadRequestException('Caso o etapa de PDF de simulación inválida.');
    const buffer=pdfSimulacion(caso,paso);
    return new StreamableFile(buffer,{
      type:'application/pdf', disposition:'attachment; filename="SIMULACION-'+caso.id+'-paso-'+(paso+1)+'.pdf"',
      length:buffer.length,
    });
  }

  @Get('catalogos')
  catalogos(@Req() request: any) {
    return this.service.catalogos(request.usuario);
  }

  @Post('productos')
  @Areas('seguridad')
  registrarProducto(@Body('nombre') nombre: unknown, @Body('UM') unidad: unknown) {
    return this.service.registrarProducto(nombre, unidad);
  }

  @Post('clientes')
  @Areas('seguridad')
  registrarCliente(@Body('nombre') nombre: unknown, @Body('correo') correo: unknown) {
    return this.service.registrarCliente(nombre, correo);
  }

  @Post('operadores')
  @Areas('seguridad')
  registrarOperador(@Body('nombre') nombre: unknown) {
    return this.service.registrarOperador(nombre);
  }

  @Post()
  @Areas('seguridad')
  crear(@Body() body: Record<string, unknown>, @Req() request: any) {
    return this.service.crear(body, request.usuario);
  }

  @Post('completo')
  @Areas('seguridad')
  @UseInterceptors(pdfs())
  crearCompleto(
    @Body() body: Record<string, unknown>,
    @UploadedFiles() files: { documento_manifiesto?: Express.Multer.File[]; documento_llegada?: Express.Multer.File[] },
    @Req() request: any,
  ) {
    return this.service.crearCompleto(body, files ?? {}, request.usuario);
  }

  @Get(':id/ordenes-disponibles')
  @Areas('seguridad')
  @Header('Cache-Control', 'private, no-store')
  ordenesDisponibles(@Param('id', ParseIntPipe) id: number) {
    return this.service.ordenesDisponibles(id);
  }

  @Post(':id/conciliar-ov')
  @Areas('seguridad')
  conciliarOV(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @Req() request: any,
  ) {
    return this.service.conciliarOV(id, body, request.usuario);
  }

  @Post(':id/asignar')
  @Areas('logistica')
  asignar(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @Req() request: any,
  ) {
    return this.service.asignar(id, body, request.usuario);
  }

  @Post(':id/recibir')
  @Areas('almacen')
  recibir(@Param('id', ParseIntPipe) id: number, @Req() request: any) {
    return this.service.recibir(id, request.usuario);
  }

  @Post(':id/pesaje')
  @Areas('almacen')
  @UseInterceptors(pdf('documento_llegada'))
  pesar(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: any,
  ) {
    return this.service.pesar(id, body, file, request.usuario);
  }

  @Get(':id/trazabilidad')
  @Header('Cache-Control', 'private, no-store')
  trazabilidad(@Param('id', ParseIntPipe) id: number) {
    return this.service.trazabilidad(id);
  }

  @Post(':id/verificar')
  @Areas('seguridad')
  verificar(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @Req() request: any,
  ) {
    return this.service.verificar(id, body, request.usuario);
  }

  @Post(':id/corregir')
  @Areas('logistica')
  corregir(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @Req() request: any,
  ) {
    return this.service.corregir(id, body, request.usuario);
  }

  @Post(':id/firmar')
  @Areas('contaduria')
  firmar(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @Req() request: any) {
    return this.service.firmar(id, request.usuario, body);
  }

  @Post(':id/resguardo')
  @Areas('seguridad')
  @UseInterceptors(pdf('documento_manifiesto'))
  resguardar(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: any,
  ) {
    return this.service.resguardar(id, file, request.usuario);
  }

  @Post(':id/enviar-correo')
  @Areas('seguridad')
  enviarCorreo(@Param('id', ParseIntPipe) id: number, @Req() request: any) {
    return this.service.enviarCorreo(id, request.usuario);
  }

  @Get(':id/documento/:tipo')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async documento(
    @Param('id', ParseIntPipe) id: number,
    @Param('tipo') tipo: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (tipo !== 'manifiesto' && tipo !== 'llegada')
      throw new BadRequestException('Tipo de documento inválido.');
    const file = await this.service.documento(id, tipo);
    response.setHeader('Content-Type', file.mime);
    response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.nombre)}`);
    return new StreamableFile(file.buffer, { type: file.mime, length: file.buffer.length });
  }
}
