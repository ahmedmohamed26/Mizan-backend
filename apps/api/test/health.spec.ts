import { INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/common/configure-app';
import { PrismaService } from '../src/database/prisma.service';
import { HealthController } from '../src/modules/health/health.controller';

describe('health HTTP contract (database stub)', () => {
  let app: INestApplication;
  const database = { isReady: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: database },
        { provide: ConfigService, useValue: new ConfigService({ CORS_ORIGINS: 'http://localhost:8080' }) },
      ],
    }).compile();
    app = module.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => { await app.close(); });

  it('returns liveness without querying the database and sets security headers', async () => {
    database.isReady.mockClear();
    const response = await request(app.getHttpServer()).get('/api/health/live').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(database.isReady).not.toHaveBeenCalled();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('queries the database for readiness', async () => {
    database.isReady.mockResolvedValueOnce(true);
    await request(app.getHttpServer()).get('/api/health/ready').expect(200, { status: 'ok' });
  });

  it('returns a sanitized 503 on database failure', async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    database.isReady.mockResolvedValueOnce(false);
    await request(app.getHttpServer()).get('/api/health/ready').expect(503, {
      error: { code: 'SERVICE_UNAVAILABLE', message: 'SERVICE_UNAVAILABLE' },
    });
    log.mockRestore();
  });

  it('does not echo arbitrary URLs in missing-route errors', async () => {
    await request(app.getHttpServer()).get('/api/unknown?token=secret').expect(404, {
      error: { code: 'NOT_FOUND', message: 'NOT_FOUND' },
    });
  });

  it('maps malformed JSON to validation errors without echoing the payload', async () => {
    await request(app.getHttpServer()).post('/api/unknown')
      .set('Content-Type', 'application/json').send('{"sensitive":broken')
      .expect(400, { error: { code: 'VALIDATION_ERROR', message: 'VALIDATION_ERROR' } });
  });

  it('enforces the body size limit with a sanitized error', async () => {
    await request(app.getHttpServer()).post('/api/unknown')
      .send({ value: 'x'.repeat(33 * 1024) })
      .expect(413, { error: { code: 'PAYLOAD_TOO_LARGE', message: 'PAYLOAD_TOO_LARGE' } });
  });

  it('only grants CORS access to configured origins', async () => {
    const allowed = await request(app.getHttpServer()).get('/api/health/live').set('Origin', 'http://localhost:8080');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:8080');
    const denied = await request(app.getHttpServer()).get('/api/health/live').set('Origin', 'https://untrusted.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
