import { Body, Controller, Get, Header, HttpCode, Inject, Injectable, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, ValidateNested } from 'class-validator';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuthGuard, type SessionRequest } from '../auth/auth.guard';
import type {ProductLookupService} from './products.module';
import {ProductFactsDto} from './products.dto';
import {changedFacts} from './fact-changes';

export class PassportParams {
  @ApiProperty() @Matches(/^(?:[0-9]{8}|[0-9]{12,14})$/) barcode!:string;
}
export class PassportQuery {
  @ApiProperty({enum:['ar','en'],required:false}) @IsOptional() @IsIn(['ar','en']) language?:'ar'|'en';
}
export class ReportInput {
  @ApiProperty({enum:['name','ingredients','allergens','nutrition','price','other']})
  @IsIn(['name','ingredients','allergens','nutrition','price','other']) field!:string;
  @ApiProperty({minLength:5,maxLength:1500}) @Transform(({value}:{value:unknown})=>typeof value==='string'?value.trim():value)
  @IsString() @Length(5,1500) @Matches(/\S/) description!:string;
}
export class ReportId {
  @ApiProperty() @IsUUID() id!:string;
}
export class AnalysisProfile {
  @ApiProperty({maxLength:80}) @IsString() @Length(1,80) name!:string;
  @ApiProperty({type:[String]}) @IsArray() @ArrayMaxSize(14)
  @IsIn(['en:milk','en:eggs','en:fish','en:gluten','en:soybeans','en:nuts','en:peanuts','en:sesame-seeds','en:celery','en:mustard','en:crustaceans','en:molluscs','en:lupin','en:sulphur-dioxide-and-sulphites'],{each:true})
  allergens!:string[];
  @ApiProperty({required:false}) @IsOptional() @IsBoolean() unresolved?:boolean;
}
export class AnalysisInput {
  @ApiProperty({type:[AnalysisProfile]}) @IsArray() @ArrayMaxSize(20)
  @ValidateNested({each:true}) @Type(()=>AnalysisProfile) profiles!:AnalysisProfile[];
}
export class PassportDto extends ProductFactsDto {
  @ApiProperty({description:'ISO timestamp of the source fetch; remaining fields extend ProductFactsDto'}) sourceFetchedAt!:string;
  @ApiProperty() stale!:boolean;
  @ApiProperty({type:[String]}) availablePrices!:string[];
}
export class ReportDto {
  @ApiProperty() id!:string;
  @ApiProperty() barcode!:string;
  @ApiProperty() field!:string;
  @ApiProperty() description!:string;
  @ApiProperty() status!:string;
  @ApiProperty() createdAt!:Date;
}

@Injectable()
export class CatalogService {
  constructor(private readonly database:PrismaService,
    @Inject('PRODUCT_LOOKUP') private readonly provider:ProductLookupService) {}
  async get(barcode:string,language:'ar'|'en'='en') {
    const cached=await this.database.productRecord.findUnique({where:{barcode_language:{barcode,language}}});
    const stored=cached?.facts as unknown as ProductFactsDto|undefined;
    const valid=stored?.barcode===barcode && stored.source==='Open Food Facts' && Array.isArray(stored.nutrients);
    if(valid && cached!.fetchedAt.getTime()>Date.now()-300_000) {
      return {...stored,sourceFetchedAt:cached!.fetchedAt.toISOString(),stale:false,availablePrices:[],reviewStatus:'source_reported',aiStatus:'unavailable'};
    }
    let facts:ProductFactsDto;
    try { facts=await this.provider.lookup(barcode,language); }
    catch(error) {
      // Only preserve an explicit stale record for a transient provider failure.
      if(valid && error && typeof error==='object' && 'getStatus' in error &&
        typeof error.getStatus==='function' && [429,503].includes(error.getStatus() as number)) {
        return {...stored,sourceFetchedAt:cached!.fetchedAt.toISOString(),stale:true,availablePrices:[],reviewStatus:'source_reported',aiStatus:'unavailable'};
      }
      throw error;
    }
    const fetchedAt=new Date();
    const categoryId=facts.category?createHash('sha256').update(facts.category.toLowerCase()).digest('hex'):null;
    await this.database.$transaction(async tx=>{
      if(categoryId) {
        await tx.category.upsert({where:{id:categoryId},create:{id:categoryId,name:facts.category!},update:{}});
      }
      await tx.product.upsert({where:{barcode},create:{barcode,name:facts.name,brand:facts.brand,categoryId},
        update:{name:facts.name,brand:facts.brand,categoryId}});
      await tx.productRecord.upsert({where:{barcode_language:{barcode,language}},
        create:{barcode,language,facts:facts as unknown as Prisma.InputJsonObject,fetchedAt},
        update:{facts:facts as unknown as Prisma.InputJsonObject,fetchedAt}});
      const changes=valid?changedFacts(stored,facts):[];
      if(changes.length) {
        const followers=await tx.savedProduct.findMany({where:{barcode,language,followed:true},select:{userId:true}});
        await tx.productUpdate.createMany({skipDuplicates:true,data:followers.flatMap(({userId})=>changes.map(change=>({
          userId,barcode,...change,
          // Concurrent refreshes of the same stored version produce one update.
          fingerprint:createHash('sha256').update(JSON.stringify([barcode,cached!.fetchedAt,change])).digest('hex'),
        })))});
      }
    });
    return {...facts,sourceFetchedAt:fetchedAt.toISOString(),stale:false,availablePrices:[],reviewStatus:'source_reported',aiStatus:'unavailable'};
  }
  async report(userId:string,barcode:string,input:ReportInput) {
    if(!await this.database.product.findUnique({where:{barcode},select:{barcode:true}})) { throw new NotFoundException(); }
    const description=input.description.trim();
    const fingerprint=createHash('sha256').update(JSON.stringify([barcode,input.field,description])).digest('hex');
    const result=await this.database.productReport.upsert({where:{userId_fingerprint:{userId,fingerprint}},
      create:{userId,barcode,field:input.field,description,fingerprint},update:{}});
    return this.reportView(result);
  }
  async ownReport(userId:string,id:string) {
    const report=await this.database.productReport.findFirst({where:{id,userId}});
    if(!report) {throw new NotFoundException();}
    return this.reportView(report);
  }
  private reportView(report:{id:string;barcode:string;field:string;description:string;status:string;createdAt:Date}) {
    return {id:report.id,barcode:report.barcode,field:report.field,description:report.description,status:report.status,createdAt:report.createdAt};
  }
  categories() {
    return this.database.category.findMany({take:100,orderBy:{name:'asc'},select:{id:true,name:true}});
  }
  async similar(barcode:string) {
    const product=await this.database.product.findUnique({where:{barcode}});
    if(!product) {throw new NotFoundException();}
    if(!product.categoryId) {return [];}
    return this.database.product.findMany({where:{categoryId:product.categoryId,barcode:{not:barcode}},
      take:4,orderBy:{barcode:'asc'},select:{barcode:true,name:true,brand:true}});
  }
}

@Injectable()
export class ProductAnalysisService {
  assess(product:ProductFactsDto,input:AnalysisInput) {
    const known=product.analysisKind==='food' &&
      ((product.nutritionBasis==='100g' && !product.isBeverage)||(product.nutritionBasis==='100ml' && product.isBeverage));
    const value=(key:string):number|null=>{
      const items=product.nutrients.filter(n=>n.key===key && n.unit===(key==='energy-kcal'?'kcal':'g'));
      if(items.length!==1) {return null;}
      const n=items[0]!.value;
      return Number.isFinite(n) && n>=0 && n<=(key==='energy-kcal'?1000:100)?n:null;
    };
    const sodium=value('sodium');
    const salt=value('salt')??(sodium===null?null:sodium*2.5);
    const liquid=product.nutritionBasis==='100ml';
    const high:string[]=[],medium:string[]=[],positive:string[]=[];
    for(const [key,amount,low,top] of [
      ['sugars',value('sugars'),liquid?2.5:5,liquid?11.25:22.5],
      ['saturated-fat',value('saturated-fat'),liquid?0.75:1.5,liquid?2.5:5],
      ['salt',salt,0.3,liquid?0.75:1.5],
    ] as const) {
      if(known && amount!==null) {
        if(amount>top) {high.push(key);}
        if(amount>low) {medium.push(key);}
      }
    }
    const complete=known && value('sugars')!==null && value('saturated-fat')!==null && salt!==null &&
      Boolean(product.ingredients?.trim());
    if(known && !liquid && (value('fiber')??-1)>=3) {positive.push('fiber');}
    const energy=value('energy-kcal'),protein=value('proteins');
    if(known && energy!==null && energy>0 && protein!==null && protein*4/energy>=0.12 && protein*4<=energy*1.05) {positive.push('protein');}
    const assessment=!known?'insufficient':high.length>=2?'high':high.length?'concerns':!complete?'insufficient':medium.length?'concerns':'balanced';
    return {
      criteriaVersion:1,assessment,complete,high,positive,ai:{status:'unavailable',summary:null},
      profiles:input.profiles.map(profile=>{
        const conflicts=profile.allergens.filter(a=>product.allergens.includes(a));
        const crossContact=profile.allergens.filter(a=>product.traces.includes(a));
        return {name:profile.name,status:conflicts.length?'conflict':crossContact.length?'cross_contact':'unknown',
          conflicts,crossContact,unresolved:profile.unresolved===true,clearance:false};
      }),
    };
  }
}

@ApiTags('Product passport') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('products')
export class PassportController {
  constructor(private readonly catalog:CatalogService) {}
  @Get('reports/:id') @Header('Cache-Control','no-store') @ApiOkResponse({type:ReportDto})
  ownReport(@Req() req:SessionRequest,@Param() params:ReportId) {return this.catalog.ownReport(req.session.user.id,params.id);}
  @Get(':barcode') @Header('Cache-Control','no-store') @ApiOkResponse({type:PassportDto})
  get(@Param() params:PassportParams,@Query() query:PassportQuery) {return this.catalog.get(params.barcode,query.language??'en');}
  @Get(':barcode/similar') @Header('Cache-Control','no-store')
  similar(@Param() params:PassportParams) {return this.catalog.similar(params.barcode);}
  @Post(':barcode/reports') @Header('Cache-Control','no-store') @Throttle({default:{limit:5,ttl:60_000}})
  @ApiCreatedResponse({type:ReportDto})
  report(@Req() req:SessionRequest,@Param() params:PassportParams,@Body() input:ReportInput) {
    return this.catalog.report(req.session.user.id,params.barcode,input);
  }
}
@ApiTags('Categories') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('categories')
export class CategoriesController {
  constructor(private readonly catalog:CatalogService) {}
  @Get() @Header('Cache-Control','no-store')
  list(){return this.catalog.categories();}
}


@ApiTags('Product passport') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('products')
export class IngredientsController {
  constructor(private readonly catalog:CatalogService) {}
  @Get(':barcode/ingredients') @Header('Cache-Control','no-store')
  async ingredients(@Param() params:PassportParams,@Query() query:PassportQuery) {
    const p=await this.catalog.get(params.barcode,query.language??'en');
    return {barcode:p.barcode,ingredients:p.ingredients,allergens:p.allergens,traces:p.traces,additives:p.additives,
      source:p.source,sourceUrl:p.sourceUrl,reviewStatus:p.reviewStatus,aiStatus:p.aiStatus};
  }
}

@ApiTags('Product passport') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('products')
export class NutritionController {
  constructor(private readonly catalog:CatalogService) {}
  @Get(':barcode/nutrition') @Header('Cache-Control','no-store')
  async nutrition(@Param() params:PassportParams,@Query() query:PassportQuery) {
    const p=await this.catalog.get(params.barcode,query.language??'en');
    return {barcode:p.barcode,basis:p.nutritionBasis,nutrients:p.nutrients,servingSize:p.servingSize,
      servingNutrients:p.servingNutrients,source:p.source,sourceUrl:p.sourceUrl};
  }
}

@ApiTags('Product passport') @ApiBearerAuth() @UseGuards(AuthGuard) @Controller('products')
export class ProductAnalysisController {
  constructor(private readonly catalog:CatalogService,private readonly analysis:ProductAnalysisService) {}
  @Post(':barcode/analysis') @Header('Cache-Control','no-store') @Throttle({default:{limit:20,ttl:60_000}})
  @HttpCode(200)
  async analyze(@Param() params:PassportParams,@Query() query:PassportQuery,@Body() input:AnalysisInput) {
    return this.analysis.assess(await this.catalog.get(params.barcode,query.language??'en'),input);
  }
}
