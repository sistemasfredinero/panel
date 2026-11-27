'use strict';
// Ejecutar: node --test tests/activity-annual-minimal.test.cjs
// Sólo módulos nativos. No importa Firebase, TypeScript ni la página completa;
// extrae y ejecuta SIN reescribir las funciones actuales de index.html.
// Los regex siguientes localizan fuente/markup, no sustituyen ningún algoritmo
// ni ninguna comprobación de comportamiento de conteos, caché o alcance.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function source(name, kind = 'function') {
  const pattern = kind === 'action'
    ? `^  window\\.${name} = (?:async )?function\\(`
    : kind === 'declaration' ? `^  (?:const|let) ${name} = ` : `^  (?:async )?function ${name}\\(`;
  const match = new RegExp(pattern, 'm').exec(html);
  assert.ok(match, `La implementación actual debe declarar ${name}`);
  const tail = html.slice(match.index);
  const first = tail.slice(0, tail.indexOf('\n'));
  if (kind === 'declaration' ? first.endsWith(';') : /\};?$/.test(first)) return first;
  const end = (kind === 'declaration' ? /^  [\]}];$/m : /^  \};?$/m).exec(tail);
  assert.ok(end, `Fin de la implementación real de ${name}`);
  return tail.slice(0, end.index + end[0].length);
}
function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
}
function markup(id) {
  const match = new RegExp(`<([a-z]+)\\b[^>]*\\bid="${id}"[^>]*>`, 'i').exec(html);
  assert.ok(match, `Existe el elemento real #${id}`);
  return { tag: match[1], attrs: attributes(match[0]), at: match.index + match[0].length };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function yearRange(year = 2026) {
  return { start: new Date(year, 0, 1).getTime(), end: new Date(year + 1, 0, 1).getTime() - 1 };
}

function harness({ role = 'ADMINISTRATIVO', plaza = 'TAMPICO', email = 'administracion@fredinero.com', store = {}, beforeRead } = {}) {
  const reads = [], usage = [], alerts = [], downloads = [], sheets = [], refs = [], queries = [], elements = new Map();
  let now = yearRange().start, context;
  const sdkRef = Symbol('ref'), sdkQuery = Symbol('query'), sdkConstraint = Symbol('constraint');
  const makeElement = id => {
    let content = '';
    const entry = id ? markup(id) : { tag: 'a', attrs: {} };
    const element = { id, tagName: entry.tag.toUpperCase(), value: entry.attrs.value || '', disabled: false, open: false,
      style: { display: /display:([^;]+)/.exec(entry.attrs.style || '')?.[1] || '' }, options: [], attrs: entry.attrs,
      get innerHTML() { return content; }, set innerHTML(value) { content = String(value); },
      get textContent() { return content; }, set textContent(value) { content = String(value); },
      click() { downloads.push({ href: this.href, fileName: this.download }); }, remove() {},
    };
    if (entry.tag === 'select') {
      const body = html.slice(entry.at, html.indexOf('</select>', entry.at));
      element.options = [...body.matchAll(/<option\b[^>]*>[\s\S]*?<\/option>/g)].map(m => ({ ...attributes(m[0]), disabled: false }));
    }
    if (id) elements.set(id, element);
    return element;
  };
  const dom = id => elements.get(id) || makeElement(id);
  const leafFields = new Set(['plaza', 'rol', 'nombre_completo', 'nombre', 'correo']);
  const allowedPath = route => route === 'notice_directory/by_uid'
    || /^activity_summaries\/plazas\/[A-Z]+$/.test(route)
    || /^gestor_activities\/[A-Za-z0-9_-]{20}\/plaza$/.test(route)
    || /^users\/[A-Za-z0-9_-]+\/[^/]+$/.test(route) && leafFields.has(route.split('/')[2]);
  const snapshot = (value, key = null) => ({ key,
    val: () => value ?? null,
    exists: () => value !== undefined && value !== null,
    forEach: callback => { for (const [childKey, childValue] of Object.entries(value || {})) if (callback(snapshot(childValue, childKey)) === true) return true; return false; },
  });
  const log = async entry => {
    reads.push(entry);
    if (beforeRead) await beforeRead(entry, context);
  };
  const constraint = (type, value) => ({ marker: sdkConstraint, type, value });
  const forbidden = () => { throw new Error('El test prohíbe red, tokens, SDK remoto y escrituras'); };
  const XLSX = { utils: {
    aoa_to_sheet: rows => { const sheet = { rows: plain(rows) }; sheets.push(sheet); return sheet; },
    book_new: () => ({ sheets: [] }),
    book_append_sheet: (book, sheet, name) => { book.sheets.push({ sheet, name }); },
  }, write: (book, options) => { assert.deepEqual(plain(options), { bookType: 'xlsx', type: 'array', compression: true }); return Uint8Array.of(1, 2, 3); } };
  context = {
    Date: class extends Date { static now() { return now; } }, TextEncoder, Blob, Uint8Array,
    console, auth: { currentUser: { uid: 'operator', email, getIdToken: forbidden } }, database: {},
    document: { getElementById: dom, createElement: () => makeElement(), body: { appendChild() {} } },
    window: { XLSX, setTimeout: callback => { callback(); } }, XLSX,
    URL: { createObjectURL: () => 'blob:offline-test', revokeObjectURL() {} },
    alert: message => alerts.push(message), fetch: forbidden, set: forbidden, update: forbidden, remove: forbidden, onValue: forbidden,
    ref: (db, route) => {
      assert.equal(db, context.database);
      assert.ok(typeof route === 'string' && allowedPath(route), `Lectura/ref prohibida: ${route}`);
      refs.push(route); return { marker: sdkRef, path: route };
    },
    orderByKey: () => constraint('orderByKey'), startAt: value => constraint('startAt', value),
    endAt: value => constraint('endAt', value), limitToLast: value => constraint('limitToLast', value),
    query: (reference, ...constraints) => {
      assert.equal(reference.marker, sdkRef);
      assert.ok(constraints.every(item => item.marker === sdkConstraint));
      assert.deepEqual(constraints.map(item => item.type), ['orderByKey', 'startAt', 'endAt', 'limitToLast']);
      assert.equal(constraints[3].value, 51, 'Cada página está limitada a 50 + frontera');
      const result = { marker: sdkQuery, path: reference.path, constraints };
      queries.push(result); return result;
    },
    get: async reference => {
      assert.ok(reference?.marker === sdkRef || reference?.marker === sdkQuery, 'get exige ref/query reales del SDK simulado');
      assert.ok(allowedPath(reference.path), `get prohibido: ${reference.path}`);
      const isIndex = reference.path.startsWith('activity_summaries/');
      assert.equal(reference.marker, isIndex ? sdkQuery : sdkRef, 'No se permite un get sin rango al índice anual');
      let value = reference.path.split('/').reduce((parent, key) => parent?.[key], store);
      let returnedKeys = [];
      if (isIndex) {
        const [order, lower, upper, limit] = reference.constraints;
        const range = yearRange(Number(dom('annualFeedbackYear').value));
        assert.equal(lower.value, context.firebasePushIdBoundary(range.start, '-'), 'startAt es el inicio exacto del año');
        assert.equal(lower.value.length, 20); assert.equal(upper.value.length, 20);
        assert.ok(upper.value >= lower.value && upper.value <= context.firebasePushIdBoundary(range.end, 'z'), 'endAt no rebasa el año');
        assert.equal(order.type, 'orderByKey'); assert.equal(limit.value, 51);
        returnedKeys = Object.keys(value || {}).sort().filter(key => key >= lower.value && key <= upper.value).slice(-limit.value);
        value = returnedKeys.length ? Object.fromEntries(returnedKeys.map(key => [key, value[key]])) : null;
      }
      const entry = { kind: 'get', path: reference.path, constraints: reference.constraints?.map(({ type, value }) => ({ type, ...(value === undefined ? {} : { value }) })),
        returnedKeys, bytes: Buffer.byteLength(JSON.stringify(value ?? null)) };
      await log(entry);
      return snapshot(value);
    },
    // Único transporte sustituido: shallow(users) entrega UID, jamás un perfil.
    // La caché/contexto/concurrencia que lo envuelven son los helpers REALES.
    activityReadShallowKeys: async (route, active = () => {}) => {
      active(); assert.equal(route, 'users', 'No se consultan claves del historial ni actividades raíz');
      const keys = Object.keys(store.users || {});
      await log({ kind: 'shallow', path: route, returnedKeys: keys, bytes: Buffer.byteLength(JSON.stringify(Object.fromEntries(keys.map(uid => [uid, true])))) });
      active(); return keys;
    },
    recordPanelDataUsage: (action, value) => usage.push({ action, ...plain(value) }),
  };
  vm.createContext(context);
  const declarations = [
    'ACTIVITY_RESULTS_PAGE_SIZE', 'ACTIVITY_QUERY_TTL_MS', 'FIREBASE_PUSH_ID_CHARS', 'PANEL_PLAZAS', 'TAMPICO_MADERO_MANAGER_EMAIL',
    'ANNUAL_FEEDBACK_PLAZAS', 'ANNUAL_FEEDBACK_ROLES', '_activityDetailCache', '_activityPageSession', '_activityAnalysisData',
    '_activityAnalysisSignature', '_activityAnalysisLoading', '_activityProfile', '_annualFeedbackExport', '_activityUserDirectory',
    '_activityQueryEntries', '_activityMetadataCache', '_activityQueryGeneration', '_activityQueryContext', '_activityLightReads',
    '_activityLightWaiters', '_annualFeedbackCountCache', '_annualFeedbackRun',
  ];
  const functions = [
    'activityText', 'normaliseActivityText', 'activityCategory', 'activityCreatedTimestamp', 'firebasePushIdBoundary', 'firebasePushIdTimestamp',
    'activityCanManageAll', 'activityIsManagerScope', 'activityIsAdministrative', 'isInManagerActivityScope', 'prospectSectionPlazas',
    'activityQueryContextKey', 'invalidateActivityQueryCache', 'activityEnsureQueryContext', 'activityBoundedRead', 'activityCachedKeys',
    'estimateDataUsageBytes', 'annualFeedbackRole', 'setActivityModalVisibility', 'resetAnnualFeedbackState', 'annualFeedbackPreview',
    'loadAnnualFeedbackActivities', 'loadAnnualFeedbackMembers', 'annualFeedbackWorksheet', 'downloadAnnualFeedbackWorkbook',
  ];
  const actions = ['initializeActivityGraphics', 'openAnnualFeedbackModal', 'closeAnnualFeedbackModal', 'loadAnnualFeedback', 'invalidateAnnualFeedbackSelection', 'downloadAnnualFeedbackExcel'];
  vm.runInContext([...declarations.map(name => source(name, 'declaration')), ...functions.map(name => source(name)),
    ...actions.map(name => source(name, 'action'))].join('\n'), context, { filename: 'index.html:annual-real-functions' });
  const evaluate = code => vm.runInContext(code, context);
  const setProfile = profile => { context.__profile = profile; evaluate('_activityProfile = __profile'); delete context.__profile; };
  setProfile({ rol: role, plaza, correo: email });
  const dispatch = (id, event) => {
    const target = dom(id), handler = target.attrs[`on${event}`];
    assert.ok(handler, `#${id} tiene el handler real on${event}`);
    context.__domTarget = target; context.__domEvent = { type: event, target };
    return evaluate(`(function(event) { return (${handler.replace(/;\s*$/, '')}); }).call(__domTarget, __domEvent)`);
  };
  return { context, store, reads, refs, queries, usage, alerts, downloads, sheets, dom, dispatch, evaluate, setProfile,
    advance: value => { now += value; },
    id: timestamp => context.firebasePushIdBoundary(timestamp, '-'),
    result: () => plain(evaluate('_annualFeedbackExport')),
    cached: () => evaluate('_annualFeedbackCountCache.size'),
    load: options => context.window.loadAnnualFeedback(options),
    totalBytes: () => reads.filter(entry => entry.kind === 'get').reduce((sum, entry) => sum + entry.bytes, 0),
  };
}

function fixture(h, { year = 2026, plaza = 'TAMPICO', uid = 'u1', fields = {}, at } = {}) {
  const timestamp = at ?? yearRange(year).start + 10_000 + Object.keys(h.store.gestor_activities || {}).length;
  const id = h.id(timestamp), record = { uid, plaza, tipo: 'GENERAL', ...fields };
  h.store.activity_summaries ??= { plazas: {} };
  h.store.activity_summaries.plazas[plaza] ??= {};
  h.store.activity_summaries.plazas[plaza][id] = record;
  h.store.gestor_activities ??= {};
  h.store.gestor_activities[id] = { ...record, plaza, fotos: { f: 'PRIVATE_PHOTO'.repeat(10_000) }, historial_expediente: { h: { comentario: 'PRIVATE_HISTORY'.repeat(1000) } } };
  return { id, record };
}
function members(h) {
  h.store.users = {
    u1: { plaza: 'TAMPICO', rol: 'GESTOR', nombre_completo: 'Ana <Equipo>', metrics: { huge: 'PRIVATE_METRICS'.repeat(1000) }, fcmTokens: { private: true }, foto: 'PRIVATE_PROFILE_PHOTO'.repeat(1000) },
    u2: { plaza: 'MADERO', rol: 'LIDER A', nombre_completo: 'Luis Madero', tokens: { private: true } },
    zero: { plaza: 'TAMPICO', rol: 'CANJES', nombre_completo: 'Configurado sin actividad' },
  };
  h.store.notice_directory = { by_uid: {
    u1: { plaza: 'TAMPICO', role: 'GESTOR', name: 'Ana <Equipo>' },
    u2: { plaza: 'MADERO', role: 'LIDER A', name: 'Luis Madero' },
    zero: { plaza: 'TAMPICO', role: 'CANJES', name: 'Configurado sin actividad' },
  } };
}
function summaries(h) { return h.reads.filter(entry => entry.path.startsWith('activity_summaries/')); }
function assertNoRetainedActivity(value) {
  const text = JSON.stringify(value);
  for (const secret of ['PRIVATE_', 'historial_expediente', 'fotos', 'payload', 'activities', 'created_at', 'fecha_hora_registro', 'se_agenda_cita']) assert.equal(text.includes(secret), false, `No retener ${secret}`);
}

// Helpers de clasificación y fechas realmente usados por el conteo anual.
test('helpers reales: acentos, categorías históricas, fechas mexicanas y Firebase push ID de 20 caracteres', () => {
  const h = harness(), c = h.context, at = new Date(2026, 5, 15, 14, 30).getTime(), id = h.id(at);
  assert.equal(c.normaliseActivityText('  prospección  '), 'PROSPECCION');
  assert.equal(id.length, 20); assert.equal(c.firebasePushIdTimestamp(id), at);
  assert.equal(c.activityCreatedTimestamp({ id }), at);
  assert.equal(c.activityCreatedTimestamp({ fecha_hora_registro: '15/06/2026 2:30 PM' }), at);
  assert.equal(c.activityCreatedTimestamp({ created_at: String(at) }), at);
  assert.equal(c.activityCategory({ nombre_prospecto: 'Histórico' }), 'PROSPECCION');
  assert.equal(c.activityCategory({ tipo_actividad: 'Prospección de clientes' }), 'PROSPECCION');
  assert.equal(c.activityCategory({ tipo: 'PROSPECTO', categoria: 'General' }), 'GENERAL');
  assert.equal(c.activityCategory({ tipo: 'COBRANZA' }), 'COBRANZA');
});

test('handlers reales: abrir/cerrar gráficos y modal, year oninput y plaza onchange hacen cero lecturas', async () => {
  const h = harness(), details = h.dom('activityGraphicsSection');
  for (const open of [true, false, true, false]) { details.open = open; h.dispatch('activityGraphicsSection', 'toggle'); }
  for (let i = 0; i < 3; i++) { h.context.window.openAnnualFeedbackModal(); assert.equal(h.dom('annualFeedbackModal').style.display, 'block'); h.context.window.closeAnnualFeedbackModal(); }
  h.dom('annualFeedbackYear').value = '2025'; h.dispatch('annualFeedbackYear', 'input');
  h.dom('annualFeedbackPlaza').value = 'MADERO'; h.dispatch('annualFeedbackPlaza', 'change');
  assert.equal(h.reads.length, 0); assert.equal(h.refs.length, 0); assert.equal(h.usage.length, 0);
  assert.equal(h.dom('annualFeedbackModal').style.display, 'none');
  assert.equal(h.result(), null); assert.equal(h.dom('annualFeedbackDownloads').style.display, 'none');
  assert.equal(h.dom('annualFeedbackLoadButton').disabled, false);
  assert.ok(h.dom('annualFeedbackContainer').textContent.includes('Los filtros cambiaron'));
});

test('preview real descarta fotos/campos enormes, objetos, infinitos e historial; sólo preserva escalares y presencia del prospecto', () => {
  const h = harness(), at = yearRange().start, id = h.id(at);
  const record = { id, uid: 'u1', plaza: 'TAMPICO', tipo: 'PROSPECCION', se_agenda_cita: true, estado_alta: 'ALTA',
    created_at: Infinity, timestamp: { bad: at }, status_alta: 'X'.repeat(161), nombre_prospecto: 'PRIVATE_NAME'.repeat(50_000),
    fotos: ['PRIVATE_PHOTO'.repeat(100_000)], historial_expediente: { h: { fecha: yearRange(2025).start } },
    payload: { huge: 'PRIVATE_PAYLOAD'.repeat(50_000) }, observaciones: 'PRIVATE_COMMENT'.repeat(50_000), extra: [1, 2, 3] };
  const preview = plain(h.context.annualFeedbackPreview(record));
  assert.deepEqual(preview, { id, uid: 'u1', plaza: 'TAMPICO', tipo: 'PROSPECCION', se_agenda_cita: true, estado_alta: 'ALTA', nombre_prospecto: true });
  assert.ok(Buffer.byteLength(JSON.stringify(preview)) < 250);
  assert.equal(h.context.activityCreatedTimestamp(preview), at);
  assert.equal(h.context.activityCategory(preview), 'PROSPECCION');
  record.extra.push(4); record.fotos[0] = 'changed'; assert.equal(preview.fotos, undefined);
  assert.equal(h.reads.length, 0);
});

test('streaming anual: >100 fichas, límites inclusivos de año, páginas 51 y frontera sin duplicados; 2000 fuera de año no descargados', async () => {
  const h = harness(), range = yearRange(), validIds = [], badIds = [], outsideIds = [];
  h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  for (let i = 0; i < 125; i++) validIds.push(fixture(h).id);
  for (const at of [range.start, range.end]) validIds.push(fixture(h, { at }).id);
  badIds.push(fixture(h, { fields: { uid: '' } }).id);
  badIds.push(fixture(h, { fields: { plaza: 'MADERO' } }).id);
  badIds.push(fixture(h, { fields: { created_at: range.start - 1 } }).id);
  const malformed = `${h.id(range.start + 5000)}x`;
  h.store.activity_summaries.plazas.TAMPICO[malformed] = { uid: 'u1', plaza: 'TAMPICO', tipo: 'GENERAL' }; badIds.push(malformed);
  for (let i = 0; i < 1000; i++) {
    outsideIds.push(fixture(h, { at: range.start - 10_000 - i }).id);
    outsideIds.push(fixture(h, { at: range.end + 10_000 + i }).id);
  }
  const result = plain(await h.context.loadAnnualFeedbackActivities(['TAMPICO', 'TAMPICO'], range.start, range.end));
  assert.deepEqual(Object.keys(result).sort(), ['counts', 'estimatedBytes', 'records', 'skipped']);
  assert.equal(result.records, validIds.length); assert.equal(result.skipped, badIds.length);
  assert.deepEqual(result.counts, [{ uid: 'u1', plaza: 'TAMPICO', general: validIds.length, cobranza: 0, prospeccion: 0, citasAlta: 0, citasSinAlta: 0 }]);
  const pages = summaries(h), downloaded = pages.flatMap(page => page.returnedKeys), unique = new Set(downloaded);
  assert.equal(pages.length, 3); assert.ok(pages.every(page => page.returnedKeys.length <= 51));
  assert.equal(pages[0].constraints[2].value, h.context.firebasePushIdBoundary(range.end, 'z'));
  for (let i = 1; i < pages.length; i++) assert.equal(pages[i].constraints[2].value, pages[i - 1].returnedKeys[0]);
  assert.equal(unique.size, validIds.length + badIds.length);
  assert.equal(downloaded.length - unique.size, pages.length - 1, 'Sólo se relee una frontera por página');
  assert.ok(outsideIds.every(id => !unique.has(id))); assert.ok(validIds.every(id => unique.has(id)));
  assert.equal(result.estimatedBytes, h.totalBytes()); assertNoRetainedActivity(result);
  assert.ok(result.counts.every(stat => Object.keys(stat).length === 7));
  assert.ok(h.reads.every(entry => entry.path === 'activity_summaries/plazas/TAMPICO'));
});

for (const [name, statusFields, expectedAlta, expectedSinAlta] of [
  ['citas ALTA', [{ estatus_alta: ' alta ' }, { estado_alta: 'Alta' }, { status_alta: 'ALTA' }, { estado_expediente: 'ALTA' }], 4, 0],
  ['citas sin alta', [{ estatus_alta: 'PENDIENTE' }, { estado_alta: '' }, { status_alta: 'NO_ASISTIO' }, { estado_expediente: 'CITA_PROGRAMADA' }], 0, 4],
]) test(`${name}: mismo contrato mínimo de rango y datos, sin detalles ni retención de payload`, async () => {
  const h = harness(), range = yearRange();
  statusFields.forEach((fields, i) => fixture(h, { fields: { tipo: i % 2 ? 'Prospecto' : 'prospección de clientes', se_agenda_cita: i % 2 ? ' sí ' : true, ...fields,
    fotos: ['PRIVATE_PHOTO'.repeat(50_000)], extra: { secret: 'PRIVATE_PAYLOAD'.repeat(50_000) } } }));
  const result = plain(await h.context.loadAnnualFeedbackActivities(['TAMPICO'], range.start, range.end));
  assert.deepEqual(result.counts, [{ uid: 'u1', plaza: 'TAMPICO', general: 0, cobranza: 0, prospeccion: 4, citasAlta: expectedAlta, citasSinAlta: expectedSinAlta }]);
  assert.equal(result.records, 4); assert.equal(result.skipped, 0); assert.equal(result.estimatedBytes, h.totalBytes());
  assert.equal(h.reads.length, 1); assert.deepEqual(Object.keys(result).sort(), ['counts', 'estimatedBytes', 'records', 'skipped']);
  assertNoRetainedActivity(result);
});

test('clasificación histórica real: nombre de prospecto, categoría General prioritaria y ALTA sin cita no infla citas', async () => {
  const h = harness(), range = yearRange();
  fixture(h, { fields: { tipo: '', nombre_prospecto: 'PRIVATE_PERSON', se_agenda_cita: 'SI' } });
  fixture(h, { fields: { tipo: 'PROSPECTO', categoria_actividad: 'general', se_agenda_cita: true, estatus_alta: 'ALTA' } });
  fixture(h, { fields: { tipo: 'COBRANZA' } });
  fixture(h, { fields: { tipo: 'PROSPECCION', estatus_alta: 'ALTA', se_agenda_cita: false } });
  const result = plain(await h.context.loadAnnualFeedbackActivities(['TAMPICO'], range.start, range.end));
  assert.deepEqual(result.counts, [{ uid: 'u1', plaza: 'TAMPICO', general: 1, cobranza: 1, prospeccion: 2, citasAlta: 0, citasSinAlta: 1 }]);
});

test('gerente local: sólo plaza seleccionada y hoja canónica /plaza; UID propio/coberturas históricas no abren otra plaza', async () => {
  const h = harness({ role: 'GERENTE', email: 'gerente.local@fredinero.com' }), range = yearRange();
  h.setProfile({ rol: 'GERENTE', plaza: 'TAMPICO', plazas_cobertura: ['MADERO', 'CHIHUAHUA'] });
  h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  const good = fixture(h), moved = fixture(h), forged = fixture(h, { uid: 'operator', fields: { plaza: 'MADERO' } });
  h.store.gestor_activities[moved.id].plaza = 'MADERO';
  fixture(h, { plaza: 'CHIHUAHUA' }); fixture(h, { plaza: 'MADERO' });
  assert.deepEqual(plain(h.context.prospectSectionPlazas()), ['TAMPICO']);
  const result = plain(await h.context.loadAnnualFeedbackActivities(['TAMPICO'], range.start, range.end));
  assert.equal(result.records, 1); assert.equal(result.skipped, 2);
  assert.deepEqual(h.reads.filter(entry => !entry.path.startsWith('activity_summaries/')).map(entry => entry.path).sort(),
    [`gestor_activities/${good.id}/plaza`, `gestor_activities/${moved.id}/plaza`].sort());
  assert.ok(!h.refs.includes(`gestor_activities/${forged.id}/plaza`));
  assert.equal(result.estimatedBytes, h.totalBytes());
  const before = h.reads.length;
  await assert.rejects(h.context.loadAnnualFeedbackActivities(['MADERO'], range.start, range.end), /Alcance/);
  h.dom('annualFeedbackPlaza').value = 'CHIHUAHUA'; await h.load();
  assert.equal(h.reads.length, before); assert.equal(h.alerts.length, 1);
});

test('excepción gerente Tampico–Madero: modal limita opciones y consulta sólo Madero cuando se elige Madero', async () => {
  const h = harness({ role: 'GERENTE', email: 'gerente.tampico@fredinero.com' }); members(h);
  fixture(h); fixture(h, { plaza: 'MADERO', uid: 'u2' }); fixture(h, { plaza: 'CHIHUAHUA' });
  h.context.window.openAnnualFeedbackModal();
  assert.equal(h.dom('annualFeedbackPlaza').value, 'TAMPICO');
  assert.deepEqual(h.dom('annualFeedbackPlaza').options.filter(option => !option.disabled).map(option => option.value), ['TAMPICO', 'MADERO']);
  h.dom('annualFeedbackPlaza').value = 'MADERO'; h.dispatch('annualFeedbackPlaza', 'change'); await h.load();
  assert.deepEqual(summaries(h).map(entry => entry.path), ['activity_summaries/plazas/MADERO']);
  assert.equal(h.result().stats.length, 1); assert.equal(h.result().stats[0].uid, 'u2'); assert.equal(h.result().stats[0].general, 1);
  assert.ok(h.reads.filter(entry => entry.path.startsWith('gestor_activities/')).every(entry => entry.path.endsWith('/plaza')));
});

test('directorio notice_directory/by_uid + shallow(users): nombres/roles ligeros y UID existentes, cero perfiles/tokens/métricas', async () => {
  const h = harness(); members(h);
  h.store.users.alias = { plaza: 'TAMPICO', rol: 'GESTOR DE COBRANZA', nombre: 'Rol alias', metrics: { private: true } };
  h.store.users.admin = { plaza: 'TAMPICO', rol: 'ADMINISTRATIVO', nombre: 'No operativo' };
  Object.assign(h.store.notice_directory.by_uid, {
    alias: { plaza: 'TAMPICO', role: 'GESTOR DE COBRANZA', name: 'Rol alias' },
    admin: { plaza: 'TAMPICO', role: 'ADMINISTRATIVO', name: 'No operativo' },
    stale: { plaza: 'TAMPICO', role: 'GESTOR', name: 'UID eliminado' },
  });
  const result = plain(await h.context.loadAnnualFeedbackMembers(['TAMPICO']));
  assert.deepEqual(result.members.map(member => member.uid).sort(), ['alias', 'u1', 'zero']);
  assert.deepEqual(Object.keys(result).sort(), ['estimatedBytes', 'members']);
  assert.deepEqual(h.reads.map(entry => [entry.kind, entry.path]), [['get', 'notice_directory/by_uid'], ['shallow', 'users']]);
  assert.ok(result.members.every(member => Object.keys(member).sort().join(',') === 'name,plaza,role,uid'));
  const count = h.reads.length; await h.context.loadAnnualFeedbackMembers(['TAMPICO']); assert.equal(h.reads.length, count);
  assertNoRetainedActivity(result);
});

for (const unavailable of ['ausente', 'denegado']) test(`directorio ${unavailable}: fallback exclusivamente users/UID/{plaza,rol,nombre_completo,nombre,correo}`, async () => {
  const h = harness({ beforeRead: entry => { if (unavailable === 'denegado' && entry.path === 'notice_directory/by_uid') throw new Error('Directorio denegado'); } });
  h.store.users = {
    first: { plaza: 'TAMPICO', rol: 'GESTOR', nombre_completo: 'Completo', metrics: { secret: true }, tokens: ['private'] },
    other: { plaza: 'MADERO', rol: 'GERENTE', nombre: 'Fuera' },
    excluded: { plaza: 'TAMPICO', rol: 'ADMINISTRATIVO', nombre: 'Excluido' },
    second: { plaza: 'TAMPICO', rol: 'LÍDER B', nombre: 'Nombre corto' },
    third: { plaza: 'TAMPICO', rol: 'CANJES', correo: 'canjes@fredinero.com' },
    invalid: { plaza: { nested: 'TAMPICO' }, rol: 'GESTOR', nombre: 'No escalar' },
  };
  const result = plain(await h.context.loadAnnualFeedbackMembers(['TAMPICO']));
  assert.deepEqual(result.members.map(member => [member.uid, member.name, member.role]),
    [['first', 'Completo', 'GESTOR'], ['second', 'Nombre corto', 'LIDER B'], ['third', 'canjes@fredinero.com', 'CANJES']]);
  const expected = ['notice_directory/by_uid', 'users',
    'users/first/plaza', 'users/first/rol', 'users/first/nombre_completo', 'users/other/plaza',
    'users/excluded/plaza', 'users/excluded/rol', 'users/second/plaza', 'users/second/rol', 'users/second/nombre_completo', 'users/second/nombre',
    'users/third/plaza', 'users/third/rol', 'users/third/nombre_completo', 'users/third/nombre', 'users/third/correo', 'users/invalid/plaza'];
  assert.deepEqual(h.reads.map(entry => entry.path).sort(), expected.sort());
  assertNoRetainedActivity(result);
});

test('carga por botón real: stats y ambos worksheets exactos; segunda carga/reabrir usan caché anual con cero nuevas lecturas', async () => {
  const h = harness(); members(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  fixture(h); fixture(h, { fields: { tipo: 'COBRANZA' } });
  fixture(h, { fields: { tipo: 'PROSPECCION', se_agenda_cita: true, estatus_alta: 'ALTA' } });
  fixture(h, { fields: { tipo: 'PROSPECCION', se_agenda_cita: 'SI', estatus_alta: 'PENDIENTE' } });
  await h.dispatch('annualFeedbackLoadButton', 'click');
  assert.deepEqual(h.result().stats.find(stat => stat.uid === 'u1'), { uid: 'u1', name: 'Ana <Equipo>', role: 'GESTOR', plaza: 'TAMPICO', general: 1, cobranza: 1, prospeccion: 2, citasAlta: 1, citasSinAlta: 1 });
  assert.equal(h.result().stats.find(stat => stat.uid === 'zero').general, 0);
  assert.ok(h.dom('annualFeedbackContainer').innerHTML.includes('Ana &lt;Equipo&gt;'));
  assert.equal(h.dom('annualFeedbackDownloads').style.display, 'flex');
  const count = h.reads.length, stats = h.result();
  h.context.window.closeAnnualFeedbackModal(); h.context.window.openAnnualFeedbackModal();
  await h.load(); await h.load(); assert.equal(h.reads.length, count); assert.deepEqual(h.result(), stats);
  assert.equal(h.usage.length, 1); assert.equal(h.usage[0].action, 'PANEL_ANNUAL_FEEDBACK');
  assert.equal(h.usage[0].records, 4); assert.ok(Number.isFinite(h.usage[0].estimatedBytes)); assert.equal(Object.hasOwn(h.usage[0], 'payload'), false);
  const citas = plain(h.context.annualFeedbackWorksheet('CITAS'));
  const activities = plain(h.context.annualFeedbackWorksheet('ACTIVIDADES'));
  assert.deepEqual(citas.worksheet.rows.slice(2), [['', 'TAMPICO', ''], ['Rol', 'SI', 'NO'], ['Canjes', 0, 0], ['Gestor', 1, 1]]);
  assert.deepEqual(activities.worksheet.rows.slice(2), [['', 'TAMPICO', '', ''], ['Rol', 'GENERAL', 'COBRANZA', 'PROSPECCION'], ['Canjes', 0, 0, 0], ['Gestor', 1, 1, 2]]);
  for (const type of ['CITAS', 'ACTIVIDADES']) h.context.window.downloadAnnualFeedbackExcel(type);
  assert.deepEqual(h.downloads.map(item => item.fileName), ['Retroalimentacion_Anual_Citas_2026_TAMPICO.xlsx', 'Retroalimentacion_Anual_Actividades_2026_TAMPICO.xlsx']);
  assert.equal(h.reads.length, count); assertNoRetainedActivity(h.result());
});

for (const [id, event, value] of [['annualFeedbackYear', 'input', '2025'], ['annualFeedbackPlaza', 'change', 'MADERO']]) {
  test(`${id}: cambio no descarga ni permite exportar stats anteriores; cargar después usa selección nueva`, async () => {
    const h = harness(); members(h); fixture(h); fixture(h, { year: 2025 }); fixture(h, { plaza: 'MADERO', uid: 'u2' });
    h.dom('annualFeedbackPlaza').value = 'TAMPICO'; await h.load(); const count = h.reads.length;
    h.dom(id).value = value; h.dispatch(id, event);
    assert.equal(h.reads.length, count); assert.equal(h.result(), null); assert.equal(h.dom('annualFeedbackDownloads').style.display, 'none');
    assert.equal(h.context.annualFeedbackWorksheet('CITAS'), null); assert.equal(h.context.annualFeedbackWorksheet('ACTIVIDADES'), null);
    h.context.window.downloadAnnualFeedbackExcel('CITAS'); assert.equal(h.downloads.length, 0); assert.equal(h.alerts.length, 1);
    await h.load(); assert.ok(h.reads.length > count);
    assert.equal(h.result().year, Number(h.dom('annualFeedbackYear').value)); assert.equal(h.result().selectedPlaza, h.dom('annualFeedbackPlaza').value);
    assert.equal(h.result().stats.find(stat => stat.uid === (id === 'annualFeedbackYear' ? 'u1' : 'u2')).general, 1);
  });
}

test('force, TTL y cambio de sesión invalidan caché anual/directorio sin lecturas amplias', async () => {
  const h = harness(); members(h); fixture(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  await h.load(); const first = h.reads.length;
  await h.load({ force: true }); assert.equal(summaries(h).length, 2); assert.ok(h.reads.length > first);
  assert.equal(h.reads.filter(entry => entry.path === 'notice_directory/by_uid').length, 2);
  h.advance(300_001); await h.load(); assert.equal(summaries(h).length, 3);
  h.context.auth.currentUser = { uid: 'next-operator', email: 'administracion@fredinero.com' };
  await h.load(); assert.equal(summaries(h).length, 4); assert.equal(h.result().stats.find(stat => stat.uid === 'u1').general, 1);
  assert.equal(h.cached(), 1); assert.equal(h.usage.length, 4);
});

test('caché anual conserva como máximo tres reportes; año expulsado exige consultas nuevas', async () => {
  const h = harness(); members(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  for (const year of [2023, 2024, 2025, 2026]) {
    fixture(h, { year }); h.dom('annualFeedbackYear').value = String(year); h.dispatch('annualFeedbackYear', 'input'); await h.load();
    assert.ok(h.cached() <= 3);
  }
  assert.equal(h.cached(), 3); const count = summaries(h).length;
  h.dom('annualFeedbackYear').value = '2023'; h.dispatch('annualFeedbackYear', 'input'); await h.load();
  assert.equal(summaries(h).length, count + 1); assert.equal(h.result().year, 2023);
});

for (const failure of ['índice', 'shallow', 'hoja']) test(`fallo de ${failure}: no cachea falso cero, no exporta parcial y reintento recupera conteo real`, async () => {
  let failing = true;
  const h = harness({ beforeRead: entry => {
    if (failing && (failure === 'índice' && entry.path.startsWith('activity_summaries/')
      || failure === 'shallow' && entry.kind === 'shallow'
      || failure === 'hoja' && entry.path === 'users/u1/plaza')) throw new Error(`FALLO ${failure}`);
  } });
  members(h); if (failure === 'hoja') delete h.store.notice_directory;
  fixture(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO'; await h.load();
  assert.equal(h.result(), null); assert.equal(h.cached(), 0); assert.equal(h.dom('annualFeedbackDownloads').style.display, 'none');
  assert.equal(h.dom('annualFeedbackLoadButton').disabled, false);
  assert.ok(h.dom('annualFeedbackContainer').innerHTML.includes(`FALLO ${failure}`));
  assert.equal(h.usage.length, 0); const count = h.reads.length;
  failing = false; await h.load(); assert.ok(h.reads.length > count);
  assert.equal(h.result().stats.find(stat => stat.uid === 'u1').general, 1); assert.equal(h.cached(), 1);
});

test('fallo en segunda página: descarta los conteos parciales y reintento devuelve todas las >100 fichas', async () => {
  let fail = true, page = 0;
  const h = harness({ beforeRead: entry => { if (entry.path.startsWith('activity_summaries/') && ++page === 2 && fail) throw new Error('Página denegada'); } });
  members(h); for (let i = 0; i < 126; i++) fixture(h);
  h.dom('annualFeedbackPlaza').value = 'TAMPICO'; await h.load();
  assert.equal(h.cached(), 0); assert.equal(h.result(), null); assert.equal(h.usage.length, 0);
  assert.ok(h.dom('annualFeedbackContainer').innerHTML.includes('Página denegada'));
  fail = false; await h.load(); assert.equal(h.result().stats.find(stat => stat.uid === 'u1').general, 126);
});

test('actualización forzada fallida no publica cero ni permite exportar reporte anterior', async () => {
  let fail = false;
  const h = harness({ beforeRead: entry => { if (fail && entry.path.startsWith('activity_summaries/')) throw new Error('Actualización fallida'); } });
  members(h); fixture(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO'; await h.load();
  fail = true; await h.load({ force: true });
  assert.equal(h.result(), null); assert.equal(h.dom('annualFeedbackDownloads').style.display, 'none');
  assert.ok(h.dom('annualFeedbackContainer').innerHTML.includes('Actualización fallida'));
  fail = false; fixture(h); await h.load({ force: true }); assert.equal(h.result().stats.find(stat => stat.uid === 'u1').general, 2);
});

test('doble clic mientras carga no duplica lectura ni publicación', async () => {
  const gate = deferred();
  const h = harness({ beforeRead: entry => entry.path.startsWith('activity_summaries/') ? gate.promise : undefined });
  members(h); fixture(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  const pending = h.dispatch('annualFeedbackLoadButton', 'click');
  assert.equal(h.dom('annualFeedbackLoadButton').disabled, true);
  await h.dispatch('annualFeedbackLoadButton', 'click'); assert.equal(summaries(h).length, 1);
  gate.resolve(); await pending; assert.equal(h.usage.length, 1); assert.equal(h.result().stats[0].general, 1);
  assert.equal(h.dom('annualFeedbackLoadButton').disabled, false);
});

for (const [id, event, value] of [['annualFeedbackYear', 'input', '2025'], ['annualFeedbackPlaza', 'change', 'MADERO']]) {
  test(`${id} durante lectura: reporte nuevo se publica y respuesta tardía antigua no altera HTML/export/caché`, async () => {
    const gate = deferred(); let blocked = true;
    const h = harness({ beforeRead: entry => blocked && entry.path.startsWith('activity_summaries/') ? gate.promise : undefined });
    members(h); fixture(h); fixture(h, { year: 2025 }); fixture(h, { year: 2025 }); fixture(h, { plaza: 'MADERO', uid: 'u2' });
    h.dom('annualFeedbackPlaza').value = 'TAMPICO'; const old = h.load(); assert.equal(summaries(h).length, 1);
    h.dom(id).value = value; h.dispatch(id, event); assert.equal(h.result(), null);
    blocked = false; await h.load();
    const current = h.result(), content = h.dom('annualFeedbackContainer').innerHTML;
    assert.equal(current.stats.find(stat => stat.uid === (id === 'annualFeedbackYear' ? 'u1' : 'u2')).general, id === 'annualFeedbackYear' ? 2 : 1);
    gate.resolve(); await old;
    assert.deepEqual(h.result(), current); assert.equal(h.dom('annualFeedbackContainer').innerHTML, content);
    assert.equal(h.cached(), 1); assert.equal(h.usage.length, 1); assert.equal(h.dom('annualFeedbackDownloads').style.display, 'flex');
  });
}

test('cambio Auth y limpieza real de caché durante lectura: cuenta nueva no recibe resultado antiguo', async () => {
  const gate = deferred(); let blocked = true;
  const h = harness({ beforeRead: entry => blocked && entry.path.startsWith('activity_summaries/') ? gate.promise : undefined });
  members(h); fixture(h); fixture(h, { plaza: 'MADERO', uid: 'u2' }); h.dom('annualFeedbackPlaza').value = 'TAMPICO';
  const old = h.load();
  h.context.auth.currentUser = { uid: 'new-account', email: 'gerente.madero@fredinero.com' };
  h.setProfile({ rol: 'GERENTE', plaza: 'MADERO' }); h.context.invalidateActivityQueryCache();
  h.dom('annualFeedbackPlaza').value = 'MADERO'; blocked = false; await h.load();
  const current = h.result(), content = h.dom('annualFeedbackContainer').innerHTML;
  gate.resolve(); await old;
  assert.deepEqual(h.result(), current); assert.equal(h.dom('annualFeedbackContainer').innerHTML, content);
  assert.equal(current.selectedPlaza, 'MADERO'); assert.equal(current.stats[0].uid, 'u2');
  assert.equal(h.cached(), 1); assert.equal(h.usage.length, 1);
});

for (const change of ['uid mismo objeto Auth', 'rol/plaza', 'año sin evento', 'plaza sin evento']) {
  test(`${change} durante lectura: guards reales impiden caché/publicación/export de resultado viejo`, async () => {
    const gate = deferred();
    const h = harness({ beforeRead: entry => entry.path.startsWith('activity_summaries/') ? gate.promise : undefined });
    members(h); fixture(h); h.dom('annualFeedbackPlaza').value = 'TAMPICO'; const pending = h.load();
    if (change === 'uid mismo objeto Auth') h.context.auth.currentUser.uid = 'mutated-account';
    if (change === 'rol/plaza') h.setProfile({ rol: 'GERENTE', plaza: 'MADERO' });
    if (change === 'año sin evento') h.dom('annualFeedbackYear').value = '2025';
    if (change === 'plaza sin evento') h.dom('annualFeedbackPlaza').value = 'MADERO';
    gate.resolve(); await pending;
    assert.equal(h.result(), null); assert.equal(h.cached(), 0); assert.equal(h.usage.length, 0);
    assert.equal(h.dom('annualFeedbackDownloads').style.display, 'none'); assert.equal(h.context.annualFeedbackWorksheet('CITAS'), null);
    assert.ok(!h.dom('annualFeedbackContainer').innerHTML.includes('Ana &lt;Equipo&gt;'));
  });
}

test('año/alcance inválidos no realizan ninguna lectura ni producen exportación', async () => {
  const h = harness(), range = yearRange();
  for (const year of ['2019', '2100', '2026.5', 'no-es-año']) { h.dom('annualFeedbackYear').value = year; await h.load(); }
  for (const args of [[[], range.start, range.end], [['INEXISTENTE'], range.start, range.end], [['TAMPICO'], NaN, range.end], [['TAMPICO'], range.end, range.start]]) {
    await assert.rejects(h.context.loadAnnualFeedbackActivities(...args), /inválido/);
  }
  assert.equal(h.reads.length, 0); assert.equal(h.result(), null);
});
