import { Budgets } from '../accounts/rate-limit.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  AuthGuard,
  type DeviceSession,
  Session,
} from '../accounts/auth.guard.js';
import { type PushEdits, pushEditsSchema } from './edits.js';
import { type PushResult, type State, SyncService } from './sync.service.js';

@Controller('v1')
@UseGuards(AuthGuard)
export class SyncController {
  constructor(
    private readonly sync: SyncService,
    private readonly budgets: Budgets,
  ) {}

  @Get('state')
  async getState(@Session() session: DeviceSession): Promise<State> {
    await this.budgets.take('STATE_RATE_LIMIT', session.tokenHash);
    return this.sync.getState(session.accountId);
  }

  @Post('edits')
  @HttpCode(HttpStatus.OK)
  async pushEdits(
    @Session() session: DeviceSession,
    @Body({ schema: pushEditsSchema }) body: PushEdits,
  ): Promise<PushResult> {
    await this.budgets.take('EDIT_RATE_LIMIT', session.tokenHash);
    return this.sync.pushEdits(session, body.edits);
  }
}
