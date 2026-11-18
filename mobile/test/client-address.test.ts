import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { formatClientAddress, parseClientAddress, saveClientAddress, stateCodes } from '../src/client-address.ts';
import type { AddressParts } from '../src/client-address.ts';

const website = readFileSync(new URL('../../portal-shared.js', import.meta.url), 'utf8');
const context = vm.createContext({});
const start = website.indexOf('    function formatClientAddress(');
const end = website.indexOf('    function populateStateSelects(', start);
assert.ok(start >= 0 && end > start);
vm.runInContext(website.slice(start, end), context);
const webParse = (value: string): AddressParts => vm.runInContext(`parseClientAddress(${JSON.stringify(value)})`, context);
const webFormat = (value: AddressParts): string => vm.runInContext(`formatClientAddress(${JSON.stringify(value)})`, context);

test('mobile client address parsing and formatting match the actual website helpers', () => {
  for (const address of [
    '123 Main St, Boulder, CO 80301', '456 Shop Rd Suite 2, Denver, CO 80202-1234',
    '1 Home St, New York NY 10001', '12 Maple St, Portland, OR', '123 Legacy Road', '',
  ]) {
    const parts = parseClientAddress(address);
    assert.deepEqual(parts, JSON.parse(JSON.stringify(webParse(address))));
    assert.equal(formatClientAddress(parts), webFormat(parts));
  }
  const states = website.match(/const stateCodes = Object\.freeze\(\[([\s\S]*?)\]\)/);
  assert.ok(states);
  assert.deepEqual(stateCodes, [...states[1].matchAll(/'([A-Z]{2})'/g)].map(match => match[1]));
});

test('structured client, business and service addresses round-trip through the saved API string', () => {
  for (const parts of [
    { street: '123 Main St', city: 'Boulder', state: 'CO', zip: '80301' },
    { street: '456 Shop Rd, Suite 2', city: 'Denver', state: 'CO', zip: '80202-1234' },
    { street: '7 Home St', city: 'Portland', state: 'OR', zip: '' },
  ]) {
    const saved = saveClientAddress(parts);
    assert.equal(saved, webFormat(parts));
    assert.equal(saveClientAddress(parseClientAddress(saved), saved), saved);
  }
  const existing = '123 Legacy Road';
  assert.equal(saveClientAddress(parseClientAddress(existing), existing), existing);
  const existingFormatted = '123 Main St, Boulder, CO 80301';
  assert.equal(saveClientAddress(parseClientAddress(existingFormatted), existingFormatted), existingFormatted);
  assert.equal(saveClientAddress({ ...parseClientAddress(existingFormatted), city: 'Denver' }, existingFormatted), '123 Main St, Denver, CO 80301');
});

test('edited addresses require the same website fields and allow optional ZIP and ZIP+4', () => {
  const valid = { street: '123 Main St', city: 'Boulder', state: 'CO', zip: '' };
  assert.equal(saveClientAddress(valid), '123 Main St, Boulder, CO');
  for (const field of ['street', 'city', 'state'] as const) {
    assert.throws(() => saveClientAddress({ ...valid, [field]: '' }), /street address, city, and state/);
  }
  assert.throws(() => saveClientAddress({ ...valid, state: 'ZZ' }), /state/);
  for (const zip of ['123', 'abcde', '12345-', '12345-123']) {
    assert.throws(() => saveClientAddress({ ...valid, zip }, '', 'Business 1'), /Business 1:.*ZIP/);
  }
  assert.equal(saveClientAddress({ ...valid, zip: '12345-1234' }), '123 Main St, Boulder, CO 12345-1234');
});
