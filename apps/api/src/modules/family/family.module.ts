import { Controller, Get, Header, Injectable, Module, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/auth.guard';

export class FamilyDto {
  @ApiProperty({ enum: ['static-demo'] }) mode!: string;
  @ApiProperty({ enum: ['local-draft-only'] }) storage!: string;
  @ApiProperty({ type: [Object], description: 'Empty static default; no real family data is stored.' })
  members!: never[];
}

@Injectable()
export class FamilyService {
  getDefaults(): FamilyDto {
    return { mode: 'static-demo', storage: 'local-draft-only', members: [] };
  }
}

@ApiTags('Family') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('family')
export class FamilyController {
  constructor(private readonly family: FamilyService) {}
  @Get() @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: FamilyDto })
  get(): FamilyDto { return this.family.getDefaults(); }
}

@Module({ imports: [AuthModule], controllers: [FamilyController], providers: [FamilyService] })
export class FamilyModule {}
