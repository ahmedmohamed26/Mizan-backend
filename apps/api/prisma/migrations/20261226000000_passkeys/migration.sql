CREATE TABLE "PasskeyCredential" (
  "id" VARCHAR(2048) NOT NULL PRIMARY KEY, "userId" UUID NOT NULL, "publicKey" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  CONSTRAINT "PasskeyCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PasskeyCredential_userId_idx" ON "PasskeyCredential"("userId");
CREATE TABLE "PasskeyChallenge" (
  "id" UUID NOT NULL PRIMARY KEY, "challenge" VARCHAR(256) NOT NULL, "purpose" VARCHAR(16) NOT NULL,
  "userId" UUID, "expiresAt" TIMESTAMP(3) NOT NULL, "consumedAt" TIMESTAMP(3)
);
CREATE INDEX "PasskeyChallenge_expiresAt_idx" ON "PasskeyChallenge"("expiresAt");
