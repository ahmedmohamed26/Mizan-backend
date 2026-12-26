import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Injectable, Module, NotFoundException, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { Prisma, ProductContribution } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuthGuard, type SessionRequest } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';

const Trim = () => Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value);
export class ContributionFields {
  @ApiProperty() @Trim() @IsString() @Length(2, 200) name!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(200) brand!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(80) quantity!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(4000) ingredients!: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(500) note!: string;
}
export class ContributionInput extends ContributionFields {
  @ApiProperty() @Matches(/^(?:[0-9]{8}|[0-9]{12,14})$/) barcode!: string;
}
export class ContributionId { @ApiProperty() @IsUUID() id!: string; }
const view = ({ userId: _userId, ...value }: ProductContribution) => { void _userId; return value; };

/** GTIN mod-10 check digit, so a mistyped barcode is caught before review. */
export function validGtin(code: string): boolean {
  const digits = [...code].map(Number), check = digits.pop()!;
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 ? 1 : 3), 0);
  return (10 - sum % 10) % 10 === check;
}

@Injectable()
export class ContributionsService {
  constructor(private readonly db: PrismaService) {}
  async list(userId: string) {
    return (await this.db.productContribution.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 100 })).map(view);
  }
  async create(userId: string, input: ContributionInput) {
    if (await this.db.productContribution.count({ where: { userId } }) >= 100) throw new ConflictException();
    try { return view(await this.db.productContribution.create({ data: { ...input, userId } })); }
    catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException();
      throw error;
    }
  }
  async update(userId: string, id: string, input: ContributionFields) {
    // Reviewed entries are immutable, and other accounts' entries are not found.
    const result = await this.db.productContribution.updateMany({ where: { id, userId, status: 'pending_review' }, data: input });
    if (!result.count) throw new NotFoundException();
    return view(await this.db.productContribution.findUniqueOrThrow({ where: { id } }));
  }
  async remove(userId: string, id: string) {
    const result = await this.db.productContribution.deleteMany({ where: { id, userId, status: 'pending_review' } });
    if (!result.count) throw new NotFoundException();
  }
}
@ApiTags('Contributions') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('contributions')
export class ContributionsController {
  constructor(private readonly contributions: ContributionsService) {}
  @Get() @Header('Cache-Control', 'no-store')
  list(@Req() req: SessionRequest) { return this.contributions.list(req.session.user.id); }
  @Post() @Header('Cache-Control', 'no-store') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@Req() req: SessionRequest, @Body() body: ContributionInput) {
    if (!validGtin(body.barcode)) throw new BadRequestException();
    return this.contributions.create(req.session.user.id, body);
  }
  @Put(':id') @Header('Cache-Control', 'no-store')
  update(@Req() req: SessionRequest, @Param() params: ContributionId, @Body() body: ContributionFields) {
    return this.contributions.update(req.session.user.id, params.id, body);
  }
  @Delete(':id') @HttpCode(204)
  remove(@Req() req: SessionRequest, @Param() params: ContributionId) {
    return this.contributions.remove(req.session.user.id, params.id);
  }
}
@Module({ imports: [AuthModule], controllers: [ContributionsController], providers: [ContributionsService] })
export class ContributionsModule {}
