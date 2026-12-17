import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService, PROTOCOL_VERSION } from './app.service.js';
import { MAILER, type Mailer } from './mail/mailer.js';

describe('AppController', () => {
  const create = async (mailer: Mailer | null) =>
    (
      await Test.createTestingModule({
        controllers: [AppController],
        providers: [
          ConfigService,
          AppService,
          { provide: MAILER, useValue: mailer },
        ],
      }).compile()
    ).get(AppController);

  describe('getInfo', () => {
    it('reports password reset as disabled without a mailer', async () => {
      expect((await create(null)).getInfo()).toMatchObject({
        protocolVersion: PROTOCOL_VERSION,
        features: { passwordReset: false },
      });
    });

    it('reports password reset as enabled with a mailer', async () => {
      const mailer: Mailer = { send: () => Promise.resolve() };
      expect((await create(mailer)).getInfo().features.passwordReset).toBe(
        true,
      );
    });
  });
});
