import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { PasskeyController } from './passkey.controller';
import { PasskeyService } from './passkey.service';
import { AssociationController } from './association.controller';
import { AccountController } from './account.controller';

@Module({
  imports: [JwtModule.registerAsync({ inject: [ConfigService], useFactory: (config: ConfigService) => ({
    secret: config.getOrThrow<string>('JWT_SECRET'),
    signOptions: { algorithm: 'HS256', expiresIn: '15m', issuer: 'mizan', audience: 'mizan-mobile' },
  }) })],
  controllers: [AuthController, PasskeyController, AssociationController, AccountController], providers: [AuthService, AuthGuard, PasskeyService], exports: [AuthService, AuthGuard],
})
export class AuthModule {}
