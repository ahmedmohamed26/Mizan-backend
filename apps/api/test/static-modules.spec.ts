import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/common/configure-app';
import { AuthGuard } from '../src/modules/auth/auth.guard';
import { AuthService } from '../src/modules/auth/auth.service';
import { HomeController, HomeService } from '../src/modules/home/home.module';
import { PreferencesController, PreferencesService } from '../src/modules/preferences/preferences.module';
import { FamilyController, FamilyService } from '../src/modules/family/family.module';

describe('static module HTTP contracts (authentication service stub)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HomeController, PreferencesController, FamilyController],
      providers: [HomeService, PreferencesService, FamilyService, AuthGuard,
        { provide: ConfigService, useValue: new ConfigService({ CORS_ORIGINS: '' }) },
        { provide: AuthService, useValue: { authenticate: (token: string) => {
          if (!['account-a', 'account-b'].includes(token)) throw new UnauthorizedException();
          return { user: { id: token, name: token, email: 'fixture@example.com' }, familyId: token };
        } } },
      ],
    }).compile();
    app = module.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();
  });
  afterAll(async () => { await app.close(); });

  for (const path of ['home', 'preferences', 'family']) {
    it(`${path} rejects missing and forged credentials`, async () => {
      await request(app.getHttpServer()).get(`/api/${path}`).expect(401);
      await request(app.getHttpServer()).get(`/api/${path}`).set('Authorization', 'Bearer forged').expect(401);
    });
  }
  it('serves labelled demo products and no fabricated identity', async () => {
    const response = await request(app.getHttpServer()).get('/api/home').set('Authorization', 'Bearer account-a').expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ mode: 'static-demo', products: [
      { id: 'harvest', priceEgp: 95, grams: 500 }, { id: 'delta', priceEgp: 89, grams: 450 },
      { id: 'valley', priceEgp: 110, grams: 750 },
    ] });
  });
  it('returns fresh empty defaults for both accounts without sharing private records', async () => {
    for (const account of ['account-a', 'account-b']) {
      await request(app.getHttpServer()).get('/api/preferences').set('Authorization', `Bearer ${account}`).expect(200, {
        mode: 'static-demo', storage: 'local-draft-only', defaults: { diet: '', allergies: '', avoid: '', budget: '' },
      });
      await request(app.getHttpServer()).get('/api/family').set('Authorization', `Bearer ${account}`).expect(200, {
        mode: 'static-demo', storage: 'local-draft-only', members: [],
      });
    }
  });
  it('does not expose any write endpoints for static preference/family modules', async () => {
    for (const path of ['preferences', 'family']) {
      await request(app.getHttpServer()).post(`/api/${path}`).set('Authorization', 'Bearer account-a').send({}).expect(404);
    }
  });
});
