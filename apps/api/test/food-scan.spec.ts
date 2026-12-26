import { BadRequestException, INestApplication, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/common/configure-app';
import { FoodScanController, FoodScanService, FoodPhotoInput } from '../src/modules/products/food-scan';
import { AuthGuard } from '../src/modules/auth/auth.guard';
import { AuthService } from '../src/modules/auth/auth.service';

const image=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(64)]).toString('base64');
const input:FoodPhotoInput={imageBase64:image,mimeType:'image/png',language:'en'};
const facts={status:'recognized',items:[{name:'Apple',visibleDetails:'A red round fruit is visible.'}],observations:['Identification is uncertain from a photo.']};
const response=(value:unknown)=>new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]}));
const config=new ConfigService({OPENAI_API_KEY:'synthetic-test-key',OPENAI_FOOD_MODEL:'vision-test-model'});
describe('bounded food-photo provider adapter',()=>{
  const send=jest.fn<Promise<Response>,Parameters<typeof fetch>>();
  let service:FoodScanService;
  beforeEach(()=>{send.mockReset();service=new FoodScanService(config,send);});
  it('is unavailable without both server settings, without calling a provider',async()=>{
    service=new FoodScanService(new ConfigService({}),send);
    expect(service.availability()).toEqual({available:false});
    await expect(service.analyze(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).not.toHaveBeenCalled();
  });
  it('uses fixed Responses API, non-stored strict output and keeps recognition unverified',async()=>{
    send.mockResolvedValue(response(facts));
    expect(await service.analyze(input)).toEqual({...facts,source:'OpenAI',unverified:true});
    const [url,options]=send.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    const body=JSON.parse(String(options?.body)) as Record<string,unknown>;
    expect(body.store).toBe(false);
    expect(body.model).toBe('vision-test-model');
    expect(body.text).toMatchObject({format:{type:'json_schema',strict:true}});
    expect(body).not.toHaveProperty('user');
  });
  it.each([
    {...input,imageBase64:'https://example.com/photo.png'},
    {...input,imageBase64:Buffer.alloc(70).toString('base64')},
    {...input,mimeType:'image/jpeg'},
    {...input,imageBase64:Buffer.alloc(2097153).toString('base64')},
  ])('rejects remote URLs, mismatched signatures and oversized data',async(value)=>{
    await expect(service.analyze(value)).rejects.toBeInstanceOf(BadRequestException);
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    {...facts,nutrition:{calories:100}},
    {...facts,status:'recognized',items:[]},
    {...facts,status:'non_food'},
    {...facts,items:[{name:'x'.repeat(121),visibleDetails:'Visible'}]},
  ])('does not forward malformed model output or fabricated extra fields',async(value)=>{
    send.mockResolvedValue(response(value));
    await expect(service.analyze(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('handles upstream errors and refusals with a stable unavailable result',async()=>{
    send.mockResolvedValueOnce(new Response('provider detail',{status:429}))
      .mockResolvedValueOnce(new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]})));
    await expect(service.analyze(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.analyze(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('enforces the per-instance hourly provider budget',async()=>{
    send.mockImplementation(async()=>response(facts));
    for(let i=0;i<20;i++) await service.analyze(input);
    await expect(service.analyze(input)).rejects.toMatchObject({status:429});
    expect(send).toHaveBeenCalledTimes(20);
  });
});
describe('food scan HTTP auth, validation and body limits',()=>{
  let app:INestApplication;
  const analyze=jest.fn().mockResolvedValue({...facts,source:'OpenAI',unverified:true});
  beforeAll(async()=>{
    const module=await Test.createTestingModule({controllers:[FoodScanController],providers:[
      AuthGuard,{provide:FoodScanService,useValue:{analyze,availability:()=>({available:false})}},
      {provide:ConfigService,useValue:new ConfigService({CORS_ORIGINS:''})},
      {provide:AuthService,useValue:{authenticate:(token:string)=>{
        if(token!=='valid') throw new UnauthorizedException();
        return {user:{id:'owner'},familyId:'family'};
      }}},
    ]}).compile();
    app=module.createNestApplication({bodyParser:false});configureApp(app);await app.init();
  });
  afterAll(async()=>app.close());
  it('requires a session for availability and analysis',async()=>{
    await request(app.getHttpServer()).get('/api/scan/food/availability').expect(401);
    await request(app.getHttpServer()).post('/api/scan/food').send(input).expect(401);
    expect(analyze).not.toHaveBeenCalled();
  });
  it('returns an explicit non-secret setup state',async()=>{
    const result=await request(app.getHttpServer()).get('/api/scan/food/availability').set('Authorization','Bearer valid').expect(200);
    expect(result.body).toEqual({available:false});
    expect(result.headers['cache-control']).toBe('no-store');
  });
  it('rejects unknown properties and oversized bodies, retaining other-route limits',async()=>{
    await request(app.getHttpServer()).post('/api/scan/food').set('Authorization','Bearer valid').send({...input,userId:'other'}).expect(400);
    await request(app.getHttpServer()).post('/api/scan/food').set('Authorization','Bearer valid').send({...input,imageBase64:'a'.repeat(3200000)}).expect(413);
    await request(app.getHttpServer()).post('/api/other').send({data:'a'.repeat(40000)}).expect(413);
  });
  it('returns schema-defined result without storage or cache headers',async()=>{
    const result=await request(app.getHttpServer()).post('/api/scan/food').set('Authorization','Bearer valid').send(input).expect(200);
    expect(result.body).toEqual({...facts,source:'OpenAI',unverified:true});
    expect(result.headers['cache-control']).toBe('no-store');
  });
});
