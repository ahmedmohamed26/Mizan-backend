import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { randomUUID, randomBytes, generateKeyPairSync, createHash, sign } from 'node:crypto';
import { encodeCBOR, type CBORType } from '@levischuck/tiny-cbor';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/configure-app';
import { PrismaService } from '../src/database/prisma.service';
import { PasskeyService } from '../src/modules/auth/passkey.service';
import { SessionDto } from '../src/modules/auth/auth.dto';

const rpID='localhost.test';
const origin='https://localhost.test';
const hash=(data: Buffer|string)=>createHash('sha256').update(data).digest();
const json=(value: object)=>Buffer.from(JSON.stringify(value));
describe('passkeys with real PostgreSQL and WebAuthn signatures',()=>{
  let app: INestApplication;
  let db: PrismaService;
  let keys: PasskeyService;
  let owner: SessionDto;
  let other: SessionDto;
  const password='Synthetic-passkey-password-4826!';
  const suffix=randomUUID();
  const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const id=randomBytes(32);
  const idString=id.toString('base64url');
  const publicJwk=pair.publicKey.export({format:'jwk'});
  const publicCose=new Map<string|number,CBORType>([
    [1,2],[3,-7],[-1,1],[-2,new Uint8Array(Buffer.from(publicJwk.x!,'base64url'))],
    [-3,new Uint8Array(Buffer.from(publicJwk.y!,'base64url'))],
  ]);
  beforeAll(async()=>{
    const module=await Test.createTestingModule({imports:[AppModule]}).compile();
    app=module.createNestApplication({bodyParser:false});
    const config=app.get(ConfigService);
    config.set('PASSKEY_RP_ID',rpID); config.set('PASSKEY_ORIGINS',origin);
    configureApp(app); await app.init();
    db=app.get(PrismaService); keys=app.get(PasskeyService);
    owner=(await request(app.getHttpServer()).post('/api/auth/register').send({
      name:'Passkey Owner',email:'passkey-'+suffix+'@example.com',password,
    }).expect(200)).body as SessionDto;
    other=(await request(app.getHttpServer()).post('/api/auth/register').send({
      name:'Other Owner',email:'other-passkey-'+suffix+'@example.com',password,
    }).expect(200)).body as SessionDto;
  });
  afterAll(async()=>{
    if(db) {
      await db.passkeyChallenge.deleteMany({where:{OR:[{userId:{in:[owner?.user.id,other?.user.id].filter(Boolean)}},{userId:null}]}});
      await db.user.deleteMany({where:{email:{endsWith:suffix+'@example.com'}}});
    }
    await app?.close();
  });
  function registration(challenge:string, source=origin) {
    const length=Buffer.alloc(2); length.writeUInt16BE(id.length);
    const authData=Buffer.concat([hash(rpID),Buffer.from([0x45]),Buffer.alloc(4),Buffer.alloc(16),length,id,Buffer.from(encodeCBOR(publicCose))]);
    return {id:idString,rawId:idString,type:'public-key',
      response:{clientDataJSON:json({type:'webauthn.create',challenge,origin:source}).toString('base64url'),
        attestationObject:Buffer.from(encodeCBOR(new Map<string|number,CBORType>([
          ['fmt','none'],['attStmt',new Map()],['authData',new Uint8Array(authData)],
        ]))).toString('base64url')},clientExtensionResults:{}};
  }
  function assertion(challenge:string, flags=5, source=origin, tamper=false, count=1) {
    const counter=Buffer.alloc(4); counter.writeUInt32BE(count);
    const authData=Buffer.concat([hash(rpID),Buffer.from([flags]),counter]);
    const client=json({type:'webauthn.get',challenge,origin:source});
    const signature=sign('sha256',Buffer.concat([authData,hash(client)]),pair.privateKey);
    if(tamper) signature[signature.length-1] = signature[signature.length-1]! ^ 1;
    return {id:idString,rawId:idString,type:'public-key',response:{
      clientDataJSON:client.toString('base64url'),authenticatorData:authData.toString('base64url'),
      signature:signature.toString('base64url'),userHandle:Buffer.from(owner.user.id).toString('base64url'),
    },clientExtensionResults:{}};
  }
  it('requires a valid session and password for enrollment and rejects unknown DTO fields',async()=>{
    await request(app.getHttpServer()).post('/api/auth/passkeys/register/options').send({password}).expect(401);
    await request(app.getHttpServer()).post('/api/auth/passkeys/register/options')
      .set('Authorization','Bearer '+owner.accessToken).send({password:'wrong'}).expect(401);
    await request(app.getHttpServer()).post('/api/auth/passkeys/login/verify')
      .send({challengeId:randomUUID(),credential:{},userId:other.user.id}).expect(400);
  });
  it('binds enrollment to its owner and origin and stores the verified public key',async()=>{
    const wrong=await keys.enrollOptions(owner.user,password);
    await expect(keys.enrollVerify(owner.user.id,{challengeId:wrong.challengeId,credential:registration(wrong.options.challenge,'https://evil.test')})).rejects.toThrow();
    const options=await keys.enrollOptions(owner.user,password);
    await expect(keys.enrollVerify(other.user.id,{challengeId:options.challengeId,credential:registration(options.options.challenge)})).rejects.toThrow();
    expect(await keys.enrollVerify(owner.user.id,{challengeId:options.challengeId,credential:registration(options.options.challenge)})).toEqual({verified:true});
    expect((await db.passkeyCredential.findUniqueOrThrow({where:{id:idString}})).userId).toBe(owner.user.id);
  });
  it('rejects tampering, missing user verification, wrong origin and expired challenges',async()=>{
    for(const invalid of ['tamper','uv','origin','expired']) {
      const options=await keys.loginOptions();
      if(invalid==='expired') await db.passkeyChallenge.update({where:{id:options.challengeId},data:{expiresAt:new Date(0)}});
      await expect(keys.loginVerify({challengeId:options.challengeId,
        credential:assertion(options.options.challenge,invalid==='uv'?1:5,invalid==='origin'?'https://evil.test':origin,invalid==='tamper'),
      })).rejects.toThrow();
    }
  });
  it('accepts one concurrent use and issues a real revocable account session',async()=>{
    const options=await keys.loginOptions();
    const body={challengeId:options.challengeId,credential:assertion(options.options.challenge)};
    const results=await Promise.allSettled([keys.loginVerify(body),keys.loginVerify(body)]);
    expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    const result=results.find(result=>result.status==='fulfilled') as PromiseFulfilledResult<SessionDto>;
    expect(result.value.user.id).toBe(owner.user.id);
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization','Bearer '+result.value.accessToken).expect(200);
    await request(app.getHttpServer()).post('/api/auth/logout').set('Authorization','Bearer '+result.value.accessToken).expect(204);
    await request(app.getHttpServer()).get('/api/auth/me').set('Authorization','Bearer '+result.value.accessToken).expect(401);
  });
  it('scopes listing and removal to the owner, and removed credentials cannot sign in',async()=>{
    expect(await keys.list(other.user.id)).toEqual([]);
    await keys.remove(other.user.id,idString);
    expect(await keys.list(owner.user.id)).toHaveLength(1);
    await keys.remove(owner.user.id,idString);
    const options=await keys.loginOptions();
    await expect(keys.loginVerify({challengeId:options.challengeId,credential:assertion(options.options.challenge,5,origin,false,2)})).rejects.toThrow();
  });
});
