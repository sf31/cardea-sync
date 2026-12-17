import { Controller, Get } from '@nestjs/common';
import { ApiError } from './common/api-error.js';
import { AppService, type ServerInfo } from './app.service.js';

@Controller('v1')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('info')
  getInfo(): ServerInfo {
    return this.appService.getInfo();
  }

  /** RFC 2324. The only route that answers 418; clients never need it. */
  @Get('teapot')
  teapot(): never {
    throw new ApiError(418, 'im_a_teapot', "I'm a teapot.");
  }
}
