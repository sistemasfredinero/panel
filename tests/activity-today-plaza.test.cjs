'use strict';

// Ejecuta la función real del panel. Datos, reloj, DOM y RTDB son sintéticos;
// cualquier lectura fuera de las cuatro proyecciones de la plaza falla.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const html = readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const extract = (kind, name) => {
  const expression = kind === 'action'
    ? `^  window\\.${name} = (?:async )?function\\([^\\n]*\\) \\{[\\s\\S]*?^  \\};`
    : `^  (?:async )?function ${name}\\([^\\n]*\\) \\{(?:[^\\n]*\\}$|\\n[\\s\\S]*?^  \\})`;
  const match = html.match(new RegExp(expression, 'm'));
  assert.ok(match, `Código real: ${name}`);
  return match[0];
};
const plain = value => JSON.parse(JSON.stringify(value));
const fixedNow = new Date(2026, 11, 2, 10, 0).getTime();
const day = new Date(2026, 11, 2).getTime();
const hour = 60 * 60 * 1000;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [fixedNow])); }
  static now() { return fixedNow; }
}
function snap(value, key = '') {
  return { key, exists: () => value !== null && value !== undefined, val: () => value == null ? null : plain(value),
    forEach: callback => { for (const [id, row] of Object.entries(value || {})) { if (callback(snap(row, id)) === true) break; } } };
}
function harness({ role = 'GESTOR', plaza = 'TAMPICO', email = 'gestor@example.test', uid = 'session-synthetic', store = {}, deferred = false, rejectSource = '' } = {}) {
  const reads = [], usage = [], forbidden = [], waiting = [];
  const nodes = { activityTodayAppointments: { innerHTML: '', style: {} }, activityPlaza: { value: 'MADERO' }, prospectCalendarPlaza: { value: 'MADERO' } };
  const allowedPlaza = String(plaza).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const allowed = [
    `activity_summaries/calendar/by_plaza/${allowedPlaza}/2026-12/citas`,
    `activity_summaries/calendar/by_plaza/${allowedPlaza}/2026-12/promesas`,
    `activity_summaries/open_payment_followups/plazas/${allowedPlaza}`,
    `activity_summaries/prospect_pages/by_plaza/${allowedPlaza}/PENDIENTES`,
  ];
  const deny = label => () => { forbidden.push(label); throw new Error(`Operación prohibida ${label}`); };
  const context = vm.createContext({
    window: {}, database: {}, Date: Clock, console,
    auth: { currentUser: uid ? { uid, email } : null },
    document: { getElementById: id => nodes[id] || null },
    ref: (_, route) => { assert.ok(allowed.includes(route), `Ruta prohibida: ${route}`); return { route, constraints: [] }; },
    query: (reference, ...constraints) => ({ route: reference.route, constraints }),
    orderByKey: () => ({ kind: 'key' }), endAt: value => ({ kind: 'end', value }), limitToLast: value => ({ kind: 'last', value }),
    get: request => {
      assert.ok(allowed.includes(request.route));
      reads.push(plain(request));
      const resolve = () => {
        if (rejectSource && request.route.endsWith(rejectSource)) throw new Error('Fallo sintético de permisos');
        let value = store[request.route];
        if (request.constraints.length) {
          assert.deepEqual(request.constraints.map(c => c.kind), request.constraints.length === 3 ? ['key', 'end', 'last'] : ['key', 'last']);
          const end = request.constraints.find(c => c.kind === 'end')?.value;
          const count = request.constraints.find(c => c.kind === 'last').value;
          assert.equal(count, end === undefined ? 11 : 12, 'Lecturas acotadas: 10 + lookahead + cursor');
          const rows = Object.entries(value || {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).filter(([id]) => end === undefined || id <= end).slice(-count);
          value = value == null ? value : Object.fromEntries(rows);
        }
        return snap(value);
      };
      if (deferred) return new Promise((resolvePromise, rejectPromise) => waiting.push(() => { try { resolvePromise(resolve()); } catch (error) { rejectPromise(error); } }));
      return Promise.resolve().then(resolve);
    },
    recordPanelDataUsage: (name, data) => usage.push({ name, data: plain(data) }),
    activityDateInput: timestamp => new Date(timestamp).toISOString().slice(0, 10),
    set: deny('set'), update: deny('update'), remove: deny('remove'), push: deny('push'), onValue: deny('onValue'),
    fetch: deny('fetch'), loadFullActivityRecord: deny('full canonical'), setInterval: deny('setInterval'), setTimeout: deny('setTimeout'),
  });
  vm.runInContext([
    `let _activityProfile = ${JSON.stringify({ rol: role, plaza })};`,
    html.match(/^  const PANEL_PLAZAS = [^\n]+;/m)[0],
    ...['normaliseActivityText', 'activityText', 'activityCanManageAll', 'activityIsManagerScope', 'activityIsAdministrative', 'prospectSectionPlazas'].map(name => extract('fn', name)),
    extract('action', 'loadTodayProspectAppointments'),
    `globalThis.api = { profile: value => { _activityProfile = value; }, user: value => { auth.currentUser = value; }, mutateUser: value => Object.assign(auth.currentUser, value) };`,
  ].join('\n\n'), context);
  return { context, api: context.api, window: context.window, reads, usage, forbidden, nodes, allowed,
    markup: () => nodes.activityTodayAppointments.innerHTML,
    release: () => { while (waiting.length) waiting.shift()(); },
    state: () => nodes.activityTodayAppointments._todayAgenda,
  };
}
const item = (name, extra = {}) => ({ plaza: 'TAMPICO', nombre_usuario: 'Responsable sintético', created_at: day - 48 * hour, nombre_prospecto: name, nombre_contacto: name, ...extra });
const cita = (name, extra = {}) => item(name, { tipo: 'PROSPECCION', se_agenda_cita: true, cita_timestamp: day + 9 * hour, estado_expediente: 'CITA_PROGRAMADA', ...extra });
const promesa = (name, extra = {}) => item(name, { tipo: 'COBRANZA', gestion_realizada: 'Promesa de pago', promesa_timestamp: day + 11 * hour, ...extra });
const recepcion = (name, extra = {}) => item(name, { tipo: 'COBRANZA', gestion_realizada: 'Recepción de pago', ...extra });
const pendiente = (name, extra = {}) => item(name, { tipo: 'PROSPECCION', estado_expediente: 'PENDIENTE_VERIFICACION', ...extra });
function storeFor(plaza = 'TAMPICO') {
  const base = `activity_summaries/calendar/by_plaza/${plaza}/2026-12`;
  return { [base + '/citas']: {}, [base + '/promesas']: {}, [`activity_summaries/open_payment_followups/plazas/${plaza}`]: {}, [`activity_summaries/prospect_pages/by_plaza/${plaza}/PENDIENTES`]: {} };
}
const flush = () => Promise.resolve().then(() => Promise.resolve());

test('agenda permanece manual: definirla no lee ni instala listeners/timers', () => {
  const h = harness(); assert.equal(h.reads.length, 0); assert.deepEqual(h.forbidden, []);
  assert.doesNotMatch(extract('action', 'loadTodayProspectAppointments'), /orderByChild\(|ref\(database,\s*['"]gestor_activities|loadFullActivityRecord\(/);
});

for (const role of ['GERENTE', 'GESTOR', 'GESTOR DE COBRANZA', 'LIDER A', 'LIDER B', 'LIDER C', 'CANJES', 'ADMINISTRATIVO', 'CREDITO Y RIESGO']) {
  test(`${role} fuera de ADMIN usa sólo perfil propio, no filtros/coberturas/excepción Tampico–Madero`, async () => {
    const h = harness({ role, plaza: ' támpico ', email: 'gerente.tampico@fredinero.com', store: storeFor() });
    await h.window.loadTodayProspectAppointments();
    assert.equal(h.reads.length, 4); assert.deepEqual(h.reads.map(r => r.route).sort(), h.allowed.slice().sort());
    assert.doesNotMatch(h.markup(), /Abrir calendario|openProspectAppointmentsCalendar|selectProspect|viewActivityDetail|MADERO/);
    assert.match(h.markup(), /Agenda de hoy · TAMPICO/); assert.deepEqual(h.forbidden, []);
  });
}

test('correo de soporte fuera de plaza ADMIN también queda restringido', async () => {
  const h = harness({ role: 'GERENTE', email: 'soporte@fredinero.com' }); await h.window.loadTodayProspectAppointments();
  assert.equal(h.reads.length, 4); assert.doesNotMatch(h.markup(), /Abrir calendario/);
});

for (const options of [{ role: '', plaza: 'TAMPICO' }, { plaza: '' }, { plaza: 'DESCONOCIDA' }, { plaza: '../MADERO' }, { plaza: 'TAMPICO/MADERO' }, { uid: '' }, { role: 'GESTOR', plaza: 'ADMINISTRATIVO' }]) {
  test(`sesión incompleta/no autorizada no lee: ${JSON.stringify(options)}`, async () => {
    const h = harness(options); await h.window.loadTodayProspectAppointments();
    assert.equal(h.reads.length, 0); assert.match(h.markup(), /No se pudo validar/);
  });
}

for (const options of [{ role: 'ADMINISTRATIVO', plaza: 'ADMINISTRATIVO' }, { role: 'SOPORTE', plaza: 'ADMINISTRATIVO', email: 'soporte@fredinero.com' }]) {
  test(`administración autorizada mantiene acceso manual a calendario sin descargar: ${JSON.stringify(options)}`, async () => {
    const h = harness(options); await h.window.loadTodayProspectAppointments();
    assert.equal(h.reads.length, 0); assert.match(h.markup(), /openProspectAppointmentsCalendar/);
  });
}

test('cuatro bloques filtran fecha/plaza/estado y muestran TODAS las filas, no sólo dos', async () => {
  const store = storeFor(); const [citas, promesas, recepciones, pendientes] = Object.keys(store);
  store[citas] = { a: cita('Cita primera', { cita_timestamp: day }), b: cita('Cita segunda'), c: cita('Cita tercera', { cita_timestamp: day + 24 * hour - 1 }),
    other: cita('NO otra plaza', { plaza: 'MADERO' }), yesterday: cita('NO ayer', { cita_timestamp: day - 1 }), tomorrow: cita('NO mañana', { cita_timestamp: day + 24 * hour }), cancelled: cita('NO cancelada', { estado_cita: 'CANCELADA' }) };
  store[promesas] = { a: promesa('Promesa primera', { monto: 150 }), b: promesa('Promesa segunda'), c: promesa('Promesa tercera'),
    closed: promesa('NO comprobada', { estado_seguimiento_pago: 'COMPROBADO' }), receipt: promesa('NO recibida', { recepcion_pago_id: 'recibo' }),
    digital: promesa('NO digital', { comprobacion_digital_id: 'digital' }), refusal: promesa('NO renuencia', { renuencia_pago_id: 'refusal' }), other: promesa('NO otra promesa', { plaza: 'MADERO' }),
    tomorrow: promesa('NO promesa mañana', { promesa_timestamp: day + 24 * hour }) };
  store[recepciones] = { a: recepcion('Recepción anterior pendiente'), b: recepcion('Recepción hoy pendiente', { created_at: day + hour }),
    close: recepcion('NO recibo comprobado', { comprobacion_id: 'proof' }), digital: recepcion('NO recibo digital', { comprobacion_digital_id: 'proof' }),
    state: recepcion('NO estado comprobado', { estado_seguimiento_pago: 'COMPROBADO' }), promise: promesa('NO promesa en recibos'), other: recepcion('NO recibo ajeno', { plaza: 'MADERO' }), tomorrow: recepcion('NO recibo futuro', { created_at: day + 24 * hour }) };
  store[pendientes] = { a: pendiente('Prospección anterior pendiente'), b: pendiente('Prospección hoy pendiente', { created_at: day + hour }),
    alta: pendiente('NO alta', { estado_expediente: 'ALTA' }), cancel: pendiente('NO prospecto cancelado', { estado_expediente: 'CANCELADA' }),
    rejected: pendiente('NO rechazo', { estado_expediente: 'RECHAZADA_CREDITO_RIESGO' }), follow: pendiente('NO seguimiento', { es_expediente_prospeccion: false }), other: pendiente('NO prospecto ajeno', { plaza: 'MADERO' }), future: pendiente('NO prospecto futuro', { timestamp: day + 24 * hour, created_at: null }) };
  const h = harness({ store }); await h.window.loadTodayProspectAppointments();
  for (const label of ['Cita primera', 'Cita segunda', 'Cita tercera', 'Promesa primera', 'Promesa segunda', 'Promesa tercera', 'Recepción anterior pendiente', 'Recepción hoy pendiente', 'Prospección anterior pendiente', 'Prospección hoy pendiente']) assert.match(h.markup(), new RegExp(label));
  assert.doesNotMatch(h.markup(), /NO /);
  assert.deepEqual(['citas', 'promesas', 'recepciones', 'prospecciones'].map(name => h.state()[name].records.length), [3, 3, 2, 2]);
  assert.equal(h.usage.length, 4); assert.ok(h.usage.every(u => u.name === 'PANEL_TODAY_ACTIVITY_CALENDAR'));
});

for (const source of ['recepciones', 'prospecciones']) {
  test(`${source}: páginas manuales completas 10+1 sin perder lookahead, con dedupe y aviso parcial`, async () => {
    const store = storeFor(); const route = source === 'recepciones' ? Object.keys(store)[2] : Object.keys(store)[3];
    const build = source === 'recepciones' ? recepcion : pendiente;
    store[route] = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`row-${String(i).padStart(3, '0')}`, build(`Fila ${i}`)]));
    const h = harness({ store }); await h.window.loadTodayProspectAppointments();
    assert.equal(h.state()[source].records.length, 10); assert.equal(h.state()[source].hasMore, true); assert.match(h.markup(), /Lista parcial/);
    await h.window.loadTodayProspectAppointments(source); assert.equal(h.state()[source].records.length, 20);
    await h.window.loadTodayProspectAppointments(source); assert.equal(h.state()[source].records.length, 23); assert.equal(h.state()[source].hasMore, false);
    assert.equal(new Set(h.state()[source].records.map(r => r.id)).size, 23);
    const before = h.reads.length; await h.window.loadTodayProspectAppointments(source); assert.equal(h.reads.length, before);
    assert.equal(h.reads.filter(r => r.route === route).length, 3);
  });
}

test('página de pendientes mixta/viciada avanza por claves leídas, no pierde fichas válidas ni finge un total completo', async () => {
  const store = storeFor(); const route = Object.keys(store)[2];
  store[route] = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`row-${String(i).padStart(3, '0')}`, i < 5 ? recepcion(`Recibo ${i}`) : promesa(`Otra gestión ${i}`)]));
  const h = harness({ store }); await h.window.loadTodayProspectAppointments();
  assert.equal(h.state().recepciones.records.length, 0); assert.equal(h.state().recepciones.hasMore, true); assert.match(h.markup(), /no es un total completo/);
  await h.window.loadTodayProspectAppointments('recepciones'); await h.window.loadTodayProspectAppointments('recepciones');
  assert.equal(h.state().recepciones.records.length, 5); assert.equal(h.state().recepciones.hasMore, false);
  assert.equal(h.reads.filter(r => r.route === route).length, 3);
});

test('deduplica consultas en curso y TTL; actualizar manual fuerza sólo las cuatro fuentes', async () => {
  const h = harness({ store: storeFor(), deferred: true });
  const first = h.window.loadTodayProspectAppointments(); const second = h.window.loadTodayProspectAppointments();
  await flush(); assert.equal(h.reads.length, 4); h.release(); await Promise.all([first, second]);
  await h.window.loadTodayProspectAppointments(); assert.equal(h.reads.length, 4);
  const refresh = h.window.loadTodayProspectAppointments('', true); await flush(); assert.equal(h.reads.length, 8); h.release(); await refresh;
});

for (const change of ['logout', 'uid', 'email', 'role', 'plaza']) {
  test(`descarta respuesta y telemetría al cambiar ${change} durante await`, async () => {
    const store = storeFor(); store[Object.keys(store)[0]] = { a: cita('NO MOSTRAR RESPUESTA OBSOLETA') };
    const h = harness({ store, deferred: true }); const pending = h.window.loadTodayProspectAppointments(); await flush();
    if (change === 'logout') h.api.user(null);
    if (change === 'uid') h.api.mutateUser({ uid: 'other-user' });
    if (change === 'email') h.api.mutateUser({ email: 'other@example.test' });
    if (change === 'role') h.api.profile({ rol: 'CANJES', plaza: 'TAMPICO' });
    if (change === 'plaza') h.api.profile({ rol: 'GESTOR', plaza: 'MADERO' });
    const before = h.markup(); h.release(); await pending;
    assert.equal(h.markup(), before); assert.doesNotMatch(h.markup(), /NO MOSTRAR/); assert.equal(h.usage.length, 0);
  });
}

test('errores no convierten falta de permisos en cero; fuentes independientes conservan sus datos', async () => {
  const store = storeFor(); store[Object.keys(store)[0]] = { a: cita('Cita válida') };
  const h = harness({ store, rejectSource: '/PENDIENTES' }); await h.window.loadTodayProspectAppointments();
  assert.match(h.markup(), /Cita válida/); assert.match(h.markup(), /No se pudo completar esta consulta/);
  assert.equal(h.state().prospecciones.loaded, false); assert.equal(h.state().prospecciones.error, true);
  assert.equal(h.state().at, 0); assert.equal(h.reads.length, 4);
});

test('escapa texto de las fichas y no genera acciones a detalle, exportación, selectores o calendario', async () => {
  const store = storeFor(); store[Object.keys(store)[0]] = { bad: cita('<img src=x onerror=alert(1)>', { nombre_usuario: '<script>evil()</script>' }) };
  const h = harness({ store }); await h.window.loadTodayProspectAppointments();
  assert.doesNotMatch(h.markup(), /<img|<script|viewActivityDetail|openPendingProspectsModal|openProspectAppointmentsCalendar|exportActivities|selectProspect/);
  assert.match(h.markup(), /&lt;img/); assert.deepEqual(h.forbidden, []);
});

test('multisección en vuelo deduplica lecturas; cada página adicional requiere otra acción manual', async () => {
  const store = storeFor();
  store[Object.keys(store)[2]] = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`r-${String(i).padStart(3, '0')}`, recepcion(`Recibo ${i}`)]));
  store[Object.keys(store)[3]] = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`p-${String(i).padStart(3, '0')}`, pendiente(`Prospecto ${i}`)]));
  const h = harness({ store, deferred: true });
  const initial = h.window.loadTodayProspectAppointments(); await flush(); h.release(); await initial;
  const receiptPage = h.window.loadTodayProspectAppointments('recepciones'); await flush();
  const duplicate = h.window.loadTodayProspectAppointments('recepciones');
  const concurrentOther = h.window.loadTodayProspectAppointments('prospecciones');
  await flush(); assert.equal(h.reads.length, 5, 'No dispara otra página por doble clic ni por solicitud solapada');
  h.release(); await Promise.all([receiptPage, duplicate, concurrentOther]);
  assert.equal(h.state().recepciones.records.length, 15); assert.equal(h.state().prospecciones.records.length, 10);
  const prospectPage = h.window.loadTodayProspectAppointments('prospecciones'); await flush(); h.release(); await prospectPage;
  assert.equal(h.state().prospecciones.records.length, 15); assert.equal(h.reads.length, 6);
});

test('proyecciones ausentes avisan cobertura histórica no confirmada sin fallback global/canónico', async () => {
  const h = harness({ store: {} }); await h.window.loadTodayProspectAppointments();
  assert.equal(h.reads.length, 4); assert.match(h.markup(), /proyección está vacía o no está disponible/);
  assert.match(h.markup(), /No se puede confirmar que incluya todos los registros históricos/);
  assert.match(h.markup(), /registros históricos sin ficha o con ficha desactualizada podrían faltar/);
  assert.doesNotMatch(h.markup(), /No hay citas ni promesas|No hay pendientes/); assert.deepEqual(h.forbidden, []);
});
