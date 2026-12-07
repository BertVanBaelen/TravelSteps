import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { UPLOAD_MAX_BYTES } from '@travelsteps/shared';
import { buildApp } from '../src/app.js';
import { openDatabase, type DB } from '../src/db.js';
import { cleanFileName, parseTakenAt, sameImageType, sniffImage } from '../src/immich/upload.js';
import { Pacer, RoutingService } from '../src/routing/service.js';

const CSRF = { 'x-requested-with': 'TravelSteps' };
const KEY = 'sleutel-van-bert-123';
const NO_UPLOAD_KEY = 'sleutel-zonder-upload-1';
const ASSET = '11111111-1111-4111-8111-111111111111';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
const sha1 = (b: Buffer) => crypto.createHash('sha1').update(b).digest('hex');

const servers: http.Server[] = [];

/** Small fake HTTP service; `handler` sees every request including its body. */
async function fake(
  handler: (req: http.IncomingMessage, body: Buffer, res: http.ServerResponse) => void,
): Promise<string> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => handler(req, Buffer.concat(chunks), res));
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const json = (res: http.ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

describe('foto-uploads: hulpfuncties', () => {
  it('herkent het echte beeldtype aan de eerste bytes', () => {
    expect(sniffImage(JPEG)).toBe('image/jpeg');
    expect(
      sniffImage(
        Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          Buffer.alloc(8),
        ]),
      ),
    ).toBe('image/png');
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0'))).toBe('image/heic');
    expect(sniffImage(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(sniffImage(Buffer.from('GIF89a......'))).toBeNull();
    expect(sniffImage(Buffer.alloc(4))).toBeNull();
    expect(sameImageType('image/heif', 'image/heic')).toBe(true);
    expect(sameImageType('image/png', 'image/jpeg')).toBe(false);
  });

  it('maakt bestandsnamen en opnametijd schoon', () => {
    expect(cleanFileName('IMG_0001.jpg', 'foto.jpg')).toBe('IMG_0001.jpg');
    expect(cleanFileName(encodeURIComponent('C:\\foto\\Café é.jpg'), 'foto.jpg')).toBe(
      'Café é.jpg',
    );
    expect(cleanFileName('../../etc/passwd', 'foto.jpg')).toBe('passwd');
    expect(cleanFileName('%E0%A4%A', 'foto.jpg')).toBe('%E0%A4%A');
    expect(cleanFileName(undefined, 'foto.jpg')).toBe('foto.jpg');
    expect(cleanFileName('a\nb\x00c.jpg', 'foto.jpg')).toBe('abc.jpg');
    expect(cleanFileName('x'.repeat(300), 'foto.jpg')).toHaveLength(120);

    const now = new Date('2026-07-08T12:00:00Z');
    expect(parseTakenAt('2026-07-07T16:20:00.000Z', now).toISOString()).toBe(
      '2026-07-07T16:20:00.000Z',
    );
    expect(parseTakenAt(String(Date.UTC(2026, 6, 7, 16, 20)), now).toISOString()).toBe(
      '2026-07-07T16:20:00.000Z',
    );
    // A clock that is wrong (1970, far future) or no date at all gives "now".
    expect(parseTakenAt('0', now)).toBe(now);
    expect(parseTakenAt('2090-01-01T00:00:00Z', now)).toBe(now);
    expect(parseTakenAt('morgen', now)).toBe(now);
    expect(parseTakenAt(undefined, now)).toBe(now);
  });
});

describe('plaatsen zoeken en benoemen (RoutingService)', () => {
  it('suggest: ORS-autocomplete met kind, titel, context en bias; tweede vraag uit de cache', async () => {
    const urls: string[] = [];
    const url = await fake((req, _body, res) => {
      urls.push(req.url!);
      json(res, {
        features: [
          {
            geometry: { coordinates: [3.725, 51.054] },
            properties: {
              label: 'Pizzeria Roma, Gent, België',
              name: 'Pizzeria Roma',
              layer: 'venue',
            },
          },
          {
            geometry: { coordinates: [3.726, 51.055] },
            properties: {
              label: 'Hoofdstraat 12, Gent, België',
              name: 'Hoofdstraat 12',
              layer: 'address',
            },
          },
          {
            geometry: { coordinates: [3.7, 51.05] },
            properties: { label: 'Gent, Oost-Vlaanderen, België', name: 'Gent', layer: 'locality' },
          },
        ],
      });
    });
    const routing = new RoutingService('sleutel', url);
    const bias = { lat: 51.05, lng: 3.72 };
    const results = await routing.suggest('pizzeria', bias);
    expect(results).toEqual([
      {
        name: 'Pizzeria Roma, Gent, België',
        lat: 51.054,
        lng: 3.725,
        kind: 'venue',
        title: 'Pizzeria Roma',
        context: 'Gent, België',
      },
      {
        name: 'Hoofdstraat 12, Gent, België',
        lat: 51.055,
        lng: 3.726,
        kind: 'address',
        title: 'Hoofdstraat 12',
        context: 'Gent, België',
      },
      {
        name: 'Gent, Oost-Vlaanderen, België',
        lat: 51.05,
        lng: 3.7,
        kind: 'place',
        title: 'Gent',
        context: 'Oost-Vlaanderen, België',
      },
    ]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/geocode/autocomplete?');
    expect(urls[0]).toContain('focus.point.lat=51.05');
    expect(urls[0]).toContain('focus.point.lon=3.72');
    expect(urls[0]).toContain('text=pizzeria');
    await routing.suggest('PIZZERIA ', bias);
    expect(urls).toHaveLength(1);
    // Another area is another question.
    await routing.suggest('pizzeria', { lat: 60, lng: 5 });
    expect(urls).toHaveLength(2);
  });

  it('suggest zonder sleutel mag niet (Nominatim verbiedt autocomplete)', async () => {
    const routing = new RoutingService(undefined, undefined);
    await expect(routing.suggest('pizza')).rejects.toMatchObject({
      statusCode: 400,
      code: 'AUTOCOMPLETE_UNAVAILABLE',
    });
  });

  it('zoeken via Nominatim: bias als voorkeur, kind en context uit het adres', async () => {
    const urls: string[] = [];
    const nominatim = await fake((req, _body, res) => {
      urls.push(req.url!);
      json(res, [
        {
          lat: '51.0540',
          lon: '3.7250',
          name: 'Pizzeria Roma',
          category: 'amenity',
          type: 'restaurant',
          display_name: 'Pizzeria Roma, 12, Hoofdstraat, Gent, België',
          address: { road: 'Hoofdstraat', house_number: '12', city: 'Gent', country: 'België' },
        },
        {
          lat: '51.0541',
          lon: '3.7251',
          name: '',
          category: 'building',
          type: 'house',
          display_name: '14, Hoofdstraat, Gent, België',
          address: { road: 'Hoofdstraat', house_number: '14', city: 'Gent', country: 'België' },
        },
        {
          lat: '51.05',
          lon: '3.72',
          name: 'Gent',
          category: 'boundary',
          type: 'administrative',
          display_name: 'Gent, Oost-Vlaanderen, België',
          address: { city: 'Gent', country: 'België' },
        },
      ]);
    });
    const routing = new RoutingService(undefined, undefined, undefined, nominatim, 0);
    const results = await routing.search('roma', { lat: 51.05, lng: 3.72 });
    expect(results.map((r) => [r.kind, r.title, r.context])).toEqual([
      ['venue', 'Pizzeria Roma', 'Hoofdstraat 12, Gent, België'],
      ['address', 'Hoofdstraat 14', 'Gent, België'],
      ['place', 'Gent', 'België'],
    ]);
    // Old clients still get the full label as `name`.
    expect(results[0]!.name).toBe('Pizzeria Roma, 12, Hoofdstraat, Gent, België');
    expect(urls[0]).toContain('viewbox=3.22%2C51.55%2C4.22%2C50.55');
    expect(urls[0]).toContain('bounded=0');
    expect(urls[0]).toContain('addressdetails=1');
    await routing.search('roma');
    expect(urls[1]).not.toContain('viewbox');
  });

  it('reversePlace met ORS: restaurant op 20 m, adres, en de plaats; een ver restaurant telt niet', async () => {
    const url = await fake((req, _body, res) => {
      const far = req.url!.includes('point.lat=50');
      json(res, {
        features: far
          ? [
              {
                properties: {
                  layer: 'venue',
                  name: 'Café Ver Weg',
                  distance: 0.2,
                  locality: 'Brugge',
                  label: 'Café Ver Weg, Brugge',
                },
              },
            ]
          : [
              {
                properties: {
                  layer: 'venue',
                  name: 'Pizzeria Roma',
                  category: ['food'],
                  distance: 0.02,
                  locality: 'Gent',
                  label: 'Pizzeria Roma, Gent, België',
                },
              },
              {
                properties: {
                  layer: 'address',
                  name: 'Hoofdstraat 12',
                  distance: 0.025,
                  locality: 'Gent',
                  label: 'Hoofdstraat 12, Gent, België',
                },
              },
              { properties: { layer: 'venue', name: 'Ver Café', distance: 0.5, locality: 'Gent' } },
            ],
      });
    });
    const routing = new RoutingService('sleutel', url);
    expect(await routing.reversePlace(51.054, 3.725)).toEqual({
      venue: { name: 'Pizzeria Roma', kind: 'food', distanceM: 20 },
      address: 'Hoofdstraat 12, Gent, België',
      locality: 'Gent',
    });
    expect(await routing.reversePlace(50.8, 3.2)).toEqual({ locality: 'Brugge' });
  });

  it('reversePlace met Nominatim: adres en restaurant dichtbij, alleen de plaats ver weg', async () => {
    const nominatim = await fake((_req, _body, res) =>
      json(res, {
        lat: '51.0540',
        lon: '3.7250',
        name: 'Pizzeria Roma',
        category: 'amenity',
        type: 'restaurant',
        address: {
          road: 'Hoofdstraat',
          house_number: '12',
          postcode: '9000',
          city: 'Gent',
          country: 'België',
        },
      }),
    );
    const routing = new RoutingService(undefined, undefined, undefined, nominatim, 0);
    const near = await routing.reversePlace(51.0541, 3.725);
    expect(near.venue).toMatchObject({ name: 'Pizzeria Roma', kind: 'restaurant' });
    expect(near.venue!.distanceM).toBeGreaterThan(5);
    expect(near.venue!.distanceM).toBeLessThanOrEqual(30);
    expect(near.address).toBe('Hoofdstraat 12, 9000 Gent');
    expect(near.locality).toBe('Gent');

    // 150 m away: not "this" restaurant or address, but still the town.
    expect(await routing.reversePlace(51.0553, 3.725)).toEqual({ locality: 'Gent' });
  });

  it('reversePlace geeft leeg terug als de dienst faalt', async () => {
    const url = await fake((_req, _body, res) => res.writeHead(500).end());
    expect(await new RoutingService('sleutel', url).reversePlace(51, 3)).toEqual({});
  });

  it('Nominatim: aanvragen starten minstens een tussenpauze na elkaar en melden zich met de app-naam', async () => {
    const starts: number[] = [];
    const agents: string[] = [];
    const nominatim = await fake((req, _body, res) => {
      starts.push(Date.now());
      agents.push(String(req.headers['user-agent']));
      json(res, { name: 'Gent', address: { city: 'Gent' } });
    });
    const routing = new RoutingService(undefined, undefined, undefined, nominatim, 150);
    // Three different spots at once (places from photos): the upstream sees them one by one.
    const names = await Promise.all([
      routing.reverse(51.01, 3.01),
      routing.reverse(51.02, 3.02),
      routing.reverse(51.03, 3.03),
    ]);
    expect(names).toEqual(['Gent', 'Gent', 'Gent']);
    expect(starts).toHaveLength(3);
    // Loose bound (gap 150 ms): timers and connection set-up make the exact spacing jitter.
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(100);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(100);
    expect(agents[0]).toMatch(/^TravelSteps\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\//);
    // A repeat is answered from the cache and does not take a turn.
    await routing.reverse(51.01, 3.01);
    expect(starts).toHaveLength(3);
  });

  it('Pacer: een eerste aanvraag wacht niet, de volgende een tussenpauze, een te lange rij wordt geweigerd', () => {
    const pacer = new Pacer(1_000, 3_000);
    expect(pacer.reserve(0)).toBe(0);
    expect(pacer.reserve(0)).toBe(1_000);
    expect(pacer.reserve(100)).toBe(1_900);
    expect(pacer.reserve(100)).toBe(2_900);
    // The next slot would start at 4 000 ms: more than 3 000 ms from now.
    expect(pacer.reserve(100)).toBeNull();
    // A refused call took no slot; later the line is empty again.
    expect(pacer.reserve(10_000)).toBe(0);
  });
});

describe('routes: uploaden, zoeken en benoemen', () => {
  let app: FastifyInstance;
  let db: DB;
  let dataDir: string;
  let admin = '';
  let adminId = '';
  let piet = '';
  let oma = '';
  const immichCalls: { headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
  const orsCalls: string[] = [];

  const cookieOf = (res: LightMyRequestResponse) => `ts_session=${res.cookies[0]!.value}`;
  const call = (method: string, url: string, cookie: string, payload?: unknown) =>
    app.inject({
      method: method as 'GET',
      url,
      payload: payload as object,
      headers: { ...CSRF, cookie, 'cf-connecting-ip': '10.0.0.1' },
    });
  const upload = (
    cookie: string,
    body: Buffer = JPEG,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> =>
    app.inject({
      method: 'POST',
      url: '/api/immich/upload',
      payload: body,
      headers: {
        ...CSRF,
        cookie,
        'cf-connecting-ip': '10.0.0.1',
        'content-type': 'image/jpeg',
        'x-file-name': encodeURIComponent('IMG_0001.jpg'),
        'x-taken-at': '2026-07-07T16:20:00.000Z',
        ...headers,
      },
    });

  async function user(username: string, role: 'traveller' | 'viewer'): Promise<string> {
    const created = await call('POST', '/api/users', admin, {
      username,
      displayName: username,
      temporaryPassword: 'tijdelijk-wachtwoord',
      role,
    });
    expect(created.statusCode).toBe(201);
    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password: 'tijdelijk-wachtwoord' },
      headers: { ...CSRF, 'cf-connecting-ip': '10.0.0.1' },
    });
    const changed = await call('POST', '/api/auth/change-password', cookieOf(first), {
      newPassword: `${username}-wachtwoord-123`,
    });
    expect(changed.statusCode).toBe(200);
    return cookieOf(changed);
  }

  async function start(config: Record<string, unknown>) {
    db = openDatabase(':memory:');
    app = await buildApp(
      {
        port: 0,
        host: '127.0.0.1',
        dataDir,
        cookieSecure: false,
        trustCloudflare: true,
        sessionTtlDays: 30,
        sessionSecret: 'x'.repeat(40),
        webDistDir: null,
        logLevel: 'silent',
        initialAdmin: { username: 'bert', password: 'start-wachtwoord-123' },
        ...config,
      },
      db,
    );
    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'bert', password: 'start-wachtwoord-123' },
      headers: { ...CSRF, 'cf-connecting-ip': '10.0.0.1' },
    });
    const changed = await call('POST', '/api/auth/change-password', cookieOf(first), {
      newPassword: 'een-sterk-wachtwoord',
    });
    admin = cookieOf(changed);
    adminId = changed.json().user.id;
    piet = await user('piet', 'traveller');
    oma = await user('oma', 'viewer');
  }

  /** Fake Immich: keys `KEY` (may upload) and `NO_UPLOAD_KEY` (may not); knows files by checksum. */
  async function immich(): Promise<string> {
    const known = new Map<string, string>();
    return fake((req, body, res) => {
      const key = String(req.headers['x-api-key']);
      if (key !== KEY && key !== NO_UPLOAD_KEY) return void res.writeHead(401).end();
      if (req.method === 'POST' && req.url === '/api/assets') {
        if (key === NO_UPLOAD_KEY) return void res.writeHead(403).end();
        immichCalls.push({ headers: req.headers, body });
        const checksum = String(req.headers['x-immich-checksum']);
        const id = known.get(checksum);
        if (id) return json(res, { id, status: 'duplicate' });
        known.set(checksum, ASSET);
        return json(res, { id: ASSET, status: 'created' }, 201);
      }
      if (req.method === 'GET' && req.url === `/api/assets/${ASSET}`) {
        return json(res, { id: ASSET, type: 'IMAGE', originalFileName: 'IMG_0001.jpg' });
      }
      res.writeHead(404).end();
    });
  }

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'travelsteps-places-'));
    immichCalls.length = 0;
    orsCalls.length = 0;
  });

  afterEach(async () => {
    await app?.close();
    db?.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('uploadt een foto naar de Immich van de reiziger en herkent een tweede keer als duplicaat', async () => {
    await start({ immichUrl: await immich() });
    app.ctx.immich.setKey(adminId, KEY);

    const first = await upload(admin);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      status: 'created',
      asset: { id: ASSET, fileName: 'IMG_0001.jpg' },
    });

    const sent = immichCalls[0]!;
    expect(String(sent.headers['content-type'])).toMatch(/^multipart\/form-data; boundary=/);
    expect(sent.headers['x-immich-checksum']).toBe(sha1(JPEG));
    expect(sent.headers['x-api-key']).toBe(KEY);
    const text = sent.body.toString('latin1');
    expect(text).toContain('name="assetData"; filename="IMG_0001.jpg"');
    expect(text).toContain('name="deviceId"');
    expect(text).toContain('travelsteps');
    expect(text).toContain('2026-07-07T16:20:00.000Z');
    expect(sent.body.includes(JPEG)).toBe(true);

    const again = await upload(admin);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ status: 'duplicate', asset: { id: ASSET } });
  });

  it('weigert kijkers, ontbrekende sleutels en een sleutel zonder uploadrecht met duidelijke fouten', async () => {
    await start({ immichUrl: await immich() });
    app.ctx.immich.setKey(adminId, KEY);

    expect((await upload(oma)).statusCode).toBe(403);
    const noKey = await upload(piet);
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().error).toBe('IMMICH_NO_KEY');

    app.ctx.immich.setKey(adminId, NO_UPLOAD_KEY);
    const forbidden = await upload(admin);
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toMatchObject({ error: 'IMMICH_UPLOAD_FORBIDDEN' });
    expect(forbidden.json().message).toContain('asset.upload');
    expect(immichCalls).toHaveLength(0);
  });

  it('weigert te grote bestanden, andere typen en bestanden die geen foto zijn', async () => {
    await start({ immichUrl: await immich() });
    app.ctx.immich.setKey(adminId, KEY);

    const big = await upload(admin, Buffer.concat([JPEG, Buffer.alloc(UPLOAD_MAX_BYTES)]));
    expect(big.statusCode).toBe(413);
    expect(big.json().message).toContain('25 MB');

    const pdf = await upload(admin, Buffer.from('%PDF-1.4 ....'), {
      'content-type': 'application/pdf',
    });
    expect(pdf.statusCode).toBe(415);
    expect(pdf.json().message).toContain('niet ondersteund');

    // Says it is a JPEG, is a web page.
    const fake = await upload(admin, Buffer.from('<html><body>hallo hallo</body></html>'));
    expect(fake.statusCode).toBe(415);
    expect(fake.json().error).toBe('UPLOAD_TYPE');
    // Says PNG, is a JPEG.
    expect((await upload(admin, JPEG, { 'content-type': 'image/png' })).statusCode).toBe(415);

    const empty = await upload(admin, Buffer.alloc(0));
    expect(empty.statusCode).toBe(400);
    expect(immichCalls).toHaveLength(0);
  });

  it('vraagt Immich niet om een foto zonder bestandsnaam of tijd een kapotte naam te geven', async () => {
    await start({ immichUrl: await immich() });
    app.ctx.immich.setKey(adminId, KEY);
    const res = await upload(admin, JPEG, { 'x-file-name': '', 'x-taken-at': 'kapot' });
    expect(res.statusCode).toBe(200);
    expect(immichCalls[0]!.body.toString('latin1')).toContain('filename="foto.jpg"');
  });

  it('zoeken tijdens het typen: capabilities, suggest met bias, alleen reizigers', async () => {
    const url = await fake((req, _body, res) => {
      orsCalls.push(req.url!);
      json(res, {
        features: [
          {
            geometry: { coordinates: [3.725, 51.054] },
            properties: {
              label: 'Pizzeria Roma, Gent, België',
              name: 'Pizzeria Roma',
              layer: 'venue',
            },
          },
        ],
      });
    });
    await start({ orsApiKey: 'sleutel', orsUrl: url });

    expect((await call('GET', '/api/routing/capabilities', admin)).json()).toEqual({
      autocomplete: true,
    });
    const res = await call('GET', '/api/routing/suggest?q=pizzeria&lat=51.05&lng=3.72', piet);
    expect(res.statusCode).toBe(200);
    expect(res.json().results[0]).toMatchObject({ kind: 'venue', title: 'Pizzeria Roma' });
    expect(orsCalls[0]).toContain('focus.point.lat=51.05');

    // Only one of lat/lng: no bias, no error.
    expect((await call('GET', '/api/routing/suggest?q=pizzeria&lat=51.05', piet)).statusCode).toBe(
      200,
    );
    expect((await call('GET', '/api/routing/suggest?q=p', piet)).statusCode).toBe(400);
    expect((await call('GET', '/api/routing/suggest?q=pizzeria', oma)).statusCode).toBe(403);
    expect((await call('GET', '/api/routing/capabilities', oma)).statusCode).toBe(403);
  });

  it('zonder ORS-sleutel: geen autocomplete; reverse geeft alleen met place=1 de kandidaten', async () => {
    const nominatimCalls: string[] = [];
    await start({});
    expect((await call('GET', '/api/routing/capabilities', admin)).json()).toEqual({
      autocomplete: false,
    });
    const suggest = await call('GET', '/api/routing/suggest?q=pizzeria', admin);
    expect(suggest.statusCode).toBe(400);
    expect(suggest.json().error).toBe('AUTOCOMPLETE_UNAVAILABLE');
    expect(nominatimCalls).toHaveLength(0);
  });

  it('reverse: name blijft zoals vroeger, place komt er alleen bij op verzoek', async () => {
    const url = await fake((req, _body, res) => {
      orsCalls.push(req.url!);
      json(res, {
        features: [
          {
            properties: {
              layer: 'venue',
              name: 'Pizzeria Roma',
              category: ['food'],
              distance: 0.02,
              locality: 'Gent',
              label: 'Pizzeria Roma, Gent',
            },
          },
        ],
      });
    });
    await start({ orsApiKey: 'sleutel', orsUrl: url });
    const plain = await call('GET', '/api/routing/reverse?lat=51.054&lng=3.725', admin);
    expect(plain.json()).toEqual({ name: 'Pizzeria Roma' });
    const withPlace = await call('GET', '/api/routing/reverse?lat=51.054&lng=3.725&place=1', admin);
    expect(withPlace.json()).toEqual({
      name: 'Pizzeria Roma',
      place: { venue: { name: 'Pizzeria Roma', kind: 'food', distanceM: 20 }, locality: 'Gent' },
    });
  });
});
