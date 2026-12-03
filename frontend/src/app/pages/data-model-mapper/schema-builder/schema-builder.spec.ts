import {
  fieldsToSchema,
  newField,
  propertyToField,
  schemaToFields,
  SCHEMA_DIALECT,
  setType,
  validateFields,
  SchemaField,
} from './schema-builder';

function field(name: string, type: any, extra: Partial<SchemaField> = {}): SchemaField {
  return Object.assign(newField(type, name), extra);
}

describe('schema-builder', () => {
  it('builds a JSON Schema 2020-12 object with properties and required', () => {
    const schema = fieldsToSchema(
      [
        field('id', 'string', { required: true, keywords: { format: 'uuid' } }),
        field('value', 'number', { keywords: { minimum: '0', maximum: 100 } }),
        field('flag', 'boolean'),
      ],
      { title: 'Observation', description: 'one value' }
    );
    expect(schema).toEqual({
      $schema: SCHEMA_DIALECT,
      title: 'Observation',
      description: 'one value',
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        value: { type: 'number', minimum: 0, maximum: 100 },
        flag: { type: 'boolean' },
      },
      required: ['id'],
    });
  });

  it('lists become arrays of the type of the field, defaults are parsed as JSON', () => {
    const schema = fieldsToSchema([
      field('unit', 'string', { keywords: { enum: 'EUR\nUSD\n\n' } }),
      field('level', 'integer', { keywords: { enum: '0\n1\n2', default: '1' } }),
      field('tags', 'array', { keywords: { default: '["a"]' } }),
    ]);
    expect(schema.properties.unit.enum).toEqual(['EUR', 'USD']);
    expect(schema.properties.level.enum).toEqual([0, 1, 2]);
    expect(schema.properties.level.default).toBe(1);
    expect(schema.properties.tags.default).toEqual(['a']);
  });

  it('nested objects and arrays of objects', () => {
    const address = field('address', 'object', {
      required: true,
      additionalProperties: false,
      fields: [field('street', 'string', { required: true }), field('zip', 'string', { keywords: { pattern: '^[0-9]{5}$' } })],
    });
    const readings = field('readings', 'array', {
      keywords: { minItems: 1, uniqueItems: true },
      items: field('', 'object', { fields: [field('at', 'string', { keywords: { format: 'date-time' } })] }),
    });
    const schema = fieldsToSchema([address, readings]);
    expect(schema.properties.address).toEqual({
      type: 'object',
      properties: { street: { type: 'string' }, zip: { type: 'string', pattern: '^[0-9]{5}$' } },
      required: ['street'],
      additionalProperties: false,
    });
    expect(schema.properties.readings).toEqual({
      type: 'array',
      minItems: 1,
      uniqueItems: true,
      items: { type: 'object', properties: { at: { type: 'string', format: 'date-time' } } },
    });
    expect(schema.required).toEqual(['address']);
  });

  it('changing type keeps what the new type has and drops the rest', () => {
    const f = field('code', 'string', { required: true, description: 'd', keywords: { maxLength: 3, default: '"x"', examples: 'a' } });
    setType(f, 'integer');
    expect(f.keywords).toEqual({ default: '"x"', examples: 'a' });
    expect(f.required).toBe(true);
    setType(f, 'array');
    expect(f.items.type).toBe('string');
    setType(f, 'object');
    expect(f.items).toBeUndefined();
    expect(f.fields).toEqual([]);
  });

  it('round trip: an existing schema opened and applied again is the same, unknown keywords included', () => {
    const original = {
      $schema: SCHEMA_DIALECT,
      $id: 'https://example.org/x.json',
      title: 'X',
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uri', 'x-ngsi': { model: 'm' } },
        location: { $ref: '#/$defs/point' },
        either: { type: ['string', 'null'] },
        values: { type: 'array', items: { type: 'number', minimum: 0 }, maxItems: 10 },
        meta: { type: 'object', properties: { a: { type: 'integer', enum: [1, 2] } }, required: ['a'], additionalProperties: { type: 'string' } },
      },
      required: ['id'],
      additionalProperties: false,
      $defs: { point: { type: 'object' } },
    };
    const { fields, options } = schemaToFields(original);
    expect(fields.map((f) => f.type)).toEqual(['string', 'raw', 'raw', 'array', 'object']);
    expect(fieldsToSchema(fields, options)).toEqual(original);
  });

  it('a property the editor does not handle stays as JSON', () => {
    const f = propertyToField('geo', { oneOf: [{ type: 'string' }, { type: 'number' }] });
    expect(f.type).toBe('raw');
    expect(JSON.parse(f.raw)).toEqual({ oneOf: [{ type: 'string' }, { type: 'number' }] });
  });

  it('validation: names, duplicates, ranges, regex, enum and default types, custom JSON', () => {
    const problems = validateFields([
      field('', 'string'),
      field('a', 'string', { keywords: { minLength: 5, maxLength: 2, pattern: '([' } }),
      field('a', 'integer', { keywords: { enum: '1\nx', default: '1.5', multipleOf: 0 } }),
      field('o', 'object', { fields: [field('in', 'number', { keywords: { minimum: 'abc' } })] }),
      field('arr', 'array', { items: field('', 'string', { keywords: { minLength: -1 } }) }),
      field('c', 'raw', { raw: '{ not json' }),
    ]);
    const text = problems.map((p) => p.path + ': ' + p.message);
    expect(text).toContain('?: the field has no name');
    expect(text).toContain('a: minLength is greater than maxLength');
    expect(text).toContain('a: Pattern: not a valid regular expression');
    expect(text).toContain('a: two fields with the same name');
    expect(text).toContain('a: Allowed values: "x" is not an integer');
    expect(text).toContain('a: Default: not a integer');
    expect(text).toContain('a: Multiple of: must be greater than 0');
    expect(text).toContain('o.in: Minimum: not a number');
    expect(text).toContain('arr[]: Min length: must be 0 or more');
    expect(text.some((t) => t.startsWith('c: the custom schema is not valid JSON'))).toBe(true);
    expect(validateFields([field('ok', 'string', { keywords: { minLength: 1, maxLength: 3 } })])).toEqual([]);
  });
});
