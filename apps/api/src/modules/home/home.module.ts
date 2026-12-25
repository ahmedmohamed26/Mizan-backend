import { Controller, Get, Header, Injectable, Module, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/auth.guard';

export class DemoProductDto {
  @ApiProperty({ enum: ['harvest', 'delta', 'valley'] }) id!: string;
  @ApiProperty() priceEgp!: number;
  @ApiProperty() grams!: number;
}
export class HomeDto {
  @ApiProperty({ enum: ['static-demo'] }) mode!: string;
  @ApiProperty({ type: [DemoProductDto] }) products!: DemoProductDto[];
}

@Injectable()
export class HomeService {
  getHome(): HomeDto {
    return { mode: 'static-demo', products: [
      { id: 'harvest', priceEgp: 95, grams: 500 },
      { id: 'delta', priceEgp: 89, grams: 450 },
      { id: 'valley', priceEgp: 110, grams: 750 },
    ] };
  }
}

@ApiTags('Home') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}
  @Get() @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: HomeDto })
  get(): HomeDto { return this.home.getHome(); }
}

@Module({ imports: [AuthModule], controllers: [HomeController], providers: [HomeService] })
export class HomeModule {}
