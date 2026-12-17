import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { SyncModule } from '../sync/sync.module.js';
import { LiveGateway } from './live.gateway.js';

@Module({
  imports: [AccountsModule, SyncModule],
  providers: [LiveGateway],
})
export class LiveModule {}
