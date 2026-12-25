# Mizan backend

NestJS 11, Prisma 7.10.1 and PostgreSQL. Node 24.15+ required.

Auth endpoints use PostgreSQL-backed accounts, Argon2id passwords and atomic refresh-token rotation. GET /api/home, /api/preferences and /api/family require a real bearer session and return explicitly labelled static demo data. Preferences/family writes are not implemented; client edits remain local drafts.

Run npm ci --include=dev, npm run prisma:generate and npm run build inside apps/api. Configure DATABASE_URL and a JWT_SECRET of at least 48 characters using environment variables, then npm run db:migrate and npm start. HOST=0.0.0.0 is required for Render. Never commit environment secrets.

render.yaml provisions a free demo web service and free PostgreSQL in Oregon. Free PostgreSQL expires after 30 days; this is not production hosting. JWT_SECRET must be provided in Render. Readiness is /api/health/ready, Swagger /api/docs.
