import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../../database/prisma.service';

class HealthResponse {
  @ApiProperty({ enum: ['ok'] })
  status!: string;
}

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  @ApiOkResponse({ type: HealthResponse, description: 'Process is accepting HTTP requests.' })
  live(): HealthResponse {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOkResponse({ type: HealthResponse, description: 'PostgreSQL is reachable.' })
  @ApiServiceUnavailableResponse({ description: 'SERVICE_UNAVAILABLE; no infrastructure details returned.' })
  async ready(): Promise<HealthResponse> {
    if (!await this.prisma.isReady()) throw new ServiceUnavailableException();
    return { status: 'ok' };
  }
}
