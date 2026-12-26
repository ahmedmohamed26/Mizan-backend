import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/configure-app';
import { similar } from '../src/modules/discovery/discovery.module';
import { PrismaService } from '../src/database/prisma.service';

const milk = '9900000000011', oats = '9900000000028', missing = '9900000000035';
const password = 'Synthetic-only-password-4826!';

describe('Modules 06-12 with PostgreSQL', () => {
  let app: INestApplication, db: PrismaService, owner: string, other: string;
  let sugar = 30, searchBody: unknown = { hits: [], page_count: 0 }, searchStatus = 200;
  const searches: string[] = [];
  const emails = [`owner-${randomUUID()}@example.com`, `other-${randomUUID()}@example.com`];
  const provider = jest.fn().mockImplementation(async (input: string | URL) => {
    const url = new URL(input);
    if (url.hostname === 'search.openfoodfacts.org') {
      searches.push(url.searchParams.get('q')!);
      return new Response(JSON.stringify(searchBody), { status: searchStatus });
    }
    const code = /product\/(\d+)\.json/.exec(url.pathname)![1]!;
    if (code === missing) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ product: { code, product_name: code === milk ? 'Synthetic milk' : 'Synthetic oats',
      categories: 'Synthetic shopping category', categories_tags: ['en:snacks', 'en:synthetic-snacks'],
      allergens_tags: code === milk ? ['en:milk'] : [], ingredients_text: 'Synthetic',
      nutrition: { aggregated_set: { preparation: 'as_sold', per: '100g', nutrients: {
        sugars: { unit: 'g', value: code === milk ? sugar : 2, source: 'packaging' },
        salt: { unit: 'g', value: 1, source: 'packaging' }, fiber: { unit: 'g', value: code === milk ? 1 : 9, source: 'packaging' } } } } } }));
  });
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, body?: object, token = owner) => {
    const req = request(app.getHttpServer())[method]('/api/' + url).set('Authorization', 'Bearer ' + token);
    return body ? req.send(body) : req;
  };
  const register = async (email: string) => (await request(app.getHttpServer()).post('/api/auth/register')
    .send({ email, name: 'Shopping test', password }).expect(200)).body.accessToken as string;
  const clean = async () => {
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.product.deleteMany({ where: { barcode: { in: [milk, oats] } } });
    await db.category.deleteMany({ where: { name: 'Synthetic shopping category', products: { none: {} } } });
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider('PRODUCT_FETCH').useValue(provider).compile();
    app = module.createNestApplication({ bodyParser: false }); configureApp(app); await app.init();
    db = app.get(PrismaService); await clean();
    owner = await register(emails[0]!); other = await register(emails[1]!);
  });
  afterAll(async () => { await clean(); await app.close(); });

  it.each(['household', 'scans', 'basket', 'saved', 'updates', 'contributions', 'discovery/search'])('%s requires a session', async path => {
    await request(app.getHttpServer()).get('/api/' + path).expect(401);
  });

  it('persists household data per owner and rejects forged owners', async () => {
    await call('put', 'household/preferences', { diet: 'vegan', allergies: 'en:milk', avoid: '', budgetEgp: 500.5 }).expect(200);
    const input = { name: 'Member', ageGroup: 'child', diet: '', allergies: 'en:nuts', avoid: '', shopping: '' };
    const member = (await call('post', 'household/members', input).expect(201)).body as { id: string };
    expect(member).not.toHaveProperty('userId');
    await call('post', 'household/members', { ...input, userId: randomUUID() }).expect(400);
    expect((await call('get', 'household').expect(200)).body).toMatchObject({ preferences: { budgetEgp: 500.5, allergies: 'en:milk' }, members: [{ name: 'Member' }] });
    expect((await call('get', 'household', undefined, other).expect(200)).body).toEqual({ preferences: { diet: '', allergies: '', avoid: '', budgetEgp: null }, members: [] });
    await call('put', 'household/members/' + member.id, { ...input, name: 'Stolen' }, other).expect(404);
    await call('delete', 'household/members/' + member.id, undefined, other).expect(404);
    await call('put', 'household/members/' + member.id, { ...input, name: 'Renamed' }).expect(200);
    await call('delete', 'household/members/' + member.id).expect(204);
  });

  it('records scans once per product and only for real products', async () => {
    await call('put', 'scans/' + milk).expect(204);
    await call('put', 'scans/' + milk).expect(204);
    await call('put', 'scans/' + missing).expect(404);
    const scans = (await call('get', 'scans').expect(200)).body;
    expect(scans).toHaveLength(1);
    expect(scans[0].product).toMatchObject({ barcode: milk, name: 'Synthetic milk' });
    expect((await call('get', 'scans', undefined, other)).body).toEqual([]);
    await call('delete', 'scans').expect(204);
    expect((await call('get', 'scans')).body).toEqual([]);
  });

  it('totals only entered prices, in exact piastres, against the budget', async () => {
    await call('put', 'basket/' + milk, { quantity: 3, priceEgp: 0.1, checked: false }).expect(200);
    const basket = (await call('put', 'basket/' + oats, { quantity: 2, checked: true }).expect(200)).body;
    expect(basket).toMatchObject({ totalEgp: 0.3, unpricedCount: 1, budgetEgp: 500.5, remainingEgp: 500.2 });
    expect(basket.items[0].product.allergens).toEqual(['en:milk']);
    await call('put', 'basket/' + milk, { quantity: 0, checked: false }).expect(400);
    await call('put', 'basket/' + milk, { quantity: 1, priceEgp: 1.234, checked: false }).expect(400);
    await call('put', 'basket/' + missing, { quantity: 1, checked: false }).expect(404);
    expect((await call('get', 'basket', undefined, other)).body.items).toEqual([]);
    expect((await call('delete', 'basket/checked').expect(200)).body.items).toHaveLength(1);
    expect((await call('delete', 'basket/' + milk).expect(200)).body.items).toEqual([]);
  });

  it('creates a followed-product update only when label facts change', async () => {
    await call('put', 'saved/' + milk, { favorite: true, followed: true }).expect(200);
    await call('put', 'saved/' + milk, { favorite: true, followed: false }, other).expect(200);
    const age = () => db.productRecord.updateMany({ where: { barcode: milk }, data: { fetchedAt: new Date(Date.now() - 400_000) } });
    // The lookup service keeps its own five-minute copy; move past it.
    const now = jest.spyOn(Date, 'now'); const base = new Date().getTime();
    try {
      await age(); now.mockReturnValue(base + 310_000);
      expect((await call('post', 'updates/check').expect(200)).body).toEqual({ followed: 1, checked: 1, failed: 0 });
      expect((await call('get', 'updates')).body).toMatchObject({ unread: 0, items: [] });
      sugar = 12; now.mockReturnValue(base + 700_000);
      await call('post', 'updates/check').expect(200);
      const updates = (await call('get', 'updates')).body;
      expect(updates).toMatchObject({ unread: 1, items: [{ field: 'nutrients', read: false, product: { barcode: milk } }] });
      expect(updates.items[0].before).toContain('sugars 30 g'); expect(updates.items[0].after).toContain('sugars 12 g');
    } finally { now.mockRestore(); sugar = 30; }
    expect((await call('get', 'updates', undefined, other)).body.items).toEqual([]);
    await call('post', 'updates/read').expect(204);
    expect((await call('get', 'updates')).body.unread).toBe(0);
    await call('put', 'saved/' + milk, { favorite: false, followed: false }).expect(200);
    expect((await call('get', 'saved')).body).toEqual([]);
  });

  it('keeps contributions private, unique, check-digit validated and editable while pending', async () => {
    const input = { barcode: '4006381333931', name: 'New product', brand: '', quantity: '', ingredients: '', note: '' };
    await call('post', 'contributions', { ...input, barcode: '4006381333932' }).expect(400);
    const created = (await call('post', 'contributions', input).expect(201)).body;
    expect(created).toMatchObject({ status: 'pending_review' }); expect(created).not.toHaveProperty('userId');
    await call('post', 'contributions', input).expect(409);
    const { barcode: _barcode, ...fields } = input; void _barcode;
    await call('put', 'contributions/' + created.id, { ...fields, name: 'Changed' }, other).expect(404);
    expect((await call('put', 'contributions/' + created.id, { ...fields, name: 'Changed' }).expect(200)).body.name).toBe('Changed');
    await call('put', 'contributions/' + created.id, { ...fields, status: 'approved' }).expect(400);
    await db.productContribution.update({ where: { id: created.id }, data: { status: 'approved' } });
    await call('put', 'contributions/' + created.id, fields).expect(404);
    await call('delete', 'contributions/' + created.id).expect(404);
  });

  it('searches live results without allowing query injection and drops unusable hits', async () => {
    const hit = { code: '4006381333931', product_name: 'M&amp;M', brands: ['xx:test-brand'], nutriments: { sugars_100g: 3 }, allergens: ['en:gluten'] };
    searchBody = { page_count: 2, hits: [hit, { code: 'bad', product_name: 'x' }, { ...hit, code: '40063813', image_front_small_url: 'https://evil.example/x.jpg' }] };
    const result = (await call('get', 'discovery/search?q=' + encodeURIComponent('oats" OR code:*') + '&category=biscuits&without=en:milk&nutrition=low_sugar&egypt=true').expect(200)).body;
    expect(searches.at(-1)).toBe('oats or code categories:"en:biscuits" countries:"en:egypt" NOT allergens:"en:milk" NOT traces:"en:milk" nutriments.sugars_100g:[0 TO 5]');
    expect(result).toMatchObject({ hasMore: true, items: [{ name: 'M&M', brand: 'test brand' }, { image: null }] });
    await call('get', 'discovery/search?category=' + encodeURIComponent('x" OR y')).expect(400);
  });
  it('translates covered Arabic words and admits when a word is not covered', async () => {
    await call('get', 'discovery/search?language=ar&q=' + encodeURIComponent('الحليب')).expect(200);
    expect(searches.at(-1)).toBe('milk');
    const count = searches.length;
    expect((await call('get', 'discovery/search?language=ar&q=' + encodeURIComponent('خنفشار')).expect(200)).body).toEqual({ items: [], page: 1, hasMore: false, arabicUnsupported: true });
    expect(searches).toHaveLength(count);
  });
  it('reports a source failure instead of an empty catalog', async () => {
    searchStatus = 500; await call('get', 'discovery/search?q=unavailable').expect(503); searchStatus = 200;
  });
  it('ranks alternatives by documented improvement and flags added allergens', async () => {
    searchBody = { page_count: 1, hits: [
      { code: '4006381333931', product_name: 'Better', nutriments: { sugars_100g: 5, salt_100g: 0.2 }, allergens: ['en:nuts'] },
      { code: '40063813', product_name: 'Worse', nutriments: { sugars_100g: 60 } }, { code: '40063820', product_name: 'No facts' }] };
    const body = (await call('get', 'discovery/alternatives/' + milk).expect(200)).body;
    expect(body.category).toBe('en:synthetic-snacks');
    expect(body.items).toEqual([expect.objectContaining({ name: 'Better', reasons: ['sugars', 'salt'], tradeoffs: [], addedAllergens: ['en:nuts'] })]);
  });
  it('recommends only close category matches and never the same product', async () => {
    const categories = ['en:spreads', 'en:sweet-spreads', 'en:cocoa-spreads'], nutriments = { sugars_100g: 5, salt_100g: 0.2 };
    searchBody = { page_count: 1, hits: [
      { code: oats, product_name: 'Scanned spread', categories },
      { code: '4006381333931', product_name: 'Cocoa spread', categories, nutriments },
      { code: '40063813', product_name: 'Jam', categories: ['en:spreads', 'en:jams'], nutriments: { sugars_100g: 0 } },
      { code: '40063820', product_name: 'scanned SPREAD', categories, nutriments: { sugars_100g: 0 } }] };
    const body = (await call('get', 'discovery/alternatives/' + oats + '?language=ar').expect(200)).body;
    expect(body.items.map((item: { name: string }) => item.name)).not.toEqual(expect.arrayContaining(['Jam']));
    expect(body.items.map((item: { name: string }) => item.name)).not.toEqual(expect.arrayContaining(['scanned SPREAD']));
    expect(JSON.stringify(body)).not.toContain('sweet-spreads');
    expect(similar(categories, categories)).toBe(true);
    expect(similar(categories, ['en:spreads', 'en:jams'])).toBe(false);
  });
  it('compares stored facts on a common basis', async () => {
    const body = (await call('post', 'discovery/compare', { barcodes: [milk, oats] }).expect(200)).body;
    expect(body).toMatchObject({ comparable: true, basis: '100g', best: { sugars: [oats], fiber: [oats] } });
    expect(body.best).not.toHaveProperty('salt');
    await call('post', 'discovery/compare', { barcodes: [milk, milk] }).expect(400);
  });

  it('renames, changes the password, revokes other sessions and deletes owned data', async () => {
    expect((await call('patch', 'account', { name: 'New name' }).expect(200)).body).toMatchObject({ name: 'New name' });
    const second = (await request(app.getHttpServer()).post('/api/auth/login').send({ email: emails[0], password }).expect(200)).body.accessToken as string;
    const newPassword = 'Another-synthetic-password-1!';
    await call('post', 'account/password', { currentPassword: 'wrong', newPassword }).expect(403);
    await call('post', 'account/password', { currentPassword: password, newPassword }).expect(204);
    await call('get', 'auth/me').expect(200);
    await call('get', 'auth/me', undefined, second).expect(401);
    await call('post', 'account/delete', { password }).expect(403);
    await call('post', 'account/delete', { password: newPassword }).expect(204);
    await call('get', 'auth/me').expect(401);
    expect(await db.userPreferences.count({ where: { user: { email: emails[0] } } })).toBe(0);
    await call('get', 'auth/me', undefined, other).expect(200);
  });
});
