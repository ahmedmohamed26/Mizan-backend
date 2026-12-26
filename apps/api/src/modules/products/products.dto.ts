import {ApiProperty} from '@nestjs/swagger';
import {IsIn, IsOptional, Matches} from 'class-validator';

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
  @ApiProperty({nullable:true}) manufacturer!: string|null;
  @ApiProperty({nullable:true}) origin!: string|null;
  @ApiProperty({nullable:true}) sourceUpdatedAt!: string|null;
  @ApiProperty({type:[String]}) additives!: string[];
  @ApiProperty() isBeverage!: boolean;
  @ApiProperty({nullable:true}) category!: string|null;
  @ApiProperty({nullable:true,description:'Most specific source category tag'}) categoryTag!: string|null;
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
