import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  Patch,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { uuidField } from '../common/fields.js';
import { ApiError } from '../common/api-error.js';
import {
  registrationSchema,
  confirmSchema,
  changePasswordSchema,
  passwordConfirmationSchema,
  emailSchema,
  emailConfirmSchema,
  deviceName,
} from './accounts.schemas.js';
import { AccountsService } from './accounts.service.js';
import { AuthGuard, type DeviceSession, Session } from './auth.guard.js';
const rename = z.strictObject({ name: deviceName });

@Controller('v1')
@UseGuards(ThrottlerGuard)
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Post('accounts')
  async register(
    @Body({ schema: registrationSchema })
    body: z.infer<typeof registrationSchema>,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.accounts.register(body, ip);
    res.status('expiresAt' in result ? 202 : 201);
    return result;
  }

  @Post('accounts/confirm')
  confirm(
    @Body({ schema: confirmSchema }) body: z.infer<typeof confirmSchema>,
  ) {
    return this.accounts.create(body, body.code);
  }

  @Put('account/password')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  changePassword(
    @Session() session: DeviceSession,
    @Body({ schema: changePasswordSchema })
    body: z.infer<typeof changePasswordSchema>,
  ) {
    return this.accounts.changePassword(session, body);
  }

  @Put('account/email')
  @UseGuards(AuthGuard)
  async changeEmail(
    @Session() session: DeviceSession,
    @Body({ schema: emailSchema }) body: z.infer<typeof emailSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.accounts.changeEmail(
      session,
      body.password,
      body.email,
    );
    res.status(result ? 202 : 204);
    return result;
  }

  @Post('account/email/confirm')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  confirmEmail(
    @Session() session: DeviceSession,
    @Body({ schema: emailConfirmSchema })
    body: z.infer<typeof emailConfirmSchema>,
  ) {
    return this.accounts.confirmEmail(session, body.email, body.code);
  }

  @Delete('account')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  deleteAccount(
    @Session() session: DeviceSession,
    @Body({ schema: passwordConfirmationSchema })
    body: z.infer<typeof passwordConfirmationSchema>,
  ) {
    return this.accounts.deleteAccount(session, body.password);
  }

  @Get('devices')
  @UseGuards(AuthGuard)
  list(@Session() session: DeviceSession) {
    return this.accounts.devices(session);
  }

  @Patch('devices/current')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  rename(
    @Session() session: DeviceSession,
    @Body({ schema: rename }) body: z.infer<typeof rename>,
  ) {
    return this.accounts.rename(session, body.name);
  }

  @Delete('devices/:id')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  disconnect(
    @Session() session: DeviceSession,
    @Param('id') id: string,
    @Body({ schema: passwordConfirmationSchema })
    body: z.infer<typeof passwordConfirmationSchema>,
  ) {
    if (id === 'others')
      return this.accounts.disconnect(session, body.password);
    const parsed = uuidField.safeParse(id);
    if (!parsed.success)
      throw new ApiError(400, 'invalid_request', 'Invalid device ID.');
    return this.accounts.disconnect(session, body.password, parsed.data);
  }
}
