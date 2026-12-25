import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TaxiBasesController } from './taxi-bases.controller';
import { TaxiBasesService } from './taxi-bases.service';
import { LocationsController } from './locations.controller';
import { LocationsService } from './locations.service';

@Module({
  imports: [DatabaseModule],
  controllers: [TaxiBasesController, LocationsController],
  providers: [TaxiBasesService, LocationsService],
})
export class TaxiBasesModule {}
