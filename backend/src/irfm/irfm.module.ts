import { Module } from '@nestjs/common';
import { IrfmController } from './irfm.controller';
import { IrfmService } from './irfm.service';
import { LaboratorioService } from '../laboratorio/laboratorio.service';
import { LaboratorioController } from '../laboratorio/laboratorio.controller';
@Module({controllers:[IrfmController,LaboratorioController],providers:[IrfmService,LaboratorioService]})
export class IrfmModule {}

