import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';

@Module({
  imports: [JwtModule.registerAsync({ inject: [ConfigService], useFactory: (config: ConfigService) => ({
    secret: config.getOrThrow<string>('JWT_SECRET'),
    signOptions: { algorithm: 'HS256', expiresIn: '15m', issuer: 'mizan', audience: 'mizan-mobile' },
  }) })],
  controllers: [AuthController], providers: [AuthService, AuthGuard], exports: [AuthService, AuthGuard],
})
export class AuthModule {}
