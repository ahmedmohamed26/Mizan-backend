import { validateEnvironment } from '../src/config/environment';

const valid = { DATABASE_URL: 'postgresql://dev:local@localhost:5432/mizan', JWT_SECRET: 'test-only-'.repeat(8) };

describe('environment validation', () => {
  it('validates and converts values rather than treating false as truthy', () => {
    const config = validateEnvironment({ ...valid, SWAGGER_ENABLED: 'false', PORT: '3001' });
    expect(config.SWAGGER_ENABLED).toBe(false);
    expect(config.PORT).toBe(3001);
  });

  it.each([{}, { DATABASE_URL: 'not-a-url' }, { ...valid, PORT: '-1' }])('rejects invalid configuration', (config) => {
    expect(() => validateEnvironment(config)).toThrow('Invalid environment configuration');
  });

  it('does not expose credentials in validation errors', () => {
    try {
      validateEnvironment({ DATABASE_URL: 'secret-password', PORT: 'broken' });
      throw new Error('Expected rejection');
    } catch (error) {
      expect(String(error)).not.toContain('secret-password');
      expect(String(error)).toContain('DATABASE_URL');
    }
  });

  it.each(['*', 'https://example.com/path', 'null', 'file:///tmp'])('rejects an unsafe CORS origin: %s', (origin) => {
    expect(() => validateEnvironment({ ...valid, CORS_ORIGINS: origin })).toThrow('CORS_ORIGINS');
  });

  it('requires HTTPS CORS origins in production', () => {
    expect(() => validateEnvironment({ ...valid, NODE_ENV: 'production', CORS_ORIGINS: 'http://example.com' }))
      .toThrow('CORS_ORIGINS');
  });
});
