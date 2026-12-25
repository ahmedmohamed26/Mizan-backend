import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsString, IsUUID, Length } from 'class-validator';

export class PasskeyEnrollDto {
  @ApiProperty({ writeOnly: true, minLength: 1, maxLength: 128 })
  @IsString() @Length(1, 128) password!: string;
}
export class PasskeyVerifyDto {
  @ApiProperty() @IsUUID() challengeId!: string;
  @ApiProperty({ type: Object }) @IsObject() credential!: Record<string, unknown>;
}
