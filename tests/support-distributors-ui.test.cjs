'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../support-distributors.js');
const { mount } = require('../support-distributors-ui.js');
const html = readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const uid = '5dVKDIhQZlbzonMbSG9mX1pXHYg1';
function action(name) {
  const match = html.match(new RegExp(`^  (?:async )?function ${name}\\([^\\n]*\\) \\{(?:[^\\n]*\\}$|\\n[\\s\\S]*?^  \\})`, 'm'));
  assert.ok(match, name); return match[0];
}
function book(rows) {
  const sheet = {};
  [['PLAZA', 'ID', 'NOMBRE'], ...rows].forEach((row, r) => row.forEach((v, c) => { sheet[String.fromCharCode(65 + c) + (r + 1)] = { t: typeof v === 'number' ? 'n' : 's', v }; }));
  return { SheetNames: ['Distribuidoras'], Sheets: { Distribuidoras: sheet } };
}
function harness({ rows = [['TAMPICO', '00123', 'Persona de prueba']], importer, authorized = true } = {}) {
  const nodes = {}, imports = [], auth = { currentUser: { uid, email: 'soporte@fredinero.com' } };
  const node = id => nodes[id] ||= { value: '', innerHTML: '', textContent: '', style: {}, disabled: false, checked: false, files: [], addEventListener() {} };
  const workbook = book(rows);
  const XLSX = { read: () => workbook, utils: { decode_cell: address => ({ c: address.charCodeAt(0) - 65, r: Number(address.slice(1)) - 1 }), format_cell: cell => String(cell.v) } };
  const controller = mount({ document: { getElementById: node }, getCurrentUser: () => auth.currentUser, isAuthorized: () => authorized && auth.currentUser?.uid === uid && auth.currentUser?.email === 'soporte@fredinero.com', knownPlazas: core.constants.DEFAULT_PLAZAS, getXLSX: () => XLSX, importRow: async (row, active) => { active(); imports.push(row); return importer ? importer(row, active, auth) : true; } });
  const file = { name: 'datos.xlsx', size: 1, arrayBuffer: async () => new Uint8Array([1]).buffer };
  node('supportDistributorsFile').files = [file];
  return { controller, node, imports, auth, file, workbook };
}
test('montar, cambiar archivo y revisar son locales: cero lecturas/escrituras', async () => {
  const h = harness();
  assert.equal(h.imports.length, 0);
  h.controller.changed();
  await h.controller.check();
  assert.equal(h.imports.length, 0);
  assert.equal(h.node('supportDistributorsSave').disabled, false);
  assert.match(h.node('supportDistributorsPreview').innerHTML, /TAMPICO \(1\)/);
  assert.match(h.node('supportDistributorsPreview').innerHTML, /00123/);
});
test('guardar exige vista previa válida y confirmación explícita', async () => {
  const h = harness();
  await h.controller.save(); assert.equal(h.imports.length, 0);
  await h.controller.check(); await h.controller.save(); assert.equal(h.imports.length, 0);
  h.node('supportDistributorsConfirmed').checked = true;
  const result = await h.controller.save();
  assert.equal(result.created, 1); assert.equal(result.existing, 0);
  assert.deepEqual(h.imports.map(r => [r.plaza, r.id, r.name]), [['TAMPICO', '00123', 'Persona de prueba']]);
  await h.controller.save(); assert.equal(h.imports.length, 1, 'Sin segundo envío de vista previa consumida');
});
test('un error de layout bloquea todas las filas aunque haya filas válidas', async () => {
  const h = harness({ rows: [['TAMPICO', '1', 'Ana'], ['SIN_PLAZA', '2', 'Beto']] });
  await h.controller.check(); h.node('supportDistributorsConfirmed').checked = true;
  await h.controller.save(); assert.equal(h.imports.length, 0);
  assert.equal(h.node('supportDistributorsSave').disabled, true);
});
test('aliases e IDs iguales en plazas diferentes se guardan por rutas canónicas', async () => {
  const h = harness({ rows: [['Poza Rica', '010', 'Ana'], ['TAMPICO', '010', 'Beto']] });
  await h.controller.check(); h.node('supportDistributorsConfirmed').checked = true;
  await h.controller.save(); assert.deepEqual(h.imports.map(r => r.plaza).sort(), ['POZA', 'TAMPICO']);
});
test('HTML/XSS en nombre se trata como texto en la vista previa', async () => {
  const h = harness({ rows: [['TAMPICO', '1', '<img src=x onerror=alert(1)>']] });
  await h.controller.check();
  assert.ok(!h.node('supportDistributorsPreview').innerHTML.includes('<img'));
  assert.match(h.node('supportDistributorsPreview').innerHTML, /&lt;img/);
});
test('IDs existentes se cuentan sin sobrescritura y concurrencia no supera seis', async () => {
  let inFlight = 0, maximum = 0;
  const h = harness({ rows: Array.from({ length: 21 }, (_, i) => ['TAMPICO', String(i), 'Nombre']), importer: async () => {
    maximum = Math.max(maximum, ++inFlight); await new Promise(r => setTimeout(r, 2)); inFlight--; return false;
  } });
  await h.controller.check(); h.node('supportDistributorsConfirmed').checked = true;
  const result = await h.controller.save(); assert.equal(result.created, 0); assert.equal(result.existing, 21); assert.ok(maximum <= 6);
});
test('fallo detiene nuevas filas sin reintentos automáticos y declara lote parcial', async () => {
  const h = harness({ rows: Array.from({ length: 30 }, (_, i) => ['TAMPICO', String(i), 'Nombre']), importer: async () => { throw Error('PERMISSION_DENIED'); } });
  await h.controller.check(); h.node('supportDistributorsConfirmed').checked = true;
  const result = await h.controller.save(); assert.ok(h.imports.length <= 6); assert.equal(result.cancelled, true); assert.ok(result.failed > 0);
  assert.match(h.node('supportDistributorsStatus').textContent, /no es un lote atómico/);
});
test('cambio de cuenta antes o durante revisión invalida la vista previa', async () => {
  const h = harness(); let release;
  h.file.arrayBuffer = () => new Promise(r => { release = r; });
  const pending = h.controller.check(); h.auth.currentUser = { uid: 'otro', email: 'gerente@example.test' };
  h.controller.reset(); release(new Uint8Array([1]).buffer); await pending;
  assert.equal(h.node('supportDistributorsPreview').innerHTML, '');
  h.node('supportDistributorsConfirmed').checked = true; await h.controller.save(); assert.equal(h.imports.length, 0);
});
test('sesión no autorizada no puede revisar ni importar', async () => {
  const h = harness({ authorized: false }); await h.controller.check(); await h.controller.save(); assert.equal(h.imports.length, 0);
});
test('cambio de sesión durante guardado impide enviar filas nuevas', async () => {
  const h = harness({ rows: Array.from({ length: 50 }, (_, i) => ['TAMPICO', String(i), 'Nombre']), importer: async (_row, active, auth) => { auth.currentUser = null; active(); } });
  await h.controller.check(); h.node('supportDistributorsConfirmed').checked = true; await h.controller.save(); assert.ok(h.imports.length <= 6);
});
test('adaptador REAL de Firebase sólo hace transacción en plaza/ID y aborta existente/concurrencia', async () => {
  const calls = [], auth = { currentUser: { uid, email: 'soporte@fredinero.com' } };
  let stored = null, conflict = false;
  const context = vm.createContext({ window: { FredineroDistributors: core }, database: {}, auth, SUPPORT_WORKER_UID: uid,
    ref: (_, route) => route, runTransaction: async (route, callback, options) => {
      calls.push({ route, options }); let value = callback(stored);
      if (conflict && value !== undefined) value = callback('Nombre creado por otra sesión');
      if (value !== undefined) stored = value;
      return { committed: value !== undefined };
    } });
  vm.runInContext([action('supportWorkerIsAuthorized'), action('importSupportDistributorRow'), 'globalThis.save = importSupportDistributorRow;'].join('\n'), context);
  const row = { plaza: 'POZA', id: '00012', name: 'Persona de prueba' };
  assert.equal(await context.save(row, () => {}), true); assert.equal(stored, row.name);
  assert.equal(calls[0].route, 'Distribuidoras/POZA/00012'); assert.equal(calls[0].options.applyLocally, false);
  assert.equal(await context.save({ ...row, name: 'No sobrescribir' }, () => {}), false); assert.equal(stored, row.name);
  stored = null; conflict = true; assert.equal(await context.save(row, () => {}), false); assert.equal(stored, null);
  auth.currentUser = { uid: 'otro', email: 'soporte@fredinero.com' }; await assert.rejects(context.save(row, () => {}), /Sólo/);
});
test('adaptador no escribe fila inválida ni tras una guarda cancelada', async () => {
  let transactions = 0;
  const context = vm.createContext({ window: { FredineroDistributors: core }, database: {}, auth: { currentUser: { uid, email: 'soporte@fredinero.com' } }, SUPPORT_WORKER_UID: uid,
    ref: (_, route) => route, runTransaction: async () => { transactions++; return {}; } });
  vm.runInContext([action('supportWorkerIsAuthorized'), action('importSupportDistributorRow'), 'globalThis.save = importSupportDistributorRow;'].join('\n'), context);
  await assert.rejects(context.save({ plaza: 'NO', id: '1', name: 'Ana' }, () => {}), /Fila inválida/);
  await assert.rejects(context.save({ plaza: 'POZA', id: '1', name: 'Ana' }, () => { throw Error('Cancelada'); }), /Cancelada/);
  assert.equal(transactions, 0);
});
test('integración HTML carga módulos antes del SDK y mantiene entrada exclusiva de Soporte', () => {
  assert.ok(html.indexOf('src="./support-distributors.js') < html.indexOf('<script type="module">'));
  assert.ok(html.indexOf('src="./support-distributors-ui.js') < html.indexOf('<script type="module">'));
  assert.match(action('applyPrivacyAdminAccess'), /distributorsEntry\.style\.display = supportWorkerIsAuthorized/);
});
test('archivo XLSX real: conserva texto y formato numérico con ceros usando SheetJS del panel', { skip: !process.env.XLSX_REAL_PATH }, () => {
  const XLSX = require(process.env.XLSX_REAL_PATH);
  const worksheet = XLSX.utils.aoa_to_sheet([['PLAZA', 'ID', 'NOMBRE'], ['Poza Rica', '00123', 'Ana'], ['TAMPICO', 12, 'Beto']]);
  worksheet.B3.z = '00000';
  const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, worksheet, 'Distribuidoras');
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  const parsed = core.parseWorkbook(XLSX, bytes);
  assert.equal(parsed.valid, true); assert.deepEqual(parsed.rows.map(r => [r.plaza, r.id]), [['POZA', '00123'], ['TAMPICO', '00012']]);
});
