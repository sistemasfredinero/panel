'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const api = require('../support-distributors.js');
const { parseWorkbook, validateRows, constants } = api;

// Real SheetJS sparse workbook/cell shapes; no network, installed dependency, or
// Firebase. The XLSX reader is a spy returning the supplied in-memory workbook.
// The format_cell stub implements the relevant General/zero-pad/decimal/E cases.
function decode_cell(address) {
  const match = /^([A-Z]+)([1-9]\d*)$/.exec(address);
  if (!match) throw new Error('bad address');
  let column = 0;
  for (const letter of match[1]) column = column * 26 + letter.charCodeAt(0) - 64;
  return { r: Number(match[2]) - 1, c: column - 1 };
}
function encode_cell(row, column) {
  let letters = '';
  for (let index = column + 1; index; index = Math.floor((index - 1) / 26)) {
    letters = String.fromCharCode(65 + (index - 1) % 26) + letters;
  }
  return letters + (row + 1);
}
function cell(value) {
  if (value && typeof value === 'object') return value;
  if (value == null) return null;
  return { t: typeof value === 'number' ? 'n' : typeof value === 'boolean' ? 'b' : 's', v: value };
}
function sheet(aoa, startRow = 0) {
  const result = { '!ref': 'A1:C' + Math.max(1, startRow + aoa.length) };
  aoa.forEach((row, r) => row.forEach((value, c) => {
    const entry = cell(value);
    if (entry) result[encode_cell(r + startRow, c)] = entry;
  }));
  return result;
}
function workbook(sheets) {
  return { SheetNames: Object.keys(sheets), Sheets: sheets };
}
function stubXLSX(book) {
  const calls = { read: [], format: [], decode: [] };
  return {
    calls,
    read(bytes, options) { calls.read.push({ bytes, options }); return book; },
    utils: {
      decode_cell(address) { calls.decode.push(address); return decode_cell(address); },
      format_cell(entry) {
        calls.format.push(entry);
        if (entry.w !== undefined) return entry.w;
        if (entry.z && /E[+-]/i.test(entry.z)) return entry.v.toExponential();
        if (entry.z && /^0\.0+$/.test(entry.z)) return entry.v.toFixed(entry.z.length - 2);
        if (entry.z && /^0+$/.test(entry.z)) return String(entry.v).padStart(entry.z.length, '0');
        return String(entry.v);
      }
    }
  };
}
function parse(aoa, knownPlazas, extraSheets = {}) {
  const XLSX = stubXLSX(workbook({ Importacion: sheet(aoa), ...extraSheets }));
  return { result: parseWorkbook(XLSX, new ArrayBuffer(8), knownPlazas), XLSX };
}
function row(plaza = 'TAMPICO', id = '00012', name = 'María López', rowNumber) {
  const result = { plaza, id, name };
  if (rowNumber !== undefined) result.rowNumber = rowNumber;
  return result;
}
function blocked(result, pattern) {
  assert.equal(result.valid, false);
  assert.ok(result.errors.length > 0);
  if (pattern) assert.ok(result.errors.some(entry => pattern.test(entry.message)), JSON.stringify(result.errors));
}
function frozen(result) {
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.rows));
  assert.ok(Object.isFrozen(result.errors));
  assert.ok(Object.isFrozen(result.counts));
  result.rows.forEach(entry => assert.ok(Object.isFrozen(entry)));
  result.errors.forEach(entry => assert.ok(Object.isFrozen(entry)));
}

test('CommonJS exposes exactly the documented, frozen API and limits', () => {
  assert.deepEqual(Object.keys(api).sort(), ['constants', 'parseWorkbook', 'validateRows']);
  assert.ok(Object.isFrozen(api));
  assert.ok(Object.isFrozen(constants));
  assert.ok(Object.isFrozen(constants.DEFAULT_PLAZAS));
  assert.equal(constants.MAX_ROWS, 10000);
  assert.equal(constants.MAX_BYTES, 10 * 1024 * 1024);
  assert.equal(constants.MAX_NAME_LENGTH, 250);
  assert.equal(constants.MAX_KEY_BYTES, 768);
  assert.deepEqual(constants.DEFAULT_PLAZAS, ['TAMPICO', 'MADERO', 'MANTE', 'POZA', 'TUXPAN',
    'PAPANTLA', 'VALLES', 'XALAPA', 'SALTILLO', 'CHIHUAHUA', 'ADMINISTRATIVO']);
});

test('browser UMD sets window.FredineroDistributors without CommonJS or network globals', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'support-distributors.js'), 'utf8');
  const context = vm.createContext({ window: {} });
  vm.runInContext(source, context);
  assert.equal(typeof context.window.FredineroDistributors.parseWorkbook, 'function');
  const result = context.window.FredineroDistributors.validateRows([row()]);
  assert.equal(result.valid, true);
  assert.equal(result.rows[0].id, '00012');
  frozen(result);
});

test('validateRows accepts only object rows, trims but preserves name spelling/case and text zeros', () => {
  const source = row(' tampico ', ' 00012 ', '  maRía de la Cruz  ');
  const result = validateRows([source]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.rows, [{ plaza: 'TAMPICO', id: '00012', name: 'maRía de la Cruz', rowNumber: 2 }]);
  assert.equal(source.name, '  maRía de la Cruz  ');
  assert.equal(Object.isFrozen(source), false);
  frozen(result);
  blocked(validateRows([['TAMPICO', '1', 'Nombre']]), /objeto/);
  blocked(validateRows('not rows'), /array/);
});

test('all canonical default plazas are accepted', () => {
  const result = validateRows(constants.DEFAULT_PLAZAS.map(plaza => row(plaza, '1')));
  assert.equal(result.valid, true);
  assert.equal(result.counts.plazas, 11);
});

test('only the four explicit aliases canonicalize, including spacing/case at the edges', () => {
  const result = validateRows([
    row(' Poza Rica ', '1'), row('ciudad madero', '2'), row('Ciudad Valles', '3'), row('El Mante', '4')
  ]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.rows.map(entry => entry.plaza), ['POZA', 'MADERO', 'VALLES', 'MANTE']);
  for (const plaza of ['POZARICA', 'POZA  RICA', 'CD MADERO', 'MADERO CITY', 'VALLE', 'Ciudad Tampico']) {
    blocked(validateRows([row(plaza)]), /desconocida/);
  }
});

test('provided canonical arrays, Sets and own object keys restrict plaza membership', () => {
  for (const known of [['POZA'], new Set(['POZA']), { POZA: { ignored: true } }, Object.assign(Object.create(null), { POZA: 1 })]) {
    const result = validateRows([row('Poza Rica')], known);
    assert.equal(result.valid, true);
    assert.equal(result.rows[0].plaza, 'POZA');
    blocked(validateRows([row('TAMPICO')], known), /desconocida/);
  }
  assert.equal(validateRows([row('NUEVA PLAZA')], ['NUEVA PLAZA']).valid, true);
  blocked(validateRows([row('POZA')], []), /desconocida/);
  blocked(validateRows([row('Poza Rica')], ['Poza Rica']), /canónicas/);
  blocked(validateRows([row()], null), /knownPlazas/);
  blocked(validateRows([row()], ['constructor']), /inválida/);
});

test('all duplicate participants are removed after alias canonicalization', () => {
  const result = validateRows([row('POZA', '1', 'Ana', 7), row('Poza Rica', '1', 'Otra', 15), row('TAMPICO', '2')]);
  blocked(result, /Duplicado/);
  assert.deepEqual(result.rows.map(entry => entry.id), ['2']);
  assert.deepEqual(result.errors.map(entry => entry.rowNumber), [7, 15]);
  assert.deepEqual(result.counts, { totalRows: 3, validRows: 1, invalidRows: 2, emptyRows: 0, duplicateRows: 2, plazas: 1 });
  frozen(result);
});

test('duplicate detection also blocks a valid row paired with an invalid-name row', () => {
  const result = validateRows([row('MANTE', '1', ''), row('El Mante', '1', 'Valid'), row('MANTE', '1', 'Third')]);
  blocked(result, /Duplicado/);
  assert.equal(result.rows.length, 0);
  assert.equal(result.counts.duplicateRows, 3);
});

test('same ID is valid in different plazas; different string zeros and ID case remain distinct', () => {
  const result = validateRows([row('POZA', '1'), row('TAMPICO', '1'), row('POZA', '01'), row('POZA', 'a'), row('POZA', 'A')]);
  assert.equal(result.valid, true);
  assert.equal(result.rows.length, 5);
  assert.equal(result.counts.duplicateRows, 0);
});

test('blank rows are ignored and explicit row numbers preserved', () => {
  const result = validateRows([null, undefined, {}, { plaza: '  ', id: '', name: null }, row('TAMPICO', '1', 'Ana', 19)]);
  assert.equal(result.valid, true);
  assert.equal(result.counts.emptyRows, 4);
  assert.equal(result.counts.totalRows, 1);
  assert.equal(result.rows[0].rowNumber, 19);
});

test('required fields, wrong field types and controls are rejected', () => {
  for (const field of ['plaza', 'id', 'name']) {
    for (const value of ['', '   ', undefined, null, true, {}]) {
      const entry = row(); entry[field] = value;
      blocked(validateRows([entry]));
    }
    for (const control of ['\n', '\t', '\0', '\x7f', '\u0085']) {
      const entry = row(); entry[field] = control + entry[field];
      blocked(validateRows([entry]), /control|permitidos/);
    }
  }
});

test('Firebase path delimiters, dangerous keys and invalid Unicode are rejected', () => {
  for (const id of ['a.b', 'a#b', 'a$b', 'a[b', 'a]b', 'a/b', '__proto__', 'constructor', 'prototype', 'CONSTRUCTOR', '\ud800', '\udc00']) {
    blocked(validateRows([row('TAMPICO', id)]), /ID/);
  }
  for (const plaza of ['__proto__', 'constructor', 'prototype', 'TAM/PICO']) {
    blocked(validateRows([row(plaza)]), /PLAZA/);
  }
  assert.equal({}.polluted, undefined);
});

test('names enforce the configured length after trimming and retain arbitrary plain strings', () => {
  assert.equal(validateRows([row('TAMPICO', '1', ' '.repeat(3) + 'n'.repeat(250))]).valid, true);
  blocked(validateRows([row('TAMPICO', '1', 'n'.repeat(251))]), /250/);
  const name = '<img src=x onerror=alert(1)> & <script>alert("x")</script> __proto__';
  const result = validateRows([row('TAMPICO', '1', name)]);
  assert.equal(result.valid, true);
  assert.equal(result.rows[0].name, name);
  assert.equal(typeof result.rows[0].name, 'string');
  const id = '<svg onload=alert(1)>';
  assert.equal(validateRows([row('TAMPICO', id)]).rows[0].id, id);
});

test('key lengths use UTF-8 bytes, not character count', () => {
  assert.equal(validateRows([row('TAMPICO', 'x'.repeat(768))]).valid, true);
  blocked(validateRows([row('TAMPICO', 'x'.repeat(769))]), /768/);
  assert.equal(validateRows([row('TAMPICO', 'é'.repeat(384))]).valid, true);
  blocked(validateRows([row('TAMPICO', 'é'.repeat(385))]), /768/);
  assert.equal(validateRows([row('TAMPICO', '😀'.repeat(192))]).valid, true);
  blocked(validateRows([row('TAMPICO', '😀'.repeat(193))]), /768/);
});

test('object numeric IDs allow safe integers but not decimals/unsafe/nonfinite values', () => {
  assert.equal(validateRows([row('TAMPICO', 0)]).rows[0].id, '0');
  assert.equal(validateRows([row('TAMPICO', Number.MAX_SAFE_INTEGER)]).rows[0].id, '9007199254740991');
  for (const id of [1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, 1e21]) {
    blocked(validateRows([row('TAMPICO', id)]), /entero seguro/);
  }
  // Text IDs are literal strings; exponent-looking text isn't a numeric cell.
  assert.equal(validateRows([row('TAMPICO', '1e3')]).rows[0].id, '1e3');
});

test('10,000 nonempty object rows are allowed; 10,001 are blocked without partial rows', () => {
  const input = Array.from({ length: constants.MAX_ROWS }, (_, index) => row('TAMPICO', String(index)));
  const success = validateRows(input);
  assert.equal(success.valid, true);
  assert.equal(success.rows.length, constants.MAX_ROWS);
  const failure = validateRows(input.concat(row('TAMPICO', 'overflow')));
  blocked(failure, /10000/);
  assert.equal(failure.rows.length, 0);
  frozen(failure);
  assert.equal(validateRows([null, ...input, null]).valid, true);
});

test('parseWorkbook accepts arbitrary header order and returns source Excel row numbers', () => {
  const { result, XLSX } = parse([
    [' NOMBRE ', 'id', ' plaza '], ['  Ana María  ', '00004', 'Poza Rica'],
    [], ['Pedro', 15, 'TAMPICO']
  ]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.rows, [
    { plaza: 'POZA', id: '00004', name: 'Ana María', rowNumber: 2 },
    { plaza: 'TAMPICO', id: '15', name: 'Pedro', rowNumber: 4 }
  ]);
  assert.equal(result.sheetName, 'Importacion');
  assert.equal(result.counts.emptyRows, 1);
  assert.equal(XLSX.calls.read.length, 1);
  assert.ok(XLSX.calls.read[0].bytes instanceof Uint8Array);
  assert.deepEqual(XLSX.calls.read[0].options, {
    type: 'array', cellFormula: true, cellNF: true, cellText: true, cellDates: false, dense: false
  });
  assert.ok(XLSX.calls.decode.includes('A1'));
  assert.equal(XLSX.calls.format.length, 1);
  frozen(result);
});

test('numeric zero-pad format is honored even when cached display is stale; text zeros untouched', () => {
  const numeric = { t: 'n', v: 123, z: '00000', w: 'stale' };
  const { result, XLSX } = parse([['PLAZA', 'ID', 'NOMBRE'],
    ['TAMPICO', numeric, 'Ana'], ['TAMPICO', '00001', 'Bea']]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.rows.map(entry => entry.id), ['00123', '00001']);
  assert.notEqual(XLSX.calls.format[0], numeric);
  assert.deepEqual(XLSX.calls.format[0], { t: 'n', v: 123, z: '00000' });
  assert.equal(numeric.w, 'stale');
});

test('numeric workbook ID rejects unsafe numbers, decimals and exponent/decimal display formats', () => {
  for (const entry of [
    { t: 'n', v: 1.2 }, { t: 'n', v: 9007199254740992 }, { t: 'n', v: NaN },
    { t: 'n', v: Infinity }, { t: 'n', v: 12000, z: '0.00E+00' }, { t: 'n', v: 12, z: '0.00' }
  ]) {
    const { result } = parse([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', entry, 'Ana']]);
    blocked(result, /ID numérico/);
    assert.equal(result.rows.length, 0);
  }
});

test('every required column rejects formula, array formula and error cells', () => {
  for (let column = 0; column < 3; column += 1) {
    for (const bad of [
      { t: 's', v: ['TAMPICO', '12', 'Ana'][column], f: 'A1' },
      { t: 's', v: ['TAMPICO', '12', 'Ana'][column], F: 'A2:A3' },
      { t: 'e', v: 7, w: '#DIV/0!' }, { t: 'n', f: 'SUM(A1:A2)' }
    ]) {
      const values = ['TAMPICO', '12', 'Ana']; values[column] = bad;
      const { result } = parse([['PLAZA', 'ID', 'NOMBRE'], values]);
      blocked(result, /fórmula|error/);
      assert.equal(result.rows.length, 0);
      assert.ok(result.errors.every(entry => entry.rowNumber === 2));
    }
  }
});

test('malformed, missing, extra and duplicate headers always block the complete preview', () => {
  for (const headers of [
    ['PLAZA', 'ID'], ['PLAZA', 'ID', 'NAME'], ['PLAZA', 'ID', 'ID'],
    ['PLAZA', 'ID', 'NOMBRE', 'EXTRA'], ['PLAZA', '', 'NOMBRE'],
    ['PLAZA\n', 'ID', 'NOMBRE'], [true, 'ID', 'NOMBRE'],
    [{ t: 's', v: 'PLAZA', f: '"PLAZA"' }, 'ID', 'NOMBRE'],
    [{ t: 'e', v: 7 }, 'ID', 'NOMBRE']
  ]) {
    const { result } = parse([headers, ['TAMPICO', '1', 'Ana']]);
    blocked(result);
    assert.equal(result.rows.length, 0);
    assert.ok(result.errors.every(entry => entry.rowNumber === 1));
  }
});

test('first nonempty row is the header; sparse column positions are supported', () => {
  const sparse = sheet([['PLAZA', null, 'NOMBRE', null, 'ID'], ['TAMPICO', null, 'Ana', null, '0001']], 4);
  sparse.B2 = { t: 'z' }; // Empty formatting is not another header or data row.
  const result = parseWorkbook(stubXLSX(workbook({ Data: sparse })), new ArrayBuffer(1));
  assert.equal(result.valid, true);
  assert.equal(result.rows[0].rowNumber, 6);
  assert.equal(result.rows[0].id, '0001');
});

test('extra data columns including formulas and missing required cells are rejected', () => {
  for (const values of [
    ['TAMPICO', '1'], ['TAMPICO', null, 'Ana'], [null, '1', 'Ana'],
    ['TAMPICO', '1', 'Ana', 'unexpected'], ['TAMPICO', '1', 'Ana', { f: '1+1', t: 'n', v: 2 }]
  ]) {
    const { result } = parse([['PLAZA', 'ID', 'NOMBRE'], values]);
    blocked(result);
    assert.equal(result.rows.length, 0);
  }
});

test('empty cells/rows are ignored but control-only cells and formula-only rows are not', () => {
  const { result } = parse([['PLAZA', 'ID', 'NOMBRE'], ['', ' ', null],
    ['TAMPICO', '1', 'Ana'], [{ t: 'z' }, { t: 's', v: '' }, null]]);
  assert.equal(result.valid, true);
  assert.equal(result.counts.totalRows, 1);
  assert.equal(result.counts.emptyRows, 1);
  const control = parse([['PLAZA', 'ID', 'NOMBRE'], ['\n', null, null]]).result;
  blocked(control);
  const formula = parse([['PLAZA', 'ID', 'NOMBRE'], [{ f: '1', t: 'n', v: 1 }]]).result;
  blocked(formula, /fórmula/);
});

test('only one populated sheet is allowed; blank formatted sheets do not count', () => {
  const validAOA = [['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', '1', 'Ana']];
  const blankSheet = { '!ref': 'A1:XFD1048576', A1: { t: 'z' }, B2: { t: 's', v: ' ' } };
  assert.equal(parse(validAOA, undefined, { Blank: blankSheet }).result.valid, true);
  blocked(parse(validAOA, undefined, { Other: sheet(validAOA) }).result, /exactamente una hoja/);
  blocked(parse(validAOA, undefined, { Other: sheet([['PLAZA', 'ID', 'NOMBRE']]) }).result, /exactamente una hoja/);
  blocked(parse([], undefined, { Blank: blankSheet }).result, /exactamente una hoja/);
  blocked(parse([['PLAZA', 'ID', 'NOMBRE']]).result, /no contiene filas/);
});

test('parseWorkbook canonicalizes aliases and blocks duplicates including formatted IDs', () => {
  const { result } = parse([['ID', 'NOMBRE', 'PLAZA'],
    [{ t: 'n', v: 12, z: '0000' }, 'Ana', 'Poza Rica'], ['0012', 'Otra', 'POZA'], ['0012', 'Bea', 'TAMPICO']]);
  blocked(result, /Duplicado/);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].plaza, 'TAMPICO');
  assert.equal(result.counts.duplicateRows, 2);
});

test('parseWorkbook unknown plazas, dangerous keys and XSS follow the row validator', () => {
  blocked(parse([['PLAZA', 'ID', 'NOMBRE'], ['Poza Rica', '1', 'Ana']], ['TAMPICO']).result, /desconocida/);
  for (const id of ['a/b', '__proto__', 'prototype', 'constructor']) {
    blocked(parse([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', id, 'Ana']]).result, /ID/);
  }
  const name = '<script>alert(1)</script>';
  const { result } = parse([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', '1', name]]);
  assert.equal(result.valid, true);
  assert.equal(result.rows[0].name, name);
});

test('numeric/date/boolean names and plazas are not silently coerced', () => {
  for (const value of [12, true, { t: 'd', v: new Date('2025-01-01') }]) {
    blocked(parse([['PLAZA', 'ID', 'NOMBRE'], [value, '1', 'Ana']]).result);
    blocked(parse([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', '1', value]]).result);
  }
  blocked(parse([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', true, 'Ana']]).result);
});

test('workbook row limit permits 10,000 rows and refuses 10,001 before previewing partial rows', () => {
  const aoa = [['PLAZA', 'ID', 'NOMBRE'], ...Array.from({ length: constants.MAX_ROWS }, (_, index) => ['TAMPICO', String(index), 'Ana'])];
  const good = parse(aoa).result;
  assert.equal(good.valid, true);
  assert.equal(good.rows.length, constants.MAX_ROWS);
  const bad = parse([...aoa, ['TAMPICO', 'overflow', 'Ana']]).result;
  blocked(bad, /10000/);
  assert.equal(bad.rows.length, 0);
});

test('byte limit is checked before XLSX.read and respects the actual typed-view slice', () => {
  const XLSX = stubXLSX(workbook({ Data: sheet([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', '1', 'Ana']]) }));
  const buffer = new ArrayBuffer(constants.MAX_BYTES + 1);
  blocked(parseWorkbook(XLSX, buffer), /10 MiB/);
  assert.equal(XLSX.calls.read.length, 0);
  assert.equal(parseWorkbook(XLSX, buffer.slice(0, constants.MAX_BYTES)).valid, true);
  const slice = new Uint8Array(buffer, 7, 8);
  slice[0] = 42;
  assert.equal(parseWorkbook(XLSX, slice).valid, true);
  assert.equal(XLSX.calls.read[1].bytes.byteLength, 8);
  assert.equal(XLSX.calls.read[1].bytes[0], 42);
  assert.equal(parseWorkbook(XLSX, new DataView(buffer, 3, 4)).valid, true);
  blocked(parseWorkbook(XLSX, new ArrayBuffer(0)), /vacío/);
  blocked(parseWorkbook(XLSX, 'not bytes'), /ArrayBuffer/);
});

test('missing SheetJS, reader exceptions and malformed workbook structures return frozen errors', () => {
  for (const XLSX of [null, {}, { read() {}, utils: {} },
    { ...stubXLSX(null), read() { throw new Error('broken'); } },
    stubXLSX(null), stubXLSX({}), stubXLSX({ SheetNames: ['Data'], Sheets: {} }),
    stubXLSX({ SheetNames: ['Data', 'Data'], Sheets: { Data: {} } }),
    stubXLSX({ SheetNames: ['Data'], Sheets: { Data: [] } })]) {
    const result = parseWorkbook(XLSX, new ArrayBuffer(1));
    blocked(result);
    frozen(result);
  }
});

test('invalid cell addresses and out-of-range coordinates fail without scanning !ref extent', () => {
  for (const address of ['A0', 'A1048577', 'XFE1', 'bad']) {
    const book = workbook({ Data: { [address]: { t: 's', v: 'Data' } } });
    blocked(parseWorkbook(stubXLSX(book), new ArrayBuffer(1)), /Dirección/);
  }
  const sparse = sheet([['PLAZA', 'ID', 'NOMBRE']]);
  sparse.A1048576 = cell('TAMPICO'); sparse.B1048576 = cell('1'); sparse.C1048576 = cell('Ana');
  sparse['!ref'] = 'A1:XFD1048576';
  const result = parseWorkbook(stubXLSX(workbook({ Data: sparse })), new ArrayBuffer(1));
  assert.equal(result.valid, true);
  assert.equal(result.rows[0].rowNumber, 1048576);
  assert.equal(result.counts.emptyRows, 1048574);
});

test('format_cell failures and noninteger formatted outputs are validation errors', () => {
  for (const formatter of [() => { throw new Error('bad formatting'); }, () => 123, () => '1,234', () => '12.0', () => '1e+3']) {
    const XLSX = stubXLSX(workbook({ Data: sheet([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', 123, 'Ana']]) }));
    XLSX.utils.format_cell = formatter;
    blocked(parseWorkbook(XLSX, new ArrayBuffer(1)), /ID/);
  }
});

test('an error anywhere blocks the whole import even if other rows are valid', () => {
  const result = parse([['PLAZA', 'ID', 'NOMBRE'], ['TAMPICO', '1', 'Ana'], ['unknown', '2', 'Bea']]).result;
  blocked(result, /desconocida/);
  assert.equal(result.rows.length, 1);
  assert.equal(result.counts.invalidRows, 1);
  assert.equal(result.counts.validRows, 1);
  assert.equal(result.errors[0].rowNumber, 3);
  assert.throws(() => { result.rows[0].name = 'changed'; }, TypeError);
  assert.throws(() => { result.rows.push(row()); }, TypeError);
});

test('10,000 duplicates are all rejected with bounded diagnostic message sizes', () => {
  const input = Array.from({ length: constants.MAX_ROWS }, () => row('Poza Rica', '1'));
  const result = validateRows(input);
  blocked(result, /Duplicado/);
  assert.equal(result.rows.length, 0);
  assert.equal(result.counts.duplicateRows, constants.MAX_ROWS);
  assert.equal(result.errors.length, constants.MAX_ROWS);
  assert.ok(result.errors.every(entry => entry.message.length < 150));
  frozen(result);
});

test('all four workbook aliases resolve only to allowed canonical plazas', () => {
  const { result } = parse([['PLAZA', 'ID', 'NOMBRE'],
    ['Poza Rica', '1', 'aNa'], ['Ciudad Madero', '2', 'bEa'],
    ['Ciudad Valles', '3', 'cArla'], ['El Mante', '4', 'dIaNa']]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.rows.map(entry => entry.plaza), ['POZA', 'MADERO', 'VALLES', 'MANTE']);
  assert.deepEqual(result.rows.map(entry => entry.name), ['aNa', 'bEa', 'cArla', 'dIaNa']);
  frozen(result);
});

test('workbook parsing does not mutate or freeze workbook, cells, names, or input bytes', () => {
  const book = workbook({ Data: sheet([['PLAZA', 'ID', 'NOMBRE'],
    ['TAMPICO', { t: 'n', v: 5, z: '00000', w: '00005' }, ' Ana ']]) });
  const before = JSON.stringify(book);
  const bytes = new Uint8Array([1, 2, 3, 4]);
  assert.equal(parseWorkbook(stubXLSX(book), bytes).valid, true);
  assert.equal(JSON.stringify(book), before);
  assert.deepEqual(Array.from(bytes), [1, 2, 3, 4]);
  assert.equal(Object.isFrozen(book.Sheets.Data.B2), false);
});
