import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { json, urlencoded } from 'express';
import helmet from 'helmet';
import { ApiExceptionFilter } from './api-exception.filter';

export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api', { exclude: [{ path: '.well-known/assetlinks.json', method: RequestMethod.GET }] });
  app.use(helmet());
  // Only this bounded photo route accepts larger JSON; other routes retain 32 KiB.
  app.use('/api/scan/food', json({ limit: '3mb' }));
  app.use(json({ limit: '32kb' }));
  app.use(urlencoded({ extended: false, limit: '32kb' }));
  const origins = config.get<string>('CORS_ORIGINS', '').split(',').filter(Boolean);
  app.enableCors({ origin: origins, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], credentials: false });
  app.useGlobalPipes(new ValidationPipe({
    transform: true, whitelist: true, forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
  }));
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
}
