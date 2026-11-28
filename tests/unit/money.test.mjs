import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEuroToCents, formatCents, centsToInput, percentOf } from '../../packages/core/money.js';

test('importi in formato italiano', () => {
  const casi = {
    '1.234,56': 123456, '1234,56': 123456, '1234.56': 123456, '1,234.56': 123456, '70': 7000, '70,5': 7050,
    '0,99': 99, '€ 1.234': 123400, '1.234': 123400, '12.5': 1250, '12.50': 1250, '1.234.567,8': 123456780,
    ' 450,50 € ': 45050, "1'234,00": 123400, '0.5': 50,
  };
  for (const [s, c] of Object.entries(casi)) assert.equal(parseEuroToCents(s), c, s);
});
test('importi vuoti e non validi', () => {
  assert.equal(parseEuroToCents(''), null);
  assert.equal(parseEuroToCents(null), null);
  for (const s of ['abc', '-5', '1,2,3,4', '12,345', '1.23.4', '1,234', '10,999']) assert.ok(Number.isNaN(parseEuroToCents(s)), s);
});
test('numeri', () => {
  assert.equal(parseEuroToCents(0.1 + 0.2), 30);
  assert.ok(Number.isNaN(parseEuroToCents(-1)));
});
test('formattazione', () => {
  assert.equal(formatCents(123456), '1.234,56 €');
  assert.equal(formatCents(5), '0,05 €');
  assert.equal(formatCents(100000000), '1.000.000,00 €');
  assert.equal(centsToInput(123450), '1234,50');
  assert.equal(centsToInput(7000), '70');
  assert.equal(centsToInput(null), '');
});
test('percentuali al centesimo', () => {
  assert.equal(percentOf(13275, 22), 2921);
  assert.equal(percentOf(14750, 10), 1475);
  assert.equal(percentOf(1000, 22.5), 225);
});
