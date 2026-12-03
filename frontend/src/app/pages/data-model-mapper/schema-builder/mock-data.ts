/* Mock data from a JSON Schema, for when there is no source yet (as the mock data of the EU LDT Data Modeller): N
 * objects that follow a schema of the SOURCE (a data model of the DB or a file), used as the JSON source of the map,
 * so the map can be tried before the real source exists. Not the output schema of the Schema step: a source with the
 * structure of the output would only map a thing to itself.
 *
 * Follows type, enum / const, default / examples, format, minLength / maxLength, pattern (best effort),
 * minimum / maximum / exclusive* / multipleOf, items / minItems / maxItems / uniqueItems, properties / required,
 * $ref to the same schema (#/$defs/..., #/definitions/...), allOf (merged), oneOf / anyOf (one of them).
 * Deterministic for a given seed. No Angular: tested by itself (mock-data.spec.ts).
 */

export interface MockOptions {
  seed?: number;
  optionalProbability?: number; // how often a property that is not required is present (default 0.8)
  maxDepth?: number; // nesting / $ref recursion limit (default 6)
}

// mulberry32: small, fast, deterministic
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar', 'papa'];
const NAMES = ['Rome', 'Milan', 'Naples', 'Turin', 'Palermo', 'Genoa', 'Bologna', 'Florence', 'Bari', 'Catania'];

export function generateMock(schema: any, count: number, options: MockOptions = {}): any[] {
  const generator = new MockGenerator(schema, options);
  const rows = [];
  for (let i = 0; i < count; i++) rows.push(generator.value(schema, '', 0, i));
  return rows;
}

class MockGenerator {
  private rnd: () => number;
  private optional: number;
  private maxDepth: number;

  constructor(private root: any, options: MockOptions) {
    this.rnd = random(options.seed === undefined ? 42 : options.seed);
    this.optional = options.optionalProbability === undefined ? 0.8 : options.optionalProbability;
    this.maxDepth = options.maxDepth === undefined ? 6 : options.maxDepth;
  }

  private int(min: number, max: number): number {
    return Math.floor(this.rnd() * (max - min + 1)) + min;
  }

  private pick<T>(list: T[]): T {
    return list[Math.floor(this.rnd() * list.length)];
  }

  value(schema: any, name: string, depth: number, index: number): any {
    if (schema === true || schema === undefined || schema === null) return this.word();
    if (schema === false) return undefined;
    schema = this.resolve(schema, depth);
    if (schema.const !== undefined) return clone(schema.const);
    if (Array.isArray(schema.enum) && schema.enum.length) return clone(this.pick(schema.enum));
    if (Array.isArray(schema.examples) && schema.examples.length && this.rnd() < 0.5) return clone(this.pick(schema.examples));
    if (schema.default !== undefined && this.rnd() < 0.2) return clone(schema.default);
    const type = this.typeOf(schema);
    switch (type) {
      case 'object':
        return depth >= this.maxDepth ? {} : this.object(schema, depth, index);
      case 'array':
        return depth >= this.maxDepth ? [] : this.array(schema, name, depth, index);
      case 'integer':
        return this.number(schema, true);
      case 'number':
        return this.number(schema, false);
      case 'boolean':
        return this.rnd() < 0.5;
      case 'null':
        return null;
      default:
        return this.string(schema, name, index);
    }
  }

  // $ref (same document), allOf merged, oneOf / anyOf: one of them
  private resolve(schema: any, depth: number): any {
    let current = schema;
    for (let guard = 0; guard < 10 && current && typeof current === 'object'; guard++) {
      if (typeof current.$ref === 'string' && current.$ref.startsWith('#') && depth < this.maxDepth) {
        const target = pointer(this.root, current.$ref);
        const rest = { ...current };
        delete rest.$ref;
        current = { ...(target || {}), ...rest };
        continue;
      }
      if (Array.isArray(current.allOf)) {
        const merged: any = { ...current };
        delete merged.allOf;
        for (const part of current.allOf) {
          const resolved = this.resolve(part, depth);
          merged.properties = { ...(merged.properties || {}), ...(resolved.properties || {}) };
          merged.required = [...(merged.required || []), ...(resolved.required || [])];
          for (const key of Object.keys(resolved)) if (key !== 'properties' && key !== 'required' && merged[key] === undefined) merged[key] = resolved[key];
        }
        current = merged;
        continue;
      }
      const options = current.oneOf || current.anyOf;
      if (Array.isArray(options) && options.length) {
        const rest = { ...current };
        delete rest.oneOf;
        delete rest.anyOf;
        current = { ...rest, ...this.resolve(this.pick(options), depth) };
        continue;
      }
      break;
    }
    return current || {};
  }

  private typeOf(schema: any): string {
    let type = schema.type;
    if (Array.isArray(type)) type = type.filter((t: string) => t !== 'null')[0] || 'null';
    if (type) return type;
    if (schema.properties) return 'object';
    if (schema.items) return 'array';
    if (schema.minimum !== undefined || schema.maximum !== undefined) return 'number';
    return 'string';
  }

  private object(schema: any, depth: number, index: number): any {
    const result = {};
    const required: string[] = Array.isArray(schema.required) ? schema.required : [];
    const properties = schema.properties || {};
    for (const key of Object.keys(properties)) {
      if (required.indexOf(key) < 0 && this.rnd() >= this.optional) continue;
      const value = this.value(properties[key], key, depth + 1, index);
      if (value !== undefined) result[key] = value;
    }
    for (const key of required) if (!(key in result)) result[key] = this.word(); // required but not described
    return result;
  }

  private array(schema: any, name: string, depth: number, index: number): any[] {
    const min = Math.max(0, schema.minItems || 0);
    const max = Math.max(min, schema.maxItems === undefined ? Math.max(min, 3) : schema.maxItems);
    const length = this.int(min, Math.min(max, min + 5));
    const items = Array.isArray(schema.prefixItems) ? schema.prefixItems : null;
    const result = [];
    const seen = new Set<string>();
    for (let i = 0, attempts = 0; result.length < length && attempts < length * 10; attempts++, i++) {
      const itemSchema = items && i < items.length ? items[i] : schema.items;
      const value = this.value(itemSchema, name, depth + 1, index);
      if (schema.uniqueItems) {
        const key = JSON.stringify(value);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      result.push(value);
    }
    return result;
  }

  private number(schema: any, integer: boolean): number {
    let min = schema.minimum !== undefined ? schema.minimum : schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum : 0;
    let max = schema.maximum !== undefined ? schema.maximum : schema.exclusiveMaximum !== undefined ? schema.exclusiveMaximum : min + 1000;
    if (max < min) max = min;
    const step = schema.multipleOf || (integer ? 1 : 0);
    if (step) {
      let low = Math.ceil(min / step), high = Math.floor(max / step);
      if (schema.exclusiveMinimum !== undefined && low * step <= schema.exclusiveMinimum) low++;
      if (schema.exclusiveMaximum !== undefined && high * step >= schema.exclusiveMaximum) high--;
      if (high < low) return low * step;
      return round(this.int(low, high) * step);
    }
    let value = min + this.rnd() * (max - min);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) value = schema.exclusiveMinimum + (max - min) / 1000 || schema.exclusiveMinimum + 0.001;
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) value = schema.exclusiveMaximum - (max - min) / 1000 || schema.exclusiveMaximum - 0.001;
    return Math.round(value * 100) / 100;
  }

  private word(): string {
    return this.pick(WORDS);
  }

  private string(schema: any, name: string, index: number): string {
    let value = this.formatted(schema.format, name, index);
    if (schema.pattern) value = this.matching(schema.pattern, value, schema);
    return fitLength(value, schema.minLength, schema.maxLength, () => this.word());
  }

  private formatted(format: string, name: string, index: number): string {
    const day = new Date(Date.UTC(2024, 0, 1) + this.int(0, 3 * 365) * 86400000 + this.int(0, 86399) * 1000);
    const hex = (n: number) => Array.from({ length: n }, () => this.int(0, 15).toString(16)).join('');
    switch (format) {
      case 'date-time':
        return day.toISOString().replace('.000', '');
      case 'date':
        return day.toISOString().slice(0, 10);
      case 'time':
        return day.toISOString().slice(11, 19) + 'Z';
      case 'duration':
        return 'P' + this.int(1, 30) + 'DT' + this.int(0, 23) + 'H';
      case 'email':
      case 'idn-email':
        return this.word() + '.' + this.word() + '@example.org';
      case 'hostname':
      case 'idn-hostname':
        return this.word() + '.example.org';
      case 'ipv4':
        return [10, this.int(0, 255), this.int(0, 255), this.int(1, 254)].join('.');
      case 'ipv6':
        return '2001:db8::' + hex(4);
      case 'uri':
      case 'iri':
        return 'https://example.org/' + this.word() + '/' + (index + 1);
      case 'uri-reference':
      case 'iri-reference':
        return '/' + this.word() + '/' + (index + 1);
      case 'uri-template':
        return 'https://example.org/{' + this.word() + '}';
      case 'uuid':
        return hex(8) + '-' + hex(4) + '-4' + hex(3) + '-' + this.pick(['8', '9', 'a', 'b']) + hex(3) + '-' + hex(12);
      case 'json-pointer':
        return '/' + this.word() + '/' + this.int(0, 9);
      case 'relative-json-pointer':
        return this.int(0, 3) + '/' + this.word();
      case 'regex':
        return '^[a-z]+$';
    }
    // no format: something that reads like the name of the field
    const lower = (name || '').toLowerCase();
    if (lower === 'id' || lower.endsWith('id')) return (name || 'id') + '-' + (index + 1);
    if (lower.indexOf('name') >= 0 || lower.indexOf('city') >= 0 || lower.indexOf('nome') >= 0) return this.pick(NAMES);
    if (lower.indexOf('date') >= 0 || lower.indexOf('time') >= 0) return day.toISOString().replace('.000', '');
    return this.word() + ' ' + (index + 1);
  }

  // a value for a pattern: the formatted one if it matches, otherwise one built from the pattern when it is simple
  // (literals, character classes, \d \w, quantifiers), otherwise the formatted one anyway (best effort)
  private matching(pattern: string, value: string, schema: any): string {
    let regex: RegExp;
    try {
      regex = new RegExp(pattern);
    } catch (e) {
      return value;
    }
    if (regex.test(value)) return value;
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = fromPattern(pattern, this.rnd);
      if (candidate !== null && regex.test(candidate)) return candidate;
    }
    if (Array.isArray(schema.examples)) for (const example of schema.examples) if (typeof example === 'string' && regex.test(example)) return example;
    return value;
  }
}

// padded with more words up to minLength, cut at maxLength
function fitLength(value: string, min: number, max: number, more: () => string): string {
  while (min !== undefined && value.length < min) value += ' ' + more();
  if (max !== undefined && value.length > max) value = value.slice(0, Math.max(max, min || 0));
  return value;
}

function round(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

function clone(value: any): any {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function pointer(root: any, ref: string): any {
  if (ref === '#') return root;
  const parts = ref.replace(/^#\//, '').split('/').map((p) => decodeURIComponent(p.replace(/~1/g, '/').replace(/~0/g, '~')));
  let current = root;
  for (const part of parts) {
    if (current === undefined || current === null) return undefined;
    current = current[part];
  }
  return current;
}

/* A string for a simple regular expression: ^ $, literals, escapes (\d \w \s \. ...), [classes] with ranges,
 * groups ( | ), and the quantifiers ? * + {n} {n,m}. null when the pattern uses something else. */
export function fromPattern(pattern: string, rnd: () => number = Math.random): string | null {
  let i = 0;
  const int = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
  const DIGITS = '0123456789', WORD = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_';

  function sequence(): string | null {
    const alternatives: string[][] = [[]];
    while (i < pattern.length && pattern[i] !== ')') {
      if (pattern[i] === '|') {
        alternatives.push([]);
        i++;
        continue;
      }
      const atom = parseAtom();
      if (atom === null) return null;
      const [min, max] = quantifier();
      const parts = [];
      const times = int(min, max);
      for (let t = 0; t < times; t++) parts.push(atom());
      alternatives[alternatives.length - 1].push(parts.join(''));
    }
    return alternatives[int(0, alternatives.length - 1)].join('');
  }

  function parseAtom(): (() => string) | null {
    const ch = pattern[i];
    if (ch === '^' || ch === '$') {
      i++;
      return () => '';
    }
    if (ch === '(') {
      i++;
      if (pattern[i] === '?' && pattern[i + 1] !== ':') return null; // lookarounds, named groups
      if (pattern.substr(i, 2) === '?:') i += 2;
      const start = i;
      let depth = 0;
      // find the matching ")" to replay the group for each repetition
      for (; i < pattern.length; i++) {
        if (pattern[i] === '\\') {
          i++;
          continue;
        }
        if (pattern[i] === '(') depth++;
        if (pattern[i] === ')') {
          if (depth === 0) break;
          depth--;
        }
      }
      const inner = pattern.slice(start, i);
      i++; // ")"
      if (fromPattern(inner, rnd) === null) return null;
      return () => fromPattern(inner, rnd) || '';
    }
    if (ch === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end < 0) return null;
      const body = pattern.slice(i + 1, end);
      i = end + 1;
      if (body.startsWith('^')) return null;
      const chars = expandClass(body);
      if (chars === null || !chars.length) return null;
      return () => chars[int(0, chars.length - 1)];
    }
    if (ch === '\\') {
      const next = pattern[i + 1];
      i += 2;
      if (next === 'd') return () => DIGITS[int(0, 9)];
      if (next === 'w') return () => WORD[int(0, WORD.length - 1)];
      if (next === 's') return () => ' ';
      if (/[DWSbB]/.test(next)) return null;
      return () => next;
    }
    if (ch === '.') {
      i++;
      return () => WORD[int(0, 25)];
    }
    if ('*+?{'.indexOf(ch) >= 0) return null;
    i++;
    return () => ch;
  }

  function quantifier(): [number, number] {
    const ch = pattern[i];
    if (ch === '?') {
      i++;
      return [0, 1];
    }
    if (ch === '*') {
      i++;
      return [0, 3];
    }
    if (ch === '+') {
      i++;
      return [1, 4];
    }
    if (ch === '{') {
      const end = pattern.indexOf('}', i);
      const m = end > 0 ? pattern.slice(i + 1, end).match(/^(\d+)(?:,(\d*))?$/) : null;
      if (m) {
        i = end + 1;
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[2] === '' ? min + 3 : Number(m[2]);
        return [min, max];
      }
    }
    return [1, 1];
  }

  function expandClass(body: string): string[] | null {
    const chars: string[] = [];
    for (let j = 0; j < body.length; j++) {
      const c = body[j];
      if (c === '\\') {
        const n = body[++j];
        if (n === 'd') chars.push(...DIGITS.split(''));
        else if (n === 'w') chars.push(...WORD.split(''));
        else if (n === 's') chars.push(' ');
        else chars.push(n);
        continue;
      }
      if (body[j + 1] === '-' && j + 2 < body.length) {
        const from = c.charCodeAt(0), to = body.charCodeAt(j + 2);
        if (to < from) return null;
        for (let code = from; code <= to; code++) chars.push(String.fromCharCode(code));
        j += 2;
        continue;
      }
      chars.push(c);
    }
    return chars;
  }

  const result = sequence();
  return i < pattern.length ? null : result;
}
