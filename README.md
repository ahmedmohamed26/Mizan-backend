# Mizan backend

NestJS 11, Prisma 7.10.1 and PostgreSQL. Node 24.15+ required.

Auth endpoints use PostgreSQL-backed accounts, Argon2id passwords and atomic refresh-token rotation. GET /api/home, /api/preferences and /api/family require a real bearer session and return explicitly labelled static demo data. Preferences/family writes are not implemented; client edits remain local drafts.

Run npm ci --include=dev, npm run prisma:generate and npm run build inside apps/api. Configure DATABASE_URL and a JWT_SECRET of at least 48 characters using environment variables, then npm run db:migrate and npm start. HOST=0.0.0.0 is required for Render. Never commit environment secrets.

render.yaml provisions a free demo web service and free PostgreSQL in Oregon. Free PostgreSQL expires after 30 days; this is not production hosting. JWT_SECRET must be provided in Render. Readiness is /api/health/ready, Swagger /api/docs.

## Food photo identification
The guarded GET /api/scan/food/availability reports whether both OPENAI_API_KEY
and OPENAI_FOOD_MODEL are configured. Configure these server-side in Render
Environment. Use a Responses API model supporting image inputs and structured
JSON outputs in your OpenAI project. Never put the key in Flutter or Git.

POST /api/scan/food accepts mimeType (image/jpeg or image/png), imageBase64
(maximum 2 MiB decoded) and language (ar or en). Only a selected food photo is
forwarded to OpenAI. The service does not persist the photo or result and sends
store:false. OpenAI's own data policies still apply. No household/account data
is included in the model request. Results are unverified visual identification;
no exact nutritional values, hidden ingredients or allergen clearance is inferred.

Without both environment settings, the API remains usable and food analysis
returns 503. Barcode lookup and on-device OCR remain independent.
