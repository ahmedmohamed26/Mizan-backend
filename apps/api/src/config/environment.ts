import Joi from 'joi';

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().integer().min(1).max(65535).default(3000),
  HOST: Joi.string().valid('127.0.0.1', '0.0.0.0').default('127.0.0.1'),
  DATABASE_URL: Joi.string().uri({ scheme: ['postgresql', 'postgres'] }).required(),
  JWT_SECRET: Joi.string().min(48).required(),
  CORS_ORIGINS: Joi.string().allow('').default(''),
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
