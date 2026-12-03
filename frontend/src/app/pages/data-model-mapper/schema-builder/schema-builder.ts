/* The guided editor of the output schema (DialogSchemaBuilderComponent): a list of fields edited in a modal, turned
 * into a JSON Schema 2020-12 and back. No Angular here: the logic is tested by itself (schema-builder.spec.ts).
 *
 * A field: name, type, required, title / description, and the keywords that make sense for its type (KEYWORDS);
 * objects have their fields, arrays the field of their items. What the editor does not handle (allOf, $ref,
 * if/then...) is kept as it is (`extra`, or the whole property as `raw`), so opening an existing schema and applying
 * it again loses nothing.
 */

export const SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema';

export type FieldType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null' | 'raw';

export const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: 'string', label: 'string' },
  { value: 'number', label: 'number' },
  { value: 'integer', label: 'integer' },
  { value: 'boolean', label: 'boolean' },
  { value: 'object', label: 'object' },
  { value: 'array', label: 'array' },
  { value: 'null', label: 'null' },
  { value: 'raw', label: 'custom (JSON Schema)' },
];

export interface SchemaField {
  name: string; // empty for the items of an array
  type: FieldType;
  required?: boolean;
  title?: string;
  description?: string;
  keywords: { [keyword: string]: any }; // the keywords of KEYWORDS[type] that are set
  fields?: SchemaField[]; // object
  additionalProperties?: boolean; // object; undefined = not written (the JSON Schema default: allowed)
  items?: SchemaField; // array
  extra?: { [keyword: string]: any }; // keywords the editor does not handle, kept as they are
  raw?: string; // type "raw": the JSON Schema of the property, as text
}

export type KeywordInput = 'text' | 'number' | 'integer' | 'boolean' | 'select' | 'list' | 'json';

export interface KeywordSpec {
  key: string;
  label: string;
  input: KeywordInput;
  options?: string[];
  hint?: string;
}

// the formats of the JSON Schema 2020-12 validation vocabulary
export const STRING_FORMATS = [
  'date-time', 'date', 'time', 'duration', 'email', 'idn-email', 'hostname', 'idn-hostname', 'ipv4', 'ipv6',
  'uri', 'uri-reference', 'iri', 'iri-reference', 'uuid', 'uri-template', 'json-pointer', 'relative-json-pointer',
  'regex',
];

const COMMON: KeywordSpec[] = [
  { key: 'default', label: 'Default', input: 'json', hint: 'a value of this type, as JSON' },
  { key: 'examples', label: 'Examples', input: 'list', hint: 'one per line' },
  { key: 'deprecated', label: 'Deprecated', input: 'boolean' },
  { key: 'readOnly', label: 'Read only', input: 'boolean' },
];

// the keywords offered for each type: those of the 2020-12 validation vocabulary that apply to it
export const KEYWORDS: { [type: string]: KeywordSpec[] } = {
  string: [
    { key: 'format', label: 'Format', input: 'select', options: STRING_FORMATS },
    { key: 'minLength', label: 'Min length', input: 'integer' },
    { key: 'maxLength', label: 'Max length', input: 'integer' },
    { key: 'pattern', label: 'Pattern (regex)', input: 'text', hint: 'ECMA-262 regular expression' },
    { key: 'enum', label: 'Allowed values', input: 'list', hint: 'one per line' },
    { key: 'const', label: 'Constant', input: 'text' },
    { key: 'contentMediaType', label: 'Content media type', input: 'text', hint: 'e.g. application/json' },
    { key: 'contentEncoding', label: 'Content encoding', input: 'select', options: ['base64', 'base32', 'base16', 'quoted-printable', '7bit', '8bit', 'binary'] },
    ...COMMON,
  ],
  number: [
    { key: 'minimum', label: 'Minimum', input: 'number' },
    { key: 'maximum', label: 'Maximum', input: 'number' },
    { key: 'exclusiveMinimum', label: 'Exclusive minimum', input: 'number' },
    { key: 'exclusiveMaximum', label: 'Exclusive maximum', input: 'number' },
    { key: 'multipleOf', label: 'Multiple of', input: 'number' },
    { key: 'enum', label: 'Allowed values', input: 'list', hint: 'one per line' },
    ...COMMON,
  ],
  integer: [
    { key: 'minimum', label: 'Minimum', input: 'integer' },
    { key: 'maximum', label: 'Maximum', input: 'integer' },
    { key: 'exclusiveMinimum', label: 'Exclusive minimum', input: 'integer' },
    { key: 'exclusiveMaximum', label: 'Exclusive maximum', input: 'integer' },
    { key: 'multipleOf', label: 'Multiple of', input: 'integer' },
    { key: 'enum', label: 'Allowed values', input: 'list', hint: 'one per line' },
    ...COMMON,
  ],
  boolean: [...COMMON],
  null: [],
  object: [
    { key: 'minProperties', label: 'Min properties', input: 'integer' },
    { key: 'maxProperties', label: 'Max properties', input: 'integer' },
    ...COMMON,
  ],
  array: [
    { key: 'minItems', label: 'Min items', input: 'integer' },
    { key: 'maxItems', label: 'Max items', input: 'integer' },
    { key: 'uniqueItems', label: 'Unique items', input: 'boolean' },
    ...COMMON,
  ],
  raw: [],
};

const HANDLED = new Set(['type', 'title', 'description', 'properties', 'required', 'additionalProperties', 'items']);

export function newField(type: FieldType = 'string', name = ''): SchemaField {
  const field: SchemaField = { name, type, keywords: {} };
  return setType(field, type);
}

// changing the type keeps name, required, title, description and the keywords that the new type has too
export function setType(field: SchemaField, type: FieldType): SchemaField {
  field.type = type;
  const allowed = new Set((KEYWORDS[type] || []).map((k) => k.key));
  for (const key of Object.keys(field.keywords || {})) if (!allowed.has(key)) delete field.keywords[key];
  if (type === 'object') field.fields = field.fields || [];
  else delete field.fields;
  if (type === 'array') field.items = field.items || newField('string');
  else delete field.items;
  if (type !== 'object') delete field.additionalProperties;
  if (type === 'raw' && field.raw === undefined) field.raw = '{}';
  if (type !== 'raw') delete field.raw;
  return field;
}

/* ---- fields -> JSON Schema ---- */

export interface SchemaOptions {
  title?: string;
  description?: string;
  $id?: string;
  additionalProperties?: boolean;
  extra?: { [keyword: string]: any }; // keywords of the root kept as they are ($defs, allOf...)
}

export function fieldsToSchema(fields: SchemaField[], options: SchemaOptions = {}): any {
  const schema: any = { $schema: SCHEMA_DIALECT };
  if (options.$id) schema.$id = options.$id;
  if (options.title) schema.title = options.title;
  if (options.description) schema.description = options.description;
  schema.type = 'object';
  Object.assign(schema, objectBody(fields, options.additionalProperties));
  return Object.assign(schema, without(options.extra, Object.keys(schema)));
}

function objectBody(fields: SchemaField[], additionalProperties?: boolean): any {
  const body: any = { properties: {} };
  const required: string[] = [];
  for (const field of fields || []) {
    body.properties[field.name] = fieldToSchema(field);
    if (field.required) required.push(field.name);
  }
  if (required.length) body.required = required;
  if (additionalProperties !== undefined) body.additionalProperties = additionalProperties;
  return body;
}

export function fieldToSchema(field: SchemaField): any {
  if (field.type === 'raw') return parseRaw(field.raw);
  const schema: any = {};
  schema.type = field.type;
  if (field.title) schema.title = field.title;
  if (field.description) schema.description = field.description;
  for (const spec of KEYWORDS[field.type] || []) {
    const value = keywordValue(field, spec);
    if (value !== undefined) schema[spec.key] = value;
  }
  if (field.type === 'object') Object.assign(schema, objectBody(field.fields, field.additionalProperties));
  if (field.type === 'array' && field.items) schema.items = fieldToSchema(field.items);
  return Object.assign(schema, without(field.extra, Object.keys(schema)));
}

// the keyword as JSON Schema wants it: numbers as numbers, lists as arrays of the type of the field
function keywordValue(field: SchemaField, spec: KeywordSpec): any {
  const value = field.keywords ? field.keywords[spec.key] : undefined;
  if (value === undefined || value === null || value === '') return undefined;
  switch (spec.input) {
    case 'number':
    case 'integer':
      return typeof value === 'number' ? value : Number(value);
    case 'boolean':
      return value === true || value === 'true' ? true : undefined;
    case 'list': {
      const items = Array.isArray(value) ? value : String(value).split('\n').map((v) => v.trim()).filter((v) => v !== '');
      if (!items.length) return undefined;
      return items.map((item) => castTo(field.type, item));
    }
    case 'json':
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch (e) {
        return castTo(field.type, value);
      }
    default:
      return value;
  }
}

function castTo(type: FieldType, value: any): any {
  if (typeof value !== 'string') return value;
  if ((type === 'number' || type === 'integer') && value.trim() !== '' && !isNaN(Number(value))) return Number(value);
  if (type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
  if (type === 'object' || type === 'array' || type === 'null') {
    try {
      return JSON.parse(value);
    } catch (e) {
      return value;
    }
  }
  return value;
}

function parseRaw(raw: string): any {
  try {
    return JSON.parse(raw || '{}');
  } catch (e) {
    return {};
  }
}

function without(object: any, keys: string[]): any {
  const result: any = {};
  for (const key of Object.keys(object || {})) if (keys.indexOf(key) < 0) result[key] = object[key];
  return result;
}

/* ---- JSON Schema -> fields (to edit an existing schema) ---- */

export interface ParsedSchema {
  fields: SchemaField[];
  options: SchemaOptions;
}

export function schemaToFields(schema: any): ParsedSchema {
  const options: SchemaOptions = {};
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { fields: [], options };
  if (schema.title) options.title = schema.title;
  if (schema.description) options.description = schema.description;
  if (schema.$id) options.$id = schema.$id;
  if (typeof schema.additionalProperties === 'boolean') options.additionalProperties = schema.additionalProperties;
  const required: string[] = Array.isArray(schema.required) ? schema.required : [];
  const fields = Object.keys(schema.properties || {}).map((name) => propertyToField(name, schema.properties[name], required.indexOf(name) >= 0));
  const rootHandled = new Set(['$schema', '$id', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties']);
  const extra = {};
  for (const key of Object.keys(schema)) if (!rootHandled.has(key)) extra[key] = schema[key];
  if (Object.keys(extra).length) options.extra = extra;
  return { fields, options };
}

export function propertyToField(name: string, property: any, required = false): SchemaField {
  const type = property && typeof property === 'object' ? property.type : undefined;
  // a single type the editor knows; anything else ($ref, oneOf, ["string","null"], no type...) stays as JSON
  if (typeof type !== 'string' || !KEYWORDS[type] || type === 'raw')
    return { name, type: 'raw', required, keywords: {}, raw: JSON.stringify(property === undefined ? {} : property, null, 2) };
  const field: SchemaField = newField(type as FieldType, name);
  field.required = required;
  if (property.title) field.title = property.title;
  if (property.description) field.description = property.description;
  const specs = KEYWORDS[type];
  const extra = {};
  for (const key of Object.keys(property)) {
    if (HANDLED.has(key)) continue;
    const spec = specs.find((s) => s.key === key);
    if (spec) field.keywords[key] = editableValue(spec, property[key]);
    else extra[key] = property[key];
  }
  if (type === 'object') {
    const req: string[] = Array.isArray(property.required) ? property.required : [];
    field.fields = Object.keys(property.properties || {}).map((n) => propertyToField(n, property.properties[n], req.indexOf(n) >= 0));
    if (typeof property.additionalProperties === 'boolean') field.additionalProperties = property.additionalProperties;
    else if (property.additionalProperties !== undefined) extra['additionalProperties'] = property.additionalProperties;
  }
  if (type === 'array') {
    if (property.items && typeof property.items === 'object' && !Array.isArray(property.items)) field.items = propertyToField('', property.items);
    else if (property.items !== undefined) {
      extra['items'] = property.items;
      delete field.items;
    }
  }
  if (Object.keys(extra).length) field.extra = extra;
  return field;
}

// the value in the form: lists as lines, JSON as text
function editableValue(spec: KeywordSpec, value: any): any {
  if (spec.input === 'list' && Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('\n');
  if (spec.input === 'json') return typeof value === 'string' ? value : JSON.stringify(value);
  return value;
}

/* ---- checks before applying ---- */

export interface FieldProblem {
  path: string; // e.g. "address.street", "tags[]"
  message: string;
}

export function validateFields(fields: SchemaField[], path = ''): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const seen = new Set<string>();
  for (const field of fields || []) {
    const where = path ? path + '.' + (field.name || '?') : field.name || '?';
    if (!field.name || !field.name.trim()) problems.push({ path: where, message: 'the field has no name' });
    else if (seen.has(field.name)) problems.push({ path: where, message: 'two fields with the same name' });
    seen.add(field.name);
    problems.push(...validateField(field, where));
  }
  return problems;
}

function validateField(field: SchemaField, where: string): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const k = field.keywords || {};
  const num = (key: string) => (k[key] === undefined || k[key] === '' || k[key] === null ? undefined : Number(k[key]));
  if (field.type === 'raw') {
    try {
      const parsed = JSON.parse(field.raw || '{}');
      if (typeof parsed !== 'object' && typeof parsed !== 'boolean') problems.push({ path: where, message: 'the custom schema must be a JSON object' });
    } catch (e) {
      problems.push({ path: where, message: 'the custom schema is not valid JSON: ' + e.message });
    }
    return problems;
  }
  for (const spec of KEYWORDS[field.type] || []) {
    const value = k[spec.key];
    if (value === undefined || value === '' || value === null) continue;
    if ((spec.input === 'number' || spec.input === 'integer') && isNaN(Number(value))) problems.push({ path: where, message: `${spec.label}: not a number` });
    if (spec.input === 'integer' && !isNaN(Number(value)) && !Number.isInteger(Number(value))) problems.push({ path: where, message: `${spec.label}: not an integer` });
    if (['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'].indexOf(spec.key) >= 0 && Number(value) < 0)
      problems.push({ path: where, message: `${spec.label}: must be 0 or more` });
    if (spec.key === 'multipleOf' && Number(value) <= 0) problems.push({ path: where, message: 'Multiple of: must be greater than 0' });
  }
  const pairs = [['minLength', 'maxLength'], ['minimum', 'maximum'], ['minItems', 'maxItems'], ['minProperties', 'maxProperties']];
  for (const [min, max] of pairs)
    if (num(min) !== undefined && num(max) !== undefined && num(min) > num(max)) problems.push({ path: where, message: `${min} is greater than ${max}` });
  if (k.pattern)
    try {
      new RegExp(k.pattern);
    } catch (e) {
      problems.push({ path: where, message: 'Pattern: not a valid regular expression' });
    }
  if (k.enum !== undefined && k.enum !== '' && (field.type === 'number' || field.type === 'integer')) {
    const values = keywordValue(field, { key: 'enum', label: '', input: 'list' }) || [];
    for (const v of values) if (typeof v !== 'number' || (field.type === 'integer' && !Number.isInteger(v))) problems.push({ path: where, message: `Allowed values: "${v}" is not a${field.type === 'integer' ? 'n integer' : ' number'}` });
  }
  if (k.default !== undefined && k.default !== '') {
    const value = keywordValue(field, { key: 'default', label: '', input: 'json' });
    if (!matchesType(field.type, value)) problems.push({ path: where, message: `Default: not a ${field.type}` });
  }
  if (field.type === 'object') problems.push(...validateFields(field.fields, where));
  if (field.type === 'array' && field.items) problems.push(...validateField(field.items, where + '[]'));
  return problems;
}

export function matchesType(type: FieldType, value: any): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'object':
      return !!value && typeof value === 'object' && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    default:
      return true;
  }
}
