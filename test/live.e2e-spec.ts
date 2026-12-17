import pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createTestApp, resetDatabase } from './support/app.js';

const password = 'correct horse battery';

/** A live connection that records messages and its close code. */
class LiveClient {
  readonly messages: unknown[] = [];
  readonly closed: Promise<number>;
  private waiters: (() => void)[] = [];
  readonly socket: WebSocket;

  constructor(url: string, token?: string) {
    this.socket = new WebSocket(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    this.socket.on('message', (data) => {
      // Text frames arrive as a single Buffer.
      this.messages.push(JSON.parse((data as Buffer).toString('utf8')));
      this.waiters.splice(0).forEach((wake) => wake());
    });
    this.closed = new Promise((resolve) =>
      this.socket.on('close', (code) => resolve(code)),
    );
  }

  /** Waits until `count` messages have arrived. */
  async waitForMessages(count: number): Promise<unknown[]> {
    while (this.messages.length < count) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('No message within 2 seconds')),
          2000,
        );
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return this.messages;
  }

  close(): void {
    this.socket.close();
  }
}

describe('Live updates (e2e)', () => {
  let app: NestExpressApplication;
  let url: string;
  const clients: LiveClient[] = [];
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
  const setItem = (token: string, id: string, fields: object) =>
    api()
      .post('/v1/edits')
      .set('Authorization', `Bearer ${token}`)
      .send({
        edits: [
          { editId: randomUUID(), entity: 'item', id, op: 'set', fields },
        ],
      })
      .expect(200);
  const connect = (token?: string) => {
    const client = new LiveClient(url, token);
    clients.push(client);
    return client;
  };

  beforeEach(async () => {
    await resetDatabase();
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/v1/live`;
  });

  afterEach(async () => {
    clients.splice(0).forEach((client) => client.close());
    await app.close();
  });

  it('sends the current revision on connecting', async () => {
    const token = await signUp('home@example.com');
    await setItem(token, '00000000-0000-4000-8000-000000000001', {
      name: 'Milk',
      completedAt: null,
    });

    const live = connect(token);
    expect(await live.waitForMessages(1)).toEqual([
      { type: 'ready', revision: 1 },
    ]);
  });

  it('notifies every device of the account when the state changes', async () => {
    const phone = await signUp('home@example.com');
    const tablet = await logIn('home@example.com');
    const phoneLive = connect(phone);
    const tabletLive = connect(tablet);
    await phoneLive.waitForMessages(1);
    await tabletLive.waitForMessages(1);

    await setItem(phone, '00000000-0000-4000-8000-000000000001', {
      name: 'Milk',
      completedAt: null,
    });

    expect(await tabletLive.waitForMessages(2)).toEqual([
      { type: 'ready', revision: 0 },
      {
        type: 'changed',
        revision: 1,
        changes: [
          {
            entity: 'item',
            op: 'upsert',
            data: {
              id: '00000000-0000-4000-8000-000000000001',
              name: 'Milk',
              completedAt: null,
            },
          },
        ],
      },
    ]);
    // The sender is told too; the app ignores a revision it already has.
    expect((await phoneLive.waitForMessages(2))[1]).toEqual({
      type: 'changed',
      revision: 1,
      changes: [
        {
          entity: 'item',
          op: 'upsert',
          data: {
            id: '00000000-0000-4000-8000-000000000001',
            name: 'Milk',
            completedAt: null,
          },
        },
      ],
    });
  });

  it('sends cards in a format added within v1 unchanged', async () => {
    const token = await signUp('home@example.com');
    const live = connect(token);
    await live.waitForMessages(1);

    const card = {
      name: 'Coop',
      barcode: '0123456789',
      barcodeFormat: 'microQrCode',
      color: 4280391411,
    };
    await api()
      .post('/v1/edits')
      .set('Authorization', `Bearer ${token}`)
      .send({
        edits: [
          {
            editId: randomUUID(),
            entity: 'card',
            id: '00000000-0000-4000-8000-000000000000',
            op: 'set',
            fields: card,
          },
        ],
      })
      .expect(200);

    expect((await live.waitForMessages(2))[1]).toEqual({
      type: 'changed',
      revision: 1,
      changes: [
        {
          entity: 'card',
          op: 'upsert',
          data: { id: '00000000-0000-4000-8000-000000000000', ...card },
        },
      ],
    });
  });

  it('sends nothing when no edit is applied, or to other accounts', async () => {
    const token = await signUp('home@example.com');
    const neighbour = await signUp('neighbour@example.com');
    const live = connect(token);
    const neighbourLive = connect(neighbour);
    await live.waitForMessages(1);
    await neighbourLive.waitForMessages(1);

    // Rejected: a new item needs every field.
    await setItem(token, '00000000-0000-4000-8000-000000000001', {
      name: 'Milk',
    });
    await setItem(token, '00000000-0000-4000-8000-000000000002', {
      name: 'Bread',
      completedAt: null,
    });

    await live.waitForMessages(2);
    expect(live.messages).toEqual([
      { type: 'ready', revision: 0 },
      {
        type: 'changed',
        revision: 1,
        changes: [
          {
            entity: 'item',
            op: 'upsert',
            data: {
              id: '00000000-0000-4000-8000-000000000002',
              name: 'Bread',
              completedAt: null,
            },
          },
        ],
      },
    ]);
    expect(neighbourLive.messages).toHaveLength(1);
  });

  it.each([
    ['no token', undefined],
    ['an unknown token', 'not-a-real-token'],
  ])('closes with 4401 for %s', async (_case, token) => {
    const live = connect(token);
    expect(await live.closed).toBe(4401);
    expect(live.messages).toEqual([]);
  });

  it('closes only the device that logs out, with 4401', async () => {
    const phone = await signUp('home@example.com');
    const tablet = await logIn('home@example.com');
    const phoneLive = connect(phone);
    const tabletLive = connect(tablet);
    await phoneLive.waitForMessages(1);
    await tabletLive.waitForMessages(1);

    await api()
      .delete('/v1/sessions/current')
      .set('Authorization', `Bearer ${phone}`)
      .expect(204);

    expect(await phoneLive.closed).toBe(4401);
    await setItem(tablet, '00000000-0000-4000-8000-000000000001', {
      name: 'Milk',
      completedAt: null,
    });
    expect((await tabletLive.waitForMessages(2))[1]).toEqual({
      type: 'changed',
      revision: 1,
      changes: [
        {
          entity: 'item',
          op: 'upsert',
          data: {
            id: '00000000-0000-4000-8000-000000000001',
            name: 'Milk',
            completedAt: null,
          },
        },
      ],
    });
  });

  it('closes every device with 4410 when the account is deleted', async () => {
    const phone = await signUp('home@example.com');
    const tablet = await logIn('home@example.com');
    const phoneLive = connect(phone);
    const tabletLive = connect(tablet);
    await phoneLive.waitForMessages(1);
    await tabletLive.waitForMessages(1);

    await api()
      .delete('/v1/account')
      .set('Authorization', `Bearer ${phone}`)
      .send({ password })
      .expect(204);

    expect(await phoneLive.closed).toBe(4410);
    expect(await tabletLive.closed).toBe(4410);

    // Reconnecting with a deleted account's token is refused the same way.
    expect(await connect(tablet).closed).toBe(4410);
  });

  it('recovers a missed revision, deduplicates a lost acknowledgement and broadcasts the final deletion', async () => {
    const phone = await signUp('home@example.com');
    const tablet = await logIn('home@example.com');
    const disconnected = connect(tablet);
    await disconnected.waitForMessages(1);
    disconnected.close();
    await disconnected.closed;
    const id = randomUUID();
    const create = {
      entity: 'item',
      op: 'set',
      editId: randomUUID(),
      id,
      fields: { name: 'Milk', completedAt: null },
    };
    const post = (edits: object[]) =>
      api()
        .post('/v1/edits')
        .set('Authorization', 'Bearer ' + phone)
        .send({ edits })
        .expect(200);
    await post([create]);
    const online = connect(tablet);
    expect(await online.waitForMessages(1)).toEqual([
      { type: 'ready', revision: 1 },
    ]);
    const snapshot = await api()
      .get('/v1/state')
      .set('Authorization', 'Bearer ' + tablet)
      .expect(200);
    expect(snapshot.body.items).toEqual([{ id, ...create.fields }]);
    await post([{ ...create, editId: create.editId.toUpperCase() }]);
    await post([
      { ...create, editId: randomUUID(), fields: { name: 'Bread' } },
      { entity: 'item', op: 'delete', id, editId: randomUUID() },
    ]);
    expect((await online.waitForMessages(2))[1]).toEqual({
      type: 'changed',
      revision: 2,
      changes: [{ entity: 'item', op: 'delete', id }],
    });
    await api()
      .delete('/v1/devices/others')
      .set('Authorization', 'Bearer ' + phone)
      .send({ password })
      .expect(204);
    expect(await online.closed).toBe(4401);
  });
  it('limits connections per session', async () => {
    const token = await signUp('home@example.com');
    await connect(token).waitForMessages(1);
    await connect(token).waitForMessages(1);
    expect(await connect(token).closed).toBe(4429);
  });

  it('measures edit batches and live delivery', async () => {
    const token = await signUp('home@example.com');
    const socket = connect(token);
    await socket.waitForMessages(1);
    const id = randomUUID();
    const queries = vi.spyOn(pg.Client.prototype, 'query');
    try {
      for (const size of [1, 10, 100, 500]) {
        const edits = Array.from({ length: size }, (_, i) => ({
          entity: 'item',
          op: 'set',
          editId: randomUUID(),
          id,
          fields: { name: 'Item ' + i, completedAt: null },
        }));
        queries.mockClear();
        const start = performance.now();
        const response = await api()
          .post('/v1/edits')
          .set('Authorization', 'Bearer ' + token)
          .send({ edits })
          .expect(200);
        const elapsed = Math.round(performance.now() - start);
        const messages = await socket.waitForMessages(
          response.body.revision + 1,
        );
        expect(messages.at(-1)).toMatchObject({
          changes: [{ data: { id, name: 'Item ' + (size - 1) } }],
        });
        if (process.env.REPORT_BATCH_METRICS)
          process.stdout.write(
            JSON.stringify({
              size,
              httpMs: elapsed,
              liveMs: Math.round(performance.now() - start),
              queries: queries.mock.calls.length,
              rssMiB: Math.round(process.memoryUsage.rss() / 1048576),
            }) + '\n',
          );
      }
    } finally {
      queries.mockRestore();
    }
  }, 30000);
});
