import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  type Credentials,
  credentialsSchema,
  type TokenResponse,
} from './accounts.schemas.js';
import { AccountsService } from './accounts.service.js';
import { AuthGuard, type DeviceSession, Session } from './auth.guard.js';

@Controller('v1/sessions')
@UseGuards(ThrottlerGuard)
export class SessionsController {
  constructor(private readonly accounts: AccountsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async logIn(
    @Body({ schema: credentialsSchema }) body: Credentials,
  ): Promise<TokenResponse> {
    return this.accounts.logIn(body);
  }

  @Delete('current')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logOut(@Session() session: DeviceSession): Promise<void> {
    await this.accounts.logOut(session);
  }
}
