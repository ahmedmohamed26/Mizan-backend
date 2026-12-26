import { Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Injectable, Module, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { PrismaService } from '../../database/prisma.service';
import { AuthGuard, type SessionRequest } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';
import { CatalogService, PassportParams, PassportQuery } from '../products/passport';
import type { ProductFactsDto } from '../products/products.dto';
import { CatalogCoreModule } from '../products/products.module';

type Language = 'ar' | 'en';
export class BasketItemInput {
  @ApiProperty({ minimum: 1, maximum: 99 }) @IsInt() @Min(1) @Max(99) quantity!: number;
  @ApiProperty({ nullable: true, description: 'Price the shopper entered, in EGP' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) priceEgp?: number | null;
  @ApiProperty() @IsBoolean() checked!: boolean;
}
export class SavedInput {
  @ApiProperty() @IsBoolean() favorite!: boolean;
  @ApiProperty() @IsBoolean() followed!: boolean;
}

@Injectable()
export class ShoppingService {
  constructor(private readonly db: PrismaService, private readonly catalog: CatalogService) {}

  /** Ensures a real catalog record exists; unknown barcodes stay NOT_FOUND. */
  private async known(barcode: string, language: Language) {
    if (!await this.db.product.findUnique({ where: { barcode }, select: { barcode: true } })) {
      await this.catalog.get(barcode, language);
    }
  }
  private async summaries(barcodes: string[], language: Language) {
    const records = await this.db.productRecord.findMany({ where: { barcode: { in: barcodes } } });
    return new Map(barcodes.map(barcode => {
      const own = records.filter(record => record.barcode === barcode);
      const facts = (own.find(record => record.language === language) ?? own[0])?.facts as unknown as ProductFactsDto | undefined;
      return [barcode, {
        barcode, name: facts?.name ?? null, brand: facts?.brand ?? null, quantity: facts?.quantity ?? null,
        image: facts?.labelImages?.find(link => link.includes('/front_')) ?? null,
        allergens: facts?.allergens ?? [], traces: facts?.traces ?? [],
      }];
    }));
  }

  async scans(userId: string, language: Language) {
    const rows = await this.db.productScan.findMany({ where: { userId }, orderBy: { scannedAt: 'desc' }, take: 20 });
    const products = await this.summaries(rows.map(row => row.barcode), language);
    return rows.map(row => ({ product: products.get(row.barcode)!, scannedAt: row.scannedAt }));
  }
  async recordScan(userId: string, barcode: string, language: Language) {
    await this.known(barcode, language);
    const scannedAt = new Date();
    await this.db.productScan.upsert({ where: { userId_barcode: { userId, barcode } },
      create: { userId, barcode, scannedAt }, update: { scannedAt } });
  }
  async clearScans(userId: string) { await this.db.productScan.deleteMany({ where: { userId } }); }

  async basket(userId: string, language: Language) {
    const [rows, preferences] = await Promise.all([
      this.db.basketItem.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { barcode: 'asc' }] }),
      this.db.userPreferences.findUnique({ where: { userId }, select: { budgetPiastres: true } }),
    ]);
    const products = await this.summaries(rows.map(row => row.barcode), language);
    const total = rows.reduce((sum, row) => sum + (row.pricePiastres ?? 0) * row.quantity, 0);
    const budget = preferences?.budgetPiastres ?? null;
    return {
      items: rows.map(row => ({
        product: products.get(row.barcode)!, quantity: row.quantity, checked: row.checked,
        priceEgp: row.pricePiastres === null ? null : row.pricePiastres / 100,
      })),
      totalEgp: total / 100, unpricedCount: rows.filter(row => row.pricePiastres === null).length,
      budgetEgp: budget === null ? null : budget / 100,
      remainingEgp: budget === null ? null : (budget - total) / 100,
    };
  }
  async saveBasketItem(userId: string, barcode: string, input: BasketItemInput, language: Language) {
    await this.known(barcode, language);
    const existing = await this.db.basketItem.findUnique({ where: { userId_barcode: { userId, barcode } }, select: { barcode: true } });
    if (!existing && await this.db.basketItem.count({ where: { userId } }) >= 100) throw new ConflictException();
    const data = { quantity: input.quantity, checked: input.checked,
      pricePiastres: input.priceEgp == null ? null : Math.round(input.priceEgp * 100) };
    await this.db.basketItem.upsert({ where: { userId_barcode: { userId, barcode } },
      create: { userId, barcode, ...data }, update: data });
    return this.basket(userId, language);
  }
  async removeBasketItem(userId: string, barcode: string, language: Language) {
    await this.db.basketItem.deleteMany({ where: { userId, barcode } });
    return this.basket(userId, language);
  }
  async clearChecked(userId: string, language: Language) {
    await this.db.basketItem.deleteMany({ where: { userId, checked: true } });
    return this.basket(userId, language);
  }

  async saved(userId: string, language: Language) {
    const rows = await this.db.savedProduct.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
    const products = await this.summaries(rows.map(row => row.barcode), language);
    return rows.map(row => ({ product: products.get(row.barcode)!, favorite: row.favorite, followed: row.followed }));
  }
  async save(userId: string, barcode: string, input: SavedInput, language: Language) {
    const key = { userId_barcode: { userId, barcode } };
    if (!input.favorite && !input.followed) {
      await this.db.savedProduct.deleteMany({ where: { userId, barcode } });
      return { barcode, favorite: false, followed: false };
    }
    await this.known(barcode, language);
    const existing = await this.db.savedProduct.findUnique({ where: key });
    if (!existing && await this.db.savedProduct.count({ where: { userId } }) >= 200) throw new ConflictException();
    // Updates are compared within one language so a translation is not a change.
    const data = { favorite: input.favorite, followed: input.followed,
      language: existing?.followed ? existing.language : language };
    await this.db.savedProduct.upsert({ where: key, create: { userId, barcode, ...data }, update: data });
    return { barcode, favorite: input.favorite, followed: input.followed };
  }

  async updates(userId: string, language: Language) {
    const [rows, unread] = await Promise.all([
      this.db.productUpdate.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.db.productUpdate.count({ where: { userId, readAt: null } }),
    ]);
    const products = await this.summaries([...new Set(rows.map(row => row.barcode))], language);
    return { unread, items: rows.map(row => ({ id: row.id, product: products.get(row.barcode)!, field: row.field,
      before: row.before, after: row.after, read: row.readAt !== null, createdAt: row.createdAt })) };
  }
  async readUpdates(userId: string) {
    await this.db.productUpdate.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  }
  /** Refreshes the oldest followed records, within the shared source budget. */
  async checkUpdates(userId: string) {
    const followed = await this.db.savedProduct.findMany({ where: { userId, followed: true },
      select: { barcode: true, language: true, product: { select: { records: { select: { language: true, fetchedAt: true } } } } } });
    const oldest = followed.map(item => ({ ...item,
      at: item.product.records.find(record => record.language === item.language)?.fetchedAt.getTime() ?? 0 }))
      .sort((a, b) => a.at - b.at).slice(0, 5);
    let checked = 0;
    for (const item of oldest) {
      try {
        if (!(await this.catalog.get(item.barcode, item.language as Language)).stale) checked++;
      } catch { /* One unavailable record must not hide the others. */ }
    }
    return { followed: followed.length, checked, failed: oldest.length - checked };
  }
}

const language = (query: PassportQuery): Language => query.language ?? 'en';

@ApiTags('Scan history') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('scans')
export class ScansController {
  constructor(private readonly shopping: ShoppingService) {}
  @Get() @Header('Cache-Control', 'no-store')
  list(@Req() req: SessionRequest, @Query() query: PassportQuery) { return this.shopping.scans(req.session.user.id, language(query)); }
  @Put(':barcode') @HttpCode(204)
  record(@Req() req: SessionRequest, @Param() params: PassportParams, @Query() query: PassportQuery) {
    return this.shopping.recordScan(req.session.user.id, params.barcode, language(query));
  }
  @Delete() @HttpCode(204)
  clear(@Req() req: SessionRequest) { return this.shopping.clearScans(req.session.user.id); }
}
@ApiTags('Basket') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('basket')
export class BasketController {
  constructor(private readonly shopping: ShoppingService) {}
  @Get() @Header('Cache-Control', 'no-store')
  get(@Req() req: SessionRequest, @Query() query: PassportQuery) { return this.shopping.basket(req.session.user.id, language(query)); }
  @Put(':barcode') @Header('Cache-Control', 'no-store')
  save(@Req() req: SessionRequest, @Param() params: PassportParams, @Query() query: PassportQuery, @Body() body: BasketItemInput) {
    return this.shopping.saveBasketItem(req.session.user.id, params.barcode, body, language(query));
  }
  @Delete('checked') @Header('Cache-Control', 'no-store')
  clear(@Req() req: SessionRequest, @Query() query: PassportQuery) { return this.shopping.clearChecked(req.session.user.id, language(query)); }
  @Delete(':barcode') @Header('Cache-Control', 'no-store')
  remove(@Req() req: SessionRequest, @Param() params: PassportParams, @Query() query: PassportQuery) {
    return this.shopping.removeBasketItem(req.session.user.id, params.barcode, language(query));
  }
}
@ApiTags('Saved products') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('saved')
export class SavedController {
  constructor(private readonly shopping: ShoppingService) {}
  @Get() @Header('Cache-Control', 'no-store')
  list(@Req() req: SessionRequest, @Query() query: PassportQuery) { return this.shopping.saved(req.session.user.id, language(query)); }
  @Put(':barcode') @Header('Cache-Control', 'no-store')
  save(@Req() req: SessionRequest, @Param() params: PassportParams, @Query() query: PassportQuery, @Body() body: SavedInput) {
    return this.shopping.save(req.session.user.id, params.barcode, body, language(query));
  }
}
@ApiTags('Product updates') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('updates')
export class UpdatesController {
  constructor(private readonly shopping: ShoppingService) {}
  @Get() @Header('Cache-Control', 'no-store')
  list(@Req() req: SessionRequest, @Query() query: PassportQuery) { return this.shopping.updates(req.session.user.id, language(query)); }
  @Post('read') @HttpCode(204)
  read(@Req() req: SessionRequest) { return this.shopping.readUpdates(req.session.user.id); }
  @Post('check') @HttpCode(200) @Header('Cache-Control', 'no-store') @Throttle({ default: { limit: 3, ttl: 60_000 } })
  check(@Req() req: SessionRequest) { return this.shopping.checkUpdates(req.session.user.id); }
}
@Module({ imports: [AuthModule, CatalogCoreModule], providers: [ShoppingService],
  controllers: [ScansController, BasketController, SavedController, UpdatesController] })
export class ShoppingModule {}
