import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvCell, generateCsv } from './csv';

test('escapeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1234567890'), `'+1234567890`);
  assert.equal(escapeCsvCell('Normal College, Delhi'), '"Normal College, Delhi"');
});

test('generateCsv formats rows with CRLF', () => {
  const csv = generateCsv(['Name', 'Score'], [['Student', 12]]);
  assert.equal(csv, 'Name,Score\r\nStudent,12');
});
