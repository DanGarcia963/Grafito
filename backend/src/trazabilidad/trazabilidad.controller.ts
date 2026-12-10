import { UseGuards } from '@nestjs/common';
import { AuthGuard, Areas } from '../auth/auth.guard';
import { Controller, Get, Query, Req } from '@nestjs/common';
import { TrazabilidadService } from './trazabilidad.service';
@UseGuards(AuthGuard)
@Areas('produccion', 'calidad')
@Controller('api/trazabilidad')
export class TrazabilidadController {
 constructor(private readonly tiempos: TrazabilidadService) {}
 @Areas('produccion', 'calidad', 'operador_tanques')
 @Get('tramos')
 async consultar(@Query() q: { entidad?: string; id?: string; loteId?: string; desde?: string; hasta?: string; pagina?: string }, @Req() r: any) {
  if (r.usuario.area === 'operador_tanques')
   await this.tiempos.validarHistorialOperadorGrafito(q.entidad, q.id, q.loteId);
  return this.tiempos.consultar(q);
 }
 @Areas('produccion', 'calidad', 'operador_tanques')
 @Get('eventos')
 async eventos(@Query('entidad') entidad: string, @Query('id') id: string, @Req() r: any) {
  if (r.usuario.area === 'operador_tanques')
   await this.tiempos.validarHistorialOperadorGrafito(entidad, id);
  return this.tiempos.historial(entidad, id);
 }
}
