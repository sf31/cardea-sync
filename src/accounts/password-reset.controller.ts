import {
  Body,
  type CanActivate,
  Controller,
  HttpCode,
  HttpStatus,
  Injectable,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  type ConfirmPasswordReset,
  confirmPasswordResetSchema,
  type PasswordReset,
  passwordResetSchema,
} from './accounts.schemas.js';
import {
  PasswordResetService,
  passwordResetDisabled,
} from './password-reset.service.js';

/** Answers 404 feature_disabled before the body is validated. */
@Injectable()
class PasswordResetEnabledGuard implements CanActivate {
  constructor(private readonly resets: PasswordResetService) {}

  canActivate(): boolean {
    if (!this.resets.enabled) {
      throw passwordResetDisabled();
    }
    return true;
  }
}

@Controller('v1/password-reset')
@UseGuards(ThrottlerGuard, PasswordResetEnabledGuard)
export class PasswordResetController {
  constructor(private readonly resets: PasswordResetService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async request(
    @Body({ schema: passwordResetSchema }) body: PasswordReset,
  ): Promise<void> {
    await this.resets.request(body.email);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirm(
    @Body({ schema: confirmPasswordResetSchema }) body: ConfirmPasswordReset,
  ): Promise<void> {
    return this.resets.confirm(body.email, body.code, body.newPassword);
  }
}
