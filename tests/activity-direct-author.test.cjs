'use strict';
// Código REAL extraído de index.html; Firebase, sesión y datos exclusivamente sintéticos.
// Ejecutar: node --test tests/activity-direct-author.test.cjs
// Contrato: sólo resolver metadatos de autores, nunca incorporar raíces exteriores al rango.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const BASE = Date.parse('2026-11-25T12:00:00Z');
const ROOT_ID = 'root-liliana-synthetic'; // No es un ID de Firebase/producción.
const ROOT_PATH = `gestor_activities/${ROOT_ID}`;
const PRIVATE_MARKER = 'SYNTHETIC_PRIVATE_PAYLOAD_DO_NOT_TRANSFER';
const IDENTITY_FIELDS = ['plaza', 'uid', 'user_uid', 'nombre_usuario', 'correo_usuario', 'rol'];
const PROSPECT_FIELDS = ['expediente_prospeccion_id', 'prospecto_raiz_id', 'seguimiento_de', 'es_expediente_prospeccion'];
const PAYMENT_FIELDS = ['tipo', 'gestion_realizada', 'promesa_pago_id', 'recepcion_pago_id', 'origen_pago_id', 'origen_pago_tipo'];
const ALLOWED_FIELDS = new Set([...IDENTITY_FIELDS, ...PROSPECT_FIELDS, ...PAYMENT_FIELDS, 'tiene_evidencia', 'has_evidence']);
const FORBIDDEN = /historial|historicos|history|gestor_photos|foto|firma|base64|latitud|longitud|latitude|longitude|coordenadas|ubicacion|gps|geolocation/i;

function fn(name) {
  const match = html.match(new RegExp(`^  (?:async )?function ${name}\\([^\\n]*\\) \\{(?:[^\\n]*\\}$|\\n[\\s\\S]*?^  \\})`, 'm'));
  assert.ok(match, `Falta función REAL ${name} en index.html (no se sustituye por un mock)`);
  return match[0];
}
function decl(name) {
  const match = html.match(new RegExp(`^  (?:const|let) ${name} = (?:[^\\n]+;|[\\s\\S]*?^  [^\\n]*;)`, 'm'));
  assert.ok(match, `Falta estado REAL ${name}`);
  return match[0];
}
const NAMES = [
  'normaliseActivityText', 'activityCategory', 'activityRecordPath', 'firebasePushIdTimestamp',
  'activityCreatedTimestamp', 'activityCopyDisplayMetadata', 'activityDisplayLinkedPath',
  'activityDisplayPaymentLinks', 'activityPreview', 'activityAnalysisPreview', 'consolidateProspectFiles',
  'consolidateActivityExportProspects', 'activityDirectConsolidateRecords', 'buildActivityDisplayItems',
  'activityCanManageAll', 'activityIsManagerScope', 'activityIsAdministrative', 'isInManagerActivityScope',
  'prospectSectionPlazas', 'activityQueryContextKey', 'activityEnsureQueryContext',
  'invalidateActivityQueryCache', 'activityBoundedRead', 'activityReadDisplayRootIdentity',
  'activityResolveDirectDisplayAuthors',
];
const STATES = [
  'FIREBASE_PUSH_ID_CHARS', 'PANEL_PLAZAS', 'TAMPICO_MADERO_MANAGER_EMAIL', 'ACTIVITY_QUERY_TTL_MS',
  '_activityQueryEntries', '_activityMetadataCache', '_activityQueryGeneration', '_activityQueryContext',
  '_activityLightReads', '_activityLightWaiters', '_activitySearchRun', '_activityUserDirectory',
  '_activityPageSession', '_activityAnalysisData', '_activityAnalysisSignature', '_activityAnalysisLoading',
  '_activityDetailCache', '_activitiesData',
];
function snapshot(value) {
  return { val: () => value ?? null, exists: () => value !== null && value !== undefined };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function harness({ store = {}, role = 'ADMINISTRATIVO', plaza = 'CHIHUAHUA', beforeRead, deny } = {}) {
  const reads = [], usage = [], forbidden = [], scopeChecks = [];
  const auth = { currentUser: { uid: 'operator-synthetic', email: 'operator@example.test' } };
  const profile = { rol: role, plaza };
  let now = BASE, active = 0, maximum = 0;
  const refuse = name => () => {
    forbidden.push(name);
    throw new Error(`Operación prohibida por el harness: ${name}`);
  };
  const get = async route => {
    // Registrar también operaciones prohibidas: el resolver puede capturar errores de lectura.
    reads.push(route);
    if (typeof route !== 'string' || !/^gestor_activities\/(?:[^/]+\/)?[^/]+\/[^/]+$/.test(route)
      || FORBIDDEN.test(route) || !ALLOWED_FIELDS.has(route.split('/').pop())) {
      forbidden.push(`get:${route}`);
      throw new Error(`Sólo se permiten hojas de identidad/enlaces: ${route}`);
    }
    active++; maximum = Math.max(maximum, active);
    try {
      if (beforeRead) await beforeRead(route, { auth, profile, context, api: context.api });
      await new Promise(resolve => setImmediate(resolve));
      if (deny?.(route)) throw new Error('PERMISSION_DENIED sintético');
      return snapshot(route.split('/').reduce((value, key) => value?.[key], store));
    } finally { active--; }
  };
  class Clock extends Date { static now() { return now; } }
  const network = refuse('red/fetch');
  const context = vm.createContext({
    console, Date: Clock, database: {}, auth, profile, get, ref: (_database, route) => route,
    window: { fetch: network }, fetch: network, XMLHttpRequest: refuse('XMLHttpRequest'),
    WebSocket: refuse('WebSocket'), set: refuse('set'), update: refuse('update'), remove: refuse('remove'),
    onValue: refuse('onValue'), query: refuse('query'), setInterval: refuse('setInterval'),
    loadFullActivityRecord: refuse('loadFullActivityRecord'),
    activityReadLightRecord: refuse('activityReadLightRecord'),
    activityReadShallowKeys: refuse('activityReadShallowKeys'),
    loadActivityUserDirectory: refuse('loadActivityUserDirectory'),
    hydrateActivityDisplayMetadata: refuse('hydrateActivityDisplayMetadata legacy'),
    recordPanelDataUsage: (action, data) => usage.push({ action, data: plain(data) }),
    scopeChecks,
  });
  vm.runInContext([
    ...STATES.map(decl), ...NAMES.map(fn),
    'let _activityProfile = globalThis.profile;',
    `globalThis.api = {
      ${NAMES.join(', ')},
      metadataCache: _activityMetadataCache, detailCache: _activityDetailCache,
      data: () => _activitiesData,
      setData: records => { _activitiesData = records; },
      setSession: session => { _activityPageSession = session; },
      ttl: ACTIVITY_QUERY_TTL_MS,
    };`,
  ].join('\n\n'), context, { filename: 'index.html[REAL-activity-direct-author]' });
  const api = context.api;
  // Inicializar contexto antes de precargar detalle: una sesión nueva invalida esa caché real.
  api.activityEnsureQueryContext();
  return {
    api, context, auth, profile, reads, usage, forbidden, scopeChecks,
    advance: ms => { now += ms; }, maximum: () => maximum,
    safe() {
      assert.deepEqual(forbidden, [], 'No red, escrituras, raíces completas, historia ni GPS');
      assert.ok(maximum <= 6, `activityBoundedRead conserva máximo seis lecturas, observado ${maximum}`);
      for (const route of reads) assert.ok(ALLOWED_FIELDS.has(route.split('/').pop()), route);
      assert.doesNotMatch(JSON.stringify(usage), FORBIDDEN);
      assert.doesNotMatch(JSON.stringify(usage), new RegExp(PRIVATE_MARKER));
    },
  };
}
function row(id, extra = {}) {
  const record = {
    id, tipo: 'GENERAL', gestion_realizada: 'LLAMADA', created_at: BASE,
    uid: 'follower-synthetic', user_uid: 'follower-synthetic', nombre_usuario: 'Actor sintético',
    correo_usuario: 'actor@example.test', rol: 'GESTOR', plaza: 'CHIHUAHUA', ...extra,
  };
  Object.defineProperty(record, '_activity_direct_capture_at', { value: record.created_at, writable: true, configurable: true, enumerable: false });
  return record;
}
const prospect = (id, extra = {}) => row(id, {
  tipo: 'PROSPECCION', tipo_accion: 'LLAMADA TELEFONICA', nombre_prospecto: 'Prospecto sintético',
  es_expediente_prospeccion: false, ...extra,
});
const payment = (id, action, extra = {}) => row(id, { tipo: 'COBRANZA', gestion_realizada: action, ...extra });
function liliana(extra = {}) {
  return prospect(ROOT_ID, {
    uid: 'liliana-synthetic', user_uid: 'liliana-synthetic', nombre_usuario: 'Liliana',
    correo_usuario: 'liliana@example.test', rol: 'GERENTE', es_expediente_prospeccion: true,
    created_at: Date.parse('2026-11-01T12:00:00Z'), ...extra,
  });
}
function child(id = 'child-synthetic', extra = {}) {
  return prospect(id, { expediente_prospeccion_id: ROOT_ID, prospecto_raiz_id: ROOT_ID, seguimiento_de: ROOT_ID, ...extra });
}
function prepare(h, source) {
  const records = h.api.activityDirectConsolidateRecords(source);
  h.api.setData(records);
  return records;
}
const itemOf = (h, records) => h.api.buildActivityDisplayItems(records)[0];
function immutableSnapshot(h, records) {
  return {
    array: records, data: h.api.data(), json: JSON.stringify(records),
    ids: records.map(record => record.id), keys: records.map(record => Object.keys(record)),
    related: records.map(record => record._display_related_records),
    stages: plain(h.api.buildActivityDisplayItems(records).flatMap(item => item.relatedRecords)),
  };
}
function assertProjectionOnly(h, records, before) {
  assert.equal(records, before.array);
  assert.equal(h.api.data(), before.data, 'No sustituir ni agregar datos de tabla');
  assert.equal(JSON.stringify(records), before.json, 'No cambiar uid/nombre escalar, fechas, IDs ni columnas JSON/CSV');
  assert.deepEqual(records.map(record => record.id), before.ids);
  assert.deepEqual(records.map(record => Object.keys(record)), before.keys);
  records.forEach((record, index) => {
    assert.equal(record._display_related_records, before.related[index], 'No sustituir relatedRecords por hojas externas');
    for (const key of Object.getOwnPropertyNames(record).filter(key => key.startsWith('_display_'))) {
      assert.equal(Object.getOwnPropertyDescriptor(record, key).enumerable, false, key);
    }
  });
  assert.deepEqual(plain(h.api.buildActivityDisplayItems(records).flatMap(item => item.relatedRecords)), before.stages);
  h.safe();
}
function assertNotFollower(item) {
  assert.notEqual(item.owner.uid, 'follower-synthetic');
  assert.notEqual(item.owner.name, 'Actor sintético');
  assert.equal(item.owner.uid, '', 'Autor no resuelto no inventa UID ni atribuye seguidor');
  assert.equal(item.owner.name, '', 'Autor no resuelto no inventa etiquetas de nombre');
}
function assertLiliana(item) {
  assert.equal(item.owner.uid, 'liliana-synthetic');
  assert.equal(item.owner.name, 'Liliana');
  assert.equal(item.owner.role, 'GERENTE');
  assert.equal(item.root_id, ROOT_ID);
  assert.equal(item.root_path, ROOT_PATH);
}

test('contrato REAL: resolver async y reader con modos nuevos se extraen de index.html', () => {
  assert.match(fn('activityResolveDirectDisplayAuthors'), /^  async function activityResolveDirectDisplayAuthors\(records, ensureActive = \(\) => \{\}\)/);
  assert.match(fn('activityReadDisplayRootIdentity'), /mode\s*=\s*['"]all['"]/);
  for (const name of ['activityResolveDirectDisplayAuthors', 'activityReadDisplayRootIdentity']) {
    assert.doesNotMatch(fn(name), /loadFullActivityRecord\s*\(|activityReadLightRecord\s*\(|activityReadShallowKeys\s*\(|loadActivityUserDirectory\s*\(/);
  }
});

test('raíz fuera de rango: autor real Liliana, conservando actor, plaza, rango y únicamente etapas ya cargadas', async () => {
  const root = liliana({ tiene_evidencia: true, historial_expediente: { old: { secret: PRIVATE_MARKER } }, latitud: PRIVATE_MARKER, longitud: PRIVATE_MARKER, foto_base64: PRIVATE_MARKER });
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: root } } });
  const source = [child()];
  const inputBefore = plain(source), records = prepare(h, source), before = immutableSnapshot(h, records);
  assertNotFollower(itemOf(h, records));
  await h.api.activityResolveDirectDisplayAuthors(records);
  const item = itemOf(h, records);
  assertLiliana(item);
  assert.equal(item.record.uid, 'follower-synthetic');
  assert.equal(item.record.nombre_usuario, 'Actor sintético');
  assert.equal(item.record._activity_direct_capture_at, BASE);
  assert.equal(item.relatedRecords.length, 1);
  assert.equal(item.relatedRecords[0].id, 'child-synthetic');
  assert.equal(records.length, 1);
  assert.ok(h.reads.length > 0);
  assert.equal(h.reads[0], `${ROOT_PATH}/plaza`);
  assert.ok(h.reads.every(route => route.startsWith(`${ROOT_PATH}/`)));
  assert.deepEqual(plain(source), inputBefore, 'No modificar fichas de origen ni caché de consulta');
  assertProjectionOnly(h, records, before);
});

test('50 hijos de una raíz conservan 50 IDs y una tarjeta; segunda página reutiliza identidad sin lecturas repetidas', async () => {
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: liliana() } } });
  const records = prepare(h, Array.from({ length: 50 }, (_, index) => child(`child-${index}`, { created_at: BASE + index })));
  const before = immutableSnapshot(h, records);
  assert.equal(records.length, 50);
  assert.equal(new Set(records.map(record => record.id)).size, 50);
  assert.equal(itemOf(h, records).relatedRecords.length, 50);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertLiliana(itemOf(h, records));
  const firstReads = h.reads.length;
  assert.ok(firstReads > 0 && firstReads <= ALLOWED_FIELDS.size);
  assert.equal(new Set(h.reads).size, firstReads, 'Cada hoja se solicita una sola vez');
  assertProjectionOnly(h, records, before);
  const nextPage = prepare(h, Array.from({ length: 50 }, (_, index) => child(`later-${index}`, { created_at: BASE + 100 + index })));
  await h.api.activityResolveDirectDisplayAuthors(nextPage);
  assertLiliana(itemOf(h, nextPage));
  assert.equal(h.reads.length, firstReads, 'Otra página no vuelve a leer la misma raíz');
  h.safe();
});

test('50 resoluciones concurrentes de salidas consolidadas deduplican la promesa in-flight de la misma raíz', async () => {
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: liliana() } } });
  const pages = Array.from({ length: 50 }, (_, index) => h.api.activityDirectConsolidateRecords([child(`page-${index}`)]));
  await Promise.all(pages.map(records => h.api.activityResolveDirectDisplayAuthors(records)));
  for (const records of pages) assertLiliana(itemOf(h, records));
  assert.equal(new Set(h.reads).size, h.reads.length);
  assert.equal(h.reads.filter(route => route.endsWith('/plaza')).length, 1);
  assert.ok(h.reads.length <= ALLOWED_FIELDS.size);
  h.safe();
});

test('detalle completo ya en _activityDetailCache: autor correcto con cero requests y sin transferir historia/GPS', async () => {
  const h = harness();
  const detail = liliana({ historial_expediente: { secret: PRIVATE_MARKER }, foto_base64: PRIVATE_MARKER, gps: { secret: PRIVATE_MARKER }, latitud: PRIVATE_MARKER, longitud: PRIVATE_MARKER });
  h.api.detailCache.set(ROOT_PATH, detail);
  const records = prepare(h, [child()]), before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertLiliana(itemOf(h, records));
  assert.equal(h.reads.length, 0);
  assert.equal(h.api.detailCache.get(ROOT_PATH), detail, 'No alterar el detalle ya disponible');
  assert.doesNotMatch(JSON.stringify(records[0]._display_root_identity), FORBIDDEN);
  assert.doesNotMatch(JSON.stringify(records[0]._display_root_identity), new RegExp(PRIVATE_MARKER));
  assertProjectionOnly(h, records, before);
});

test('autores normales completos y raíz local conocida quedan exactamente intactos, sin lecturas', async () => {
  const h = harness();
  const records = prepare(h, [liliana(), child(), row('normal'), payment('normal-payment', 'Promesa de pago')]);
  const before = immutableSnapshot(h, records);
  const owners = records.map(record => record._display_owner);
  const identities = records.map(record => record._display_root_identity);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assert.equal(h.reads.length, 0);
  records.forEach((record, index) => {
    assert.equal(record._display_owner, owners[index], 'No reemplazar dueño normal');
    assert.equal(record._display_root_identity, identities[index], 'No rehidratar identidad normal');
  });
  const resolved = h.api.buildActivityDisplayItems(records).find(item => item.kind === 'prospect');
  assertLiliana(resolved);
  assertProjectionOnly(h, records, before);
});

test('nombre faltante con raíz enlazada explícitamente se completa sin cambiar uid/nombre del actor', async () => {
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: liliana() } } });
  const records = prepare(h, [child()]);
  h.api.activityCopyDisplayMetadata({ _display_owner: { uid: 'liliana-synthetic', name: '', email: '', role: '', plaza: 'CHIHUAHUA' } }, records[0]);
  const before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertLiliana(itemOf(h, records));
  assert.ok(h.reads.length > 0);
  assertProjectionOnly(h, records, before);
});

test('compatibilidad pending-root: marcador previo sólo se sustituye por identidad enlazada real', async () => {
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: liliana() } } });
  const records = prepare(h, [child()]);
  h.api.activityCopyDisplayMetadata({ _display_owner: { uid: `pending-root:${ROOT_PATH}`, name: '', email: '', role: '', plaza: 'CHIHUAHUA' } }, records[0]);
  const before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertLiliana(itemOf(h, records));
  assertProjectionOnly(h, records, before);
});

test('gerente rechaza raíz fuera de plaza ANTES de solicitar hojas de identidad o enlaces', async () => {
  const h = harness({ role: 'GERENTE', store: { gestor_activities: { [ROOT_ID]: liliana({ plaza: 'SALTILLO' }) } } });
  const records = prepare(h, [child()]), before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assert.deepEqual(h.reads, [`${ROOT_PATH}/plaza`]);
  assertNotFollower(itemOf(h, records));
  assert.notEqual(itemOf(h, records).owner.name, 'Liliana');
  assertProjectionOnly(h, records, before);
});

test('detalle en caché también respeta alcance de gerente sin reutilizar identidad de otra plaza', async () => {
  const h = harness({ role: 'GERENTE' });
  h.api.detailCache.set(ROOT_PATH, liliana({ plaza: 'SALTILLO' }));
  const records = prepare(h, [child()]);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertNotFollower(itemOf(h, records));
  assert.notEqual(itemOf(h, records).owner.name, 'Liliana');
  assert.equal(h.reads.length, 0);
  h.safe();
});

for (const failure of ['inexistente', 'permiso']) test(`raíz ${failure}: nunca atribuir autor del seguimiento ni introducir raíz`, async () => {
  const h = harness({
    store: failure === 'permiso' ? { gestor_activities: { [ROOT_ID]: liliana() } } : {},
    deny: failure === 'permiso' ? route => route.endsWith('/plaza') : undefined,
  });
  const records = prepare(h, [child()]), before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertNotFollower(itemOf(h, records));
  assert.equal(itemOf(h, records).relatedRecords.length, 1);
  assertProjectionOnly(h, records, before);
});

test('seguimiento sin enlace de raíz no provoca consultas de su propia identidad', async () => {
  const h = harness();
  const records = prepare(h, [prospect('unlinked')]), before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assert.deepEqual(h.reads, [], 'Sin enlace explícito no existe raíz que consultar');
  for (const item of h.api.buildActivityDisplayItems(records).filter(item => item.kind === 'prospect')) assertNotFollower(item);
  assertProjectionOnly(h, records, before);
});

test('enlace de raíz inválido y actor normal sin nombre no abren lecturas exteriores', async () => {
  const h = harness();
  const records = prepare(h, [prospect('invalid', { seguimiento_de: 'gestor_photos/private' }), row('nameless', { nombre_usuario: '' })]);
  const before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assert.equal(h.reads.length, 0);
  assertProjectionOnly(h, records, before);
});

test('comprobación→recepción→promesa por enlaces explícitos: autor promesa, nunca autor de recepción/comprobación', async () => {
  const promiseId = 'promise-synthetic', receiptId = 'receipt-synthetic';
  const h = harness({ store: { gestor_activities: {
    [promiseId]: payment(promiseId, 'Promesa de pago', { uid: 'promise-author-synthetic', user_uid: 'promise-author-synthetic', nombre_usuario: 'Autora promesa sintética', created_at: BASE - 86400000 }),
    [receiptId]: payment(receiptId, 'Recepción de pago', { promesa_pago_id: promiseId, uid: 'receipt-author-synthetic', nombre_usuario: 'Actor recepción sintético' }),
  } } });
  const records = prepare(h, [payment('check-synthetic', 'Comprobación de pago', { recepcion_pago_id: receiptId, origen_pago_id: receiptId, origen_pago_tipo: 'RECEPCION' })]);
  const before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  const item = itemOf(h, records);
  assert.equal(item.owner.uid, 'promise-author-synthetic');
  assert.equal(item.owner.name, 'Autora promesa sintética');
  assert.equal(item.root_id, promiseId);
  assert.equal(item.root_path, `gestor_activities/${promiseId}`);
  assert.equal(item.record.id, 'check-synthetic');
  assert.equal(item.record.uid, 'follower-synthetic');
  assert.equal(item.relatedRecords.length, 1);
  assert.ok(h.reads.some(route => route === `gestor_activities/${receiptId}/promesa_pago_id`));
  assert.ok(h.reads.some(route => route === `gestor_activities/${promiseId}/nombre_usuario`));
  assert.ok(h.reads.every(route => /^gestor_activities\/(?:receipt-synthetic|promise-synthetic)\/[^/]+$/.test(route)));
  assertProjectionOnly(h, records, before);
});

test('cadena de pago rota no certifica al autor de recepción como dueño de promesa inexistente', async () => {
  const h = harness({ store: { gestor_activities: {
    'receipt-synthetic': payment('receipt-synthetic', 'Recepción de pago', { promesa_pago_id: 'missing-promise', uid: 'receipt-author-synthetic', nombre_usuario: 'Actor recepción sintético' }),
  } } });
  const records = prepare(h, [payment('check-synthetic', 'Comprobación de pago', { recepcion_pago_id: 'receipt-synthetic' })]);
  await h.api.activityResolveDirectDisplayAuthors(records);
  const item = itemOf(h, records);
  assertNotFollower(item);
  assert.notEqual(item.owner.uid, 'receipt-author-synthetic');
  assert.equal(item.relatedRecords.length, 1);
  h.safe();
});

test('ciclo de prospectos enlazados no atribuye autor intermedio ni repite hojas indefinidamente', async () => {
  const h = harness({ store: { gestor_activities: {
    [ROOT_ID]: liliana({ expediente_prospeccion_id: 'cycle-synthetic' }),
    'cycle-synthetic': prospect('cycle-synthetic', { seguimiento_de: ROOT_ID, uid: 'cycle-author-synthetic', nombre_usuario: 'Autora ciclo sintética' }),
  } } });
  const records = prepare(h, [child()]), before = immutableSnapshot(h, records);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertNotFollower(itemOf(h, records));
  assert.equal(new Set(h.reads).size, h.reads.length);
  assert.ok(h.reads.length <= 22, 'Dos nodos: máximo 11 hojas por nodo');
  assertProjectionOnly(h, records, before);
});

test('caché contextual+TTL: reutiliza hasta cinco minutos, renueva al vencer y tras invalidación', async () => {
  const store = { gestor_activities: { [ROOT_ID]: liliana() } };
  const h = harness({ store });
  const run = async () => {
    const records = prepare(h, [child()]);
    await h.api.activityResolveDirectDisplayAuthors(records);
    return itemOf(h, records);
  };
  assertLiliana(await run());
  const reads = h.reads.length;
  assert.ok(reads > 0);
  assertLiliana(await run());
  assert.equal(h.reads.length, reads);
  h.advance(h.api.ttl - 1);
  assertLiliana(await run());
  assert.equal(h.reads.length, reads);
  store.gestor_activities[ROOT_ID].nombre_usuario = 'Liliana actualizada sintética';
  h.advance(1);
  assert.equal((await run()).owner.name, 'Liliana actualizada sintética');
  assert.equal(h.reads.length, reads * 2);
  h.api.invalidateActivityQueryCache(false);
  await run();
  assert.equal(h.reads.length, reads * 3);
  h.auth.currentUser = { uid: 'new-operator-synthetic', email: 'new@example.test' };
  await run();
  assert.equal(h.reads.length, reads * 4, 'Otra sesión no comparte identidad cacheada');
  const context = h.api.activityQueryContextKey();
  assert.ok([...h.api.metadataCache.keys()].every(key => key.startsWith(context)));
  h.safe();
});

for (const change of ['uid', 'email', 'rol', 'plaza', 'invalidación']) test(`cambio de ${change} durante lectura impide escribir el resultado viejo en metadatos`, async () => {
  const started = deferred(), release = deferred();
  let held = false;
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: liliana() } }, beforeRead: async route => {
    if (!held && route.endsWith('/nombre_usuario')) {
      held = true; started.resolve(); await release.promise;
    }
  } });
  const records = prepare(h, [child()]), before = immutableSnapshot(h, records);
  const owner = records[0]._display_owner, identity = records[0]._display_root_identity;
  // Adjuntar catch inmediatamente: una cancelación real puede rechazar antes de soltar el mock.
  const pending = h.api.activityResolveDirectDisplayAuthors(records).then(value => ({ value }), error => ({ error }));
  try {
    await started.promise;
    if (change === 'uid') h.auth.currentUser.uid = 'other-operator-synthetic';
    else if (change === 'email') h.auth.currentUser.email = 'changed@example.test';
    else if (change === 'rol') h.profile.rol = 'GERENTE';
    else if (change === 'plaza') h.profile.plaza = 'SALTILLO';
    else h.api.invalidateActivityQueryCache(false);
  } finally { release.resolve(); }
  await pending;
  assert.equal(records[0]._display_owner, owner, 'No escribir dueño de una respuesta vieja');
  assert.equal(records[0]._display_root_identity, identity, 'No escribir identidad de una respuesta vieja');
  assertNotFollower(itemOf(h, records));
  // La invalidación real puede vaciar _activitiesData/sesión; sólo se verifica proyección local.
  assert.equal(JSON.stringify(records), before.json);
  h.safe();
});

test('ensureActive de sesión/filtro cancelado se propaga y nunca escribe identidad posterior', async () => {
  const started = deferred(), release = deferred();
  let held = false, current = true;
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: liliana() } }, beforeRead: async route => {
    if (!held && route.endsWith('/nombre_usuario')) { held = true; started.resolve(); await release.promise; }
  } });
  const records = prepare(h, [child()]), owner = records[0]._display_owner;
  const ensureActive = () => { if (!current) throw new Error('Sesión/filtro de tabla cancelado sintéticamente'); };
  h.api.setSession({ ensureActive, directEntry: { context: h.api.activityQueryContextKey() } });
  const pending = h.api.activityResolveDirectDisplayAuthors(records, ensureActive).then(value => ({ value }), error => ({ error }));
  try { await started.promise; current = false; }
  finally { release.resolve(); }
  const result = await pending;
  assert.ok(result.error, 'ensureActive cancelado debe abortar la resolución');
  assert.match(result.error.message, /cancelado|sesión|consulta/i);
  assert.equal(records[0]._display_owner, owner);
  assertNotFollower(itemOf(h, records));
  h.safe();
});

for (const mode of ['prospect', 'payment']) test(`reader modo ${mode}: únicamente hojas permitidas, plaza primero y sin payloads privados`, async () => {
  const root = mode === 'prospect' ? liliana() : payment(ROOT_ID, 'Promesa de pago', { uid: 'liliana-synthetic', nombre_usuario: 'Liliana' });
  Object.assign(root, { historial_expediente: { secret: PRIVATE_MARKER }, gps: PRIVATE_MARKER, latitud: PRIVATE_MARKER, longitud: PRIVATE_MARKER, foto_base64: PRIVATE_MARKER });
  const h = harness({ store: { gestor_activities: { [ROOT_ID]: root } } });
  const identity = await h.api.activityReadDisplayRootIdentity(ROOT_PATH, () => {}, mode);
  assert.equal(identity.id, ROOT_ID);
  assert.equal(identity.nombre_usuario, 'Liliana');
  assert.equal(h.reads[0], `${ROOT_PATH}/plaza`);
  const permitted = new Set([...IDENTITY_FIELDS, 'tipo', ...(mode === 'prospect' ? PROSPECT_FIELDS : PAYMENT_FIELDS)]);
  assert.ok(h.reads.every(route => permitted.has(route.split('/').pop())), `Modo ${mode} no descarga hojas de otro flujo ni evidencia`);
  assert.doesNotMatch(JSON.stringify(identity), FORBIDDEN);
  assert.doesNotMatch(JSON.stringify(identity), new RegExp(PRIVATE_MARKER));
  h.safe();
});

test('reader separa modos en caché: prospect no oculta enlaces de pago necesarios para resolver promesa', async () => {
  const h = harness({ store: { gestor_activities: {
    [ROOT_ID]: payment(ROOT_ID, 'Recepción de pago', { promesa_pago_id: 'promise-synthetic' }),
  } } });
  await h.api.activityReadDisplayRootIdentity(ROOT_PATH, () => {}, 'prospect');
  const identity = await h.api.activityReadDisplayRootIdentity(ROOT_PATH, () => {}, 'payment');
  assert.equal(identity.promesa_pago_id, 'promise-synthetic');
  assert.equal(identity.gestion_realizada, 'Recepción de pago');
  const count = h.reads.length;
  await h.api.activityReadDisplayRootIdentity(ROOT_PATH, () => {}, 'payment');
  assert.equal(h.reads.length, count);
  h.safe();
});

for (const wrongRoot of [
  row('wrong-root', { uid: 'wrong-author', nombre_usuario: 'Persona de otra actividad' }),
  payment('wrong-root', 'Aviso en puerta', { uid: 'wrong-author', nombre_usuario: 'Persona de otra actividad' }),
]) test(`enlace de pago a ${wrongRoot.tipo}/${wrongRoot.gestion_realizada} no certifica un creador`, async () => {
  const h = harness({ store: { gestor_activities: { 'wrong-root': wrongRoot } } });
  const records = prepare(h, [payment('check-synthetic', 'Comprobación de pago', { recepcion_pago_id: 'wrong-root' })]);
  await h.api.activityResolveDirectDisplayAuthors(records);
  assertNotFollower(itemOf(h, records));
  assert.notEqual(itemOf(h, records).owner.uid, 'wrong-author');
  h.safe();
});
