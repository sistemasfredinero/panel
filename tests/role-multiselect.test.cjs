'use strict';

// Ejecutar: node --test tests/role-multiselect.test.cjs
// Código REAL del módulo inline extraído mediante AST; DOM y SDK sintéticos.
// No Firebase real, credenciales, red, writes, listeners ni auditoría general.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, realpathSync, existsSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const vm = require('node:vm');
const { Blob } = require('node:buffer');
function loadTypeScript() {
  try { return require('./load-typescript.cjs'); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND' || process.env.TYPESCRIPT_PATH) throw error;
    const cli = execFileSync('which', ['tsc'], { encoding: 'utf8' }).trim();
    const local = path.resolve(path.dirname(realpathSync(cli)), '..', 'lib', 'typescript.js');
    assert.ok(existsSync(local), 'Instalación local de TypeScript o TYPESCRIPT_PATH requerida; nunca descargar');
    return require(local);
  }
}
const ts = loadTypeScript();
const html = readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
const source = scripts.find(match => /function currentActivityFilterCriteria\(/.test(match[1]))?.[1];
assert.ok(source, 'Módulo inline real del panel');
const ast = ts.createSourceFile('index.inline.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const functions = new Map(), actions = new Map(), declarations = new Map();
for (const statement of ast.statements) {
  if (ts.isFunctionDeclaration(statement) && statement.name) functions.set(statement.name.text, statement);
  if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
    if (ts.isIdentifier(declaration.name)) declarations.set(declaration.name.text, statement);
  }
  if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression)) {
    const left = statement.expression.left;
    if (ts.isPropertyAccessExpression(left) && left.expression.getText(ast) === 'window') actions.set(left.name.text, statement);
  }
}
function extract(map, name) {
  assert.ok(map.has(name), `Contrato: ${name} real debe existir en index.html`);
  return map.get(name).getText(ast);
}
const fn = name => extract(functions, name);
const action = name => extract(actions, name);
const decl = name => extract(declarations, name);
const plain = value => JSON.parse(JSON.stringify(value));
const ids = rows => Array.from(rows, row => row.id || row.user_uid).sort();
const ROLE_IDS = ['filtroRol', 'activityRole', 'vpRol'];
const DAY = '2026-11-06', BASE = new Date(`${DAY}T10:00:00`).getTime();
// Incluir dependencias reales de helpers de rol sin ejecutar todo el módulo/SDK.
function roleHelpers({ ui = false } = {}) {
  const roots = ['getSelectedRoleValues', 'matchesSelectedRoles'];
  if (ui) roots.push('updateRoleMultiselectUI', 'initRoleMultiselects');
  const nodes = new Set(), visit = node => {
    if (nodes.has(node)) return;
    nodes.add(node);
    const walk = child => {
      if (ts.isIdentifier(child)) {
        const name = child.text;
        if (/role|Role|ROLE/.test(name) || ['normaliseActivityText', 'activityText', 'privacyEscape'].includes(name)) {
          const dependency = functions.get(name) || declarations.get(name);
          if (dependency) visit(dependency);
        }
      }
      ts.forEachChild(child, walk);
    };
    walk(node);
  };
  roots.forEach(name => { assert.ok(functions.has(name), `Helper real ${name}`); visit(functions.get(name)); });
  if (ui) ['setRoleFilterSelection', 'clearRoleFilterSelection', 'toggleRoleFilterMenu'].forEach(name => {
    assert.ok(actions.has(name), `Acción real ${name}`); visit(actions.get(name));
  });
  return [...nodes].sort((a, b) => a.pos - b.pos).map(node => node.getText(ast)).join('\n');
}
function select(values = [], available = ['', 'GESTOR', 'GERENTE', 'CANJES', 'LIDER A', 'LIDER B', 'GESTOR DE COBRANZA']) {
  const options = available.map(value => ({ value, text: value || 'Todos', textContent: value || 'Todos', label: value || 'Todos', selected: values.includes(value) }));
  return { options, multiple: true, style: {}, dataset: {}, attributes: {}, events: [],
    get selectedOptions() { return this.options.filter(option => option.selected); },
    get value() { return this.selectedOptions[0]?.value || ''; },
    set value(value) { this.options.forEach(option => { option.selected = option.value === value; }); },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    addEventListener() {}, dispatchEvent(event) { this.events.push(event); return true; },
  };
}
function base({ ui = false, extras = {}, code = '' } = {}) {
  const nodes = Object.create(null), forbidden = [];
  const node = id => nodes[id] ||= { id, value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, attributes: {},
    setAttribute(name, value) { this.attributes[name] = String(value); }, getAttribute(name) { return this.attributes[name] ?? null; },
    querySelector() { return this.span ||= { textContent: '' }; },
    querySelectorAll: () => [], addEventListener() {}, classList: { contains: () => false, add() {}, remove() {}, toggle() {} },
  };
  ROLE_IDS.forEach(id => { nodes[id] = Object.assign(select(), { id }); });
  node('activityStartDate').value = DAY; node('activityEndDate').value = DAY;
  node('fechaInicio').value = DAY; node('fechaFin').value = DAY;
  const deny = name => () => { forbidden.push(name); throw Error(`Operación prohibida: ${name}`); };
  class SyntheticEvent { constructor(type, options = {}) { this.type = type; this.bubbles = !!options.bubbles; } }
  const document = { getElementById: id => nodes[id] || (ROLE_IDS.includes(id) ? node(id) : node(id)), querySelectorAll: () => [], addEventListener() {} };
  const context = vm.createContext({ console, Date, Blob, AbortController, TextEncoder, Event: SyntheticEvent, window: {}, document,
    activityIsManagerScope: () => false,
    database: {}, auth: { currentUser: { uid: 'actor', email: 'admin@example.test' } },
    get: deny('get'), fetch: deny('fetch'), set: deny('set'), update: deny('update'), remove: deny('remove'), push: deny('push'),
    onValue: deny('onValue'), setInterval: deny('setInterval'), ...extras,
  });
  vm.runInContext(`${roleHelpers({ ui })}\n${code}`, context, { filename: 'index.html[roles-AST-real]' });
  return { context, api: context.api, node, nodes, window: context.window, forbidden };
}
const ACTIVITY_NAMES = ['normaliseActivityText', 'activityCategory', 'activityCreatedTimestamp', 'firebasePushIdTimestamp',
  'firebasePushIdBoundary', 'isStoredActivityRecord', 'matchesActivityUser', 'activityFilterRecordAction',
  'activityMatchesSelectedActions', 'currentActivityFilterCriteria', 'activityFilterSignature', 'activityMatchesCriteria',
  'activityPageRecordMatches', 'activityRoutesCapturedTimestamp', 'activityRoutesMatchesUser', 'activityRoutesMatchesCriteria'];
function activityHarness({ extraNames = [], extras = {}, code = '' } = {}) {
  const names = [...new Set([...ACTIVITY_NAMES, ...extraNames])];
  return base({ extras: { isInManagerActivityScope: () => true, ...extras }, code: [
    decl('FIREBASE_PUSH_ID_CHARS'), 'let _selectedActivityActionFilters = new Set();', ...names.map(fn), code,
    `globalThis.api = { ${names.join(',')}, getSelectedRoleValues, actions: values => { _selectedActivityActionFilters = new Set(values); } };`,
  ].join('\n') });
}
function row(id, overrides = {}) {
  return { id, uid: 'persona', user_uid: 'persona', nombre_usuario: 'Ana García', correo_usuario: 'ana@example.test',
    created_at: BASE, tipo: 'GENERAL', rol: 'GESTOR', plaza: 'CHIHUAHUA', gestion_realizada: 'LLAMADA', ...overrides };
}
function snapshot(value, key = '') {
  return { key, exists: () => value != null, val: () => value == null ? null : plain(value), forEach(callback) {
    for (const [id, item] of Object.entries(value || {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) if (callback(snapshot(item, id)) === true) break;
  } };
}

test('getSelectedRoleValues: cero = Todos, uppercase/trim, 1/2 roles y fallback legacy sin selectedOptions', () => {
  const h = activityHarness();
  assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')), []);
  h.nodes.activityRole = select(['', ' gestor ', ' gerente '], ['', ' gestor ', ' gerente ']);
  assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')).sort(), ['GERENTE', 'GESTOR']);
  h.nodes.activityRole = { value: ' gestor ' };
  assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')), ['GESTOR']);
  h.nodes.activityRole = { value: '' };
  assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')), []);
  h.nodes.activityRole = { value: 'GESTOR', multiple: true, selectedOptions: [] };
  assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')), [], 'DOM real vacío no revive value escalar obsoleto');
  assert.deepEqual(h.forbidden, []);
});

test('criterios: roles snapshot independiente; role legacy únicamente si hay uno; actions también copiado', () => {
  const h = activityHarness();
  const empty = h.api.currentActivityFilterCriteria();
  assert.deepEqual(plain(empty.roles), []); assert.equal(empty.role, '');
  h.nodes.activityRole = select(['GESTOR']); h.api.actions(['GENERAL|LLAMADA']);
  const single = h.api.currentActivityFilterCriteria();
  assert.equal(single.role, 'GESTOR'); assert.deepEqual(plain(single.roles), ['GESTOR']);
  h.nodes.activityRole = select(['GESTOR', 'GERENTE']);
  const many = h.api.currentActivityFilterCriteria(), before = plain(many.roles);
  assert.equal(many.role, ''); assert.deepEqual(before.sort(), ['GERENTE', 'GESTOR']);
  h.node('activityRole').options.forEach(option => { option.selected = false; }); h.api.actions([]);
  assert.deepEqual(plain(many.roles).sort(), ['GERENTE', 'GESTOR'], 'Cambiar DOM no muta snapshot');
  assert.deepEqual(Array.from(single.actions), ['GENERAL|LLAMADA']);
  many.roles.push('CANJES'); assert.deepEqual(plain(h.api.currentActivityFilterCriteria().roles), []);
});

test('firma: dos roles normalizados y orden estable; no confundir todos/uno/dos ni mutar entrada', () => {
  const h = activityHarness(), c = h.api.currentActivityFilterCriteria();
  const a = { ...c, roles: ['GESTOR', 'GERENTE'] }, b = { ...c, roles: [' gerente ', 'gestor'] };
  const before = JSON.stringify(b.roles);
  assert.equal(h.api.activityFilterSignature(a), h.api.activityFilterSignature({ ...c, roles: ['GERENTE', 'GESTOR'] }), 'Orden de selección no modifica cache');
  assert.equal(h.api.activityFilterSignature(a), h.api.activityFilterSignature(b));
  assert.equal(JSON.stringify(b.roles), before);
  assert.notEqual(h.api.activityFilterSignature(a), h.api.activityFilterSignature(c));
  assert.notEqual(h.api.activityFilterSignature(a), h.api.activityFilterSignature({ ...c, role: 'GESTOR', roles: ['GESTOR'] }));
});

for (const predicate of ['activityMatchesCriteria', 'activityPageRecordMatches', 'activityRoutesMatchesCriteria']) {
  test(`${predicate}: roles OR y demás filtros AND; cero Todos; objeto legacy de un rol`, () => {
    const h = activityHarness(); h.nodes.activityRole = select(['GESTOR', 'GERENTE']);
    h.node('activityPlaza').value = 'CHIHUAHUA'; h.node('activityUser').value = 'ana garcia'; h.node('activityType').value = 'GENERAL';
    h.api.actions(['GENERAL|LLAMADA']); const criteria = h.api.currentActivityFilterCriteria();
    const rows = [row('gestor'), row('gerente', { rol: ' gerente ' }), row('canjes', { rol: 'CANJES' }),
      row('plaza', { plaza: 'TAMPICO' }), row('nombre', { nombre_usuario: 'Otra persona', correo_usuario: 'otra@example.test' }),
      row('accion', { gestion_realizada: 'VISITA' }), row('tipo', { tipo: 'COBRANZA' }), row('fecha', { created_at: BASE - 86400000 })];
    assert.deepEqual(ids(rows.filter(record => h.api[predicate](record, criteria))), ['gerente', 'gestor']);
    assert.equal(h.api[predicate](row('all', { rol: 'CANJES' }), { ...criteria, roles: [], role: '' }), true);
    const legacy = { ...criteria, role: 'GESTOR' }; delete legacy.roles;
    assert.equal(h.api[predicate](row('one'), legacy), true);
    assert.equal(h.api[predicate](row('other', { rol: 'GERENTE' }), legacy), false);
    assert.deepEqual(h.forbidden, []);
  });
}

test('página fuente directa e indexada: el gate real no conserva rama que ignora dos roles', async () => {
  for (const sourcePath of ['gestor_activities', 'activity_summaries/plazas/CHIHUAHUA']) {
    const reads = [], rows = [row('a'), row('b', { rol: 'GERENTE' }), row('c', { rol: 'CANJES' })];
    const h = activityHarness({ extraNames: ['loadActivityTextPage'], code: decl('ACTIVITY_RESULTS_PAGE_SIZE'), extras: {
      ref: (_, route) => route, query: (route, ...constraints) => ({ route, constraints }),
      orderByKey: () => ({ type: 'key' }), startAt: value => ({ type: 'start', value }), endAt: value => ({ type: 'end', value }), limitToLast: value => ({ type: 'last', value }),
      get: async request => { reads.push(request); assert.equal(request.route, sourcePath); return snapshot(Object.fromEntries(rows.map(record => [record.id, record]))); },
    } });
    h.nodes.activityRole = select(['GESTOR', 'GERENTE']); const criteria = h.api.currentActivityFilterCriteria();
    const session = { start: criteria.start, end: criteria.end, sourcePath, cursorKey: 'z', seen: new Set(), pendingMatches: [] };
    const result = await h.api.loadActivityTextPage(session, value => value, criteria);
    assert.deepEqual(ids(result.page), ['a', 'b']); assert.equal(reads.length, 1);
  }
});

test('lectura ligera canónica: lee rol para dos seleccionados y excluye ajeno ANTES de hidratar identidad/detalle', async () => {
  const reads = [], store = { gestor_activities: { a: row('a'), b: row('b', { rol: 'GERENTE' }), c: row('c', { rol: 'CANJES' }) } };
  const h = activityHarness({ extraNames: ['activityReadLightRecord'], code: `${decl('ACTIVITY_LIGHT_FIELDS')}\n${decl('ACTIVITY_QUERY_TTL_MS')}\nconst _activityMetadataCache = new Map();`, extras: {
    activityCachedKeys: async route => Object.keys(route.split('/').reduce((value, key) => value?.[key], store) || {}),
    activityEnsureQueryContext: () => 'synthetic', activityBoundedRead: async reader => reader(), activityIsManagerScope: () => false,
    ref: (_, route) => route, get: async route => { reads.push(route); assert.match(route, /^gestor_activities\/[abc]\/[\w_]+$/); return snapshot(route.split('/').reduce((value, key) => value?.[key], store)); },
  } });
  h.nodes.activityRole = select(['GESTOR', 'GERENTE']); const criteria = h.api.currentActivityFilterCriteria(), result = [];
  for (const id of ['a', 'b', 'c']) { const value = await h.api.activityReadLightRecord(id, null, () => {}, [], criteria); result.push(...(Array.isArray(value) ? value : [value])); }
  assert.deepEqual(ids(result), ['a', 'b']);
  assert.deepEqual(reads.filter(route => route.startsWith('gestor_activities/c/')), ['gestor_activities/c/rol']);
  assert.deepEqual(h.forbidden, []);
});

test('paginación directa: proyección y escaneo REAL del índice conservan OR sin rama que salte filtros', async () => {
  const reads = [];
  let records;
  const h = activityHarness({ extraNames: ['activityDirectProjectSummary', 'activityDirectUpdateStatus', 'activityDirectScanRound'],
    code: ['ACTIVITY_RESULTS_PAGE_SIZE', 'ACTIVITY_SUMMARY_FIELDS', 'ACTIVITY_DIRECT_FIELDS', 'ACTIVITY_DIRECT_COVERAGE_MESSAGE'].map(decl).join('\n'),
    extras: {
      activityIsManagerScope: () => false, estimateDataUsageBytes: value => JSON.stringify(value).length, activityAnalysisPreview: value => value,
      ref: (_, route) => route, query: (route, ...constraints) => ({ route, constraints }),
      orderByKey: () => ({ type: 'key' }), startAt: value => ({ type: 'start', value }), endAt: value => ({ type: 'end', value }), limitToLast: value => ({ type: 'last', value }),
      activityRoutesSdkRead: async request => { reads.push(request); assert.equal(request.route, 'activity_summaries/plazas/CHIHUAHUA'); return snapshot(records); },
    },
  });
  h.nodes.activityRole = select(['GESTOR', 'GERENTE']); h.node('activityPlaza').value = 'CHIHUAHUA';
  const criteria = h.api.currentActivityFilterCriteria();
  const rows = ['GESTOR', 'GERENTE', 'CANJES'].map((rol, index) => row(h.api.firebasePushIdBoundary(BASE + index, '-'), { rol, created_at: BASE + index }));
  records = Object.fromEntries(rows.map(record => [record.id, record]));
  const entry = { criteria, plazas: [{ plaza: 'CHIHUAHUA', cursor: h.api.firebasePushIdBoundary(criteria.end, 'z'), complete: false }],
    records: [], seen: new Set(), scanned: 0, skipped: 0, ensureActive() {}, controller: new AbortController() };
  await h.api.activityDirectScanRound(entry);
  assert.deepEqual(ids(entry.records), ids(rows.slice(0, 2))); assert.equal(entry.complete, true); assert.equal(entry.scanned, 3);
  assert.equal(reads.length, 1); assert.deepEqual(h.forbidden, []);
});

function attendanceHarness() {
  const users = {
    a: { rol: 'GESTOR', plaza: 'CHIHUAHUA', nombre_completo: 'Ana Gestor' }, b: { rol: 'GERENTE', plaza: 'CHIHUAHUA', nombre_completo: 'Ana Gerente' },
    c: { rol: 'CANJES', plaza: 'CHIHUAHUA', nombre_completo: 'Ana Canjes' }, p: { rol: 'GERENTE', plaza: 'TAMPICO', nombre_completo: 'Ana Otra Plaza' },
    u: { rol: 'GESTOR', plaza: 'CHIHUAHUA', nombre_completo: 'Luis' },
  };
  const records = Object.keys(users).flatMap(user_uid => ['ENTRADA', 'SALIDA'].map(tipo => ({ user_uid, tipo, timestamp: BASE })));
  const trips = Object.fromEntries(Object.keys(users).map(user_uid => [user_uid, { user_uid, timestamp_inicio: BASE, km_inicio: 0 }]));
  const reads = [], rendered = {}, confirmations = [];
  const h = base({ extras: {
    renderStats: rows => { rendered.table = rows; }, renderCards() {}, renderCharts: async () => {}, renderOutsideBranchReport() {},
    renderAlerts: (attendance, trips) => { rendered.alerts = attendance; rendered.trips = trips; }, renderTripRoutesReport: trips => { rendered.report = trips; },
    ref: (_, route) => route, query: (route, ...constraints) => ({ route, constraints }), orderByChild: field => ({ field }), startAt: value => ({ value }), endAt: value => ({ value }),
    get: async request => { reads.push(request); assert.equal(request.route, 'vehicle_trips'); return snapshot(trips); },
    confirm: message => { confirmations.push(message); return false; }, alert: message => { rendered.alert = message; },
  }, code: `${fn('branchKey')}\n${fn('normaliseActivityText')}\n${fn('filterAndRender')}\n${action('downloadFotosKm')}\nlet allRecords = ${JSON.stringify(records)}, usersMap = ${JSON.stringify(users)};\nglobalThis.api = { filterAndRender };` });
  h.node('filtroTipo').value = 'ENTRADA'; h.node('filtroPlaza').value = 'CHIHUAHUA'; h.node('filtroUsuario').value = 'ana';
  return { ...h, reads, rendered, confirmations };
}

test('Asistencias OR: tabla, alertas entrada/salida, viajes y reporte KM conservan plaza/usuario AND', async () => {
  const h = attendanceHarness(); h.nodes.filtroRol = select(['GESTOR', 'GERENTE']); await h.api.filterAndRender();
  assert.deepEqual(ids(h.rendered.table), ['a', 'b']);
  assert.deepEqual(Array.from(h.rendered.alerts, record => record.uid).sort(), ['a', 'a', 'b', 'b']);
  assert.deepEqual(ids(h.rendered.trips), ['a', 'b']); assert.deepEqual(ids(h.rendered.report), ['a', 'b']);
  assert.equal(h.reads.length, 1, 'Sólo get(vehicle_trips) preexistente');
  h.nodes.filtroRol = select(); await h.api.filterAndRender(); assert.deepEqual(ids(h.rendered.table), ['a', 'b', 'c']);
  h.nodes.filtroRol = { value: 'GESTOR' }; await h.api.filterAndRender(); assert.deepEqual(ids(h.rendered.table), ['a']);
});

test('KM fotos OR: confirma sólo viajes de dos roles, sin lectura de fotos ni red adicional al cancelar', async () => {
  const h = attendanceHarness(); h.nodes.filtroRol = select(['GESTOR', 'GERENTE']); await h.window.downloadFotosKm();
  assert.equal(h.confirmations.length, 1); assert.match(h.confirmations[0], /2 viaje\(s\)/); assert.equal(h.reads.length, 1); assert.deepEqual(h.forbidden, []);
});

function vpHarness() {
  const reads = [], downloads = [], store = { vacation_requests: {}, permission_requests: {} };
  for (const [id, rol, plaza = 'CHIHUAHUA', nombre = 'Ana García'] of [['a', 'GESTOR'], ['b', 'GERENTE'], ['c', 'CANJES'], ['p', 'GERENTE', 'TAMPICO'], ['u', 'GESTOR', 'CHIHUAHUA', 'Otro']]) {
    store.vacation_requests[`v${id}`] = { rol, plaza, nombre_solicitante: nombre, user_email: `${id}@example.test`, timestamp_creacion: BASE, fecha_inicio: DAY, fecha_fin: DAY };
    store.permission_requests[`p${id}`] = { rol, plaza, nombre, correo: `${id}@example.test`, timestamp: BASE, fecha_inicio: DAY, fecha_regreso: DAY };
  }
  const h = base({ extras: {
    panelCanOpenModule: () => true, vpAvailabilityStop() {}, vpAvailabilityRender() {}, recordPanelDataUsage() {},
    vpIsAlfredo: () => false, vpEsSoporte: () => false, vpEsCleon: () => false, vpIsCleonRequest: () => false,
    vpAvailabilityAuthorized: sol => !sol.blocked, vacGetEstado: () => 'activo', vpAvailabilityEstadoKey: () => 'activo',
    ref: (_, route) => route, get: async route => { reads.push(route); assert.ok(['vacation_requests', 'permission_requests'].includes(route)); return snapshot(store[route]); },
    URL: { createObjectURL: blob => { downloads.push(blob); return 'blob:synthetic'; } }, alert: () => assert.fail('No alerta esperada'),
  }, code: [fn('branchKey'), fn('normaliseActivityText'), ...['vpNormalizarTexto', 'vpDistanciaLevenshtein', 'vpCoincideToken', 'vpCoincideUsuarioFlexible', 'vpAvailabilityFilters'].map(fn),
    'let _vpData = [], _vpAvailabilityGeneration = 0, _vpAvailabilitySnapshot = null;',
    "const VAC_ESTADO_CFG = { activo: { label: 'Activo' } }, PERM_ESTADO_CFG = { activo: { label: 'Activo' } };",
    action('buscarVacPerm'), action('exportVacPermExcel'),
    'window.renderVacPerm = () => {}; globalThis.api = { vpAvailabilityFilters, data: () => _vpData };',
  ].join('\n') });
  h.context.document.createElement = tag => { assert.equal(tag, 'a'); return { click() {}, href: '', download: '' }; };
  h.node('vpPlaza').value = 'CHIHUAHUA'; h.node('vpUsuario').value = 'ana garcia';
  return { ...h, reads, downloads, store };
}

test('VP OR: disponibilidad y búsqueda vacaciones/permisos coinciden; exporta exactamente selección sin lecturas nuevas', async () => {
  const h = vpHarness(); h.nodes.vpRol = select(['GESTOR', 'GERENTE']);
  const rows = Object.entries(h.store.vacation_requests).map(([id, value]) => ({ id, ...value, _tipo: 'vacaciones' }));
  assert.deepEqual(ids(rows.filter(row => h.api.vpAvailabilityFilters(row, false))), ['va', 'vb']);
  h.node('vpTipo').value = 'permisos'; assert.equal(h.api.vpAvailabilityFilters(rows[0]), false); assert.equal(h.api.vpAvailabilityFilters(rows[0], false), true);
  h.node('vpTipo').value = ''; await h.window.buscarVacPerm();
  assert.deepEqual(ids(h.api.data()), ['pa', 'pb', 'va', 'vb']); assert.deepEqual(h.reads, ['vacation_requests', 'permission_requests']);
  h.window.exportVacPermExcel(); assert.equal(h.downloads.length, 1); const csv = await h.downloads[0].text();
  assert.equal(csv.trim().split('\n').length, 5); assert.match(csv, /GERENTE/); assert.match(csv, /GESTOR/); assert.doesNotMatch(csv, /CANJES|TAMPICO|Otro/);
  assert.equal(h.reads.length, 2); assert.deepEqual(h.forbidden, []);
  h.nodes.vpRol = select(); await h.window.buscarVacPerm(); assert.deepEqual(ids(h.api.data()), ['pa', 'pb', 'pc', 'va', 'vb', 'vc']);
  h.nodes.vpRol = { value: 'GESTOR' }; await h.window.buscarVacPerm(); assert.deepEqual(ids(h.api.data()), ['pa', 'va']);
});

test('controles independientes: set/clear actualizan options, quitan blank y emiten change bubbling en ID original sin lecturas', () => {
  const h = base({ ui: true, code: 'globalThis.api = { getSelectedRoleValues };' });
  for (const id of ROLE_IDS) {
    h.node(id).options[0].selected = true;
    h.window.setRoleFilterSelection(id, 'GESTOR', true); h.window.setRoleFilterSelection(id, 'GERENTE', true);
    assert.deepEqual(plain(h.api.getSelectedRoleValues(id)).sort(), ['GERENTE', 'GESTOR']);
    assert.equal(h.node(id).options[0].selected, false);
    assert.ok(h.node(id).events.every(event => event.type === 'change' && event.bubbles), id);
  }
  h.window.setRoleFilterSelection('activityRole', 'GESTOR', false);
  assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')), ['GERENTE']);
  assert.equal(h.node('activityRoleTrigger').span.textContent, 'GERENTE');
  assert.deepEqual(plain(h.api.getSelectedRoleValues('filtroRol')).sort(), ['GERENTE', 'GESTOR']);
  assert.deepEqual(plain(h.api.getSelectedRoleValues('vpRol')).sort(), ['GERENTE', 'GESTOR']);
  h.window.clearRoleFilterSelection('activityRole'); assert.deepEqual(plain(h.api.getSelectedRoleValues('activityRole')), []);
  assert.equal(h.node('activityRoleTrigger').span.textContent, 'Todos los roles');
  assert.deepEqual(plain(h.api.getSelectedRoleValues('vpRol')).sort(), ['GERENTE', 'GESTOR']);
  assert.match(h.node('vpRolTrigger').span.textContent, /GERENTE/);
  assert.match(h.node('vpRolTrigger').span.textContent, /GESTOR/);
  assert.deepEqual(h.forbidden, []);
});

test('frontera de permisos: alta de perfil mantiene select single y su catálogo; init sólo apunta a filtros de lectura', () => {
  for (const id of ROLE_IDS) {
    const tag = html.match(new RegExp(`<select\\b[^>]*\\bid="${id}"[^>]*>`, 'i'));
    assert.ok(tag, id); assert.match(tag[0], /\bmultiple\b/i);
  }
  const profile = html.match(/<select\b[^>]*\bid="supportProfileRole"[^>]*>([\s\S]*?)<\/select>/i);
  assert.ok(profile); assert.doesNotMatch(profile[0].split('>')[0], /\bmultiple\b/i);
  const expected = ['GERENTE', 'LIDER A', 'LIDER B', 'LIDER C', 'CANJES', 'GESTOR', 'GESTOR DE COBRANZA', 'ADMINISTRATIVO'];
  assert.deepEqual([...profile[1].matchAll(/<option\b[^>]*value="([^"]*)"/g)].map(match => match[1]).filter(Boolean), expected);
  assert.doesNotMatch(fn('initRoleMultiselects'), /supportProfileRole|supportProfileForm|\b(?:get|fetch|set|update|remove|push|onValue)\s*\(/);
  const init = ast.statements.find(statement => ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) && statement.expression.expression.getText(ast) === 'initRoleMultiselects');
  assert.ok(init, 'Inicialización real al terminar módulo, sin requerir Ctrl/Cmd');
});
