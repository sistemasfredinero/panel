'use strict';

// Ejecutar: node --test tests/activity-collaborator-export.test.cjs
// Sólo este archivo de prueba. Ejecuta funciones REALES extraídas de index.html,
// sin importar la página completa, SDK Firebase, app, red ni datos productivos.
// SheetJS real es opcional y sólo se lee del archivo local preparado por el padre.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Blob } = require('node:buffer');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const XLSX_LOCAL = '/home/ubuntu/panel-colaboradores-20261128/xlsx.full.min.js';
const START = '2026-11-01', END = '2026-11-28';
const HEADERS = ['Plaza', 'Nombre', 'Rol', 'General', 'Cobranza', 'Prospección', 'Total'];
const plain = value => JSON.parse(JSON.stringify(value));
const stateJSON = value => JSON.stringify(value, (_key, item) =>
  Object.prototype.toString.call(item) === '[object Set]' ? { set: Array.from(item) } : item);

// Mismo mecanismo de extracción que activity-annual-minimal.test.cjs:
// los regex localizan fuente, no reemplazan algoritmos de la aplicación.
function source(name, kind = 'function') {
  const pattern = kind === 'action' ? `^  window\\.${name} = (?:async )?function\\(`
    : kind === 'declaration' ? `^  (?:const|let) ${name} = ` : `^  (?:async )?function ${name}\\(`;
  const match = new RegExp(pattern, 'm').exec(html);
  assert.ok(match, `La implementación actual debe declarar ${name}`);
  const tail = html.slice(match.index), first = tail.slice(0, tail.indexOf('\n'));
  if (kind === 'declaration' ? first.endsWith(';') : /\};?$/.test(first)) return first;
  const end = (kind === 'declaration' ? /^  [\]}];$/m : /^  \};?$/m).exec(tail);
  assert.ok(end, `Fin de la función real ${name}`);
  return tail.slice(0, end.index + end[0].length);
}
function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze);
  return Object.freeze(value);
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function attributes(markup) {
  return Object.fromEntries([...markup.matchAll(/([\w-]+)\s*=\s*(["'])(.*?)\2/g)].map(m => [m[1], m[3]]));
}
function cellName(row, column) { return `${String.fromCharCode(65 + column)}${row + 1}`; }
function mockXLSX() {
  return { utils: {
    aoa_to_sheet(rows) {
      const sheet = { rows: plain(rows) };
      rows.forEach((row, r) => row.forEach((value, c) => {
        if (value !== null && value !== undefined) sheet[cellName(r, c)] = { v: value, t: typeof value === 'number' ? 'n' : 's' };
      }));
      sheet['!ref'] = `A1:G${rows.length}`;
      return sheet;
    },
    book_new: () => ({ sheets: [] }),
    book_append_sheet: (book, sheet, name) => { book.sheets.push({ sheet, name }); },
  }, write: () => Uint8Array.of(80, 75, 3, 4) };
}

function harness({ library = mockXLSX(), rangeLoader, searchLoader, profileLoader } = {}) {
  const elements = new Map(), alerts = [], io = [], downloads = [], writes = [], urls = new Map(), revoked = [];
  let context;
  const denied = name => (..._arguments) => { io.push(name); throw new Error(`I/O prohibido en test offline: ${name}`); };
  const dom = id => {
    if (elements.has(id)) return elements.get(id);
    const node = { id, innerHTML: '', textContent: '', value: '', style: {}, open: false, disabled: false,
      options: [], multiple: false, classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {}, getAttribute() { return null; }, querySelectorAll: () => [], querySelector: () => null };
    elements.set(id, node); return node;
  };
  dom('activityStartDate').value = START; dom('activityEndDate').value = END;
  const createAnchor = () => ({ style: {}, attached: false, removed: false,
    click() {
      assert.equal(this.attached, true, 'El helper real añade el link al DOM antes del clic');
      assert.ok(urls.get(this.href) instanceof Blob, 'La descarga utiliza un Blob real');
      downloads.push({ fileName: this.download, blob: urls.get(this.href), anchor: this });
    }, remove() { this.removed = true; },
  });
  const xlsx = library && { ...library, utils: library.utils, write(book, options) {
    assert.deepEqual(plain(options), { bookType: 'xlsx', type: 'array', compression: true });
    const bytes = library.write(book, options);
    writes.push({ book, options: plain(options), bytes });
    return bytes;
  } };
  const sandbox = {
    console: { ...console, error() {} }, Blob, Uint8Array, Date,
    document: { getElementById: dom, createElement: createAnchor, body: { appendChild: node => { node.attached = true; } } },
    window: { XLSX: xlsx, setTimeout: callback => { callback(); }, showPanelHome() {}, tidyActivityDataReading() {} },
    XLSX: xlsx, alert: message => alerts.push(message),
    URL: { createObjectURL(blob) { const id = `blob:offline-${urls.size}`; urls.set(id, blob); return id; }, revokeObjectURL: id => revoked.push(id) },
    auth: { currentUser: { uid: 'test-offline', email: 'test@example.invalid', getIdToken: denied('getIdToken') } }, database: {},
    cancelActivityDirectLoad() {}, cancelActivityRoutesLoad() {}, resetActivityDirectCache() {},
    resetActivityRoutesCache() {}, resetActivityLocationCache() {}, resetAnnualFeedbackState() {},
    setPanelHeader() {}, updateRoleMultiselectUI() {}, closeRoleFilterMenus() {},
    renderActivityActionFilterOptions() {}, updateActivityActionFilterLabel() {}, applyPanelRoleAccess() {},
    isInManagerActivityScope: () => true, activityCanExport: () => true, applyActivityPlazaAccess() {}, setActivityModalVisibility() {},
    activityCanManageAll: () => true, activityIsAdministrative: () => true, activityIsManagerScope: () => false,
    activityCanUseProspectCalendar: () => false, activityQueryContextKey: () => 'offline-context',
    activityEnsureQueryContext: () => 'offline-context',
    PANEL_HEADER_CONTENT: { activities: { copy: 'Offline' } },
    loadPanelSessionProfile: profileLoader || (() => Promise.resolve({ rol: 'ADMINISTRATIVO', plaza: 'TAMPICO' })),
    loadActivityRangeAnalysisData: rangeLoader || denied('loadActivityRangeAnalysisData'),
    activityGetDirectEntry: searchLoader || denied('activityGetDirectEntry'),
    renderActivityRoutesReport() {}, renderActivityBoard() {},
  };
  for (const name of ['get', 'ref', 'query', 'fetch', 'onValue', 'set', 'update', 'remove', 'getDatabase', 'getAuth',
    'loadActivityUserDirectory', 'loadAnnualFeedbackMembers', 'activityReadShallowKeys', 'activityBoundedRead',
    'loadFullActivityRecord', 'resolveActivitySearchSource', 'recordPanelDataUsage', 'loadActivityTextPage',
    'activityEnsureDirectRecords']) sandbox[name] = denied(name);
  context = vm.createContext(sandbox);
  const declarations = ['_activitiesData', '_activitiesFiltered', '_activitiesVisibleCount', 'ACTIVITY_RESULTS_PAGE_SIZE',
    '_activityDetailCache', '_activityPageSession', '_activityAnalysisData', '_activityAnalysisSignature',
    '_activityAnalysisLoading', '_activityResponseChartType', '_activityProfile', '_activityPerformanceCollaborators',
    '_activityPerformanceExport', '_selectedActivityActionFilters', 'FIREBASE_PUSH_ID_CHARS', '_activityQueryEntries',
    '_activityMetadataCache', '_activityQueryGeneration', '_activityQueryContext', '_activityUserDirectory', '_activitySearchRun', '_prospectSectionState', '_prospectCalendarAppointments', '_activityCalendarPromises'];
  const functions = ['activityText', 'normaliseActivityText', 'activityCategory', 'activityCategoryLabel',
    'activityDateInput', 'firebasePushIdTimestamp', 'firebasePushIdBoundary', 'activityCreatedTimestamp',
    'getSelectedRoleValues', 'currentActivityFilterCriteria', 'activityFilterSignature',
    'activityMatchesSelectedActions', 'activityFilterRecordAction', 'matchesSelectedRoles', 'matchesActivityUser',
    'activityMatchesCriteria', 'activityCollaboratorWorksheet', 'downloadAnnualFeedbackWorkbook', 'invalidateActivityQueryCache'];
  // Permite un helper de limpieza dedicado sin imponer su nombre al código final.
  for (const match of html.matchAll(/^  (?:async )?function (\w+)\(/gm)) {
    if (functions.includes(match[1])) continue;
    const body = source(match[1]);
    if (/_activityPerformanceExport\s*=\s*null/.test(body) && /(?:reset|invalidate|clear)/i.test(match[1])) functions.push(match[1]);
  }
  const actions = ['renderActivityPerformanceDashboard', 'downloadActivityCollaboratorsExcel', 'initializeActivityGraphics',
    'loadActivityGraphics', 'showActivities', 'closeActivities', 'searchActivities', 'renderActivities'];
  vm.runInContext([...declarations.map(name => source(name, 'declaration')), ...functions.map(name => source(name)),
    ...actions.map(name => source(name, 'action'))].join('\n'), context, { filename: 'index.html:collaborator-real-functions' });
  const evaluate = code => vm.runInContext(code, context);
  const assign = (name, value) => { context.__fixtureValue = value; evaluate(`${name} = __fixtureValue`); delete context.__fixtureValue; };
  const render = records => context.window.renderActivityPerformanceDashboard(records);
  return { context, dom, alerts, io, downloads, writes, revoked, assign, evaluate, render,
    snapshot: () => evaluate('_activityPerformanceExport'),
    collaborators: () => evaluate('_activityPerformanceCollaborators'),
    worksheet: () => context.activityCollaboratorWorksheet(),
    download: () => context.window.downloadActivityCollaboratorsExcel(),
  };
}

const NAMES = {
  maria: 'María Núñez', sameA: 'José Gómez', sameB: 'José Gómez',
  equal: '=HYPERLINK("https://example.invalid","X")', plus: '+SUM(1,1)', minus: '-1+2', at: '@SUM(1,1)',
  unicode: '李雷 · Ñandú <Equipo> & Ana',
};
const EXPECTED = [
  ['maria', 'TAMPICO', 'GESTOR', 2, 1, 1], ['sameA', 'VALLES', 'LIDER A', 0, 2, 1],
  ['sameB', 'MADERO', 'LIDER B', 1, 0, 0], ['equal', 'PAPANTLA', 'ADMINISTRATIVO', 0, 0, 2],
  ['plus', 'TAMPICO', 'LIDER B', 0, 1, 0], ['minus', 'VALLES', 'GESTOR', 1, 0, 0],
  ['at', 'MADERO', 'LIDER A', 0, 0, 1], ['unicode', 'XALAPA', 'ADMINISTRATIVO', 1, 0, 0],
].map(([uid, plaza, role, general, cobranza, prospeccion]) => ({ uid, plaza, name: NAMES[uid], role,
  general, cobranza, prospeccion, total: general + cobranza + prospeccion }));
function fixture() {
  const records = [];
  // Orden deliberadamente distinto del orden de volumen de la gráfica.
  for (const stat of [...EXPECTED].reverse()) {
    for (const [type, key] of [['GENERAL', 'general'], ['COBRANZA', 'cobranza'], ['PROSPECCION', 'prospeccion']]) {
      for (let i = 0; i < stat[key]; i++) records.push({ id: `offline-${records.length}`, uid: stat.uid,
        nombre_usuario: stat.name, tipo: type, rol: stat.role, plaza: stat.plaza,
        created_at: new Date('2026-11-15T12:00:00').getTime(), private_payload: { photos: 'NO_EXPORTAR' } });
    }
  }
  return records;
}
function row(stat) { return [stat.plaza, stat.name, stat.role, stat.general, stat.cobranza, stat.prospeccion, stat.total]; }
function expectedTotal(stats = EXPECTED) {
  return ['TOTAL', '', '', ...['general', 'cobranza', 'prospeccion', 'total'].map(key => stats.reduce((sum, stat) => sum + stat[key], 0))];
}
function assertNoIO(h) { assert.deepEqual(h.io, [], 'Exportar nunca consulta datos, identidades, rangos ni escribe Firebase'); }
function assertDenied(h) {
  assert.equal(h.worksheet(), null, 'No debe existir worksheet de un gráfico inexistente u obsoleto');
  assert.doesNotThrow(() => h.download());
  assert.equal(h.downloads.length, 0); assert.equal(h.writes.length, 0); assertNoIO(h);
}

test('snapshot real: sólo sourceRecords graficados, un stat por UID y mismo orden/conteos que las barras', () => {
  const h = harness(), records = freeze(fixture()), before = stateJSON(records);
  const sentinel = { uid: 'NO_GRAFICADO', nombre_usuario: 'SENTINEL_NO_EXPORTAR', tipo: 'GENERAL', plaza: 'FUERA' };
  h.assign('_activityAnalysisData', Array.from({ length: 80 }, () => ({ ...sentinel })));
  h.assign('_activitiesFiltered', [...records, sentinel]);
  h.render(records);
  assert.equal(stateJSON(records), before, 'Renderizar no muta los registros de entrada');
  const snapshot = h.snapshot(), chart = h.collaborators();
  assert.deepEqual(plain(snapshot.collaborators), plain(chart));
  assert.equal(snapshot.collaborators.length, EXPECTED.length);
  const expected = [...EXPECTED].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  assert.deepEqual(plain(chart).map(stat => ({ uid: stat.uid, plaza: stat.plaza, name: stat.name, role: stat.role, general: stat.general, cobranza: stat.cobranza,
    prospeccion: stat.prospeccion, total: stat.total })), expected);
  assert.equal(snapshot.collaborators.filter(stat => stat.name === NAMES.sameA).length, 2, 'Nombres iguales no se deduplican');
  assert.equal(stateJSON(snapshot).includes('SENTINEL'), false); assert.equal(stateJSON(snapshot).includes('NO_EXPORTAR'), false);
  assert.notEqual(snapshot.collaborators, chart, 'El snapshot posee su propio array');
  snapshot.collaborators.forEach((stat, index) => assert.notEqual(stat, chart[index], 'Cada stat se copia y no es el objeto de tooltip'));
  assert.equal(snapshot.criteria.startValue, START); assert.equal(snapshot.criteria.endValue, END);
  const report = h.worksheet();
  assert.deepEqual(report.worksheet.rows.slice(5, -1), plain(chart).map(row), 'Exportar conserva el mismo orden que la gráfica');
  assert.deepEqual(report.worksheet.rows.slice(5, -1), expected.map(row), 'Plaza y rol corresponden al UID, incluso con nombres repetidos');
  assert.deepEqual(report.worksheet.rows.at(-1), expectedTotal()); assertNoIO(h);
});

test('worksheet real: siete columnas exactas, cantidades enteras/ceros, TOTAL, merges y autofiltro excluyendo TOTAL', () => {
  const h = harness(); h.render(fixture());
  const report = h.worksheet(), sheet = report.worksheet;
  assert.equal(report.fileName, `Actividad_por_colaborador_${START}_${END}.xlsx`);
  assert.equal(sheet.rows[0][0], 'Actividad por colaborador');
  assert.match(String(sheet.rows[2][0]), new RegExp(`\\b${EXPECTED.length}\\b`));
  assert.match(String(sheet.rows[2][0]), /colaborador/i);
  assert.ok(sheet.rows[3].every(value => value === '' || value === null || value === undefined), 'Fila 4 vacía');
  assert.deepEqual(sheet.rows[4], HEADERS);
  assert.equal(sheet.rows.length, 6 + EXPECTED.length, 'Encabezados, una fila por UID y una fila TOTAL');
  for (const dataRow of sheet.rows.slice(5)) {
    assert.equal(dataRow.length, 7); assert.ok(dataRow.slice(0, 3).every(value => typeof value === 'string'));
    for (const count of dataRow.slice(3)) { assert.equal(typeof count, 'number'); assert.ok(Number.isInteger(count)); assert.ok(count >= 0); }
    assert.equal(dataRow[6], dataRow[3] + dataRow[4] + dataRow[5]);
  }
  assert.ok(sheet.rows.slice(5, -1).some(dataRow => dataRow.slice(3, 6).includes(0)), 'Categorías ausentes tienen 0 numérico');
  assert.deepEqual(sheet.rows.at(-1), expectedTotal());
  assert.deepEqual(plain(sheet['!autofilter']), { ref: `A5:G${5 + EXPECTED.length}` });
  assert.deepEqual(plain(sheet['!merges']).slice(0, 3), [0, 1, 2].map(r => ({ s: { r, c: 0 }, e: { r, c: 6 } })));
  assert.deepEqual(plain(sheet['!cols']).map(column => column.wch), [20, 48, 24, 16, 16, 16, 16]);
  for (const name of Object.values(NAMES)) {
    const cell = Object.values(sheet).find(value => value && value.v === name);
    assert.ok(cell, `Nombre preservado sin escapes HTML ni prefijos agregados: ${name}`);
    assert.equal(cell.t, 's'); assert.equal(Object.hasOwn(cell, 'f'), false, 'Nombre formula-like no es fórmula');
  }
  assertNoIO(h);
});

test('snapshot de filtros: subtítulo y filename no usan fechas recién tecleadas; exportar no muta registros ni snapshot', () => {
  const h = harness(), records = fixture(); h.render(records);
  const original = h.worksheet(), snapshot = freeze(h.snapshot()), recordsBefore = stateJSON(records), snapshotBefore = stateJSON(snapshot);
  h.dom('activityStartDate').value = '2031-02-03'; h.dom('activityEndDate').value = '2031-04-05';
  h.dom('activityUser').value = 'SENTINEL_NUEVO_FILTRO'; h.dom('activityPlaza').value = 'OTRA';
  const originalGet = h.context.document.getElementById;
  h.context.document.getElementById = () => { throw new Error('El worksheet no debe leer DOM vivo'); };
  const changed = h.worksheet(); h.context.document.getElementById = originalGet;
  assert.equal(changed.fileName, original.fileName);
  assert.equal(changed.worksheet.rows[1][0], original.worksheet.rows[1][0]);
  assert.match(String(original.worksheet.rows[1][0]), /2026/);
  assert.equal(stateJSON(changed).includes('2031'), false);
  for (let i = 0; i < 3; i++) assert.doesNotThrow(() => h.download());
  assert.equal(stateJSON(records), recordsBefore); assert.equal(stateJSON(h.snapshot()), snapshotBefore);
  assert.equal(h.downloads.length, 3); assertNoIO(h);
});

test('handler real: clic en título button nativo, hoja Por colaborador, helper compartido Blob/array comprimido y descargas idénticas sin I/O', async () => {
  const h = harness(); h.render(fixture());
  const markup = h.dom('activityPerformanceContainer').innerHTML;
  const title = /<button\b[^>]*\bid=["']activityCollaboratorExportButton["'][^>]*>([\s\S]*?)<\/button>/i.exec(markup);
  assert.ok(title, 'El título es un button nativo operable con teclado');
  const attrs = attributes(title[0]);
  assert.equal(attrs.type, 'button'); assert.match(attrs.onclick, /window\.downloadActivityCollaboratorsExcel\(\)/);
  assert.match(title[1], /Actividad por colaborador/); assert.match(title[1], /Excel|XLSX/i);
  assert.match(source('downloadActivityCollaboratorsExcel', 'action'), /downloadAnnualFeedbackWorkbook\s*\(/, 'Reutiliza el helper de descarga anual');
  for (let i = 0; i < 3; i++) await h.evaluate(attrs.onclick);
  assert.equal(h.writes.length, 3); assert.equal(h.downloads.length, 3); assert.equal(h.alerts.length, 0);
  const first = plain(h.writes[0].book);
  for (let i = 0; i < h.writes.length; i++) {
    assert.deepEqual(plain(h.writes[i].book), first);
    assert.equal(h.writes[i].book.sheets[0].name, 'Por colaborador');
    assert.equal(h.writes[i].book.sheets.length, 1);
    const download = h.downloads[i];
    assert.equal(download.fileName, `Actividad_por_colaborador_${START}_${END}.xlsx`);
    assert.equal(download.blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(download.anchor.removed, true);
    assert.deepEqual(Buffer.from(await download.blob.arrayBuffer()), Buffer.from(h.writes[i].bytes));
  }
  assert.equal(h.revoked.length, 3); assertNoIO(h);
});

test('sin datos se deniega antes de inspeccionar SheetJS; ausencia de biblioteca nunca arroja excepción', () => {
  const h = harness();
  Object.defineProperty(h.context.window, 'XLSX', { configurable: true, get() { throw new Error('Datos deben verificarse ANTES de biblioteca'); } });
  assertDenied(h);
  Object.defineProperty(h.context.window, 'XLSX', { configurable: true, value: undefined, writable: true });
  h.context.XLSX = undefined;
  h.render(fixture());
  assert.doesNotThrow(() => h.download()); assert.equal(h.downloads.length, 0); assert.equal(h.writes.length, 0);
  assert.match(h.alerts.at(-1), /biblioteca|Excel|recarga/i); assertNoIO(h);
});

test('render vacío limpia colaboradores y snapshot anterior aunque otras fuentes tengan registros', () => {
  const h = harness(); h.render(fixture());
  h.assign('_activityAnalysisData', fixture()); h.assign('_activitiesFiltered', fixture());
  h.render([]);
  assert.equal(h.snapshot(), null); assert.deepEqual(plain(h.collaborators()), []); assertDenied(h);
});

test('abrir gráficos sin análisis invalida export anterior sin consultas', () => {
  const h = harness(); h.render(fixture()); h.assign('_activityAnalysisData', null);
  h.context.window.initializeActivityGraphics({ open: true });
  assert.equal(h.snapshot(), null); assertDenied(h);
});

test('carga gráfica en curso/fallida invalida snapshot anterior; éxito posterior exporta sólo resultado nuevo', async () => {
  const gate = deferred(), h = harness({ rangeLoader: () => gate.promise });
  h.render(fixture());
  const pending = h.context.window.loadActivityGraphics();
  assert.equal(h.dom('activityGraphicsLoadButton').disabled, true); assert.equal(h.snapshot(), null); assertDenied(h);
  gate.reject(new Error('FALLO_LOCAL_OFFLINE')); await pending;
  assert.equal(h.dom('activityGraphicsLoadButton').disabled, false); assert.equal(h.snapshot(), null); assertDenied(h);
  h.context.loadActivityRangeAnalysisData = async () => [fixture()[0]];
  await h.context.window.loadActivityGraphics();
  assert.equal(h.snapshot().collaborators.length, 1);
  assert.deepEqual(h.worksheet().worksheet.rows.at(-1), ['TOTAL', '', '', 1, 0, 0, 1]); assertNoIO(h);
});

test('búsqueda nueva invalida export al comenzar, incluso antes de recibir datos', async () => {
  const gate = deferred(), h = harness({ searchLoader: () => gate.promise });
  h.render(fixture()); const pending = h.context.window.searchActivities();
  assert.equal(h.snapshot(), null); assertDenied(h);
  gate.reject(new Error('BUSQUEDA_LOCAL_CANCELADA')); await pending;
  assert.equal(h.snapshot(), null); assertDenied(h);
});

for (const transition of ['abrir módulo', 'cerrar módulo', 'cambio de sesión']) {
  test(`${transition}: el estado exportable de la sesión/gráfico anterior se elimina sin red`, async () => {
    const h = harness(); h.render(fixture());
    if (transition === 'abrir módulo') await h.context.window.showActivities();
    if (transition === 'cerrar módulo') h.context.window.closeActivities();
    if (transition === 'cambio de sesión') {
      h.context.auth.currentUser = null;
      h.context.invalidateActivityQueryCache();
    }
    assert.equal(h.snapshot(), null); assertDenied(h);
  });
}

test('actualizar tabla con filtros distintos elimina snapshot y no regenera gráficos automáticamente', () => {
  const h = harness(); h.render(fixture()); h.assign('_activitiesData', []); h.assign('_activityAnalysisSignature', 'ANTIGUA');
  h.context.window.renderActivities();
  assert.equal(h.snapshot(), null); assertDenied(h);
});

test('SheetJS REAL local: roundtrip XLSX en memoria preserva cadenas, números, total, merges y autofiltro',
  { skip: !fs.existsSync(XLSX_LOCAL) ? 'El padre aún no ha preparado SheetJS local; no se descarga ni se usa red' : false }, async () => {
    const real = require(XLSX_LOCAL), h = harness({ library: real });
    h.render(fixture()); await h.download(); await h.download();
    assert.equal(h.writes.length, 2); assert.equal(h.downloads.length, 2);
    const books = h.writes.map(write => real.read(Buffer.from(write.bytes), { type: 'buffer' }));
    for (const book of books) {
      assert.deepEqual(book.SheetNames, ['Por colaborador']);
      const sheet = book.Sheets['Por colaborador'];
      const rows = real.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      assert.deepEqual(rows[4], HEADERS);
      assert.deepEqual(rows.slice(5, -1), plain(h.snapshot().collaborators).map(row));
      assert.deepEqual(rows.at(-1), expectedTotal());
      assert.deepEqual(sheet['!autofilter'], { ref: `A5:G${5 + EXPECTED.length}` });
      assert.deepEqual(sheet['!merges'].slice(0, 3), [0, 1, 2].map(r => ({ s: { r, c: 0 }, e: { r, c: 6 } })));
      for (let r = 5; r < rows.length; r++) {
        for (let c = 0; c < 7; c++) {
          const cell = sheet[cellName(r, c)]; assert.equal(cell.t, c < 3 ? 's' : 'n');
          assert.equal(Object.hasOwn(cell, 'f'), false);
          if (c >= 3) assert.ok(Number.isInteger(cell.v));
        }
      }
    }
    assert.deepEqual(real.utils.sheet_to_json(books[0].Sheets['Por colaborador'], { header: 1 }),
      real.utils.sheet_to_json(books[1].Sheets['Por colaborador'], { header: 1 }), 'Repetir conserva exactamente los datos');
    assertNoIO(h);
  });
