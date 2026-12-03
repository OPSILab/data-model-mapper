import { fromPattern, generateMock } from './mock-data';

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

describe('mock-data', () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', minLength: 3, maxLength: 12 },
      unit: { type: 'string', enum: ['EUR', 'USD'] },
      code: { type: 'string', pattern: '^[A-Z]{2}[0-9]{3}$' },
      observedAt: { type: 'string', format: 'date-time' },
      email: { type: 'string', format: 'email' },
      value: { type: 'number', minimum: 10, maximum: 20 },
      level: { type: 'integer', minimum: 1, maximum: 5, multipleOf: 2 },
      share: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1 },
      active: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] }, minItems: 1, maxItems: 3, uniqueItems: true },
      address: { type: 'object', properties: { city: { type: 'string' }, zip: { type: 'string', pattern: '^\\d{5}$' } }, required: ['city'] },
      kind: { const: 'Observation' },
      location: { $ref: '#/$defs/point' },
    },
    required: ['id', 'name', 'unit', 'code', 'observedAt', 'email', 'value', 'level', 'share', 'active', 'tags', 'address', 'kind', 'location'],
    $defs: {
      point: { type: 'object', properties: { type: { const: 'Point' }, coordinates: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } }, required: ['type', 'coordinates'] },
    },
  };

  it('N rows that follow the schema', () => {
    const rows = generateMock(schema, 25, { seed: 1 });
    expect(rows.length).toBe(25);
    for (const row of rows) {
      expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(row.name.length).toBeGreaterThanOrEqual(3);
      expect(row.name.length).toBeLessThanOrEqual(12);
      expect(['EUR', 'USD']).toContain(row.unit);
      expect(row.code).toMatch(/^[A-Z]{2}[0-9]{3}$/);
      expect(row.observedAt).toMatch(DATE_TIME);
      expect(row.email).toMatch(/^[^@]+@example\.org$/);
      expect(row.value).toBeGreaterThanOrEqual(10);
      expect(row.value).toBeLessThanOrEqual(20);
      expect([2, 4]).toContain(row.level);
      expect(row.share).toBeGreaterThan(0);
      expect(row.share).toBeLessThan(1);
      expect(typeof row.active).toBe('boolean');
      expect(row.tags.length).toBeGreaterThanOrEqual(1);
      expect(row.tags.length).toBeLessThanOrEqual(3);
      expect(new Set(row.tags).size).toBe(row.tags.length);
      expect(typeof row.address.city).toBe('string');
      if (row.address.zip !== undefined) expect(row.address.zip).toMatch(/^\d{5}$/);
      expect(row.kind).toBe('Observation');
      expect(row.location.type).toBe('Point');
      expect(row.location.coordinates.length).toBe(2);
    }
  });

  it('deterministic for a seed, different between seeds', () => {
    expect(generateMock(schema, 5, { seed: 7 })).toEqual(generateMock(schema, 5, { seed: 7 }));
    expect(generateMock(schema, 5, { seed: 7 })).not.toEqual(generateMock(schema, 5, { seed: 8 }));
  });

  it('optional properties: sometimes left out, never with probability 1', () => {
    const optional = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' } } };
    expect(generateMock(optional, 20, { optionalProbability: 1 }).every((r) => 'a' in r && 'b' in r)).toBe(true);
    expect(generateMock(optional, 20, { optionalProbability: 0 }).every((r) => Object.keys(r).length === 0)).toBe(true);
  });

  it('allOf merged, oneOf one of them, recursive $ref stops at maxDepth', () => {
    const composed = {
      allOf: [{ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] }, { properties: { b: { oneOf: [{ type: 'boolean' }] } }, required: ['b'] }],
    };
    const [row] = generateMock(composed, 1);
    expect(Number.isInteger(row.a)).toBe(true);
    expect(typeof row.b).toBe('boolean');
    const tree = { $defs: { node: { type: 'object', properties: { child: { $ref: '#/$defs/node' } }, required: ['child'] } }, $ref: '#/$defs/node' };
    let depth = 0;
    for (let node = generateMock(tree, 1, { maxDepth: 4 })[0]; node && node.child; node = node.child) depth++;
    expect(depth).toBeLessThanOrEqual(5);
  });

  it('fromPattern: simple patterns', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const pattern of ['^[A-Z]{2}[0-9]{3}$', '^(IT|FR)-\\d{4}$', '^[a-z]+(_[a-z]+)?$', '^NUTS[0-3]$'])
      for (let i = 0; i < 10; i++) expect(new RegExp(pattern).test(fromPattern(pattern, rnd)), pattern).toBe(true);
    expect(fromPattern('^(?!x)a$', rnd)).toBeNull();
    expect(fromPattern('[^a]', rnd)).toBeNull();
  });
});
