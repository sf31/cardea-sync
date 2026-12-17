import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, query, resetDatabase } from './support/app.js';

const password = 'correct horse battery';
const card = {
  name: 'Coop',
  barcode: '2900012345678',
  barcodeFormat: 'ean13',
  color: 4280391411,
};

type Edit = Record<string, unknown>;
const setItem = (id: string, fields: object, editId = randomUUID()): Edit => ({
  editId,
  entity: 'item',
  id,
  op: 'set',
  fields,
});
const setCard = (id: string, fields: object, editId = randomUUID()): Edit => ({
  editId,
  entity: 'card',
  id,
  op: 'set',
  fields,
});
const remove = (entity: string, id: string, editId = randomUUID()): Edit => ({
  editId,
  entity,
  id,
  op: 'delete',
});

describe('Sync (e2e)', () => {
  let app: NestExpressApplication;
  let token: string;
  const api = () => request(app.getHttpServer());

  const signUp = async (email: string) =>
    (
      await api()
        .post('/v1/accounts')
        .send({ email, password, deviceName: 'Phone' })
        .expect(201)
    ).body.token as string;
  const logIn = async (email: string) =>
    (
      await api()
        .post('/v1/sessions')
        .send({ email, password, deviceName: 'Phone' })
        .expect(200)
    ).body.token as string;
  const push = (edits: Edit[], as = token) =>
    api()
      .post('/v1/edits')
      .set('Authorization', `Bearer ${as}`)
      .send({ edits });
  const state = async (as = token) =>
    (
      await api()
        .get('/v1/state')
        .set('Authorization', `Bearer ${as}`)
        .expect(200)
    ).body;

  beforeEach(async () => {
    await resetDatabase();
    app = await createTestApp();
    token = await signUp('home@example.com');
  });

  afterEach(async () => {
    await app.close();
  });

  it('starts with an empty state at revision 0', async () => {
    expect(await state()).toEqual({ revision: 0, cards: [], items: [] });
  });

  it('creates, updates and deletes cards and items', async () => {
    const created = await push([
      setCard('00000000-0000-4000-8000-000000000000', card),
      setItem('00000000-0000-4000-8000-000000000001', {
        name: 'Milk',
        completedAt: null,
      }),
    ]).expect(200);
    expect(created.body.revision).toBe(1);
    expect(created.body.results.map((r: Edit) => r.status)).toEqual([
      'applied',
      'applied',
    ]);
    expect(await state()).toEqual({
      revision: 1,
      cards: [{ id: '00000000-0000-4000-8000-000000000000', ...card }],
      items: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Milk',
          completedAt: null,
        },
      ],
    });

    await push([
      setCard('00000000-0000-4000-8000-000000000000', { barcode: '123' }),
      setItem('00000000-0000-4000-8000-000000000001', {
        completedAt: 1765479000000,
      }),
    ]).expect(200);
    expect(await state()).toEqual({
      revision: 2,
      cards: [
        { id: '00000000-0000-4000-8000-000000000000', ...card, barcode: '123' },
      ],
      items: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Milk',
          completedAt: 1765479000000,
        },
      ],
    });

    await push([
      remove('card', '00000000-0000-4000-8000-000000000000'),
      remove('item', '00000000-0000-4000-8000-000000000001'),
    ]).expect(200);
    expect(await state()).toEqual({ revision: 3, cards: [], items: [] });
  });

  it('stores and returns every format added within v1', async () => {
    const formats = [
      'maxiCode',
      'microQrCode',
      'dataBar',
      'dataBarExpanded',
      'dataBarLimited',
      'unknown',
    ];
    const cards = formats.map((barcodeFormat, index) => ({
      id: `00000000-0000-4000-8000-00000000000${index}`,
      ...card,
      barcodeFormat,
    }));
    const response = await push([
      ...cards.map(({ id, ...fields }) => setCard(id, fields)),
      setCard('00000000-0000-4000-8000-000000000009', {
        ...card,
        barcodeFormat: 'itf',
      }),
    ]).expect(200);
    expect(response.body.results.map((r: Edit) => r.status)).toEqual([
      ...formats.map(() => 'applied'),
      'rejected',
    ]);
    expect(response.body.results[6].error.code).toBe('invalid_request');
    expect((await state()).cards).toEqual(cards);
  });

  it('returns results in order, with edit IDs', async () => {
    const first = randomUUID();
    const second = randomUUID();
    const response = await push([
      setItem(
        '00000000-0000-4000-8000-000000000001',
        { name: 'Milk', completedAt: null },
        first,
      ),
      setItem(
        '00000000-0000-4000-8000-000000000002',
        { name: 'Bread' },
        second,
      ),
    ]).expect(200);
    expect(response.body).toEqual({
      results: [
        { editId: first, status: 'applied' },
        {
          editId: second,
          status: 'rejected',
          error: {
            code: 'invalid_request',
            message: 'A new item needs: completedAt.',
          },
        },
      ],
      revision: 1,
    });
  });

  it('keeps the revision when nothing is applied', async () => {
    await push([
      setItem('00000000-0000-4000-8000-000000000001', {
        name: 'Milk',
        completedAt: null,
      }),
    ]);
    await push([remove('item', '00000000-0000-4000-8000-000000000001')]);
    const response = await push([
      setItem('00000000-0000-4000-8000-000000000001', { name: 'Again' }),
      setItem('00000000-0000-4000-8000-000000000002', { name: '' }),
    ]).expect(200);
    expect(response.body.results.map((r: Edit) => r.status)).toEqual([
      'ignored',
      'rejected',
    ]);
    expect(response.body.revision).toBe(2);
    expect((await state()).revision).toBe(2);
  });

  it('rejects invalid edits one by one and applies the rest', async () => {
    const response = await push([
      { editId: randomUUID(), entity: 'list', id: 'x', op: 'delete' },
      setItem('00000000-0000-4000-8000-000000000001', {
        name: 'Milk',
        completedAt: null,
        usageCount: 2,
      }),
      setItem('00000000-0000-4000-8000-000000000002', {
        name: 'Bread',
        completedAt: null,
      }),
    ]).expect(200);
    expect(response.body.results.map((r: Edit) => r.status)).toEqual([
      'rejected',
      'rejected',
      'applied',
    ]);
    expect((await state()).items).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000002',
        name: 'Bread',
        completedAt: null,
      },
    ]);
  });

  describe('conflicts', () => {
    let other: string;

    beforeEach(async () => {
      other = await logIn('home@example.com');
      await push([
        setItem('00000000-0000-4000-8000-000000000001', {
          name: 'Milk',
          completedAt: null,
        }),
      ]);
    });

    it('merges edits to different fields from two devices', async () => {
      await push([
        setItem('00000000-0000-4000-8000-000000000001', { name: 'Oat milk' }),
      ]);
      await push(
        [
          setItem('00000000-0000-4000-8000-000000000001', {
            completedAt: 1765479000000,
          }),
        ],
        other,
      );
      expect((await state()).items).toEqual([
        {
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Oat milk',
          completedAt: 1765479000000,
        },
      ]);
    });

    it('keeps the last edit received for the same field', async () => {
      await push(
        [setItem('00000000-0000-4000-8000-000000000001', { name: 'Oat milk' })],
        other,
      );
      await push([
        setItem('00000000-0000-4000-8000-000000000001', { name: 'Soy milk' }),
      ]);
      expect((await state(other)).items[0].name).toBe('Soy milk');
    });

    it('lets deletion win over a later edit from an offline device', async () => {
      await push([remove('item', '00000000-0000-4000-8000-000000000001')]);
      const late = await push(
        [
          setItem('00000000-0000-4000-8000-000000000001', {
            name: 'Milk',
            completedAt: 1765479000000,
          }),
        ],
        other,
      ).expect(200);
      expect(late.body.results[0].status).toBe('ignored');
      expect((await state()).items).toEqual([]);
    });

    it('ignores deleting an entity twice, and never recreates it', async () => {
      await push([remove('item', '00000000-0000-4000-8000-000000000001')]);
      const again = await push(
        [
          remove('item', '00000000-0000-4000-8000-000000000001'),
          setItem('00000000-0000-4000-8000-000000000001', {
            name: 'Milk',
            completedAt: null,
          }),
        ],
        other,
      ).expect(200);
      expect(again.body.results.map((r: Edit) => r.status)).toEqual([
        'ignored',
        'ignored',
      ]);
    });

    it('records a delete for an ID the server never had', async () => {
      await push([remove('card', '00000000-0000-4000-8000-000000000004')]);
      const late = await push(
        [setCard('00000000-0000-4000-8000-000000000004', card)],
        other,
      );
      expect(late.body.results[0].status).toBe('ignored');
    });

    it('keeps card and item IDs apart', async () => {
      await push([remove('card', '00000000-0000-4000-8000-000000000001')]);
      expect((await state()).items).toHaveLength(1);
    });

    it('applies simultaneous requests from two devices one after another', async () => {
      const [a, b] = await Promise.all([
        push([
          setItem('00000000-0000-4000-8000-000000000001', { name: 'Oat milk' }),
        ]),
        push(
          [
            setItem('00000000-0000-4000-8000-000000000002', {
              name: 'Bread',
              completedAt: null,
            }),
          ],
          other,
        ),
      ]);
      expect([a.body.revision, b.body.revision].sort((x, y) => x - y)).toEqual([
        2, 3,
      ]);
      const current = await state();
      expect(current.revision).toBe(3);
      expect(current.items).toHaveLength(2);
    });
  });

  describe('retries', () => {
    it('returns the original result and changes nothing', async () => {
      const editId = randomUUID();
      const first = await push([
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Milk', completedAt: null },
          editId,
        ),
      ]).expect(200);
      await push([
        setItem('00000000-0000-4000-8000-000000000001', { name: 'Bread' }),
      ]);

      const retry = await push([
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Milk', completedAt: null },
          editId,
        ),
      ]).expect(200);
      expect(retry.body.results).toEqual(first.body.results);
      expect(retry.body.revision).toBe(2);
      expect((await state()).items[0].name).toBe('Bread');
    });

    it('repeats a rejected result too', async () => {
      const editId = randomUUID();
      const first = await push([
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Milk' },
          editId,
        ),
      ]);
      const retry = await push([
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Milk' },
          editId,
        ),
      ]);
      expect(first.body.results[0].status).toBe('rejected');
      expect(retry.body.results).toEqual(first.body.results);
    });

    it('applies a repeated edit ID only once inside one request', async () => {
      const editId = randomUUID();
      const response = await push([
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Milk', completedAt: null },
          editId,
        ),
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Bread' },
          editId,
        ),
      ]).expect(200);
      expect(response.body.results.map((r: Edit) => r.status)).toEqual([
        'applied',
        'applied',
      ]);
      expect((await state()).items[0].name).toBe('Milk');
    });

    it('forgets edit IDs after 30 days', async () => {
      const editId = randomUUID();
      await push([
        setItem(
          '00000000-0000-4000-8000-000000000001',
          { name: 'Milk', completedAt: null },
          editId,
        ),
      ]);
      await query(
        "UPDATE processed_edits SET processed_at = now() - interval '31 days'",
      );
      await push([
        setItem('00000000-0000-4000-8000-000000000001', { name: 'Bread' }),
      ]);
      const rows = await query<{ edit_id: string }>(
        'SELECT edit_id FROM processed_edits',
      );
      expect(rows.map((row) => row.edit_id)).not.toContain(editId);
    });
  });

  describe('whole-request errors', () => {
    it.each([
      ['a missing edits array', {}],
      ['edits that are not a list', { edits: 'none' }],
      [
        'an edit without an edit ID',
        { edits: [{ entity: 'item', id: 'x', op: 'delete' }] },
      ],
      [
        'an edit ID that is not a UUID',
        { edits: [{ editId: 'abc', entity: 'item', id: 'x', op: 'delete' }] },
      ],
      ['an unknown top-level field', { edits: [], since: 3 }],
    ])('rejects %s: 400', async (_case, body) => {
      const response = await api()
        .post('/v1/edits')
        .set('Authorization', `Bearer ${token}`)
        .send(body)
        .expect(400);
      expect(response.body.error.code).toBe('invalid_request');
    });

    it('rejects more than 500 edits: 413 payload_too_large', async () => {
      const edits = Array.from({ length: 501 }, (_, i) =>
        remove('item', `i${i}`),
      );
      const response = await push(edits).expect(413);
      expect(response.body.error.code).toBe('payload_too_large');
    });

    it('rejects only creations over the entity limit', async () => {
      // ENTITY_LIMIT is 20 in the e2e configuration.
      const fill = Array.from({ length: 20 }, (_, i) =>
        setItem(`00000000-0000-4000-8000-${String(i + 3).padStart(12, '0')}`, {
          name: `Item ${i}`,
          completedAt: null,
        }),
      );
      await push(fill).expect(200);

      const response = await push([
        setItem('00000000-0000-4000-8000-000000000003', { name: 'Renamed' }),
        setCard('00000000-0000-4000-8000-000000000000', card),
      ]).expect(200);
      expect(response.body.results[1].error.code).toBe('storage_limit_reached');
      const current = await state();
      expect(current.revision).toBe(2);
      expect(
        current.items.find(
          (i: Edit) => i.id === '00000000-0000-4000-8000-000000000003',
        ).name,
      ).toBe('Renamed');
      expect(current.cards).toEqual([]);

      // Deleting makes room again.
      await push([
        remove('item', '00000000-0000-4000-8000-000000000003'),
        setCard('00000000-0000-4000-8000-000000000000', card),
      ]).expect(200);
    });
  });

  describe('accounts and authentication', () => {
    it('keeps accounts apart', async () => {
      const neighbour = await signUp('neighbour@example.com');
      await push([
        setItem('00000000-0000-4000-8000-000000000001', {
          name: 'Milk',
          completedAt: null,
        }),
      ]);
      await push(
        [remove('item', '00000000-0000-4000-8000-000000000001')],
        neighbour,
      );
      expect(await state(neighbour)).toEqual({
        revision: 1,
        cards: [],
        items: [],
      });
      expect((await state()).items).toHaveLength(1);
    });

    it('requires a token: 401', async () => {
      await api().get('/v1/state').expect(401);
      await api().post('/v1/edits').send({ edits: [] }).expect(401);
    });

    it('answers 410 after deletion and removes all sync data', async () => {
      const other = await logIn('home@example.com');
      await push([
        setItem('00000000-0000-4000-8000-000000000001', {
          name: 'Milk',
          completedAt: null,
        }),
        setCard('00000000-0000-4000-8000-000000000000', card),
        remove('item', '00000000-0000-4000-8000-000000000005'),
      ]);
      await api()
        .delete('/v1/account')
        .set('Authorization', `Bearer ${token}`)
        .send({ password })
        .expect(204);

      await api()
        .get('/v1/state')
        .set('Authorization', `Bearer ${other}`)
        .expect(410);
      await push([], other).expect(410);
      for (const table of [
        'cards',
        'items',
        'deleted_entities',
        'processed_edits',
      ]) {
        expect(await query(`SELECT 1 FROM ${table}`)).toHaveLength(0);
      }
    });
  });
});
