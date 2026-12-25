import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { PublicUserDto } from './auth.dto';

export type SessionRequest = Request & { session: { user: PublicUserDto; familyId: string } };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const match = /^Bearer ([^\s]+)$/.exec(request.headers.authorization ?? '');
    if (!match?.[1] || match[1].length > 4096) throw new UnauthorizedException();
    request.session = await this.auth.authenticate(match[1]);
    return true;
  }
}
