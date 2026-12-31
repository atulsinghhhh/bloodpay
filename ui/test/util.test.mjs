// Dev-only checks of the dashboard's pure helpers: node --test ui/test
import test from 'node:test';
import assert from 'node:assert/strict';
import { inr, usd, money, compact, groupIN, parseMinor, minorText, fmtDay, fmtTime, initials, providerName } from '../assets/util.js';

test('rupees use Indian digit grouping, from integers only', () => {
  assert.equal(inr(0), '\u20B90.00');
  assert.equal(inr(99), '\u20B90.99');
  assert.equal(inr(100000), '\u20B91,000.00');
  assert.equal(inr(12345600), '\u20B91,23,456.00');
  assert.equal(inr(123456789012), '\u20B91,23,45,67,890.12');
  assert.equal(inr(-50000), '\u2212\u20B9500.00');
  assert.equal(inr(50000, { short: true }), '\u20B9500');
  assert.equal(groupIN('1234567'), '12,34,567');
});
test('dollars', () => { assert.equal(usd(4999), '$49.99'); assert.equal(usd(123456789), '$1,234,567.89'); assert.equal(money(4999, 'USD'), '$49.99'); assert.equal(money(4999, 'INR'), '\u20B949.99'); });
test('axis labels are lakh and crore', () => {
  assert.equal(compact(0), '\u20B90'); assert.equal(compact(250000), '\u20B92.5k'); assert.equal(compact(23000000), '\u20B92.30 L'); assert.equal(compact(1500000000), '\u20B91.50 Cr');
});
test('amounts parse without floating point', () => {
  assert.equal(parseMinor('250'), 25000); assert.equal(parseMinor('250.5'), 25050); assert.equal(parseMinor('250.50'), 25050); assert.equal(parseMinor('0.07'), 7);
  assert.equal(parseMinor('1,000'), null); assert.equal(parseMinor('abc'), null); assert.equal(parseMinor('1.234'), null); assert.equal(parseMinor('-5'), null); assert.equal(parseMinor(''), null);
  assert.equal(parseMinor('19.99'), 1999); // the classic float trap: 19.99 * 100 = 1998.9999999999998
  assert.equal(minorText(25050), '250.50'); assert.equal(minorText(7), '0.07');
});
test('dates and labels', () => {
  assert.equal(fmtDay('2026-12-05'), '5 Dec'); assert.equal(fmtTime(0), '\u2014'); assert.match(fmtTime(1798633855), /^30 Dec \d\d:\d\d$/);
  assert.equal(initials('Aarav Mehta'), 'AM'); assert.equal(initials(''), '?'); assert.equal(providerName('sim'), 'Simulator'); assert.equal(providerName('x'), 'x');
});
