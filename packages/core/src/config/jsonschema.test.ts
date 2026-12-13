import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateJson, walkWithSchema, type JsonSchema } from './jsonschema.ts';

// Keys a config can carry that are also names on Object.prototype: JSON.parse makes
// `__proto__` an own property, and `constructor`, `toString`… are ordinary keys.
const tricky = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];

test('validateJson: a key named like an Object.prototype member is unknown, not described', () => {
  const schema: JsonSchema = { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false };
  for (const k of tricky) {
    const value = JSON.parse(`{"name":"a","${k}":{"x":1}}`) as unknown;
    const issues = validateJson(schema, value);
    assert.equal(issues.length, 1, `${k}: ${JSON.stringify(issues)}`);
    assert.match(issues[0]!.message, /is not a known property here/, k);
  }
});

test('validateJson: such a key is checked against additionalProperties', () => {
  const schema: JsonSchema = { type: 'object', properties: {}, additionalProperties: { type: 'string' } };
  for (const k of tricky) {
    const issues = validateJson(schema, JSON.parse(`{"${k}":5}`) as unknown);
    assert.equal(issues.length, 1, k);
  }
});

test('walkWithSchema: such a key gets additionalProperties’ node (a secret stays a secret)', () => {
  const schema: JsonSchema = { type: 'object', properties: { env: { type: 'object', additionalProperties: { type: 'string', 'x-secret': true } } } };
  for (const k of tricky) {
    const secrets: string[] = [];
    walkWithSchema(schema, JSON.parse(`{"env":{"${k}":"s3cret"}}`) as unknown, (v) => {
      if ((v.schema as { 'x-secret'?: boolean })['x-secret']) secrets.push(String(v.path.at(-1)));
    });
    assert.deepEqual(secrets, [k]);
  }
});
