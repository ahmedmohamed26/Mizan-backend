import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/configure-app';
import { PrismaService } from '../src/database/prisma.service';
import { ProductLookupService } from '../src/modules/products/products.module';

describe('Module 05 catalog and reports with PostgreSQL',()=>{
  let app:INestApplication,db:PrismaService;
  let owner:string,other:string;
  const code='9912345678901';
  const email='catalog-'+randomUUID()+'@example.com';
  const second='other-'+email;
  const provider=jest.fn().mockImplementation(async()=>new Response(JSON.stringify({product:{
    code,product_name:'Synthetic source product',brands:'Test brand',categories:'Synthetic category',
    categories_tags:['en:snacks'],allergens_tags:['en:milk'],traces_tags:['en:nuts'],
    ingredients_text:'Oats, milk, salt',origins:'Test origin',additives_tags:['en:e322'],
    manufacturer:'Test manufacturer',last_modified_t:1760000000,
    nutrition:{aggregated_set:{preparation:'as_sold',per:'100g',nutrients:{
      sugars:{unit:'g',value:30,source:'packaging'},'saturated-fat':{unit:'g',value:6,source:'packaging'},
      salt:{unit:'g',value:1.8,source:'packaging'},fiber:{unit:'g',value:3,source:'packaging'},
      proteins:{unit:'g',value:10,source:'packaging'},'energy-kcal':{unit:'kcal',value:200,source:'packaging'},
    }}},
  }}),{headers:{'Content-Type':'application/json'}}));
  async function start(){
    const module=await Test.createTestingModule({imports:[AppModule]}).overrideProvider('PRODUCT_FETCH').useValue(provider).compile();
    app=module.createNestApplication({bodyParser:false});configureApp(app);await app.init();db=app.get(PrismaService);
  }
  beforeAll(async()=>{
    await start();
    const register=async(email:string)=>(await request(app.getHttpServer()).post('/api/auth/register')
      .send({email,name:'Catalog test',password:'Synthetic-only-password-4826!'}).expect(200)).body.accessToken as string;
    owner=await register(email);other=await register(second);
  });
  afterAll(async()=>{
    await db.user.deleteMany({where:{email:{in:[email,second]}}});
    await db.product.deleteMany({where:{barcode:code}});
    await db.category.deleteMany({where:{name:'Synthetic category',products:{none:{}}}});
    await app.close();
  });
  const get=(url:string,token=owner)=>request(app.getHttpServer()).get(url).set('Authorization','Bearer '+token);
  const post=(url:string,body:unknown,token=owner)=>request(app.getHttpServer()).post(url).set('Authorization','Bearer '+token).send(body as object);

  it('requires auth and rejects arbitrary URLs and unexpected properties',async()=>{
    await request(app.getHttpServer()).get('/api/products/'+code).expect(401);
    await get('/api/products/not-a-code').expect(400);
    await get('/api/products/'+code+'?userId=other').expect(400);
    expect(provider).not.toHaveBeenCalled();
  });
  it('persists attributed product facts in a transaction and reads them without another provider call',async()=>{
    const first=await get('/api/products/barcode/'+code+'?language=en').expect(200);
    expect(first.body).toMatchObject({barcode:code,manufacturer:'Test manufacturer',origin:'Test origin',
      additives:['en:e322'],stale:false,reviewStatus:'source_reported',aiStatus:'unavailable',availablePrices:[]});
    expect(first.body.sourceFetchedAt).toEqual(expect.any(String));
    expect(await db.product.findUnique({where:{barcode:code}})).toMatchObject({brand:'Test brand'});
    expect(await db.productRecord.count({where:{barcode:code}})).toBe(1);
    await get('/api/products/'+code).expect(200);
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it('keeps database cached facts after API restart',async()=>{
    await app.close();await start();
    expect((await get('/api/products/'+code).expect(200)).body.name).toBe('Synthetic source product');
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it('returns explicitly stale source data on transient provider failure',async()=>{
    const date=new Date(Date.now()-400_000);
    await db.productRecord.update({where:{barcode_language:{barcode:code,language:'en'}},data:{fetchedAt:date}});
    const failure=jest.spyOn(app.get(ProductLookupService),'lookup').mockRejectedValueOnce(new ServiceUnavailableException());
    const response=await get('/api/products/'+code).expect(200);
    expect(response.body).toMatchObject({stale:true,sourceFetchedAt:date.toISOString()});
    failure.mockRestore();
  });
  it('provides ingredient, nutrition and category contracts without fabricating prices',async()=>{
    expect((await get('/api/products/'+code+'/ingredients').expect(200)).body)
      .toMatchObject({allergens:['en:milk'],traces:['en:nuts'],additives:['en:e322']});
    expect((await get('/api/products/'+code+'/nutrition').expect(200)).body).toMatchObject({basis:'100g'});
    const categories=(await get('/api/categories').expect(200)).body as {name:string}[];
    expect(categories.some(c=>c.name==='Synthetic category')).toBe(true);
    expect((await get('/api/products/'+code+'/similar').expect(200)).body).toEqual([]);
  });
  it('separates deterministic nutrition findings, declared conflicts and cross contact',async()=>{
    const result=await post('/api/products/'+code+'/analysis',{profiles:[
      {name:'First',allergens:['en:milk']},{name:'Second',allergens:['en:nuts']},{name:'Third',allergens:['en:eggs'],unresolved:true},
    ]}).expect(200);
    expect(result.body).toMatchObject({criteriaVersion:1,assessment:'high',positive:['fiber','protein'],
      ai:{status:'unavailable',summary:null},
      profiles:[{status:'conflict',conflicts:['en:milk'],clearance:false},
        {status:'cross_contact',crossContact:['en:nuts'],clearance:false},{status:'unknown',unresolved:true,clearance:false}]});
    await post('/api/products/'+code+'/analysis',{profiles:[],userId:'forged'}).expect(400);
  });
  it('persists idempotent reports and never allows another account to read them',async()=>{
    const body={field:'ingredients',description:'Current package lists a different ingredient.'};
    const first=await post('/api/products/'+code+'/reports',body).expect(201);
    expect(first.body).toMatchObject({barcode:code,status:'pending_review',field:'ingredients'});
    expect(first.body).not.toHaveProperty('userId');
    expect((await post('/api/products/'+code+'/reports',body).expect(201)).body.id).toBe(first.body.id);
    const id=first.body.id as string;
    await get('/api/products/reports/'+id).expect(200);
    await get('/api/products/reports/'+id,other).expect(404);
    await post('/api/products/'+code+'/reports',{...body,userId:'forged'}).expect(400);
    await post('/api/products/'+code+'/reports',{field:'other',description:'    x    '}).expect(400);
    const stored=await db.productReport.findUniqueOrThrow({where:{id}});
    expect(stored.status).toBe('pending_review');
    expect(await db.productReport.count({where:{barcode:code}})).toBe(1);
  });
});

