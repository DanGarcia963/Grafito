import {
  Controller,
  UseGuards,
  Get,
  Post,
  Put,
  Req,
  Body,
  Param,
  ParseIntPipe,
  Query,
  UseInterceptors,
  UploadedFile,
  Header,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Areas, AuthGuard } from '../auth/auth.guard';
import { LaboratorioIdService } from './laboratorio.service';
const archivo = (campo: string) =>
  FileInterceptor(campo, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
@Controller('api/investigacion/laboratorio')
@UseGuards(AuthGuard)
@Areas('id')
export class LaboratorioIdController {
  constructor(private lab: LaboratorioIdService) {}
  @Areas('id', 'ventas') @Get('catalogo') catalogo(@Req() r: any) {
    return this.lab.catalogo(r.usuario);
  }
  @Areas('id', 'ventas')
  @Post('solicitudes')
  @UseInterceptors(archivo('ficha'))
  crear(@Body() b: any, @UploadedFile() f: Express.Multer.File, @Req() r: any) {
    return this.lab.crear(b, f, r.usuario);
  }
  @Areas('id', 'ventas') @Get('muestras/:id') detalle(
    @Param('id', ParseIntPipe) id: number,
    @Req() r: any,
  ) {
    return this.lab.detalle(id, r.usuario);
  }
  @Put('paquetes') paquete(@Body() b: any, @Req() r: any) {
    return this.lab.paquete(b, r.usuario);
  }
  @Put('equipos') equipo(@Body() b: any, @Req() r: any) {
    return this.lab.equipo(b, r.usuario);
  }
  @Post('muestras/:id/:accion') operar(
    @Param('id', ParseIntPipe) id: number,
    @Param('accion') a: string,
    @Body() b: any,
    @Req() r: any,
  ) {
    return this.lab.operar(id, a, b, r.usuario);
  }
  @Post('solicitudes/:id/reporte')
  @UseInterceptors(archivo('documento'))
  reporte(
    @Param('id', ParseIntPipe) id: number,
    @Body() b: any,
    @UploadedFile() f: Express.Multer.File,
    @Req() r: any,
  ) {
    return this.lab.reporte(id, b, f, r.usuario);
  }
  @Areas('ventas')
  @Post('solicitudes/:id/enviado-cliente')
  confirmar(@Param('id', ParseIntPipe) id: number, @Req() r: any) {
    return this.lab.confirmar(id, r.usuario);
  }
  @Areas('id', 'ventas')
  @Get('reportes/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async descargar(
    @Param('id', ParseIntPipe) id: number,
    @Req() r: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    const doc = await this.lab.documento(id, r.usuario);
    res.setHeader(
      'Content-Disposition',
      "attachment; filename*=UTF-8''" + encodeURIComponent(doc.nombre),
    );
    return new StreamableFile(Buffer.from(doc.contenido), {
      type: 'application/pdf',
    });
  }
  @Get('bitacora') bitacora(@Query() q: any) {
    return this.lab.bitacora(q);
  }
}
