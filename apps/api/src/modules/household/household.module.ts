import { Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Injectable, Module, NotFoundException, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { FamilyMember, UserPreferences } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuthGuard, type SessionRequest } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';

const Trim = () => Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);

export class HouseholdPreferencesDto {
  @ApiProperty({ maxLength: 200 }) @Trim() @IsString() @MaxLength(200) diet!: string;
  @ApiProperty({ maxLength: 200 }) @Trim() @IsString() @MaxLength(200) allergies!: string;
  @ApiProperty({ maxLength: 200 }) @Trim() @IsString() @MaxLength(200) avoid!: string;
  @ApiProperty({ nullable: true, description: 'Weekly budget in EGP' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) budgetEgp?: number | null;
}
export class FamilyMemberInput {
  @ApiProperty({ minLength: 2, maxLength: 80 }) @Trim() @IsString() @Length(2, 80) name!: string;
  @ApiProperty({ enum: ['infant', 'child', 'teen', 'adult', 'senior'] })
  @IsIn(['infant', 'child', 'teen', 'adult', 'senior']) ageGroup!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(200) diet!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(200) allergies!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(200) avoid!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(200) shopping!: string;
}
export class MemberId { @ApiProperty() @IsUUID() id!: string; }

const preferencesView = (value: UserPreferences | null) => ({
  diet: value?.diet ?? '', allergies: value?.allergies ?? '', avoid: value?.avoid ?? '',
  budgetEgp: value?.budgetPiastres == null ? null : value.budgetPiastres / 100,
});
const memberView = ({ id, name, ageGroup, diet, allergies, avoid, shopping }: FamilyMember) =>
  ({ id, name, ageGroup, diet, allergies, avoid, shopping });

@Injectable()
export class HouseholdService {
  constructor(private readonly db: PrismaService) {}
  async get(userId: string) {
    const [preferences, members] = await Promise.all([
      this.db.userPreferences.findUnique({ where: { userId } }),
      this.db.familyMember.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { preferences: preferencesView(preferences), members: members.map(memberView) };
  }
  async savePreferences(userId: string, { budgetEgp, ...text }: HouseholdPreferencesDto) {
    const data = { ...text, budgetPiastres: budgetEgp == null ? null : Math.round(budgetEgp * 100) };
    return preferencesView(await this.db.userPreferences.upsert({
      where: { userId }, create: { userId, ...data }, update: data,
    }));
  }
  async addMember(userId: string, input: FamilyMemberInput) {
    if (await this.db.familyMember.count({ where: { userId } }) >= 19) throw new ConflictException();
    return memberView(await this.db.familyMember.create({ data: { ...input, userId } }));
  }
  async updateMember(userId: string, id: string, input: FamilyMemberInput) {
    const result = await this.db.familyMember.updateMany({ where: { id, userId }, data: input });
    if (!result.count) throw new NotFoundException();
    return { id, ...input };
  }
  async removeMember(userId: string, id: string) {
    const result = await this.db.familyMember.deleteMany({ where: { id, userId } });
    if (!result.count) throw new NotFoundException();
  }
}

@ApiTags('Household') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('household')
export class HouseholdController {
  constructor(private readonly household: HouseholdService) {}
  @Get() @Header('Cache-Control', 'no-store')
  get(@Req() req: SessionRequest) { return this.household.get(req.session.user.id); }
  @Put('preferences') @Header('Cache-Control', 'no-store')
  preferences(@Req() req: SessionRequest, @Body() body: HouseholdPreferencesDto) {
    return this.household.savePreferences(req.session.user.id, body);
  }
  @Post('members') @Header('Cache-Control', 'no-store')
  add(@Req() req: SessionRequest, @Body() body: FamilyMemberInput) {
    return this.household.addMember(req.session.user.id, body);
  }
  @Put('members/:id') @Header('Cache-Control', 'no-store')
  update(@Req() req: SessionRequest, @Param() params: MemberId, @Body() body: FamilyMemberInput) {
    return this.household.updateMember(req.session.user.id, params.id, body);
  }
  @Delete('members/:id') @HttpCode(204)
  remove(@Req() req: SessionRequest, @Param() params: MemberId) {
    return this.household.removeMember(req.session.user.id, params.id);
  }
}

@Module({ imports: [AuthModule], controllers: [HouseholdController], providers: [HouseholdService] })
export class HouseholdModule {}
