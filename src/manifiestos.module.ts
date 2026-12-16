import { OperadorController } from './operador.controller';
import { Module } from '@nestjs/common';
import { TrazabilidadModule } from './trazabilidad/trazabilidad.module';
import { CorreoModule } from './correo/correo.module';
import { ManifiestosController } from './manifiestos.controller';
import { ManifiestosService } from './manifiestos.service';

@Module({
  imports: [TrazabilidadModule, CorreoModule],
  controllers: [ManifiestosController, OperadorController],
  providers: [ManifiestosService],
})
export class ManifiestosModule {}
