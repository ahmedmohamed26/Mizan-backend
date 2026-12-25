import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './common/configure-app';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  configureApp(app);
  const config = app.get(ConfigService);
  if (config.get<boolean>('SWAGGER_ENABLED')) {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder()
      .setTitle('Mizan API').setDescription('Authentication and read-only static Home, preferences and family preview APIs.')
      .setVersion('0.0.1').addBearerAuth().build());
    SwaggerModule.setup('api/docs', app, document);
  }
  await app.listen(config.get<number>('PORT', 3000), config.get<string>('HOST', '127.0.0.1'));
}

void bootstrap().catch(() => {
  // Initialization failures can contain credential-bearing connection strings.
  Logger.error('Startup failed. Check environment configuration and database availability.', 'Bootstrap');
  process.exitCode = 1;
});
