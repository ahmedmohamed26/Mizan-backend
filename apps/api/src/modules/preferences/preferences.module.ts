import { Controller, Get, Header, Injectable, Module, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/auth.guard';

export class PreferenceDefaultsDto {
  @ApiProperty() diet!: string;
  @ApiProperty() allergies!: string;
  @ApiProperty() avoid!: string;
  @ApiProperty() budget!: string;
}
export class PreferencesDto {
  @ApiProperty({ enum: ['static-demo'] }) mode!: string;
  @ApiProperty({ enum: ['local-draft-only'] }) storage!: string;
  @ApiProperty({ type: PreferenceDefaultsDto }) defaults!: PreferenceDefaultsDto;
}

@Injectable()
export class PreferencesService {
  getDefaults(): PreferencesDto {
    return { mode: 'static-demo', storage: 'local-draft-only',
      defaults: { diet: '', allergies: '', avoid: '', budget: '' } };
  }
}

@ApiTags('Preferences') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('preferences')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}
  @Get() @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: PreferencesDto })
  get(): PreferencesDto { return this.preferences.getDefaults(); }
}

@Module({ imports: [AuthModule], controllers: [PreferencesController], providers: [PreferencesService] })
export class PreferencesModule {}
