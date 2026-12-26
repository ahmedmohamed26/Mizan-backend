import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Body, Controller, Get, Header, HttpCode, HttpException, Inject, Injectable, Module, Param, Post, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { PrismaService } from '../../database/prisma.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';
import { CatalogService, PassportParams, PassportQuery, ProductAnalysisService } from '../products/passport';
import type { ProductFactsDto } from '../products/products.dto';
import { CatalogCoreModule } from '../products/products.module';
import { englishTerms } from './arabic-terms';

export const discoveryCategories = ['breakfast-cereals', 'dairies', 'cheeses', 'yogurts', 'breads', 'pastas', 'rices',
  'legumes', 'biscuits', 'chocolates', 'snacks', 'beverages', 'fruit-juices', 'sauces', 'frozen-foods', 'canned-foods'] as const;
const allergenTags = ['en:milk', 'en:eggs', 'en:fish', 'en:gluten', 'en:soybeans', 'en:nuts', 'en:peanuts', 'en:sesame-seeds',
  'en:celery', 'en:mustard', 'en:crustaceans', 'en:molluscs', 'en:lupin', 'en:sulphur-dioxide-and-sulphites'];
const nutrition = ['low_sugar', 'low_saturated_fat', 'low_salt', 'source_of_fiber'] as const;
const list = () => Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.split(',').filter(Boolean) : value);

export class DiscoveryQuery extends PassportQuery {
  @ApiProperty({ required: false, maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) q?: string;
  @ApiProperty({ required: false, enum: discoveryCategories }) @IsOptional() @IsIn(discoveryCategories) category?: string;
  @ApiProperty({ required: false, description: 'Comma-separated allergen tags to hide when declared' })
  @IsOptional() @list() @IsArray() @ArrayMaxSize(14) @IsIn(allergenTags, { each: true }) without?: string[];
  @ApiProperty({ required: false, description: 'Comma-separated nutrition limits', enum: nutrition })
  @IsOptional() @list() @IsArray() @ArrayMaxSize(4) @IsIn(nutrition, { each: true }) nutrition?: string[];
  @ApiProperty({ required: false, enum: ['relevance', 'popular'] }) @IsOptional() @IsIn(['relevance', 'popular']) sort?: string;
  @ApiProperty({ required: false, description: 'Only products reported on sale in Egypt' })
  @IsOptional() @Transform(({ value }: { value: unknown }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() egypt?: boolean;
  @ApiProperty({ required: false, minimum: 1, maximum: 10 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) page?: number;
}
export class CompareInput {
  @ApiProperty({ type: [String], minItems: 2, maxItems: 3 })
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(3) @ArrayUnique() @IsString({ each: true })
  @Matches(/^(?:[0-9]{8}|[0-9]{12,14})$/, { each: true }) barcodes!: string[];
}

type Values = Partial<Record<'energy-kcal' | 'sugars' | 'saturated-fat' | 'salt' | 'fiber' | 'proteins', number>>;
export interface DiscoveredProduct {
  barcode: string; name: string | null; brand: string | null; quantity: string | null; image: string | null;
  allergens: string[]; traces: string[]; nutrients: Values;
}
interface Page { items: DiscoveredProduct[]; page: number; hasMore: boolean }
/** Source categories by barcode; used for matching and never returned. */
type Categories = Map<string, string[]>;
const valueKeys = ['energy-kcal', 'sugars', 'saturated-fat', 'salt', 'fiber', 'proteins'] as const;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const tags = (value: unknown) => Array.isArray(value)
  ? value.filter((tag): tag is string => typeof tag === 'string' && tag.length <= 150).slice(0, 40) : [];
const entities: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };
const text = (value: unknown, max: number): string | null => typeof value === 'string' && value.trim()
  ? value.trim().replace(/&(?:amp|quot|#39|lt|gt);/g, entity => entities[entity]!).slice(0, max) : null;

const sameName = (name: string | null) => (name ?? '').trim().toLowerCase();
/** At least two thirds of the scanned product's categories; unknown categories cannot be compared. */
export const similar = (wanted: string[], other: string[]) =>
  !wanted.length || wanted.filter(tag => other.includes(tag)).length * 3 >= wanted.length * 2;

/** Search terms never reach the query language: only letters, digits and spaces survive. */
export const plainTerms = (value: string) =>
  value.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').trim().replace(/\s+/g, ' ').toLowerCase();

@Injectable()
export class DiscoveryService {
  private readonly cache = new Map<string, { value: Page; categories: Categories; expires: number }>();
  private requests: number[] = [];
  constructor(@Inject('PRODUCT_FETCH') private readonly get: typeof fetch,
    private readonly db: PrismaService, private readonly catalog: CatalogService,
    private readonly analysis: ProductAnalysisService) {}

  private async upstream(query: string, page: number, popular: boolean, language: 'ar' | 'en'): Promise<Page> {
    return (await this.fetchPage(query, page, popular, language)).value;
  }
  private async fetchPage(query: string, page: number, popular: boolean, language: 'ar' | 'en'): Promise<{ value: Page; categories: Categories }> {
    const key = JSON.stringify([query, page, popular, language]);
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached;
    this.requests = this.requests.filter(time => time > Date.now() - 60_000);
    if (this.requests.length >= 30) throw new HttpException('RATE_LIMITED', 429);
    this.requests.push(Date.now());
    const url = new URL('https://search.openfoodfacts.org/search');
    url.search = new URLSearchParams({ q: query, page: String(page), page_size: '20', langs: 'en',
      fields: 'code,product_name,product_name_en,product_name_ar,brands,quantity,allergens,traces,nutriments,image_front_small_url,categories',
      ...(popular ? { sort_by: '-unique_scans_n' } : {}) }).toString();
    let body: Record<string, unknown>;
    try {
      const response = await this.get(url, { headers: { Accept: 'application/json',
        'User-Agent': 'Loqma/0.1.0 (https://github.com/ahmedmohamed26/Mizan-backend)' },
        signal: AbortSignal.timeout(10_000), redirect: 'error' });
      const raw = await response.text();
      if (!response.ok || raw.length > 1_048_576) throw new Error();
      body = record(JSON.parse(raw));
      if (!Array.isArray(body.hits)) throw new Error();
    } catch { throw new ServiceUnavailableException(); }
    const items = (body.hits as unknown[]).map(hit => this.hit(record(hit), language)).filter(item => item !== null);
    const categories: Categories = new Map((body.hits as unknown[]).map(hit => record(hit))
      .map(hit => [String(hit.code), tags(hit.categories)]));
    const value = { items, page, hasMore: page < 10 && Number(body.page_count) > page };
    if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value!);
    const entry = { value, categories, expires: Date.now() + 300_000 };
    this.cache.set(key, entry);
    return entry;
  }

  private hit(raw: Record<string, unknown>, language: 'ar' | 'en'): DiscoveredProduct | null {
    if (typeof raw.code !== 'string' || !/^(?:[0-9]{8}|[0-9]{12,14})$/.test(raw.code)) return null;
    const name = text(raw['product_name_' + language], 500) ?? text(raw.product_name, 500) ?? text(raw.product_name_en, 500);
    if (!name) return null;
    const facts = record(raw.nutriments), nutrients: Values = {};
    for (const key of valueKeys) {
      const value = facts[key + '_100g'];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= (key === 'energy-kcal' ? 1000 : 100)) {
        nutrients[key] = Number(value.toPrecision(4));
      }
    }
    const brands = Array.isArray(raw.brands) ? raw.brands.filter((brand): brand is string => typeof brand === 'string')
      .map(brand => brand.replace(/^[a-z]{2}:/, '').replaceAll('-', ' ')).join(', ') : raw.brands;
    const image = raw.image_front_small_url;
    return { barcode: raw.code, name, brand: text(brands, 200), quantity: text(raw.quantity, 100),
      image: typeof image === 'string' && /^https:\/\/images\.openfoodfacts\.org\/images\/products\/[\d/]+\/front_[a-z]{2}\.\d+\.200\.jpg$/.test(image) ? image : null,
      allergens: tags(raw.allergens), traces: tags(raw.traces), nutrients };
  }

  private summary(facts: ProductFactsDto): DiscoveredProduct {
    const nutrients: Values = {};
    for (const key of valueKeys) {
      const item = facts.nutrients.find(nutrient => nutrient.key === key);
      if (item) nutrients[key] = item.value;
    }
    return { barcode: facts.barcode, name: facts.name, brand: facts.brand, quantity: facts.quantity,
      image: facts.labelImages.find(link => link.includes('/front_'))?.replace('.400.jpg', '.200.jpg') ?? null,
      allergens: facts.allergens, traces: facts.traces, nutrients };
  }

  /** Stored records cover Arabic names, which the public index cannot search. */
  private async stored(terms: string, language: 'ar' | 'en'): Promise<DiscoveredProduct[]> {
    const rows = await this.db.product.findMany({ take: 10, orderBy: { updatedAt: 'desc' },
      where: { OR: [{ name: { contains: terms, mode: 'insensitive' } }, { brand: { contains: terms, mode: 'insensitive' } }] },
      select: { records: true } });
    return rows.flatMap(row => {
      const facts = (row.records.find(item => item.language === language) ?? row.records[0])?.facts as unknown as ProductFactsDto | undefined;
      return facts?.name ? [this.summary(facts)] : [];
    });
  }

  private matches(item: DiscoveredProduct, query: DiscoveryQuery): boolean {
    if (query.without?.some(tag => item.allergens.includes(tag) || item.traces.includes(tag))) return false;
    return (query.nutrition ?? []).every(rule => {
      const [key, test] = ({ low_sugar: ['sugars', (n: number) => n <= 5], low_saturated_fat: ['saturated-fat', (n: number) => n <= 1.5],
        low_salt: ['salt', (n: number) => n <= 0.3], source_of_fiber: ['fiber', (n: number) => n >= 3] } as const)[rule as typeof nutrition[number]];
      const value = item.nutrients[key];
      // A missing value cannot satisfy a nutrition filter.
      return value !== undefined && test(value);
    });
  }

  async search(query: DiscoveryQuery) {
    const language = query.language ?? 'en', page = query.page ?? 1;
    const terms = plainTerms(query.q ?? ''), english = englishTerms(terms);
    const local = terms && page === 1 && !query.category && !query.egypt
      ? (await this.stored(terms, language)).filter(item => this.matches(item, query)) : [];
    if (terms && english === null) return { items: local, page: 1, hasMore: false, arabicUnsupported: true };
    const clauses = [english ?? '', query.category ? `categories:"en:${query.category}"` : '',
      query.egypt ? 'countries:"en:egypt"' : '',
      ...(query.without ?? []).flatMap(tag => [`NOT allergens:"${tag}"`, `NOT traces:"${tag}"`]),
      ...(query.nutrition ?? []).map(rule => ({ low_sugar: 'nutriments.sugars_100g:[0 TO 5]',
        low_saturated_fat: 'nutriments.saturated-fat_100g:[0 TO 1.5]', low_salt: 'nutriments.salt_100g:[0 TO 0.3]',
        source_of_fiber: 'nutriments.fiber_100g:[3 TO 100]' })[rule]!)].filter(Boolean);
    if (!terms && !query.category && !query.egypt) clauses.unshift('countries:"en:egypt"');
    const remote = await this.upstream(clauses.join(' '), page, query.sort === 'popular' || !terms, language);
    const seen = new Set(local.map(item => item.barcode));
    return { ...remote, arabicUnsupported: false,
      items: [...local, ...remote.items.filter(item => !seen.has(item.barcode) && this.matches(item, query))] };
  }

  async alternatives(barcode: string, language: 'ar' | 'en') {
    const product = await this.catalog.get(barcode, language), base = this.summary(product);
    if (!product.categoryTag || product.analysisKind !== 'food') return { product: base, category: null, items: [] };
    // One tag can be far too broad: a chocolate spread and a jam share "sweet spreads".
    const own = await this.fetchPage(`code:"${barcode}"`, 1, false, language);
    const wanted = own.categories.get(barcode) ?? [], names = new Set([base.name, ...own.value.items.filter(item => item.barcode === barcode).map(item => item.name)].map(sameName));
    const collect = async (query: string) => {
      const found = await this.fetchPage(query, 1, true, language);
      return found.value.items.filter(item => !names.has(sameName(item.name)) && similar(wanted, found.categories.get(item.barcode) ?? []));
    };
    const specific = wanted.filter(tag => /^en:[a-z0-9-]{2,80}$/.test(tag)).slice(-3);
    let ranked = this.rank(base, await collect(`categories:"${product.categoryTag}" countries:"en:egypt"`));
    if (ranked.length < 3) {
      const wide = this.rank(base, await collect((specific.length ? specific : [product.categoryTag]).map(tag => `categories:"${tag}"`).join(' ')));
      ranked = [...ranked, ...wide.filter(item => !ranked.some(other => other.barcode === item.barcode))];
    }
    return { product: base, category: product.categoryTag, items: ranked.slice(0, 8) };
  }
  /** Keeps only products with a documented per-100 improvement; never a safety verdict. */
  private rank(base: DiscoveredProduct, items: DiscoveredProduct[]) {
    return items.filter(item => item.barcode !== base.barcode).map(item => {
      const reasons: string[] = [], tradeoffs: string[] = [];
      for (const key of ['sugars', 'saturated-fat', 'salt', 'fiber'] as const) {
        const before = base.nutrients[key], after = item.nutrients[key];
        if (before === undefined || after === undefined) continue;
        const minimum = key === 'salt' ? 0.1 : 1, gain = key === 'fiber' ? after - before : before - after;
        if (gain >= minimum) reasons.push(key); else if (gain <= -minimum) tradeoffs.push(key);
      }
      return { ...item, reasons, tradeoffs, addedAllergens: item.allergens.filter(tag => !base.allergens.includes(tag)) };
    }).filter(item => item.reasons.length > item.tradeoffs.length)
      .sort((a, b) => (b.reasons.length - b.tradeoffs.length) - (a.reasons.length - a.tradeoffs.length) || a.addedAllergens.length - b.addedAllergens.length);
  }

  async compare(barcodes: string[], language: 'ar' | 'en') {
    const products = await Promise.all(barcodes.map(code => this.catalog.get(code, language)));
    const comparable = products.every(item => item.nutritionBasis !== 'unknown' && item.nutritionBasis === products[0]!.nutritionBasis);
    const best: Record<string, string[]> = {};
    if (comparable) {
      for (const key of ['sugars', 'saturated-fat', 'salt', 'fiber', 'proteins'] as const) {
        const values = products.map(item => this.summary(item).nutrients[key]);
        if (values.some(value => value === undefined)) continue;
        const target = ['fiber', 'proteins'].includes(key) ? Math.max(...values as number[]) : Math.min(...values as number[]);
        if (values.every(value => value === target)) continue;
        best[key] = products.filter((_, index) => values[index] === target).map(item => item.barcode);
      }
    }
    return { comparable, basis: comparable ? products[0]!.nutritionBasis : 'unknown', best,
      products: products.map(item => ({ ...this.summary(item), ingredients: item.ingredients,
        assessment: this.analysis.assess(item, { profiles: [] }).assessment })) };
  }
}

@ApiTags('Discovery') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('discovery')
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}
  @Get('search') @Header('Cache-Control', 'no-store') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  search(@Query() query: DiscoveryQuery) { return this.discovery.search(query); }
  @Get('alternatives/:barcode') @Header('Cache-Control', 'no-store') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  alternatives(@Param() params: PassportParams, @Query() query: PassportQuery) {
    return this.discovery.alternatives(params.barcode, query.language ?? 'en');
  }
  @Post('compare') @HttpCode(200) @Header('Cache-Control', 'no-store') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  compare(@Body() body: CompareInput, @Query() query: PassportQuery) {
    return this.discovery.compare(body.barcodes, query.language ?? 'en');
  }
}
@Module({ imports: [AuthModule, CatalogCoreModule], controllers: [DiscoveryController], providers: [DiscoveryService, ProductAnalysisService] })
export class DiscoveryModule {}
