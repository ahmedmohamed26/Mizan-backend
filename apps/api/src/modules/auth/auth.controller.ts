import { Body, Controller, Get, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { AuthGuard, SessionRequest } from './auth.guard';
import { LoginDto, PublicUserDto, RefreshDto, RegisterDto, SessionDto } from './auth.dto';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: SessionDto })
  register(@Body() body: RegisterDto): Promise<SessionDto> { return this.auth.register(body); }

  @Post('login') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: SessionDto })
  login(@Body() body: LoginDto): Promise<SessionDto> { return this.auth.login(body); }

  @Post('refresh') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: SessionDto })
  refresh(@Body() body: RefreshDto): Promise<SessionDto> { return this.auth.refresh(body.refreshToken); }

  @Get('me') @UseGuards(AuthGuard) @ApiBearerAuth()
  @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: PublicUserDto })
  me(@Req() request: SessionRequest): PublicUserDto { return request.session.user; }

  @Post('logout') @HttpCode(204) @UseGuards(AuthGuard) @ApiBearerAuth() @ApiNoContentResponse()
  logout(@Req() request: SessionRequest): Promise<void> {
    return this.auth.logout(request.session.user.id, request.session.familyId);
  }
}
