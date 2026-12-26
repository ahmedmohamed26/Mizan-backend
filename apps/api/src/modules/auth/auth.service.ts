import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, User } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../../database/prisma.service';
import { LoginDto, PublicUserDto, RegisterDto, SessionDto } from './auth.dto';

const publicFields = { id: true, email: true, name: true } as const;
const hashToken = (value: string): string => createHash('sha256').update(value).digest('hex');
const newToken = (): string => randomBytes(48).toString('base64url');

@Injectable()
export class AuthService {
  private readonly dummyHash = argon2.hash(randomBytes(32), { type: argon2.argon2id });

  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  async register(input: RegisterDto): Promise<SessionDto> {
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    try {
      const user = await this.prisma.user.create({ data: {
        email: input.email, name: input.name, passwordHash,
      }, select: publicFields });
      return await this.createSession(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException();
      }
      throw error;
    }
  }

  async login(input: LoginDto): Promise<SessionDto> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const matches = await argon2.verify(user?.passwordHash ?? await this.dummyHash, input.password);
    if (!user || !matches) throw new UnauthorizedException();
    return this.createSession(user);
  }

  async verifyPassword(userId: string, password: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !await argon2.verify(user.passwordHash, password)) throw new UnauthorizedException();
  }

  async createSession(user: Pick<User, 'id' | 'email' | 'name'>): Promise<SessionDto> {
    const refreshToken = newToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const family = await this.prisma.sessionFamily.create({ data: {
      userId: user.id, expiresAt,
      tokens: { create: { tokenHash: hashToken(refreshToken), expiresAt } },
    } });
    return this.response(user, family.id, refreshToken);
  }

  private async response(user: PublicUserDto, familyId: string, refreshToken: string): Promise<SessionDto> {
    return {
      user: { id: user.id, email: user.email, name: user.name },
      accessToken: await this.jwt.signAsync({ sub: user.id, sid: familyId, kind: 'access' }),
      refreshToken,
    };
  }

  async refresh(refreshToken: string): Promise<SessionDto> {
    const nextToken = newToken();
    const result = await this.prisma.$transaction(async (tx) => {
      const old = await tx.refreshToken.findUnique({
        where: { tokenHash: hashToken(refreshToken) }, include: { family: { include: { user: true } } },
      });
      if (!old) return null;
      const now = new Date();
      if (old.consumedAt || old.family.revokedAt || old.expiresAt <= now) {
        await tx.sessionFamily.update({ where: { id: old.familyId }, data: { revokedAt: now } });
        return null;
      }
      const consumed = await tx.refreshToken.updateMany({
        where: { id: old.id, consumedAt: null }, data: { consumedAt: now },
      });
      if (consumed.count !== 1) {
        await tx.sessionFamily.update({ where: { id: old.familyId }, data: { revokedAt: now } });
        return null;
      }
      await tx.refreshToken.create({ data: {
        familyId: old.familyId, tokenHash: hashToken(nextToken), expiresAt: old.family.expiresAt,
      } });
      return { user: old.family.user, familyId: old.familyId };
    });
    // Throw outside the transaction so replay revocation is committed.
    if (!result) throw new UnauthorizedException();
    return this.response(result.user, result.familyId, nextToken);
  }

  async authenticate(accessToken: string): Promise<{ user: PublicUserDto; familyId: string }> {
    let claims: { sub?: string; sid?: string; kind?: string };
    try {
      claims = await this.jwt.verifyAsync(accessToken, { algorithms: ['HS256'], issuer: 'mizan', audience: 'mizan-mobile' });
    } catch { throw new UnauthorizedException(); }
    if (claims.kind !== 'access' || !claims.sub || !claims.sid) throw new UnauthorizedException();
    const session = await this.prisma.sessionFamily.findFirst({
      where: { id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, user: { select: publicFields } },
    });
    if (!session) throw new UnauthorizedException();
    return { user: session.user, familyId: session.id };
  }

  async logout(userId: string, familyId: string): Promise<void> {
    await this.prisma.sessionFamily.updateMany({ where: { id: familyId, userId }, data: { revokedAt: new Date() } });
  }

  async rename(userId: string, name: string): Promise<PublicUserDto> {
    return this.prisma.user.update({ where: { id: userId }, data: { name }, select: publicFields });
  }

  /** A wrong confirmation is FORBIDDEN: the session itself is still valid. */
  private async confirmPassword(userId: string, password: string): Promise<void> {
    try { await this.verifyPassword(userId, password); }
    catch (error) {
      if (error instanceof UnauthorizedException) throw new ForbiddenException();
      throw error;
    }
  }

  async changePassword(userId: string, familyId: string, current: string, next: string): Promise<void> {
    await this.confirmPassword(userId, current);
    const passwordHash = await argon2.hash(next, { type: argon2.argon2id });
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      // Every other signed-in device must authenticate again.
      this.prisma.sessionFamily.updateMany({
        where: { userId, id: { not: familyId }, revokedAt: null }, data: { revokedAt: new Date() },
      }),
    ]);
  }

  async deleteAccount(userId: string, password: string): Promise<void> {
    await this.confirmPassword(userId, password);
    await this.prisma.$transaction([
      this.prisma.passkeyChallenge.deleteMany({ where: { userId } }),
      this.prisma.user.delete({ where: { id: userId } }),
    ]);
  }
}
