import { Injectable, UnauthorizedException, ServiceUnavailableException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
  type RegistrationResponseJSON, type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { PrismaService } from '../../database/prisma.service';
import { AuthService } from './auth.service';
import { PublicUserDto, SessionDto } from './auth.dto';
import { PasskeyVerifyDto } from './passkey.dto';

@Injectable()
export class PasskeyService {
  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService,
    private readonly config: ConfigService) {}

  private settings() {
    const rpID = this.config.get<string>('PASSKEY_RP_ID');
    const origins = this.config.get<string>('PASSKEY_ORIGINS');
    if (!rpID || !origins) throw new ServiceUnavailableException();
    return { rpID, origins: origins.split(',').filter(Boolean) };
  }

  async enrollOptions(user: PublicUserDto, password: string) {
    const { rpID } = this.settings();
    await this.auth.verifyPassword(user.id, password);
    const existing = await this.prisma.passkeyCredential.findMany({ where: { userId: user.id } });
    if (existing.length >= 10) throw new ConflictException();
    const options = await generateRegistrationOptions({
      rpName: 'Loqma', rpID, userID: new TextEncoder().encode(user.id),
      userName: user.email, userDisplayName: user.name,
      attestationType: 'none', supportedAlgorithmIDs: [-7, -257],
      excludeCredentials: existing.map(key => ({ id: key.id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' },
    });
    return this.saveChallenge(options, 'register', user.id);
  }

  private async saveChallenge<T extends { challenge: string }>(options: T, purpose: string, userId?: string) {
    // Bound retained challenge data, including abandoned authentication attempts.
    await this.prisma.passkeyChallenge.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    const challenge = await this.prisma.passkeyChallenge.create({ data: {
      challenge: options.challenge, purpose, userId,
      expiresAt: new Date(Date.now() + 120_000),
    } });
    return { challengeId: challenge.id, options };
  }

  private async consume(id: string, purpose: string, userId?: string) {
    const challenge = await this.prisma.passkeyChallenge.findFirst({ where: {
      id, purpose, userId: userId ?? null, consumedAt: null, expiresAt: { gt: new Date() },
    } });
    if (!challenge) throw new UnauthorizedException();
    const result = await this.prisma.passkeyChallenge.updateMany({ where: {
      id, consumedAt: null, expiresAt: { gt: new Date() },
    }, data: { consumedAt: new Date() } });
    if (result.count !== 1) throw new UnauthorizedException();
    return challenge.challenge;
  }

  async enrollVerify(userId: string, body: PasskeyVerifyDto) {
    const { rpID, origins } = this.settings();
    const expectedChallenge = await this.consume(body.challengeId, 'register', userId);
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.credential as unknown as RegistrationResponseJSON,
        expectedChallenge, expectedOrigin: origins, expectedRPID: rpID, requireUserVerification: true,
      });
    } catch { throw new UnauthorizedException(); }
    if (!verification.verified || !verification.registrationInfo) throw new UnauthorizedException();
    const { credential } = verification.registrationInfo;
    try {
      await this.prisma.$transaction(async tx => {
        // Serialize enrollment for this owner so the per-account cap holds.
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
        if (await tx.passkeyCredential.count({ where: { userId } }) >= 10) throw new ConflictException();
        await tx.passkeyCredential.create({ data: {
          id: credential.id, userId, publicKey: Buffer.from(credential.publicKey),
          counter: BigInt(credential.counter),
        } });
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException();
      throw error;
    }
    return { verified: true };
  }

  async loginOptions() {
    const { rpID } = this.settings();
    return this.saveChallenge(await generateAuthenticationOptions({
      rpID, userVerification: 'required', allowCredentials: [],
    }), 'authenticate');
  }

  async loginVerify(body: PasskeyVerifyDto): Promise<SessionDto> {
    const { rpID, origins } = this.settings();
    const expectedChallenge = await this.consume(body.challengeId, 'authenticate');
    const credentialId = body.credential.id;
    if (typeof credentialId !== 'string' || credentialId.length > 2048) throw new UnauthorizedException();
    const key = await this.prisma.passkeyCredential.findUnique({ where: { id: credentialId }, include: { user: true } });
    if (!key) throw new UnauthorizedException();
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: body.credential as unknown as AuthenticationResponseJSON,
        expectedChallenge, expectedOrigin: origins, expectedRPID: rpID, requireUserVerification: true,
        credential: { id: key.id, publicKey: new Uint8Array(key.publicKey), counter: Number(key.counter) },
      });
    } catch { throw new UnauthorizedException(); }
    if (!verification.verified) throw new UnauthorizedException();
    const handle = (body.credential.response as Record<string, unknown> | undefined)?.userHandle;
    const expectedHandle = Buffer.from(key.userId).toString('base64url');
    if (handle !== expectedHandle) throw new UnauthorizedException();
    // Deletion or another authentication cannot silently race this update.
    const changed = await this.prisma.passkeyCredential.updateMany({
      where: { id: key.id, counter: key.counter },
      data: { counter: BigInt(verification.authenticationInfo.newCounter), lastUsedAt: new Date() },
    });
    if (changed.count !== 1) throw new UnauthorizedException();
    return this.auth.createSession(key.user);
  }

  list(userId: string) {
    return this.prisma.passkeyCredential.findMany({ where: { userId },
      select: { id: true, createdAt: true, lastUsedAt: true }, orderBy: { createdAt: 'asc' } });
  }
  async remove(userId: string, id: string) {
    await this.prisma.passkeyCredential.deleteMany({ where: { id, userId } });
  }
}
