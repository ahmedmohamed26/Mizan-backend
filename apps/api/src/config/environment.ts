import Joi from 'joi';

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().integer().min(1).max(65535).default(3000),
  HOST: Joi.string().valid('127.0.0.1', '0.0.0.0').default('127.0.0.1'),
  DATABASE_URL: Joi.string().uri({ scheme: ['postgresql', 'postgres'] }).required(),
  JWT_SECRET: Joi.string().min(48).required(),
  PASSKEY_RP_ID: Joi.string().hostname(),
  PASSKEY_ORIGINS: Joi.string(),
  PASSKEY_ANDROID_CERTIFICATES: Joi.string().pattern(/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}(?:,(?:[A-F0-9]{2}:){31}[A-F0-9]{2})*$/),
  CORS_ORIGINS: Joi.string().allow('').default(''),
  OPENAI_API_KEY: Joi.string().min(16).max(512),
  OPENAI_FOOD_MODEL: Joi.string().pattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/),
  SWAGGER_ENABLED: Joi.boolean().default(false),
}).unknown(true);

export function validateEnvironment(input: Record<string, unknown>): Record<string, unknown> {
  const result = schema.validate(input, { abortEarly: false });
  if (result.error) {
    // Joi's normal error may include input values. Reveal keys only.
    const keys = result.error.details.map((detail) => detail.path.join('.'));
    throw new Error(`Invalid environment configuration: ${keys.join(', ')}`);
  }
  const value = result.value as Record<string, unknown>;
  if (value.PASSKEY_RP_ID || value.PASSKEY_ORIGINS) {
    if (!value.PASSKEY_RP_ID || !value.PASSKEY_ORIGINS) throw new Error('Invalid environment configuration: PASSKEY_RP_ID, PASSKEY_ORIGINS');
    for (const origin of String(value.PASSKEY_ORIGINS).split(',')) {
      if (/^android:apk-key-hash:[A-Za-z0-9_-]{43}$/.test(origin)) continue;
      try {
        const parsed = new URL(origin);
        if (parsed.origin !== origin || parsed.protocol !== 'https:' || parsed.hostname !== value.PASSKEY_RP_ID) throw new Error();
      } catch { throw new Error('Invalid environment configuration: PASSKEY_ORIGINS'); }
    }
  }
  const origins = String(value.CORS_ORIGINS).split(',').filter(Boolean);
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin ||
          (value.NODE_ENV === 'production' && url.protocol !== 'https:')) {
        throw new Error('Invalid origin');
      }
    } catch {
      throw new Error('Invalid environment configuration: CORS_ORIGINS');
    }
  }
  return value;
}
