import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';

export interface HealthStatus {
  status: 'ok';
}

/** Operator endpoints, outside the versioned API. */
@Controller()
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The process is running. */
  @Get('health')
  health(): HealthStatus {
    return { status: 'ok' };
  }

  /** The server can handle requests: the database answers. */
  @Get('ready')
  async ready(): Promise<HealthStatus> {
    try {
      await this.db.execute(sql`select 1`);
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
    return { status: 'ok' };
  }
}
