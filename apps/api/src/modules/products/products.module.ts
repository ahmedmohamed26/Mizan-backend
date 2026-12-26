import { BadRequestException, Controller, Get, Header, HttpException, Inject, Injectable, Module, NotFoundException, Param, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, Matches } from 'class-validator';
import { AuthModule } from '../auth/auth.module';
import { AuthGuard } from '../auth/auth.guard';

export class BarcodeParams {
  @ApiProperty({ description: 'EAN/UPC/GTIN barcode', pattern: '^(?:[0-9]{8}|[0-9]{12,14})$' })
  @Matches(/^(?:[0-9]{8}|[0-9]{12,14})$/) barcode!: string;
}
export class ProductQuery {
  @ApiProperty({ enum: ['ar','en'], required: false })
  @IsOptional() @IsIn(['ar','en']) language?: 'ar'|'en';
}
export class NutrientDto {
  @ApiProperty() key!: string;
  @ApiProperty() value!: number;
  @ApiProperty({ enum:['g','kcal'] }) unit!: string;
}
export class ProductFactsDto {
  @ApiProperty() isBeverage!: boolean;
  @ApiProperty({nullable:true}) category!: string|null;
  @ApiProperty({enum:['100g','100ml','unknown']}) nutritionBasis!: string;
  @ApiProperty({nullable:true}) servingSize!: string|null;
  @ApiProperty({type:[NutrientDto]}) servingNutrients!: NutrientDto[];
  @ApiProperty({type:[String]}) allergens!: string[];
  @ApiProperty({type:[String]}) traces!: string[];
  @ApiProperty({enum:['food','unsupported','unknown']}) analysisKind!: string;
  @ApiProperty() barcode!: string;
  @ApiProperty({ nullable:true }) name!: string|null;
  @ApiProperty({ nullable:true }) brand!: string|null;
  @ApiProperty({ nullable:true }) quantity!: string|null;
  @ApiProperty({ nullable:true }) ingredients!: string|null;
  @ApiProperty({ type:[NutrientDto] }) nutrients!: NutrientDto[];
  @ApiProperty({ type:[String] }) labelImages!: string[];
  @ApiProperty({ enum:['Open Food Facts'] }) source!: string;
  @ApiProperty() sourceUrl!: string;
  @ApiProperty({ enum:['ODbL'] }) license!: string;
}
type FetchProduct = typeof fetch;
@Injectable()
export class ProductLookupService {
  private readonly cache = new Map<string,{ value:ProductFactsDto|null; expires:number }>();
  private readonly pending = new Map<string,Promise<ProductFactsDto>>();
  private requests: number[]=[];
  constructor(@Inject('PRODUCT_FETCH') private readonly get: FetchProduct) {}

  async lookup(barcode:string,language:'ar'|'en'='en'):Promise<ProductFactsDto> {
    if(!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(barcode)) throw new BadRequestException();
    const key=barcode+':'+language;
    const cached=this.cache.get(key);
    if(cached && cached.expires>Date.now()) {
      if(!cached.value) throw new NotFoundException();
      return cached.value;
    }
    const existing=this.pending.get(key);
    if(existing) return existing;
    const operation=this.load(barcode,language,key);
    this.pending.set(key,operation);
    try {return await operation;} finally {this.pending.delete(key);}
  }
  private remember(key:string,value:ProductFactsDto|null) {
    if(this.cache.size>=100) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key,{value,expires:Date.now()+300_000});
  }
  private async load(barcode:string,language:'ar'|'en',key:string):Promise<ProductFactsDto> {
    this.requests=this.requests.filter(time=>time>Date.now()-60_000);
    if(this.requests.length>=12) throw new HttpException('RATE_LIMITED',429);
    this.requests.push(Date.now());
    const fields=['code','product_name','product_name_ar','product_name_en','brands','quantity',
      'ingredients_text','ingredients_text_ar','ingredients_text_en','nutriments','nutrition','selected_images',
      'categories','categories_tags','allergens_tags','traces_tags','serving_size','nutrition_data_per'];
    const url='https://world.openfoodfacts.org/api/v3.6/product/'+barcode+'.json?fields='+fields.join(',');
    let raw:Record<string,unknown>;
    try {
      const response=await this.get(url,{headers:{
        'User-Agent':'Loqma/0.1.0 (https://github.com/ahmedmohamed26/Mizan-backend)',
        Accept:'application/json',
      },signal:AbortSignal.timeout(10_000),redirect:'error'});
      if(response.status===404) {
        this.remember(key,null);throw new NotFoundException();
      }
      if(!response.ok) throw new ServiceUnavailableException();
      const reader=response.body?.getReader();
      if(!reader) throw new ServiceUnavailableException();
      const chunks:Uint8Array[]=[];let length=0;
      try {
        for(;;) {
          const result=await reader.read();
          if(result.done) break;
          length+=result.value.length;
          if(length>1_048_576) {await reader.cancel();throw new ServiceUnavailableException();}
          chunks.push(result.value);
        }
      } finally {reader.releaseLock();}
      raw=JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string,unknown>;
    } catch(error) {
      if(error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException();
    }
    if(!raw.product || typeof raw.product!=='object' || Array.isArray(raw.product)) {
      if(raw.status==='failure' || raw.status===0) {this.remember(key,null);throw new NotFoundException();}
      throw new ServiceUnavailableException();
    }
    const product=raw.product as Record<string,unknown>;
    const record=(v:unknown):Record<string,unknown> =>
      v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,unknown> : {};
    const normalized=(s:string)=>s.replace(/^0+/,'');
    if(typeof product.code==='string' && normalized(product.code)!==normalized(barcode)) {
      throw new ServiceUnavailableException();
    }
    const images=record(product.selected_images);
    const labelImages:string[]=[];
    for(const kind of ['front','ingredients','nutrition']) {
      const display=record(record(images[kind]).display);
      for(const link of [display[language],display.en,display.ar,...Object.values(display)]) {
        if(typeof link!=='string') continue;
        const match=/^https:\/\/images\.openfoodfacts\.org\/images\/products\/([\d/]+)\/(front|ingredients|nutrition)_[a-z]{2}\.\d+\.400\.jpg$/.exec(link);
        if(match && match[2]===kind && normalized(match[1]!.replaceAll('/',''))===normalized(barcode)) {
          labelImages.push(link);
          break;
        }
      }
    }
    const aggregate=record(record(product.nutrition).aggregated_set);
    const facts=aggregate.preparation==='as_sold' && ['100g','100ml'].includes(String(aggregate.per))
      ? record(aggregate.nutrients) : {};
    const text=(value:unknown,max=8000):string|null=> typeof value==='string' && value.trim() ? value.trim().slice(0,max):null;
    const nutrition=product.nutriments && typeof product.nutriments==='object' ? product.nutriments as Record<string,unknown> : {};
    const tags=(v:unknown):string[] => Array.isArray(v) ? v.filter((s):s is string => typeof s==='string' && s.length<=150).slice(0,40) : [];
    const categories=tags(product.categories_tags);
    const unsupported=categories.some(c=>/^[a-z]{2}:(baby-|infant-|food-supplements|dietary-supplements|alcoholic-beverages|non-food|pet-food|cosmetic|cleaning|medical)/.test(c));
    const basis=['100g','100ml'].includes(String(aggregate.per)) && aggregate.preparation==='as_sold'
      ? String(aggregate.per) : 'unknown';
    const serving=Array.isArray(record(product.nutrition).input_sets)
      ? (record(product.nutrition).input_sets as unknown[]).map(record).find(s=>s.per==='serving' && s.preparation==='as_sold')
      : undefined;
    const servingFacts=record(serving?.nutrients);
    const servingSize=text(product.serving_size,200) ??
      (typeof serving?.per_quantity==='number' && serving.per_quantity>0 && serving.per_quantity<=10000 &&
      ['g','ml'].includes(String(serving.per_unit)) ? String(serving.per_quantity)+' '+String(serving.per_unit) : null);
    const servingNutrients:NutrientDto[]=[];
    const nutrients:NutrientDto[]=[];
    for(const nutrient of ['energy-kcal','fat','saturated-fat','carbohydrates','sugars','fiber','proteins','salt','sodium']) {
      const item=record(facts[nutrient]);
      const unit=nutrient==='energy-kcal'?'kcal':'g';
      const value=item.unit===unit && !item.modifier && item.source!=='estimate' ? item.value : nutrition[nutrient+'_100g'];
      if(typeof value==='number' && Number.isFinite(value) && value>=0 && value<=(unit==='g'?100:1000)) {
        nutrients.push({key:nutrient,value,unit});
      }
      const portion=record(servingFacts[nutrient]);
      const amount=portion.unit===unit && !portion.modifier && portion.source!=='estimate'
        ? portion.value : nutrition[nutrient+'_serving'];
      if(servingSize && typeof amount==='number' && Number.isFinite(amount) && amount>=0 && amount<=10000) {
        servingNutrients.push({key:nutrient,value:amount,unit});
      }
    }
    const result:ProductFactsDto={
      isBeverage:categories.includes('en:beverages'),
      category:text(product.categories,1000) ?? (categories.filter(c=>c.startsWith('en:')).slice(-1).map(c=>c.slice(3).replaceAll('-',' ')).join('') || null),nutritionBasis:basis,servingSize,servingNutrients,
      allergens:tags(product.allergens_tags),traces:tags(product.traces_tags),
      analysisKind:unsupported?'unsupported':categories.length?'food':'unknown',
      barcode,name:text(product['product_name_'+language],500)??text(product.product_name,500)??text(product.product_name_en,500),
      brand:text(product.brands,500),quantity:text(product.quantity,200),
      labelImages,
      ingredients:text(product['ingredients_text_'+language])??text(product.ingredients_text)??text(product.ingredients_text_en)??text(product.ingredients_text_ar),
      nutrients,source:'Open Food Facts',sourceUrl:'https://world.openfoodfacts.org/product/'+barcode,license:'ODbL',
    };
    this.remember(key,result);return result;
  }
}
@ApiTags('Products') @ApiBearerAuth()
@UseGuards(AuthGuard) @Controller('products')
export class ProductsController {
  constructor(private readonly products:ProductLookupService) {}
  @Get('barcode/:barcode') @Header('Cache-Control','no-store')
  @Throttle({default:{limit:20,ttl:60_000}})
  @ApiOkResponse({type:ProductFactsDto})
  lookup(@Param() params:BarcodeParams,@Query() query:ProductQuery) {
    return this.products.lookup(params.barcode,query.language??'en');
  }
}
@Module({
  imports:[AuthModule],controllers:[ProductsController],
  providers:[{provide:'PRODUCT_FETCH',useValue:fetch},ProductLookupService],
})
export class ProductsModule {}

