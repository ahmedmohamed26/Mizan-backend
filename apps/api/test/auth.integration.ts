import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/configure-app';
import { PrismaService } from '../src/database/prisma.service';
import { SessionDto } from '../src/modules/auth/auth.dto';
import { AuthService } from '../src/modules/auth/auth.service';

describe('authentication with PostgreSQL', () => {
  let app: INestApplication;
  let database: PrismaService;
  const email = `integration-${randomUUID()}@example.com`;
  const password = 'Synthetic-test-password-4826!';
  let session: SessionDto;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();
    database = app.get(PrismaService);
  });
  afterAll(async () => {
    await database.user.deleteMany({ where: { email: { in: [email, `other-${email}`] } } });
    await app.close();
  });

  it('rejects unknown properties and short registration passwords', async () => {
    await request(app.getHttpServer()).post('/api/auth/register')
      .send({ email, password, name: 'Test User', userId: 'untrusted' }).expect(400);
    await request(app.getHttpServer()).post('/api/auth/register')
      .send({ email, password: 'short', name: 'Test User' }).expect(400);
  });
  it('persists an Argon2 hash and returns only allowlisted user fields', async () => {
    const response = await request(app.getHttpServer()).post('/api/auth/register')
      .send({ email, password, name: 'Test User' }).expect(200);
    session = response.body as SessionDto;
    expect(Object.keys(session.user).sort()).toEqual(['email', 'id', 'name']);
    expect(response.headers['cache-control']).toBe('no-store');
    const stored = await database.user.findUniqueOrThrow({ where: { email } });
    expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(stored.passwordHash).not.toEqual(password);
    const refresh = await database.refreshToken.findFirstOrThrow({ where: { family: { userId: stored.id } } });
    expect(refresh.tokenHash).not.toBe(session.refreshToken);
  });
  it('uses the same response for unknown accounts and incorrect passwords', async () => {
    const bad = await request(app.getHttpServer()).post('/api/auth/login')
      .send({ email, password: 'incorrect' }).expect(401);
    const missing = await request(app.getHttpServer()).post('/api/auth/login')
      .send({ email: 'missing@example.com', password: 'incorrect' }).expect(401);
    expect(bad.body).toEqual(missing.body);
  });
  it('authenticates the persisted account and rejects forged bearer tokens', async () => {
    const login = await request(app.getHttpServer()).post('/api/auth/login').send({ email, password }).expect(200);
    session = login.body as SessionDto;
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization', `Bearer ${session.accessToken}`)
      .expect(200, session.user);
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization', 'Bearer forged').expect(401);
  });
  it('rotates refresh tokens and revokes the family on replay including access tokens', async () => {
    const rotated = await request(app.getHttpServer()).post('/api/auth/refresh')
      .send({ refreshToken: session.refreshToken }).expect(200);
    const next = rotated.body as SessionDto;
    expect(next.refreshToken).not.toBe(session.refreshToken);
    await request(app.getHttpServer()).post('/api/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization', `Bearer ${next.accessToken}`).expect(401);
    await request(app.getHttpServer()).post('/api/auth/refresh').send({ refreshToken: next.refreshToken }).expect(401);
  });
  it('revokes only the authenticated session on logout', async () => {
    const login = await request(app.getHttpServer()).post('/api/auth/login').send({ email, password }).expect(200);
    const own = login.body as SessionDto;
    const second = await request(app.getHttpServer()).post('/api/auth/register')
      .send({ email: `other-${email}`, password, name: 'Other User' }).expect(200);
    const other = second.body as SessionDto;
    await request(app.getHttpServer()).post('/api/auth/logout').set('Authorization', `Bearer ${own.accessToken}`).expect(204);
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization', `Bearer ${own.accessToken}`).expect(401);
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization', `Bearer ${other.accessToken}`).expect(200, other.user);
  });
  it('atomically detects a concurrent refresh replay and persists family revocation', async () => {
    const auth = app.get(AuthService);
    const initial = await auth.login({ email, password });
    const results = await Promise.allSettled([auth.refresh(initial.refreshToken), auth.refresh(initial.refreshToken)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const winner = results.find((result) => result.status === 'fulfilled');
    if (winner?.status !== 'fulfilled') throw new Error('Expected one rotation');
    await expect(auth.authenticate(winner.value.accessToken)).rejects.toThrow();
    await expect(auth.refresh(winner.value.refreshToken)).rejects.toThrow();
  });
});
