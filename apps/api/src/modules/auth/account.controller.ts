import { Body, Controller, Header, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { PublicUserDto } from './auth.dto';
import { AuthGuard, type SessionRequest } from './auth.guard';
import { AuthService } from './auth.service';

export class RenameDto {
  @ApiProperty({ minLength: 2, maxLength: 80 })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(2, 80) name!: string;
}
export class PasswordChangeDto {
  @ApiProperty({ writeOnly: true }) @IsString() @Length(1, 128) currentPassword!: string;
  @ApiProperty({ writeOnly: true, minLength: 12 }) @IsString() @Length(12, 128) newPassword!: string;
}
export class DeleteAccountDto {
  @ApiProperty({ writeOnly: true }) @IsString() @Length(1, 128) password!: string;
}

@ApiTags('Account') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('account')
export class AccountController {
  constructor(private readonly auth: AuthService) {}
  @Patch() @Header('Cache-Control', 'no-store') @ApiOkResponse({ type: PublicUserDto })
  rename(@Req() req: SessionRequest, @Body() body: RenameDto) {
    return this.auth.rename(req.session.user.id, body.name);
  }
  @Post('password') @HttpCode(204) @Throttle({ default: { limit: 5, ttl: 60_000 } }) @ApiNoContentResponse()
  password(@Req() req: SessionRequest, @Body() body: PasswordChangeDto) {
    return this.auth.changePassword(req.session.user.id, req.session.familyId, body.currentPassword, body.newPassword);
  }
  @Post('delete') @HttpCode(204) @Throttle({ default: { limit: 5, ttl: 60_000 } }) @ApiNoContentResponse()
  remove(@Req() req: SessionRequest, @Body() body: DeleteAccountDto) {
    return this.auth.deleteAccount(req.session.user.id, body.password);
  }
}
