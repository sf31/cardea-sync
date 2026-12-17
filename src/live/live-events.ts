import type { Change } from '../sync/sync.service.js';
import { Global, Injectable, Module } from '@nestjs/common';
import { EventEmitter } from 'node:events';

/**
 * In-process announcements that drive live updates. Notifications stay
 * inside one server process, so live updates need a single server instance.
 */
interface Events {
  stateChanged: [accountId: string, revision: number, changes: Change[]];
  tokenRevoked: [accountId: string, tokenHash: string];
  accountDeleted: [accountId: string];
}

@Injectable()
export class LiveEvents {
  private readonly emitter = new EventEmitter<Events>();

  /** An account's state changed; called after the change is committed. */
  stateChanged(accountId: string, revision: number, changes: Change[]): void {
    this.emitter.emit('stateChanged', accountId, revision, changes);
  }

  onStateChanged(
    listener: (accountId: string, revision: number, changes: Change[]) => void,
  ): () => void {
    this.emitter.on('stateChanged', listener);
    return () => {
      this.emitter.off('stateChanged', listener);
    };
  }

  /** A device logged out. */
  tokenRevoked(accountId: string, tokenHash: string): void {
    this.emitter.emit('tokenRevoked', accountId, tokenHash);
  }

  onTokenRevoked(
    listener: (accountId: string, tokenHash: string) => void,
  ): () => void {
    this.emitter.on('tokenRevoked', listener);
    return () => {
      this.emitter.off('tokenRevoked', listener);
    };
  }

  /** An account was deleted; called after the deletion is committed. */
  accountDeleted(accountId: string): void {
    this.emitter.emit('accountDeleted', accountId);
  }

  onAccountDeleted(listener: (accountId: string) => void): () => void {
    this.emitter.on('accountDeleted', listener);
    return () => {
      this.emitter.off('accountDeleted', listener);
    };
  }
}

@Global()
@Module({ providers: [LiveEvents], exports: [LiveEvents] })
export class LiveEventsModule {}
