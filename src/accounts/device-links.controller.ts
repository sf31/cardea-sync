import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import {
  deviceName,
  code,
  passwordConfirmationSchema,
  type TokenResponse,
} from './accounts.schemas.js';
import { AuthGuard, type DeviceSession, Session } from './auth.guard.js';
import { type DeviceLink, DeviceLinksService } from './device-links.service.js';

const claimSchema = z.strictObject({ code, deviceName });
type Claim = z.infer<typeof claimSchema>;

@Controller('v1/device-links')
@UseGuards(ThrottlerGuard)
export class DeviceLinksController {
  constructor(private readonly links: DeviceLinksService) {}

  @Post()
  @UseGuards(AuthGuard)
  create(
    @Session() session: DeviceSession,
    @Body({ schema: passwordConfirmationSchema })
    body: z.infer<typeof passwordConfirmationSchema>,
  ): Promise<DeviceLink> {
    return this.links.create(session, body.password);
  }

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  async claim(
    @Body({ schema: claimSchema }) body: Claim,
  ): Promise<TokenResponse> {
    return this.links.claim(body.code, body.deviceName);
  }
}
