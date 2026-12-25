import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PasskeyService } from './passkey.service';
import { PasskeyEnrollDto, PasskeyVerifyDto } from './passkey.dto';
import { AuthGuard, SessionRequest } from './auth.guard';

@ApiTags('Passkeys')
@Controller('auth/passkeys')

@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class PasskeyController {
  constructor(private readonly keys: PasskeyService) {}
  @Header('Cache-Control', 'no-store')
  @Post('register/options') @HttpCode(200) @UseGuards(AuthGuard) @ApiBearerAuth()
  registerOptions(@Req() req: SessionRequest, @Body() body: PasskeyEnrollDto) {
    return this.keys.enrollOptions(req.session.user, body.password);
  }
  @Header('Cache-Control', 'no-store')
  @Post('register/verify') @HttpCode(200) @UseGuards(AuthGuard) @ApiBearerAuth()
  registerVerify(@Req() req: SessionRequest, @Body() body: PasskeyVerifyDto) {
    return this.keys.enrollVerify(req.session.user.id, body);
  }
  @Header('Cache-Control', 'no-store')
  @Post('login/options') @HttpCode(200)
  loginOptions() { return this.keys.loginOptions(); }
  @Header('Cache-Control', 'no-store')
  @Post('login/verify') @HttpCode(200)
  loginVerify(@Body() body: PasskeyVerifyDto) { return this.keys.loginVerify(body); }
  @Header('Cache-Control', 'no-store')
  @Get() @UseGuards(AuthGuard) @ApiBearerAuth()
  list(@Req() req: SessionRequest) { return this.keys.list(req.session.user.id); }
  @Header('Cache-Control', 'no-store')
  @Delete(':id') @HttpCode(204) @UseGuards(AuthGuard) @ApiBearerAuth()
  remove(@Req() req: SessionRequest, @Param('id') id: string) {
    return this.keys.remove(req.session.user.id, id.slice(0, 2048));
  }
}
