import { IrfmModule } from '../irfm/irfm.module';
import { CorreoModule } from '../correo/correo.module';
import { EnviosIdService } from './envios.service';
import { LaboratorioIdController } from './laboratorio.controller';
import { LaboratorioIdService } from './laboratorio.service';
import { Module } from '@nestjs/common';
import { InvestigacionService } from './id.service';
import { InvestigacionController } from './id.controller';
@Module({
  imports: [CorreoModule, IrfmModule],
  providers: [EnviosIdService, LaboratorioIdService, InvestigacionService],
  controllers: [LaboratorioIdController, InvestigacionController],
})
export class InvestigacionModule {}
