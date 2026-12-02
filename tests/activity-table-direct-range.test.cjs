'use strict';
// Código REAL del panel en VM. Firebase/DOM sintéticos; ningún dato ni write real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
function fn(name) {
  const match = html.match(new RegExp(`^  (?:async )?function ${name}\\([^\\n]*\\) \\{(?:[^\\n]*\\}$|\\n[\\s\\S]*?^  \\})`, 'm'));
  assert.ok(match, `Falta función REAL ${name}`); return match[0];
}
function action(name) {
  const match = html.match(new RegExp(`^  window\\.${name} = (?:async )?function\\([^\\n]*\\) \\{(?:[^\\n]*\\};$|\\n[\\s\\S]*?^  \\};)`, 'm'));
  assert.ok(match, `Falta acción REAL ${name}`); return match[0];
}
function decl(name) {
  const match = html.match(new RegExp(`^  (?:const|let) ${name} = (?:[^\\n]+;|[\\s\\S]*?^  [^\\n]*;)`, 'm'));
  assert.ok(match, name); return match[0];
}
const NAMES = ['getSelectedRoleValues', 'matchesSelectedRoles', 'normaliseActivityText', 'activityText', 'activityCategory', 'activityCreatedTimestamp', 'firebasePushIdBoundary', 'firebasePushIdTimestamp', 'isStoredActivityRecord', 'matchesActivityUser', 'activityMatchesSelectedActions', 'activityFilterRecordAction', 'currentActivityFilterCriteria', 'activityFilterSignature', 'activityMatchesCriteria', 'activityPageRecordMatches', 'activityPreview', 'activityAnalysisPreview', 'activityRecordPath', 'loadActivityTextPage', 'activityCanManageAll', 'activityIsManagerScope', 'activityIsAdministrative', 'activityCanExport', 'isInManagerActivityScope', 'prospectSectionPlazas', 'consolidateProspectFiles', 'consolidateActivityExportProspects', 'activityQueryContextKey', 'invalidateActivityQueryCache', 'activityEnsureQueryContext', 'activityBoundedRead', 'activityCopyDisplayMetadata', 'activityDisplayLinkedPath', 'buildActivityDisplayItems', 'cancelActivityDirectLoad', 'resetActivityDirectCache', 'activityDirectReadPlazas', 'activityDirectProjectSummary', 'activityDirectUpdateStatus', 'activityGetDirectEntry', 'activityDirectScanRound', 'activityEnsureDirectRecords', 'activityDirectConsolidateRecords', 'activityRoutesSdkRead'];
NAMES.push('activityReadDisplayRootIdentity', 'activityResolveDirectDisplayAuthors');
NAMES.push('estimateDataUsageBytes');
NAMES.push('loadActivityRangeAnalysisData');
const STATES = ['ACTIVITY_RESULTS_PAGE_SIZE', 'FIREBASE_PUSH_ID_CHARS', 'PANEL_PLAZAS', 'TAMPICO_MADERO_MANAGER_EMAIL', 'ACTIVITY_QUERY_TTL_MS', 'ACTIVITY_SUMMARY_FIELDS', 'ACTIVITY_DIRECT_COVERAGE_MESSAGE', 'ACTIVITY_DIRECT_FIELDS', '_activityDirectEntries', '_activityDirectGeneration', '_activityQueryEntries', '_activityMetadataCache', '_activityQueryGeneration', '_activityQueryContext', '_activityLightReads', '_activityLightWaiters', '_activitySearchRun', '_activityUserDirectory', '_activityPageSession', '_activityAnalysisData', '_activityAnalysisSignature', '_activityAnalysisLoading', '_activityDetailCache', '_activitiesData', '_activitiesFiltered', '_activitiesVisibleCount'];
const DAY = '2026-10-01', BASE = new Date(`${DAY}T10:00:00`).getTime();
function snapshot(value, key = '') {
  return { key, val: () => value == null ? null : value, exists: () => value != null, forEach: callback => {
    for (const [id, row] of Object.entries(value || {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) if (callback(snapshot(row, id)) === true) break;
  } };
}
// Requisito por campo PLAZA: los casos globales usan ADMINISTRATIVO; GERENTE conserva sucursal local.
function harness({ role = 'ADMINISTRATIVO', plaza = role === 'ADMINISTRATIVO' ? 'ADMINISTRATIVO' : 'CHIHUAHUA', email = 'admin@example.test', deny, delay = 0, beforeRead, realRender = false, allowResponseReads = false } = {}) {
  const store = { gestor_activities: {}, activity_summaries: { plazas: {} } };
  const reads = [], restReads = [], usage = [], alerts = [], nodes = {}, events = {}, forbidden = [];
  let time = Date.now(), inFlight = 0, maxInFlight = 0, cancellations = 0, renders = 0;
  const node = id => nodes[id] ||= { value: '', innerHTML: '', textContent: '', style: {}, querySelectorAll: () => [], setAttribute() {} };
  node('activityStartDate').value = DAY; node('activityEndDate').value = DAY;
  const auth = { currentUser: { uid: 'operator-synthetic', email, getIdToken: async () => 'synthetic-token' } };
  const refuse = name => () => { forbidden.push(name); throw Error(`Prohibido ${name}`); };
  function onValue(request, success, failure, options) {
    assert.equal(options.onlyOnce, true);
    const route = request.route || request;
    const reading = { route, ...(request.constraints ? { constraints: plain(request.constraints) } : {}) };
    reads.push(reading);
    inFlight++; maxInFlight = Math.max(inFlight, maxInFlight);
    let active = true, settled = false;
    const timer = setTimeout(async () => {
      try {
        if (beforeRead) await beforeRead(reading, { node, auth });
        if (!active) return;
        if (deny?.(route)) { failure(Error('PERMISSION_DENIED')); return; }
        let value = route.split('/').reduce((obj, key) => obj?.[key], store);
        if (request.constraints) {
          assert.match(route, /^activity_summaries\/plazas\/[^/]+$/);
          const c = request.constraints;
          assert.deepEqual(c.map(item => item.type), ['key', 'start', 'end', 'last']);
          assert.equal(c[3].count, 51);
          // No hoja ni candidato exterior: todos los requests conservan límite inferior.
          assert.equal(c[1].value, api.firebasePushIdBoundary(api.currentActivityFilterCriteria().start, '-'));
          assert.ok(c[2].value <= api.firebasePushIdBoundary(api.currentActivityFilterCriteria().end, 'z'));
          const rows = Object.entries(value || {}).sort(([a], [b]) => a < b ? -1 : 1).filter(([key]) => key >= c[1].value && key <= c[2].value).slice(-51);
          value = rows.length ? Object.fromEntries(rows) : null;
        } else assert.match(route, /^gestor_activities\/[A-Za-z0-9_-]{20}\/plaza$/, `No lectura masiva/canónica ${route}`);
        success(snapshot(value));
      } catch (error) { if (active) failure(error); }
      finally { settled = true; if (active) { active = false; inFlight--; } }
    }, delay);
    return () => { if (active) { active = false; inFlight--; if (!settled) { cancellations++; clearTimeout(timer); } } };
  }
  async function fetch(url, options) {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, '/activity_summaries/plazas.json');
    assert.deepEqual([...parsed.searchParams.keys()].sort(), ['auth', 'shallow']);
    assert.equal(parsed.searchParams.get('shallow'), 'true');
    assert.equal(parsed.searchParams.get('auth'), 'synthetic-token');
    assert.equal(options.cache, 'no-store'); assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer'); assert.equal(options.redirect, 'error');
    restReads.push('activity_summaries/plazas');
    if (deny?.('activity_summaries/plazas')) return { ok: false };
    return { ok: true, json: async () => Object.fromEntries(Object.keys(store.activity_summaries.plazas).map(key => [key, true])) };
  }
  class Clock extends Date { static now() { return time; } }
  const context = vm.createContext({ window: { renderActivities() { renders++; }, showPanelHome() {} }, document: { getElementById: node, addEventListener(name, callback) { (events[name] ||= []).push(callback); } }, database: {}, auth, console, Date: Clock, AbortController, onValue, fetch, setTimeout, clearTimeout, TextEncoder,
    ref: (_, route) => route === undefined ? { toString: () => 'https://synthetic.example.test/' } : route,
    query: (route, ...constraints) => ({ route, constraints }), orderByKey: () => ({ type: 'key' }), startAt: value => ({ type: 'start', value }), endAt: value => ({ type: 'end', value }), limitToLast: count => ({ type: 'last', count }),
    recordPanelDataUsage: (name, data) => usage.push({ name, data: plain(data) }), alert: message => alerts.push(message), resetActivityLocationCache() {}, renderActivityRoutesReport() {},
    updateActivityActionFilterLabel() {}, renderActivityActionFilterOptions() {},
    get: async route => {
      const authorLeaf = /^gestor_activities\/[A-Za-z0-9_-]{20}\/(plaza|uid|user_uid|nombre_usuario|correo_usuario|rol|tipo|gestion_realizada|expediente_prospeccion_id|prospecto_raiz_id|seguimiento_de|es_expediente_prospeccion|promesa_pago_id|recepcion_pago_id|origen_pago_id)$/;
      const responseLeaf = /^gestor_activities\/[A-Za-z0-9_-]{20}\/(se_atiende_a|visitado_a|persona_atendida|motivo|comentarios)$/;
      assert.ok(authorLeaf.test(route) || allowResponseReads && responseLeaf.test(route), `Lectura prohibida ${route}`);
      reads.push({ route, author: authorLeaf.test(route) });
      if (beforeRead) await beforeRead({ route }, { node, auth });
      if (deny?.(route)) throw Error('PERMISSION_DENIED');
      return snapshot(route.split('/').reduce((value, key) => value?.[key], store));
    },
    set: refuse('set'), update: refuse('update'), remove: refuse('remove'), setInterval: refuse('setInterval'), hydrateActivityDisplayMetadata: refuse('hydrateActivityDisplayMetadata'), activityGetLightEntry: refuse('activityGetLightEntry'), activityEnsureLightRecords: refuse('activityEnsureLightRecords'),
  });
  const eventsCode = html.slice(html.indexOf("  document.addEventListener?.('input', event => {", html.indexOf('const ACTIVITY_DIRECT_COVERAGE_MESSAGE')), html.indexOf('  async function activityDirectReadPlazas'));
  vm.runInContext([...STATES.map(decl), ...NAMES.map(fn), `let _activityProfile = ${JSON.stringify({ rol: role, plaza })}; let _selectedActivityActionFilters = new Set();`, eventsCode,
    `window.renderActivityPerformanceDashboard = () => {}; window.tidyActivityDataReading = () => {};`, action('initializeActivityGraphics'), action('loadActivityGraphics'),
    action('searchActivities'), action('loadMoreActivities'), action('closeActivities'), action('setActivityActionFilter'), action('clearActivityActionFilters'),
    `globalThis.api = { ${NAMES.join(',')}, data: () => _activitiesData, page: () => _activityPageSession, cache: () => _activityDirectEntries, analysis: () => _activityAnalysisData, setAnalysis: x => { _activityAnalysisData = x; _activityAnalysisSignature = activityQueryContextKey() + '|' + activityFilterSignature(currentActivityFilterCriteria()); }, actions: values => { _selectedActivityActionFilters = new Set(values); }, profile: () => _activityProfile };`,
  ].join('\n\n'), context, { filename: 'index.html[REAL-direct-range]' });
  const api = context.api;
  if (realRender) vm.runInContext([`let _activityResponseChartType = '';`, action('renderActivities')].join('\n'), context);
  return { api, window: context.window, store, auth, reads, restReads, usage, alerts, forbidden, node, emit: (name, id) => { for (const callback of events[name] || []) callback({ target: { id } }); }, maxInFlight: () => maxInFlight, cancellations: () => cancellations, renders: () => renders, advance: ms => { time += ms; } };
}
function fixture(h, count, { plaza = 'CHIHUAHUA', at = BASE, same = false, overrides = {}, missingSummary = false } = {}) {
  const rows = [];
  h.store.activity_summaries.plazas[plaza] ||= {};
  for (let i = 0; i < count; i++) {
    const id = same ? h.api.firebasePushIdBoundary(at, '-').slice(0, 8) + i.toString().padStart(12, '0') : h.api.firebasePushIdBoundary(at + i, '-');
    const row = { id, tipo: 'GENERAL', rol: 'GESTOR', plaza, uid: 'employee', nombre_usuario: 'José Díaz', correo_usuario: 'jose@example.test', nombre_contacto: `Cliente ${i}`, gestion_realizada: 'LLAMADA', created_at: at + (same ? 0 : i), ...overrides };
    h.store.gestor_activities[id] = { ...row, historial_expediente: { old: { fecha: at - 86400000 } }, foto_base64: 'data:image/jpeg;base64,' + 'a'.repeat(20000), latitud: 20, longitud: -97 };
    if (!missingSummary) h.store.activity_summaries.plazas[plaza][id] = { ...row };
    rows.push(row);
  }
  return rows;
}
const indexReads = h => h.reads.filter(r => r.constraints).length;
const canonicalReads = h => h.reads.filter(r => !r.constraints && !r.author).length;
const authorReads = h => h.reads.filter(r => r.author).length;
const dataIds = h => Array.from(h.api.data(), r => r.id);
async function drain(h, max = 20) {
  let clicks = 0;
  while (h.api.page()?.hasMore && clicks++ < max) await h.window.loadMoreActivities();
  assert.ok(clicks <= max, 'No historial infinito');
}

test('contrato directo separado de legacy: sólo fichas, metadato interno y sin raíz/usuarios/GPS/medios', () => {
  for (const name of ['activityGetDirectEntry', 'activityDirectScanRound', 'activityEnsureDirectRecords']) assert.doesNotMatch(fn(name), /activityGetLightEntry|activityReadLightRecord|hydrateActivityDisplayMetadata|loadActivityUserDirectory|gestor_photos|\/historial_expediente/);
  assert.match(action('searchActivities'), /activityGetDirectEntry/);
  assert.doesNotMatch(action('searchActivities'), /activityGetLightEntry|invalidateActivityQueryCache/);
  assert.match(fn('loadActivityAnalysisData'), /activityGetLightEntry\(criteria/);
  assert.match(fn('loadActivityTextPage'), /if \(session\.directEntry\)/);
});

test('24,000 registros e índices exteriores no aumentan lecturas frente al mismo rango sin exteriores', async () => {
  const run = async outside => {
    const h = harness(); fixture(h, 123);
    if (outside) fixture(h, 24000, { at: BASE - 10 * 86400000 });
    assert.equal(await h.window.searchActivities(), true);
    assert.equal(h.api.data().length, 50);
    await drain(h);
    assert.equal(h.api.data().length, 123);
    assert.equal(new Set(dataIds(h)).size, 123);
    assert.equal(canonicalReads(h), 0); assert.deepEqual(h.forbidden, []);
    return { reads: indexReads(h), shallow: h.restReads.length, total: h.api.data().length };
  };
  assert.deepEqual(await run(true), await run(false));
});

for (const count of [0, 50, 51, 123]) test(`mismo milisegundo ${count}: páginas hasta 50, frontera +1 sin perder IDs`, async () => {
  const h = harness(); const rows = fixture(h, count, { same: true });
  assert.equal(await h.window.searchActivities(), true);
  assert.ok(h.api.page().directOffset <= 50);
  let previous = h.api.page().directOffset;
  while (h.api.page().hasMore) {
    await h.window.loadMoreActivities();
    const next = h.api.page().directOffset;
    assert.ok(next - previous <= 50); previous = next;
  }
  assert.deepEqual([...dataIds(h)].sort(), rows.map(r => r.id).sort());
  assert.equal(new Set(dataIds(h)).size, count);
  assert.equal(indexReads(h), Math.max(1, Math.ceil(count / 50)));
});

test('0 + Continuar sparse: máximo dos rondas por plaza/clic, repetición no escanea y vacío revisado queda cacheado', async () => {
  const h = harness(); fixture(h, 350, { overrides: { nombre_usuario: 'Otra persona' } });
  h.node('activityUser').value = 'No coincide';
  assert.equal(await h.window.searchActivities(), true);
  assert.equal(h.api.data().length, 0); assert.equal(indexReads(h), 2);
  assert.equal(h.api.page().hasMore, true); assert.equal(h.api.page().scanned, 100);
  assert.match(h.api.page().statusText, /fichas DEL RANGO/);
  await h.window.searchActivities(); assert.equal(indexReads(h), 2);
  await h.window.loadMoreActivities(); assert.equal(indexReads(h), 4); assert.equal(h.api.page().scanned, 200);
  await drain(h); assert.equal(indexReads(h), 7); assert.equal(h.api.page().hasMore, false);
  await h.window.searchActivities(); assert.equal(indexReads(h), 7);
  assert.match(h.api.page().statusText, /Rango de fichas revisado/);
  assert.equal(canonicalReads(h), 0); assert.deepEqual(h.forbidden, []);
});

test('TTL cinco minutos / force / caché máximo tres firmas, no afecta gráficos ni legacy', async () => {
  const h = harness(); fixture(h, 1);
  await h.window.searchActivities(); const entry = h.api.page().directEntry;
  h.api.setAnalysis(['analytical-legacy']);
  await h.window.searchActivities(); assert.equal(indexReads(h), 1);
  h.advance(299999); await h.window.searchActivities(); assert.equal(indexReads(h), 1);
  h.advance(1); await h.window.searchActivities(); assert.equal(indexReads(h), 2);
  assert.notEqual(h.api.page().directEntry, entry);
  await h.window.searchActivities({ force: true }); assert.equal(indexReads(h), 3);
  assert.deepEqual(plain(h.api.analysis()), ['analytical-legacy']);
  for (const value of ['a', 'b', 'c', 'd']) { h.node('activityUser').value = value; await h.window.searchActivities(); }
  assert.equal(h.api.cache().size, 3);
});

test('dedup in-flight de Buscar repetido y Cargar más: sin duplicados ni petición extra', async () => {
  const h = harness({ delay: 3 }); fixture(h, 123);
  const results = await Promise.all([h.window.searchActivities(), h.window.searchActivities(), h.window.searchActivities()]);
  assert.equal(results.at(-1), true); assert.equal(indexReads(h), 1);
  await Promise.all([h.window.loadMoreActivities(), h.window.loadMoreActivities(), h.window.loadMoreActivities()]);
  assert.equal(indexReads(h), 2); assert.equal(h.api.data().length, 100);
  assert.equal(new Set(dataIds(h)).size, 100);
});

test('sesión cambia durante lectura / misma firma en nuevo usuario no comparte caché', async () => {
  const h = harness({ delay: 5 }); fixture(h, 123);
  const pending = h.window.searchActivities();
  h.auth.currentUser = { ...h.auth.currentUser, uid: 'other-session' };
  assert.equal(await pending, false); assert.equal(h.api.page(), null);
  assert.equal(await h.window.searchActivities(), true);
  const initial = indexReads(h);
  h.auth.currentUser = { ...h.auth.currentUser, uid: 'third-session' };
  assert.equal(await h.window.searchActivities(), true); assert.equal(indexReads(h), initial + 1);
});

for (const stop of ['close', 'input', 'change', 'actions']) test(`cancelación real SDK ${stop}: cierre/filtros impide continuación y retira listener`, async () => {
  const h = harness({ delay: 30 }); fixture(h, 123);
  const pending = h.window.searchActivities();
  await new Promise(resolve => setTimeout(resolve, 4));
  if (stop === 'close') h.window.closeActivities();
  else if (stop === 'actions') { h.window.setActivityActionFilter('GENERAL|LLAMADA', true); }
  else { h.node('activityUser').value = 'nuevo'; h.emit(stop, 'activityUser'); }
  assert.equal(await pending, false);
  assert.equal(h.api.page(), null); assert.ok(h.cancellations() >= 1);
  const before = indexReads(h); await h.window.loadMoreActivities(); assert.equal(indexReads(h), before);
});

test('error permisos índice/shallow/plaza canónica no confirma cero ni fallback canónico', async () => {
  for (const config of [
    { deny: route => route === 'activity_summaries/plazas' },
    { deny: route => route.startsWith('activity_summaries/plazas/') },
    { role: 'GERENTE', deny: route => route.endsWith('/plaza') },
  ]) {
    const h = harness(config); fixture(h, 3);
    assert.equal(await h.window.searchActivities(), false);
    assert.equal(h.api.page(), null);
    assert.match(h.node('activitiesTableContainer').innerHTML, /Error/);
    assert.doesNotMatch(h.node('activitiesTableContainer').innerHTML, /No hay actividades que/);
    assert.ok(h.api.cache().size === 0); assert.deepEqual(h.forbidden, []);
  }
});

test('gerente: validar CANÓNICA sólo matches de ficha; obsoleta fuera alcance excluida antes de IDs; sin fuentes exteriores', async () => {
  const h = harness({ role: 'GERENTE', plaza: 'CHIHUAHUA' });
  const rows = fixture(h, 4);
  h.node('activityUser').value = 'José';
  h.store.gestor_activities[rows[0].id].plaza = 'TAMPICO';
  h.store.activity_summaries.plazas.CHIHUAHUA[rows[1].id].nombre_usuario = 'No coincide';
  h.store.activity_summaries.plazas.CHIHUAHUA[rows[1].id].correo_usuario = 'other@example.test';
  h.store.activity_summaries.plazas.CHIHUAHUA[rows[2].id].plaza = 'TAMPICO';
  await h.window.searchActivities();
  assert.deepEqual(dataIds(h), [rows[3].id, rows[1].id]); // Buscar usuario está oculto y se ignora para sucursales.
  assert.equal(canonicalReads(h), 3); assert.equal(h.restReads.length, 0);
  assert.equal(h.api.page().directEntry.seen.has(rows[0].id), false);
  assert.equal(h.api.page().directEntry.seen.has(rows[2].id), false);
  assert.match(h.api.page().statusText, /excluida/);
  h.node('activityPlaza').value = 'TAMPICO'; const before = h.reads.length;
  assert.equal(await h.window.searchActivities(), true); assert.equal(h.reads.length, before);
});

test('excepción Tampico–Madero autorizada: 20+20 filas, sin shallow ni selección por DOM oculto', async () => {
  const h = harness({ role: 'GERENTE', plaza: 'TAMPICO', email: 'gerente.tampico@fredinero.com' });
  const tampico = fixture(h, 20, { plaza: 'TAMPICO' }), madero = fixture(h, 20, { plaza: 'MADERO', at: BASE + 1000 });
  fixture(h, 20, { plaza: 'CHIHUAHUA', at: BASE + 2000 });
  const expectedIds = [...tampico, ...madero].map(row => row.id).sort();
  assert.equal(await h.window.searchActivities(), true);
  assert.equal(h.api.data().length, 40); assert.equal(indexReads(h), 2); assert.equal(canonicalReads(h), 40);
  assert.deepEqual([...dataIds(h)].sort(), expectedIds);
  for (const plaza of ['TAMPICO', 'MADERO']) assert.equal(h.api.data().filter(row => row.plaza === plaza).length, 20);
  assert.deepEqual(h.restReads, []);
  assert.deepEqual(h.reads.filter(r => r.constraints).map(r => r.route).sort(), ['activity_summaries/plazas/MADERO', 'activity_summaries/plazas/TAMPICO']);
  const before = h.reads.length;
  for (const injected of ['TAMPICO', 'MADERO', 'CHIHUAHUA']) {
    h.node('activityPlaza').value = injected;
    assert.equal(await h.window.searchActivities(), true);
    assert.equal(h.api.currentActivityFilterCriteria().plaza, '');
    assert.deepEqual([...dataIds(h)].sort(), expectedIds);
    assert.equal(h.reads.length, before, 'El DOM oculto no cambia firma ni consulta una tercera plaza');
    assert.deepEqual(h.restReads, []); assert.deepEqual(h.forbidden, []);
  }
});

test('all/admin: shallow sólo nombres, plaza fuera catálogo incluida, filtros tipo/rol/usuario/acción sólo ficha; concurrencia <=6', async () => {
  const h = harness({ delay: 1 });
  for (let i = 0; i < 9; i++) fixture(h, 15, { plaza: `PLAZA ${i}`, at: BASE + i * 100, overrides: { tipo: i % 2 ? 'GENERAL' : 'COBRANZA', gestion_realizada: i % 2 ? 'LLAMADA' : 'AVISO EN PUERTA' } });
  h.node('activityType').value = 'GENERAL'; h.node('activityRole').value = 'GESTOR'; h.node('activityUser').value = 'jose'; h.api.actions(['GENERAL|LLAMADA']);
  await h.window.searchActivities(); await drain(h);
  assert.equal(h.api.data().length, 60); assert.equal(indexReads(h), 9); assert.deepEqual(h.restReads, ['activity_summaries/plazas']);
  assert.ok(h.maxInFlight() <= 6); assert.equal(canonicalReads(h), 0);
  assert.ok(h.api.data().every(row => row.tipo === 'GENERAL'));
  assert.doesNotMatch(JSON.stringify(h.usage), /synthetic-token|shallow=true|auth=/);
});

test('dedupe mismo ID en plazas: una coincidencia aunque ficha repetida, ningún usuario cambia el scope', async () => {
  const h = harness(); const [row] = fixture(h, 1);
  h.store.activity_summaries.plazas.TAMPICO = { [row.id]: { ...row, plaza: 'TAMPICO' } };
  h.node('activityUser').value = 'jose'; await h.window.searchActivities();
  assert.equal(h.api.data().length, 1); assert.equal(indexReads(h), 2); assert.equal(canonicalReads(h), 0);
  assert.deepEqual(h.restReads, ['activity_summaries/plazas']);
});

test('specialIDs, fichas incompletas y faltantes: aviso índice pendiente sin histórico fallback ni base64/objetos incrustados', async () => {
  const h = harness(); const [row] = fixture(h, 1);
  fixture(h, 2, { at: BASE + 100, missingSummary: true });
  const summaries = h.store.activity_summaries.plazas.CHIHUAHUA;
  summaries['legacy-nonchronological'] = { ...row, id: 'legacy-nonchronological' };
  const id = h.api.firebasePushIdBoundary(BASE + 10, '-'); summaries[id] = { plaza: 'CHIHUAHUA', nombre_usuario: 'José' };
  Object.assign(summaries[row.id], { id: 'forged-identity', foto_base64: 'data:image/png;base64,SECRET', historial_expediente: { secret: true }, nombre_contacto: 'data:image/png;base64,SECRET', telefono: 'a'.repeat(800), uid: { secret: 'SECRET' } });
  await h.window.searchActivities();
  assert.equal(h.api.data().length, 1); assert.equal(h.api.data()[0].id, row.id);
  assert.equal(h.api.data()[0].nombre_contacto, undefined); assert.equal(h.api.data()[0].uid, undefined);
  assert.doesNotMatch(JSON.stringify(h.api.data()) + JSON.stringify(h.usage), /SECRET|base64|historial_expediente|latitud|longitud/);
  assert.equal(canonicalReads(h), 0); assert.match(h.api.page().statusText, /sin ficha o sin ID cronológico requieren índice pendiente/);
  assert.match(h.api.page().statusText, /incompleta/);
});

test('PROS conserva ambos IDs por captura, sin mezclar autores ni campos aunque la tarjeta sea una', async () => {
  const h = harness();
  const [root] = fixture(h, 1, { at: BASE, overrides: { tipo: 'PROSPECCION', nombre_prospecto: 'Cliente', es_expediente_prospeccion: true, uid: 'CREATOR', nombre_usuario: 'Creador', actualizado_en: BASE + 20 * 86400000 } });
  const [child] = fixture(h, 1, { at: BASE + 2000, overrides: { tipo: 'PROSPECCION', nombre_prospecto: 'Cliente', es_expediente_prospeccion: false, seguimiento_de: root.id, uid: 'FOLLOWER', nombre_usuario: 'Seguidor', actualizado_en: BASE + 30 * 86400000 } });
  const canonical = plain(h.store.gestor_activities);
  await h.window.searchActivities();
  assert.equal(h.api.data().length, 2);
  assert.deepEqual(dataIds(h).sort(), [root.id, child.id].sort());
  assert.equal(h.api.data().find(record => record.id === root.id).uid, 'CREATOR');
  assert.equal(h.api.data().find(record => record.id === child.id).uid, 'FOLLOWER');
  for (const record of h.api.data()) {
    assert.equal(h.api.activityMatchesCriteria(record, h.api.currentActivityFilterCriteria()), true);
    assert.equal(h.api.activityMatchesCriteria({ ...record }, h.api.currentActivityFilterCriteria()), true, 'Captura también rige sin metadatos internos');
  }
  const [item] = h.api.buildActivityDisplayItems(h.api.data());
  assert.equal(h.api.buildActivityDisplayItems(h.api.data()).length, 1);
  assert.equal(item.relatedRecords.length, 2);
  assert.equal(item.owner.uid, 'CREATOR'); assert.equal(item.owner.name, 'Creador');
  assert.ok(item.relatedRecords.some(r => r.uid === 'FOLLOWER'));
  assert.equal(Object.keys(h.api.data()[0]).includes('_activity_direct_capture_at'), false);
  assert.deepEqual(plain(h.store.gestor_activities), canonical); assert.equal(canonicalReads(h), 0);
});

test('raíz aún no cargada o exterior: recupera creador por hojas sin atribuir seguidor ni añadirla al rango', async () => {
  const h = harness();
  const [root] = fixture(h, 1, { at: BASE, overrides: { tipo: 'PROSPECCION', uid: 'CREATOR', nombre_usuario: 'Creador', nombre_prospecto: 'Cliente', es_expediente_prospeccion: true } });
  fixture(h, 50, { at: BASE + 100, overrides: { tipo: 'PROSPECCION', uid: 'FOLLOWER', nombre_usuario: 'Seguidor', nombre_prospecto: 'Cliente', es_expediente_prospeccion: false, seguimiento_de: root.id } });
  await h.window.searchActivities();
  let [item] = h.api.buildActivityDisplayItems(h.api.data());
  assert.equal(item.owner.uid, 'CREATOR'); assert.equal(item.owner.name, 'Creador'); assert.equal(item.owner.plaza, 'CHIHUAHUA');
  assert.equal(item.root_path, `gestor_activities/${root.id}`); assert.equal(canonicalReads(h), 0);
  assert.equal(authorReads(h), 11); assert.equal(item.relatedRecords.length, 50);
  await h.window.loadMoreActivities();
  [item] = h.api.buildActivityDisplayItems(h.api.data()); assert.equal(item.owner.uid, 'CREATOR'); assert.equal(item.relatedRecords.length, 51);
  assert.equal(canonicalReads(h), 0); assert.equal(authorReads(h), 11);
  const outer = harness(); const [exterior] = fixture(outer, 1, { at: BASE - 86400000, overrides: { tipo: 'PROSPECCION', uid: 'CREATOR' } });
  fixture(outer, 1, { overrides: { tipo: 'PROSPECCION', seguimiento_de: exterior.id, nombre_usuario: 'Seguidor' } });
  await outer.window.searchActivities();
  const [known] = outer.api.buildActivityDisplayItems(outer.api.data()); assert.equal(known.owner.uid, 'CREATOR'); assert.equal(canonicalReads(outer), 0);
  assert.equal(authorReads(outer), 11); assert.equal(known.relatedRecords.length, 1);
});

test('UI vacía REAL: cobertura siempre visible, rango revisado nunca cero histórico definitivo', async () => {
  const h = harness({ realRender: true }); fixture(h, 0);
  await h.window.searchActivities();
  const text = h.node('activitiesTableContainer').innerHTML;
  assert.match(text, /activityCoverageStatus/); assert.match(text, /fecha de captura/); assert.match(text, /no confirma cero actividades históricas/);
  assert.doesNotMatch(text, /No hay actividades que cumplan/);
});

test('fallo posterior a búsqueda exitosa no conserva sesión vieja ni permite continuación', async () => {
  let denied = false;
  const h = harness({ deny: route => denied && route.startsWith('activity_summaries/plazas/') });
  fixture(h, 123); await h.window.searchActivities(); assert.equal(h.api.page().hasMore, true);
  denied = true;
  assert.equal(await h.window.searchActivities({ force: true }), false);
  assert.equal(h.api.page(), null);
  const before = indexReads(h); await h.window.loadMoreActivities(); assert.equal(indexReads(h), before);
});

test('seguimiento con enlace incompleto no convierte actor disponible en creador confirmado', async () => {
  const h = harness();
  fixture(h, 1, { overrides: { tipo: 'PROSPECCION', es_expediente_prospeccion: false, uid: 'FOLLOWER', nombre_usuario: 'Seguidor', nombre_prospecto: 'Cliente' } });
  await h.window.searchActivities();
  const [item] = h.api.buildActivityDisplayItems(h.api.data());
  assert.equal(item.owner.name, ''); assert.equal(item.owner.uid, '');
  assert.equal(item.owner.plaza, 'CHIHUAHUA'); assert.equal(canonicalReads(h), 0);
});

test('clave dentro del día con fecha real de captura exterior: se excluye sin leer el canónico y sin usar actualizado_en', async () => {
  const h = harness();
  fixture(h, 1, { at: BASE, overrides: { created_at: BASE + 86400000, actualizado_en: BASE } });
  await h.window.searchActivities();
  assert.equal(h.api.data().length, 0);
  assert.equal(indexReads(h), 1);
  assert.equal(canonicalReads(h), 0);
  assert.equal(h.api.page().hasMore, false);
  assert.match(h.api.page().statusText, /sin ficha o sin ID cronológico requieren índice pendiente/);
});

test('diagnóstico mide respuestas del índice aunque no coincidan; cache y continuar sin lecturas registran cero bytes', async () => {
  const h = harness(); fixture(h, 4);
  h.node('activityUser').value = 'Sin coincidencias';
  await h.window.searchActivities();
  assert.equal(h.api.data().length, 0);
  const measured = h.usage.filter(event => event.name === 'PANEL_ACTIVITY_SEARCH_PAGE');
  assert.ok(measured[0].data.estimatedBytes > 100, 'Cuenta las fichas recibidas y descartadas');
  const count = indexReads(h);
  await h.window.searchActivities();
  assert.equal(indexReads(h), count);
  assert.equal(h.usage.filter(event => event.name === 'PANEL_ACTIVITY_SEARCH_PAGE').at(-1).data.estimatedBytes, 0);
  await h.window.loadMoreActivities();
  assert.equal(indexReads(h), count);
  assert.equal(h.usage.filter(event => event.name === 'PANEL_ACTIVITY_SEARCH_PAGE').at(-1).data.estimatedBytes, 0);
});

// Gráficos: misma consulta de Buscar, nunca el recolector canónico histórico.
test('gráficos: expandir/cerrar repetidamente, antes o después de Buscar, agrega cero lecturas', async () => {
  const h = harness(); fixture(h, 140);
  for (let i = 0; i < 5; i++) { h.window.initializeActivityGraphics({ open: true }); h.window.initializeActivityGraphics({ open: false }); }
  assert.equal(h.reads.length + h.restReads.length, 0);
  await h.window.loadActivityGraphics(); assert.equal(h.reads.length + h.restReads.length, 0);
  assert.match(h.node('activityPerformanceContainer').innerHTML, /Pulsa Buscar/);
  await h.window.searchActivities(); const before = h.reads.length + h.restReads.length;
  h.window.initializeActivityGraphics({ open: true }); h.window.initializeActivityGraphics({ open: false });
  assert.equal(h.reads.length + h.restReads.length, before);
});
test('gráficos explícitos completan 400 fichas del rango, no sólo las 50 visibles, sin leer otros períodos', async () => {
  const h = harness(); fixture(h, 400); fixture(h, 1000, { at: BASE - 20 * 86400000 }); fixture(h, 1000, { at: BASE + 20 * 86400000 });
  await h.window.searchActivities(); assert.equal(h.api.data().length, 50);
  const result = await h.api.loadActivityRangeAnalysisData();
  assert.equal(result.length, 400); assert.equal(canonicalReads(h), 0); assert.deepEqual(h.forbidden, []);
  assert.ok(h.reads.every(r => r.route.startsWith('activity_summaries/plazas/')));
  assert.equal(h.api.data().length, 50, 'El análisis no cambia la paginación visible');
  assert.doesNotMatch(JSON.stringify(result), /historial_expediente|foto_base64|latitud|longitud/);
});
test('gráficos repiten/coalescen misma firma sin descargar otra vez ni reconstruir fichas', async () => {
  const h = harness({ delay: 1 }); fixture(h, 177); await h.window.searchActivities();
  const [a, b] = await Promise.all([h.api.loadActivityRangeAnalysisData(), h.api.loadActivityRangeAnalysisData()]);
  assert.equal(a.length, 177); assert.equal(b.length, 177);
  const before = h.reads.length + h.restReads.length; await h.api.loadActivityRangeAnalysisData();
  assert.equal(h.reads.length + h.restReads.length, before);
});
test('cambiar filtros no lee; gráficos requieren Buscar nuevamente y no reusan firma vieja', async () => {
  const h = harness(); fixture(h, 111); await h.window.searchActivities(); const before = h.reads.length;
  h.node('activityUser').value = 'Otra persona'; h.emit('input', 'activityUser');
  assert.equal(h.reads.length, before);
  await assert.rejects(h.api.loadActivityRangeAnalysisData(), /Pulsa Buscar/); assert.equal(h.reads.length, before);
});
test('análisis de conteos jamás lee comentarios; respuestas General leen sólo hojas faltantes de esa categoría', async () => {
  const h = harness({ allowResponseReads: true }); fixture(h, 2, { overrides: { comentarios: 'Resultado de prueba', se_atiende_a: 'Titular' } }); fixture(h, 2, { at: BASE + 100, overrides: { tipo: 'COBRANZA' } });
  await h.window.searchActivities(); await h.api.loadActivityRangeAnalysisData(); assert.equal(canonicalReads(h), 0);
  const responses = await h.api.loadActivityRangeAnalysisData('GENERAL');
  assert.ok(responses.filter(r => r.tipo === 'GENERAL').every(r => r.comentarios === 'Resultado de prueba' && r.se_atiende_a === 'Titular'));
  assert.equal(canonicalReads(h), 10);
  const before = h.reads.length; await h.api.loadActivityRangeAnalysisData('GENERAL'); assert.equal(h.reads.length, before);
});
test('fallo al completar gráficos no cae al historial ni publica análisis parcial', async () => {
  let denied = false;
  const h = harness({ deny: route => denied && route.startsWith('activity_summaries/plazas/') }); fixture(h, 180);
  await h.window.searchActivities(); denied = true;
  await assert.rejects(h.api.loadActivityRangeAnalysisData(), /fallback histórico/);
  assert.equal(h.api.analysis(), null); assert.equal(canonicalReads(h), 0); assert.deepEqual(h.forbidden, []);
});
test('cambio de cuenta durante gráficos cancela y no publica resultados anteriores', async () => {
  let change = false;
  const h = harness({ beforeRead: () => { if (change) h.auth.currentUser = { uid: 'otra', email: 'otra@example.test' }; } });
  fixture(h, 180); await h.window.searchActivities(); change = true;
  await assert.rejects(h.api.loadActivityRangeAnalysisData(), /sesión|consulta/);
  assert.equal(h.api.analysis(), null);
});

test('600 IDs = 200 General + 200 Cobranza + 200 Prospección; tarjetas agrupan sin restar pasos', async () => {
  const h = harness(); h.node('activityPlaza').value = 'CHIHUAHUA';
  fixture(h, 24000, { at: BASE - 10 * 86400000 });
  const rows = fixture(h, 600);
  rows.forEach((row, index) => {
    const type = index < 200 ? 'GENERAL' : index < 400 ? 'COBRANZA' : 'PROSPECCION';
    const extra = { tipo: type, uid: `actor-${index % 5}`, nombre_usuario: `Persona ${index % 5}`, actualizado_en: BASE + 30 * 86400000 };
    if (type === 'PROSPECCION') {
      const rootIndex = 400 + Math.floor((index - 400) / 5) * 5;
      Object.assign(extra, { nombre_prospecto: `Prospecto ${rootIndex}`, expediente_prospeccion_id: rows[rootIndex].id,
        es_expediente_prospeccion: index === rootIndex, estado_expediente: 'PENDIENTE_VERIFICACION' });
    }
    Object.assign(row, extra);
    Object.assign(h.store.gestor_activities[row.id], extra);
    Object.assign(h.store.activity_summaries.plazas.CHIHUAHUA[row.id], extra);
  });
  await h.window.searchActivities();
  assert.equal(h.api.data().length, 50, 'Buscar no descarga el resto del rango automáticamente');
  const analysis = await h.api.loadActivityRangeAnalysisData();
  assert.equal(analysis.length, 600);
  const counts = Object.fromEntries(['GENERAL', 'COBRANZA', 'PROSPECCION'].map(type => [type, analysis.filter(record => h.api.activityCategory(record) === type).length]));
  assert.deepEqual(counts, { GENERAL: 200, COBRANZA: 200, PROSPECCION: 200 });
  assert.equal(Object.values(counts).reduce((sum, count) => sum + count, 0), 600);
  assert.equal(new Set(analysis.map(record => record.id)).size, 600);
  assert.equal(h.api.data().length, 50, 'La acción de gráficos no altera las páginas de la tabla');
  const queries = indexReads(h);
  await drain(h);
  assert.equal(indexReads(h), queries, 'Cargar páginas reutiliza las fichas del análisis ya consultado');
  assert.deepEqual(dataIds(h).sort(), rows.map(record => record.id).sort());
  const items = h.api.buildActivityDisplayItems(h.api.data());
  assert.equal(items.length, 440);
  const prospects = items.filter(item => item.kind === 'prospect');
  assert.equal(prospects.length, 40);
  assert.ok(prospects.every(item => item.relatedRecords.length === 5 && new Set(item.relatedRecords.map(record => record.uid)).size === 5));
  assert.equal(canonicalReads(h), 0); assert.equal(authorReads(h), 0); assert.equal(h.restReads.length, 0);
  assert.equal(indexReads(h), 12); assert.deepEqual(h.forbidden, []);
});
