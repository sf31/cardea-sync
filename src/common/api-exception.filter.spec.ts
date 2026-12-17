import { type ArgumentsHost, Logger } from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter.js';

it('keeps driver messages, parameters and stacks out of logs and responses', () => {
  const error = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => {});
  const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  try {
    new ApiExceptionFilter().catch(
      new Error('query params: private-marker'),
      host,
    );
    expect(error.mock.calls).toEqual([['Unexpected request failure']]);
    expect(response.json.mock.calls).not.toContainEqual(
      expect.stringContaining('private-marker'),
    );
    expect(response.json).toHaveBeenCalledWith({
      error: { code: 'internal_error', message: 'Unexpected server error.' },
    });
  } finally {
    error.mockRestore();
  }
});
