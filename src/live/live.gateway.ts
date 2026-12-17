import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { Change } from '../sync/sync.service.js';
import { type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { TokenVerifier } from '../accounts/token-verifier.js';
import { SyncService } from '../sync/sync.service.js';
import { LiveEvents } from './live-events.js';

/** Close codes from docs/api-v1.md, section 10. */
export const CLOSE_UNAUTHENTICATED = 4401;
export const CLOSE_ACCOUNT_DELETED = 4410;

const HEARTBEAT_INTERVAL_MS = 30_000;

interface Connection {
  socket: WebSocket;
  tokenHash: string;
  alive: boolean;
  pending?: string[];
}

/**
 * `GET /v1/live`: tells a device the account's latest revision on connecting
 * and whenever it changes. Changes include complete entities or deleted IDs. Clients send nothing.
 */
@WebSocketGateway({ path: '/v1/live', maxPayload: 1024 })
export class LiveGateway
  implements OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  private readonly connections = new Map<string, Set<Connection>>();
  private readonly unsubscribe: (() => void)[] = [];
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly tokens: TokenVerifier,
    private readonly sync: SyncService,
    private readonly events: LiveEvents,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    this.unsubscribe.push(
      this.events.onStateChanged((accountId, revision, changes) =>
        this.notify(accountId, revision, changes),
      ),
      this.events.onTokenRevoked((accountId, tokenHash) =>
        this.closeWhere(
          accountId,
          CLOSE_UNAUTHENTICATED,
          (c) => c.tokenHash === tokenHash,
        ),
      ),
      this.events.onAccountDeleted((accountId) =>
        this.closeWhere(accountId, CLOSE_ACCOUNT_DELETED, () => true),
      ),
    );
    this.heartbeat = setInterval(
      () => this.checkHeartbeats(),
      HEARTBEAT_INTERVAL_MS,
    );
    this.heartbeat.unref();
  }

  onModuleDestroy(): void {
    this.unsubscribe.forEach((stop) => stop());
    clearInterval(this.heartbeat);
  }

  async handleConnection(
    socket: WebSocket,
    request: IncomingMessage,
  ): Promise<void> {
    try {
      const check = await this.tokens.verifyHeader(
        request.headers.authorization,
      );
      if (check.status !== 'valid') {
        socket.close(
          check.status === 'account_deleted'
            ? CLOSE_ACCOUNT_DELETED
            : CLOSE_UNAUTHENTICATED,
        );
        return;
      }
      if (socket.readyState !== socket.OPEN) {
        return;
      }

      const { accountId, tokenHash } = check.session;
      const existing = this.connections.get(accountId);
      if (
        existing &&
        [...existing].filter((c) => c.tokenHash === tokenHash).length >=
          this.config.get('SOCKET_LIMIT', { infer: true })
      ) {
        socket.close(4429);
        return;
      }
      const connection: Connection = {
        socket,
        tokenHash,
        alive: true,
        pending: [],
      };
      // Register before reading the revision, so no change is missed.
      this.add(accountId, connection);
      socket.on('pong', () => {
        connection.alive = true;
      });
      socket.on('close', () => this.remove(accountId, connection));

      const revision = await this.sync.getRevision(accountId);
      if (revision === undefined) {
        socket.close(CLOSE_ACCOUNT_DELETED);
        return;
      }
      // A revocation could have raced initial authentication.
      const fresh = await this.tokens.verifyHeader(
        request.headers.authorization,
      );
      if (fresh.status !== 'valid') {
        socket.close(fresh.status === 'account_deleted' ? 4410 : 4401);
        return;
      }
      send(socket, JSON.stringify({ type: 'ready', revision }));
      for (const frame of connection.pending ?? []) send(socket, frame);
      connection.pending = undefined;
    } catch {
      socket.close(1011);
    }
  }

  private notify(accountId: string, revision: number, changes: Change[]) {
    const frame = JSON.stringify({ type: 'changed', revision, changes });
    for (const c of this.connections.get(accountId) ?? []) {
      if (c.pending) c.pending.push(frame);
      else send(c.socket, frame);
    }
  }

  private closeWhere(
    accountId: string,
    code: number,
    matches: (connection: Connection) => boolean,
  ): void {
    for (const connection of this.connections.get(accountId) ?? []) {
      if (matches(connection)) {
        connection.socket.close(code);
      }
    }
  }

  /** Drops sockets that did not answer the previous ping. */
  private checkHeartbeats(): void {
    for (const connections of this.connections.values()) {
      for (const connection of connections) {
        if (!connection.alive) {
          connection.socket.terminate();
          continue;
        }
        connection.alive = false;
        connection.socket.ping();
      }
    }
  }

  private add(accountId: string, connection: Connection): void {
    const connections = this.connections.get(accountId) ?? new Set();
    connections.add(connection);
    this.connections.set(accountId, connections);
  }

  private remove(accountId: string, connection: Connection): void {
    const connections = this.connections.get(accountId);
    connections?.delete(connection);
    if (connections?.size === 0) {
      this.connections.delete(accountId);
    }
  }
}

function send(socket: WebSocket, frame: string) {
  if (socket.readyState === socket.OPEN) socket.send(frame);
}
