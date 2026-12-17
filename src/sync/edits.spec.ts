import { barcodeFormats } from '../common/barcode-formats.js';
import { missingFields, parseEdit } from './edits.js';

const editId = '5b3c3c39-8a39-4a8f-9a49-9f9b7e2f8a10';
const card = {
  name: 'Coop',
  barcode: '2900012345678',
  barcodeFormat: 'ean13',
  color: 4280391411,
};

describe('parseEdit', () => {
  it('accepts a full card set, a partial item set and a delete', () => {
    for (const edit of [
      {
        editId,
        entity: 'card',
        id: '00000000-0000-4000-8000-000000000000',
        op: 'set',
        fields: card,
      },
      {
        editId,
        entity: 'item',
        id: '00000000-0000-4000-8000-000000000001',
        op: 'set',
        fields: { completedAt: null },
      },
      {
        editId,
        entity: 'item',
        id: '00000000-0000-4000-8000-000000000001',
        op: 'delete',
      },
    ]) {
      expect(parseEdit(edit)).toEqual(edit);
    }
  });

  it('accepts a long barcode and the largest ARGB colour', () => {
    const fields = { ...card, barcode: '0'.repeat(4096), color: 0xffffffff };
    expect(
      typeof parseEdit({
        editId,
        entity: 'card',
        id: '00000000-0000-4000-8000-000000000006',
        op: 'set',
        fields,
      }),
    ).toBe('object');
  });

  it.each([
    [
      'an unknown entity',
      { entity: 'list', id: editId, op: 'delete' },
      /entity must be/,
    ],
    [
      'an unknown op',
      { entity: 'card', id: editId, op: 'patch' },
      /op must be/,
    ],
    [
      'empty fields',
      { entity: 'item', id: editId, op: 'set', fields: {} },
      /must not be empty/,
    ],
    [
      'an unknown field',
      { entity: 'item', id: editId, op: 'set', fields: { usageCount: 3 } },
      /fields/,
    ],
    [
      'an empty name',
      { entity: 'item', id: editId, op: 'set', fields: { name: '' } },
      /fields\.name/,
    ],
    [
      'a name over 200 characters',
      {
        entity: 'item',
        id: editId,
        op: 'set',
        fields: { name: 'n'.repeat(201) },
      },
      /fields\.name/,
    ],
    [
      'a colour over 32 bits',
      { entity: 'card', id: editId, op: 'set', fields: { color: 2 ** 32 } },
      /fields\.color/,
    ],
    [
      'a fractional timestamp',
      { entity: 'item', id: editId, op: 'set', fields: { completedAt: 1.5 } },
      /fields\.completedAt/,
    ],
    [
      'an ID over 64 characters',
      { entity: 'item', id: 'x'.repeat(65), op: 'delete' },
      /^id:/,
    ],
    [
      'fields on a delete',
      { entity: 'item', id: editId, op: 'delete', fields: { name: 'a' } },
      /fields/,
    ],
    [
      'an unknown top-level key',
      { entity: 'item', id: editId, op: 'delete', extra: 1 },
      /Unexpected fields/,
    ],
  ])('rejects %s', (_case, edit, message) => {
    const result = parseEdit({ editId, ...edit });
    expect(typeof result).toBe('string');
    expect(result).toMatch(message);
  });
});

describe('missingFields', () => {
  it('lists the fields a new entity still needs', () => {
    expect(missingFields('card', { name: 'Coop' })).toEqual([
      'barcode',
      'barcodeFormat',
      'color',
    ]);
    expect(missingFields('item', { name: 'Milk', completedAt: null })).toEqual(
      [],
    );
  });
});

describe('v1 boundaries', () => {
  const parse = (fields: object, id: string = editId) =>
    parseEdit({ editId, entity: 'card', id, op: 'set', fields });
  it.each(['', 'a'.repeat(4097), 'a\0b', '\ud800'])(
    'rejects invalid barcode %#',
    (barcode) => {
      expect(typeof parse({ barcode })).toBe('string');
    },
  );
  it('normalizes IDs and preserves barcode text exactly', () => {
    for (const barcode of ['0', '001  ', '1'.repeat(4096)]) {
      expect(parse({ barcode }, editId.toUpperCase())).toMatchObject({
        id: editId,
        fields: { barcode },
      });
    }
    expect(typeof parse({ barcode: '0' }, '123')).toBe('string');
    expect(typeof parse({ name: '   ' })).toBe('string');
  });
  it('accepts supported string formats only', () => {
    for (const barcodeFormat of barcodeFormats)
      expect(typeof parse({ barcodeFormat })).toBe('object');
    for (const barcodeFormat of [32, '', 'itf', 'QRCODE', 'Unknown'])
      expect(typeof parse({ barcodeFormat })).toBe('string');
  });
});
