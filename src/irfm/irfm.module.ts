import { Module } from '@nestjs/common';
import { IrfmController } from './irfm.controller';
import { IrfmService } from './irfm.service';
@Module({controllers:[IrfmController],providers:[IrfmService]})
export class IrfmModule {}
