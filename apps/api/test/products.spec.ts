import { BadRequestException, INestApplication, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/common/configure-app';
import { ProductLookupService, ProductsController } from '../src/modules/products/products.module';
import { AuthGuard } from '../src/modules/auth/auth.guard';
import { AuthService } from '../src/modules/auth/auth.service';

const upstream=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
describe('barcode lookup with an upstream HTTP stub',()=>{
  const get=jest.fn<Promise<Response>,Parameters<typeof fetch>>();
  let products:ProductLookupService;
  beforeEach(()=>{get.mockReset();products=new ProductLookupService(get);});
  it('keeps servings, allergens and traces separate and excludes estimated nutrition',async()=>{
    get.mockResolvedValue(upstream({product:{categories:'Snack',categories_tags:['en:snacks'],
      allergens_tags:['en:milk'],traces_tags:['en:nuts'],nutrition:{aggregated_set:{
        preparation:'as_sold',per:'100g',nutrients:{sugars:{unit:'g',value:30,source:'estimate'},
        sodium:{unit:'g',value:0.4,source:'packaging'}}},input_sets:[{
          preparation:'as_sold',per:'serving',per_quantity:30,per_unit:'g',
          nutrients:{sodium:{unit:'g',value:0.12,source:'manufacturer'}}}]}}}));
    expect(await products.lookup('6221031002137')).toMatchObject({
      nutritionBasis:'100g',analysisKind:'food',allergens:['en:milk'],traces:['en:nuts'],
      servingSize:'30 g',servingNutrients:[{key:'sodium',value:0.12,unit:'g'}],
      nutrients:[{key:'sodium',value:0.4,unit:'g'}],
    });
  });
  it('does not infer a food context or a basis from missing fields',async()=>{
    get.mockResolvedValue(upstream({product:{nutriments:{sugars_100g:5}}}));
    expect(await products.lookup('6221031002137')).toMatchObject({nutritionBasis:'unknown',analysisKind:'unknown'});
  });
  it('excludes special diets and non-food categories from general assessment',async()=>{
    get.mockResolvedValue(upstream({product:{categories_tags:['en:pet-foods']}}));
    expect(await products.lookup('6221031002137')).toMatchObject({analysisKind:'unsupported',category:'pet foods'});
  });
  it('reads v3.6 as-sold nutrition and only matching package photos',async()=>{
    const front='https://images.openfoodfacts.org/images/products/622/103/100/2137/front_en.4.400.jpg';
    get.mockResolvedValue(upstream({product:{nutriments:{},nutrition:{aggregated_set:{
      preparation:'as_sold',per:'100g',nutrients:{
        'energy-kcal':{unit:'kcal',value:500,value_computed:512},salt:{unit:'mg',value:10},
        fat:{unit:'g',value:30},proteins:{unit:'g',value:101},
      }}},selected_images:{front:{display:{en:front}},nutrition:{display:{ar:'https://example.com'}}}}}));
    expect(await products.lookup('6221031002137','ar')).toMatchObject({labelImages:[front],
      nutrients:[{key:'energy-kcal',value:500,unit:'kcal'},{key:'fat',value:30,unit:'g'},{key:'salt',value:0.01,unit:'g'}]});
  });
  it('validates barcodes before fetching and never accepts arbitrary URLs',async()=>{
    await expect(products.lookup('https://evil.test')).rejects.toBeInstanceOf(BadRequestException);
    await expect(products.lookup('123')).rejects.toBeInstanceOf(BadRequestException);
    expect(get).not.toHaveBeenCalled();
  });
  it('returns attributed allowlisted facts without making up prices or missing fields',async()=>{
    get.mockResolvedValue(upstream({status:'success',product:{
      product_name:'Generic name',product_name_ar:'اسم المنتج',brands:'Brand',ingredients_text_en:'Oats',
      nutriments:{fat_100g:3,sugars_100g:NaN,proteins_100g:-1},secret:'untrusted',
    }}));
    const result=await products.lookup('3274080005003','ar');
    expect(result).toMatchObject({name:'اسم المنتج',brand:'Brand',quantity:null,ingredients:'Oats',
      source:'Open Food Facts',license:'ODbL',nutrients:[{key:'fat',value:3,unit:'g'}]});
    expect(result).not.toHaveProperty('price');
    expect(result).not.toHaveProperty('secret');
    expect(get.mock.calls[0]?.[0]).toMatch(/^https:\/\/world.openfoodfacts.org\/api\/v3.6\/product\/3274080005003.json/);
    expect(get.mock.calls[0]?.[1]?.headers).not.toHaveProperty('Authorization');
  });
  it('coalesces concurrent requests and caches the public result',async()=>{
    get.mockResolvedValue(upstream({status:'success',product:{product_name:'Item'}}));
    const results=await Promise.all([products.lookup('3274080005003'),products.lookup('3274080005003')]);
    expect(results[0]).toEqual(results[1]);
    await products.lookup('3274080005003');
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('returns not found for missing products without substituting mock products',async()=>{
    get.mockResolvedValue(upstream({status:'failure'},404));
    await expect(products.lookup('3274080005003')).rejects.toBeInstanceOf(NotFoundException);
    await expect(products.lookup('3274080005003')).rejects.toBeInstanceOf(NotFoundException);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('keeps upstream failures retryable and rejects malformed responses',async()=>{
    get.mockResolvedValueOnce(upstream({},503)).mockResolvedValueOnce(upstream({product:[]}))
      .mockResolvedValueOnce(upstream({product:{product_name:'Recovered'}}));
    await expect(products.lookup('3274080005003')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(products.lookup('3274080005003')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect((await products.lookup('3274080005003')).name).toBe('Recovered');
  });
  it('bounds provider traffic across users within the single service instance',async()=>{
    get.mockImplementation(async()=>upstream({product:{product_name:'Item'}}));
    for(let i=0;i<12;i++) await products.lookup(String(i).padStart(13,'0'));
    await expect(products.lookup('9999999999999')).rejects.toMatchObject({status:429});
    expect(get).toHaveBeenCalledTimes(12);
  });
});
describe('product lookup HTTP contract with auth and provider stubs',()=>{
  let app:INestApplication;
  const lookup=jest.fn().mockResolvedValue({barcode:'3274080005003',source:'Open Food Facts'});
  beforeAll(async()=>{
    const module=await Test.createTestingModule({
      controllers:[ProductsController],
      providers:[AuthGuard,{provide:ProductLookupService,useValue:{lookup}},
        {provide:ConfigService,useValue:new ConfigService({CORS_ORIGINS:''})},
        {provide:AuthService,useValue:{authenticate:(token:string)=>{
          if(token!=='valid') throw new UnauthorizedException();
          return {user:{id:'owner'},familyId:'family'};
        }}}],
    }).compile();
    app=module.createNestApplication({bodyParser:false});configureApp(app);await app.init();
  });
  afterAll(async()=>app.close());
  it('requires authentication before any upstream lookup',async()=>{
    await request(app.getHttpServer()).get('/api/products/barcode/3274080005003').expect(401);
    expect(lookup).not.toHaveBeenCalled();
  });
  it('rejects invalid input/unknown query fields and returns no-store results',async()=>{
    const call=(path:string)=>request(app.getHttpServer()).get(path).set('Authorization','Bearer valid');
    await call('/api/products/barcode/12').expect(400);
    await call('/api/products/barcode/3274080005003?language=fr').expect(400);
    await call('/api/products/barcode/3274080005003?userId=untrusted').expect(400);
    const result=await call('/api/products/barcode/3274080005003?language=ar').expect(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(lookup).toHaveBeenCalledWith('3274080005003','ar');
  });
});
