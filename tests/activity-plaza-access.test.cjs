'use strict';
// Ejecutar: NODE_PATH=/home/ubuntu/qa-excel-local-tools/node_modules node --test tests/activity-plaza-access.test.cjs
// Política por CAMPO plaza, no por rol. Funciones REALES extraídas de index.html;
// DOM construido desde el HTML real, fixtures sintéticos, cero SDK/red/Firebase.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const DAY = '2026-11-06';
const ROLES = ['GERENTE', 'LIDER A', 'LIDER B', 'LIDER C', 'CANJES', 'GESTOR', 'GESTOR DE COBRANZA', 'ADMINISTRATIVO'];
const RESTRICTED_IDS = ['activityExportGENERAL', 'activityExportCOBRANZA', 'activityExportPROSPECCION',
  'activityPhotoExportButton', 'activityExportStatus', 'activityLocalEvidenceOptions', 'activityPlazaFilter',
  'activityUserFilter', 'pendingProspectsButton', 'activityAnnualFeedbackButton'];
function source(name, kind = 'function') {
  const prefix = kind === 'action' ? `window\\.${name} = (?:async )?function` : `(?:async )?function ${name}`;
  const match = new RegExp(`^  ${prefix}\\([^\\n]*\\) \\{(?:[^\\n]*\\};?$|\\n[\\s\\S]*?^  \\};?)`, 'm').exec(html);
  assert.ok(match, `Debe existir implementación REAL ${kind} ${name}`);
  return match[0];
}
function declaration(name) {
  const match = new RegExp(`^  (?:const|let) ${name} = (?:[^\\n]+;|[\\s\\S]*?^  [\\]}];)`, 'm').exec(html);
  assert.ok(match, `Debe existir estado REAL ${name}`); return match[0];
}

// Simulación DOM mínima, sin dependencias. Se conservan padres, wrappers,
// opciones, atributos, handlers y estilos del HTML; no se inventan controles.
function domFromHtml() {
  const ids = new Map();
  const decode = value => value.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const attrs = text => Object.fromEntries([...text.matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)]
    .map(m => [m[1], decode(m[2] ?? m[3] ?? '')]));
  const match = (node, selector) => {
    if (selector.startsWith('#')) return node.id === selector.slice(1);
    if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
    const attr = /^(\w+)?\[([\w-]+)(\*=|=)?["']?([^"'\]]*)["']?\]$/.exec(selector);
    if (attr) return (!attr[1] || node.tagName === attr[1].toUpperCase()) && Object.hasOwn(node.attributes, attr[2])
      && (!attr[3] || (attr[3] === '*=' ? node.attributes[attr[2]].includes(attr[4]) : node.attributes[attr[2]] === attr[4]));
    return node.tagName === selector.toUpperCase();
  };
  class Element {
    constructor(tagName, attributes = {}) {
      this.tagName = tagName.toUpperCase(); this.attributes = attributes; this.id = attributes.id || '';
      this.children = []; this.parentElement = null; this.hidden = Object.hasOwn(attributes, 'hidden');
      this.disabled = Object.hasOwn(attributes, 'disabled'); this.checked = Object.hasOwn(attributes, 'checked');
      this.multiple = Object.hasOwn(attributes, 'multiple'); this.selected = Object.hasOwn(attributes, 'selected');
      this.value = attributes.value || ''; this.style = Object.fromEntries((attributes.style || '').split(';').filter(x => x.includes(':')).map(x => x.split(/:(.*)/s).slice(0, 2).map(y => y.trim())));
      const classes = new Set((attributes.class || '').split(/\s+/).filter(Boolean));
      this.classList = { contains: x => classes.has(x), add: x => classes.add(x), remove: x => classes.delete(x), toggle(x, force) { if (force ?? !classes.has(x)) classes.add(x); else classes.delete(x); } };
      if (this.id) ids.set(this.id, this);
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    get options() { return this.children.filter(child => child.tagName === 'OPTION'); }
    get selectedOptions() { return this.options.filter(option => option.selected); }
    get textContent() { return (this._text || '') + this.children.map(child => child.textContent).join(''); }
    set textContent(value) { this._text = String(value); this.children = []; this._html = String(value); }
    get innerHTML() { return this._html || ''; }
    set innerHTML(value) { this.children = []; this._text = ''; this._html = String(value); parse(String(value), this); }
    setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'hidden') this.hidden = true; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; if (name === 'hidden') this.hidden = false; }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(selector.split(',').some(x => match(child, x.trim())) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    closest(selector) { for (let node = this; node; node = node.parentElement) if (match(node, selector)) return node; return null; }
    addEventListener() {}
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); if (this.id) ids.delete(this.id); }
  }
  function parse(markup, root) {
    const stack = [root]; let previous = 0;
    const tokens = /<!--[\s\S]*?-->|<\/?[\w-]+(?:[^>"']|"[^"]*"|'[^']*')*>/g;
    for (const token of markup.matchAll(tokens)) {
      stack.at(-1)._text = (stack.at(-1)._text || '') + decode(markup.slice(previous, token.index)); previous = token.index + token[0].length;
      if (token[0].startsWith('<!--')) continue;
      const tag = /^<\/?([\w-]+)/.exec(token[0])[1];
      if (token[0].startsWith('</')) { const at = stack.findLastIndex(node => node.tagName === tag.toUpperCase()); if (at > 0) stack.length = at; continue; }
      const node = stack.at(-1).appendChild(new Element(tag, attrs(token[0].slice(tag.length + 1, -1))));
      if (!/^(?:input|img|br|hr|meta|link|source|wbr)$/i.test(tag) && !token[0].endsWith('/>')) stack.push(node);
    }
  }
  const root = new Element('document');
  parse(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''), root);
  return { ids, root, getElementById: id => ids.get(id) || null, querySelectorAll: selector => root.querySelectorAll(selector), createElement: tag => new Element(tag) };
}
function visible(node) { for (; node; node = node.parentElement) if (node.hidden || node.style.display === 'none') return false; return true; }
function harness({ role = 'GESTOR', plaza = 'TAMPICO', email = 'synthetic@example.invalid', profile } = {}) {
  const document = domFromHtml(), io = [], effects = [], alerts = [];
  // Sólo hacemos visible el módulo que la aplicación abriría; sus hijos conservan
  // los estilos originales, para comprobar wrappers reales y no un DOM inventado.
  const section = document.getElementById('activitiesSection'); assert.ok(section); section.style.display = 'block';
  for (let node = section.parentElement; node; node = node.parentElement) node.style.display = '';
  const deny = name => (...args) => { io.push({ name, args }); throw Error(`I/O prohibido: ${name}`); };
  const mark = (name, result) => (...args) => { effects.push({ name, args }); return result; };
  const window = { setTimeout: callback => callback(), hideActivityPerformanceTooltip() {},
    FredineroLocalEvidence: { photoCandidates: mark('photoCandidates', [] ) }, XLSX: {} };
  const context = vm.createContext({ window, document, console: { error() {}, warn() {}, log() {} }, Date, AbortController,
    auth: { currentUser: { uid: 'synthetic-user', email, getIdToken: deny('getIdToken') } }, database: {},
    alert: value => alerts.push(value), confirm: mark('confirm', true),
    activityEnsureQueryContext: () => 'synthetic-context', activityQueryContextKey: () => 'synthetic-context',
    activityExportContextKey: () => 'synthetic-context', setActivityExportBusy: mark('busy'), setActivityExportProgress: mark('progress'),
    validateActivityExportProfile: mark('validateActivityExportProfile', Promise.resolve()),
    loadActivityExportRecords: mark('loadActivityExportRecords', Promise.resolve([])),
    loadAnnualFeedbackActivities: mark('loadAnnualFeedbackActivities', Promise.resolve({ counts: [], records: 0, estimatedBytes: 0 })),
    loadAnnualFeedbackMembers: mark('loadAnnualFeedbackMembers', Promise.resolve({ members: [], estimatedBytes: 0 })),
    loadActivityRangeAnalysisData: mark('loadActivityRangeAnalysisData', Promise.resolve([])),
    loadPanelSessionProfile: deny('loadPanelSessionProfile'), loadActivityUserDirectory: deny('loadActivityUserDirectory'),
    renderProspectPlazaControls: mark('renderProspectPlazaControls'), renderProspectSections: mark('renderProspectSections'),
    activityCollaboratorWorksheet: mark('activityCollaboratorWorksheet', { worksheet: {}, fileName: 'offline.xlsx' }),
    annualFeedbackWorksheet: mark('annualFeedbackWorksheet', { worksheet: {}, metrics: { sheetName: 'Offline', fileName: 'Offline' }, year: 2026, selectedPlaza: 'TAMPICO' }),
    downloadAnnualFeedbackWorkbook: mark('downloadAnnualFeedbackWorkbook'), recordPanelDataUsage: mark('recordPanelDataUsage'),
  });
  for (const name of ['get', 'ref', 'query', 'fetch', 'onValue', 'set', 'update', 'remove', 'loadFullActivityRecord', 'downloadActivitiesCsv']) context[name] = deny(name);
  context.XLSX = { utils: { book_new: () => ({}), book_append_sheet: mark('book_append_sheet') } };
  const states = ['PANEL_PLAZAS', 'TAMPICO_MADERO_MANAGER_EMAIL', 'FIREBASE_PUSH_ID_CHARS', 'ACTIVITY_QUERY_TTL_MS',
    'PROSPECT_SECTION_DEFINITIONS', 'PROSPECT_SECTION_PAGE_SIZE', '_activityProfile', '_selectedActivityActionFilters',
    '_activityExportInFlight', '_activityPhotoExportInFlight', '_activityLocalEvidenceSelection', '_activityPerformanceExport',
    '_activityPerformanceCollaborators', '_annualFeedbackExport', '_annualFeedbackRun', '_annualFeedbackCountCache',
    '_activityMetadataCache', '_prospectSectionsPlaza', '_prospectSectionState', '_activityResponseChartType', '_activityAnalysisData', '_activitiesFiltered'];
  const functions = ['normaliseActivityText', 'activityText', 'activityCategory', 'activityCategoryLabel', 'activityDateInput',
    'activityCreatedTimestamp', 'firebasePushIdTimestamp', 'getSelectedRoleValues', 'currentActivityFilterCriteria',
    'activityCanManageAll', 'activityIsAdministrative', 'activityIsManagerScope', 'activityCanExport', 'applyActivityPlazaAccess',
    'isInManagerActivityScope', 'prospectSectionPlazas', 'prospectSectionIsPlazaSelector', 'resolveActivitySearchSource',
    'activityCanUseProspectCalendar', 'setActivityModalVisibility', 'resetActivityPerformanceExport'];
  const actions = ['exportActivitiesCsv', 'downloadFotosActividades', 'downloadActivityCollaboratorsExcel', 'openAnnualFeedbackModal',
    'loadAnnualFeedback', 'downloadAnnualFeedbackExcel', 'openPendingProspectsModal', 'selectProspectSectionsPlaza', 'loadProspectSection',
    'renderActivityPerformanceDashboard', 'openResponseChartsModal', 'renderActivityResponseCharts'];
  vm.runInContext([...states.map(declaration), ...functions.map(name => source(name)), ...actions.map(name => source(name, 'action'))].join('\n'), context);
  const evaluate = code => vm.runInContext(code, context);
  const assign = (name, value) => { context.__fixture = value; evaluate(`${name} = __fixture`); delete context.__fixture; };
  assign('_activityProfile', profile === undefined ? { rol: role, plaza, managedPlazas: ['TAMPICO', 'MADERO', 'CHIHUAHUA'], plazas_cobertura: ['MADERO'] } : profile);
  for (const id of ['activityStartDate', 'activityEndDate']) document.getElementById(id).value = DAY;
  document.getElementById('annualFeedbackYear').value = '2026';
  return { context, window, document, io, effects, alerts, evaluate, assign, node: id => document.getElementById(id),
    apply: () => context.applyActivityPlazaAccess(), criteria: () => context.currentActivityFilterCriteria(),
    noIO: () => assert.deepEqual(io, [], 'La denegación debe ocurrir antes de red, perfiles, query o descarga') };
}

for (const role of ROLES) test(`plaza sucursal limita incluso rol ${role}; el rol no abre alcance ni exportación`, () => {
  const h = harness({ role, plaza: ' chihuáhua ' });
  assert.equal(h.context.activityIsManagerScope(), true); assert.equal(h.context.activityIsAdministrative(), false);
  assert.equal(h.context.activityCanManageAll(), false); assert.equal(h.context.activityCanExport(), false);
  assert.deepEqual(plain(h.context.prospectSectionPlazas()), ['CHIHUAHUA']);
  assert.equal(h.context.isInManagerActivityScope({ plaza: 'CHIHUAHUA' }), true);
  for (const plaza of ['MADERO', 'ADMINISTRATIVO', '', undefined]) assert.equal(h.context.isInManagerActivityScope({ plaza, uid: 'synthetic-user' }), false);
  h.noIO();
});
for (const plaza of ['', '  ', null, undefined, 'SUCURSAL DESCONOCIDA', '../MADERO', 'TAMPICO/MADERO']) test(`plaza inválida ${String(plaza)}: fail closed sin alcance general`, async () => {
  const h = harness({ profile: { rol: 'ADMINISTRATIVO', plaza }, email: 'soporte@fredinero.com' });
  assert.equal(h.context.activityIsManagerScope(), true); assert.equal(h.context.activityCanExport(), false);
  assert.deepEqual(plain(h.context.prospectSectionPlazas()), []);
  await assert.rejects(h.context.resolveActivitySearchSource({ plaza: '', userSearch: 'otra persona' }), /alcance|plaza|sucursal/i);
  h.noIO();
});
test('perfil ausente tampoco hereda poderes de soporte', async () => {
  const h = harness({ profile: null, email: 'soporte@fredinero.com' });
  assert.equal(h.context.activityCanManageAll(), false); assert.equal(h.context.activityCanExport(), false);
  assert.deepEqual(plain(h.context.prospectSectionPlazas()), []);
  await h.window.exportActivitiesCsv('GENERAL'); h.noIO();
});
test('Gerencia Tampico conserva TAMPICO y MADERO sin selector ni herramientas administrativas', async () => {
  const h = harness({ role: 'GERENTE', plaza: 'TAMPICO', email: 'gerente.tampico@fredinero.com' });
  assert.deepEqual(plain(h.context.prospectSectionPlazas()), ['TAMPICO', 'MADERO']);
  assert.equal(h.context.prospectSectionIsPlazaSelector(), false);
  assert.equal(h.context.isInManagerActivityScope({ plaza: 'MADERO' }), true);
  assert.equal(h.context.isInManagerActivityScope({ plaza: 'XALAPA' }), false);
  assert.equal(h.context.activityCanExport(), false); assert.equal(h.context.activityCanUseProspectCalendar(), false);
  h.apply(); RESTRICTED_IDS.forEach(id => assert.equal(visible(h.node(id)), false, id));
  h.node('activityPlaza').value = 'XALAPA'; h.node('activityUser').value = 'Usuario exterior';
  assert.equal(h.criteria().plaza, '', 'sin selector, ambas plazas se consultan automáticamente');
  assert.equal(h.criteria().userSearch, '');
  const source = await h.context.resolveActivitySearchSource({ plaza: 'MADERO' });
  assert.equal(source.path, 'activity_summaries/plazas/MADERO');
  await assert.rejects(h.context.resolveActivitySearchSource({ plaza: 'XALAPA' }), /alcance|sucursal/i);
  await h.window.exportActivitiesCsv('GENERAL'); await h.window.downloadFotosActividades();
  await h.window.openPendingProspectsModal(); h.window.openAnnualFeedbackModal();
  assert.deepEqual(h.effects, []); h.noIO();
});
test('excepción Tampico–Madero normaliza el correo y el perfil, sin aceptar parecidos', () => {
  const h = harness({ role: ' gerente ', plaza: ' támpico ', email: ' GERENTE.TAMPICO@FREDINERO.COM ' });
  assert.deepEqual(plain(h.context.prospectSectionPlazas()), ['TAMPICO', 'MADERO']); h.noIO();
});
for (const config of [
  { role: 'LIDER A', plaza: 'TAMPICO', email: 'gerente.tampico@fredinero.com' },
  { role: 'GERENTE', plaza: 'MADERO', email: 'gerente.tampico@fredinero.com' },
  { role: 'GERENTE', plaza: 'TAMPICO', email: 'otro.gerente.tampico@fredinero.com' },
  { role: 'GESTOR', plaza: 'TAMPICO', email: 'cobranza.tampico@fredinero.com' },
  { role: 'GERENTE', plaza: 'XALAPA', email: 'gerente.xalapa@fredinero.com' },
]) test(`la excepción no amplía el acceso de ${config.email}/${config.role}/${config.plaza}`, () => {
  const h = harness(config); assert.deepEqual(plain(h.context.prospectSectionPlazas()), [config.plaza]);
  assert.equal(h.criteria().plaza, config.plaza); assert.equal(h.context.activityCanExport(), false); h.noIO();
});
test('gráficas de Gerencia Tampico incluyen MADERO y excluyen cualquier tercera plaza', () => {
  const h = harness({ role: 'GERENTE', plaza: 'TAMPICO', email: 'gerente.tampico@fredinero.com' });
  const rows = ['TAMPICO', 'MADERO', 'XALAPA'].map(plaza => ({ id: plaza, uid: plaza, plaza, tipo: 'GENERAL', rol: 'GESTOR',
    nombre_usuario: `QA ${plaza}`, gestion_realizada: 'LLAMADA', created_at: new Date(`${DAY}T12:00:00`).getTime() }));
  h.window.renderActivityPerformanceDashboard(rows);
  const text = h.node('activityPerformanceContainer').textContent;
  assert.deepEqual(plain(h.evaluate('_activityPerformanceCollaborators.map(person => person.name).sort()')), ['QA MADERO', 'QA TAMPICO']);
  assert.match(text, /2 colaborador/); assert.match(text, /TAMPICO/); assert.match(text, /MADERO/); assert.doesNotMatch(text, /XALAPA/);
  assert.equal(h.node('activityCollaboratorExportButton'), null); h.noIO();
});
for (const config of [{ role: 'ADMINISTRATIVO', email: 'administracion@example.invalid' }, { role: 'GESTOR', email: 'soporte@fredinero.com' }]) {
  test(`control administrativo positivo: ${config.role}/${config.email}`, async () => {
    const h = harness({ ...config, plaza: ' administrativo ' });
    assert.equal(h.context.activityCanExport(), true); assert.equal(h.context.activityIsManagerScope(), false);
    assert.deepEqual(plain(h.context.prospectSectionPlazas()), plain(h.evaluate('PANEL_PLAZAS')));
    assert.equal(h.context.activityCanUseProspectCalendar(), true);
    h.apply(); for (const id of RESTRICTED_IDS) { assert.ok(h.node(id), `Control real ${id}`); assert.equal(visible(h.node(id)), true, id); }
    await h.window.exportActivitiesCsv('GENERAL'); assert.ok(h.effects.some(x => x.name === 'loadActivityExportRecords'));
    h.window.openAnnualFeedbackModal(); assert.equal(h.node('annualFeedbackModal').style.display, 'block');
    await h.window.loadAnnualFeedback(); assert.ok(h.effects.some(x => x.name === 'loadAnnualFeedbackActivities')); h.noIO();
  });
}
test('plaza ADMINISTRATIVO no autoriza exportación a un rol operativo sin correo soporte', () => {
  const h = harness({ role: 'GESTOR', plaza: 'ADMINISTRATIVO' });
  assert.equal(h.context.activityIsAdministrative(), false); assert.equal(h.context.activityCanExport(), false); h.noIO();
});
test('rol operativo en plaza ADMINISTRATIVO y sesión sin UID se deniegan sin ampliar alcance', async () => {
  const operator = harness({ role: 'GESTOR', plaza: 'ADMINISTRATIVO' });
  assert.equal(operator.context.activityIsManagerScope(), true);
  assert.deepEqual(plain(operator.context.prospectSectionPlazas()), []);
  await operator.window.exportActivitiesCsv('GENERAL'); operator.noIO(); assert.deepEqual(operator.effects, []);
  const admin = harness({ role: 'ADMINISTRATIVO', plaza: 'ADMINISTRATIVO' });
  admin.context.auth.currentUser.uid = '';
  assert.equal(admin.context.activityCanExport(), false);
  await admin.window.exportActivitiesCsv('GENERAL'); admin.noIO(); assert.deepEqual(admin.effects, []);
});
test('soporte con plaza sucursal sigue restringido; controles se ocultan, no sólo se deshabilitan', () => {
  const h = harness({ role: 'ADMINISTRATIVO', plaza: 'TAMPICO', email: 'soporte@fredinero.com' }); h.apply();
  for (const id of RESTRICTED_IDS) { assert.ok(h.node(id), `Control real #${id}`); assert.equal(visible(h.node(id)), false, id); }
  for (const id of ['activityStartDate', 'activityEndDate', 'activityType', 'activityActionTrigger', 'activityRole', 'activityRefreshButton', 'activityGraphicsSection']) {
    const node = h.node(id); assert.ok(node, id); assert.equal(visible(node), true, `${id} debe permanecer visible`); assert.equal(node.disabled, false, id);
  }
  const search = h.document.querySelectorAll('button').find(node => /window\.searchActivities\(\)/.test(node.getAttribute('onclick') || ''));
  assert.ok(search, 'Buscar real'); assert.equal(visible(search), true);
  const responses = h.document.querySelectorAll('button').filter(node => /openResponseChartsModal/.test(node.getAttribute('onclick') || ''));
  assert.equal(responses.length, 3); responses.forEach(node => assert.equal(visible(node), true));
  assert.equal(h.context.activityCanUseProspectCalendar(), false); h.noIO();
});
test('cambio de sesión admin a sucursal elimina filtros ocultos; fechas, tipo y rol sobreviven', () => {
  const h = harness({ role: 'ADMINISTRATIVO', plaza: 'ADMINISTRATIVO' }); h.apply();
  h.node('activityPlaza').value = 'MADERO'; h.node('activityUser').value = 'Otra persona'; h.node('activityType').value = 'COBRANZA';
  const selectedRole = h.node('activityRole').options.find(option => option.value === 'GESTOR'); selectedRole.selected = true;
  h.assign('_selectedActivityActionFilters', new Set(['COBRANZA|LLAMADA']));
  h.assign('_activityProfile', { rol: 'LIDER A', plaza: 'TAMPICO' }); h.apply();
  const criteria = h.criteria(); assert.equal(criteria.plaza, 'TAMPICO'); assert.equal(criteria.userSearch, '');
  assert.equal(criteria.type, 'COBRANZA'); assert.deepEqual(plain(criteria.roles), ['GESTOR']);
  assert.equal(criteria.startValue, DAY); assert.equal(criteria.endValue, DAY); assert.deepEqual(Array.from(criteria.actions), ['COBRANZA|LLAMADA']);
  const injected = h.document.createElement('option'); injected.value = 'MADERO'; h.node('activityPlaza').appendChild(injected);
  h.node('activityPlaza').value = 'MADERO'; h.node('activityUser').value = 'Usuario exterior';
  assert.equal(h.criteria().plaza, 'TAMPICO'); assert.equal(h.criteria().userSearch, ''); h.noIO();
});
test('criterio explícito inyectado de otra plaza se rechaza antes de consultar directorio o fuentes', async () => {
  for (const role of ROLES) {
    const h = harness({ role, plaza: 'TAMPICO' });
    await assert.rejects(h.context.resolveActivitySearchSource({ plaza: 'MADERO', userSearch: 'persona' }), /alcance|sucursal/i);
    const allowed = await h.context.resolveActivitySearchSource({ plaza: 'TAMPICO', userSearch: 'persona' });
    assert.equal(allowed.path, 'activity_summaries/plazas/TAMPICO'); h.noIO();
  }
});
for (const role of ROLES) test(`llamadas directas denegadas antes de loaders/exportadores: ${role} sucursal`, async () => {
  const h = harness({ role, plaza: 'TAMPICO' });
  h.assign('_activityPerformanceExport', { collaborators: [{ name: 'Sintético', total: 1 }] });
  h.assign('_annualFeedbackExport', { stats: [{ name: 'Sintético', plaza: 'TAMPICO' }] });
  h.assign('_prospectSectionsPlaza', 'TAMPICO');
  Object.defineProperty(h.window, 'XLSX', { get() { h.effects.push({ name: 'XLSX' }); return {}; } });
  for (const type of ['GENERAL', 'COBRANZA', 'PROSPECCION']) await h.window.exportActivitiesCsv(type);
  await h.window.downloadFotosActividades(); h.window.downloadActivityCollaboratorsExcel();
  h.window.openAnnualFeedbackModal(); await h.window.loadAnnualFeedback();
  h.window.downloadAnnualFeedbackExcel('CITAS'); h.window.downloadAnnualFeedbackExcel('ACTIVIDADES');
  await h.window.openPendingProspectsModal(); h.window.selectProspectSectionsPlaza('MADERO'); await h.window.loadProspectSection('ALTAS');
  assert.equal(h.node('annualFeedbackModal').style.display, 'none'); assert.equal(h.node('pendingProspectsModal').style.display, 'none');
  assert.deepEqual(h.effects, [], 'Ningún loader, biblioteca, confirmación ni generación de descarga se ejecuta'); h.noIO();
});
test('gráfico por colaborador visible no deja descarga operable para plaza sucursal; respuestas siguen disponibles', async () => {
  const h = harness(); h.apply();
  const record = { id: 'synthetic-activity', tipo: 'GENERAL', uid: 'synthetic-employee', nombre_usuario: 'Empleado sintético',
    plaza: 'TAMPICO', rol: 'GESTOR', gestion_realizada: 'LLAMADA', created_at: new Date(`${DAY}T12:00:00`).getTime() };
  h.window.renderActivityPerformanceDashboard([record]);
  assert.match(h.node('activityPerformanceContainer').innerHTML, /Actividad por colaborador/);
  assert.ok(h.node('activityCollaboratorBars'), 'Las barras se mantienen');
  const button = h.node('activityCollaboratorExportButton');
  assert.ok(!button || !visible(button) || button.disabled || !/downloadActivityCollaboratorsExcel/.test(button.getAttribute('onclick') || ''), 'Título no permite exportar en perfil restringido');
  h.window.downloadActivityCollaboratorsExcel(); assert.ok(!h.effects.some(x => x.name === 'downloadAnnualFeedbackWorkbook'));
  await h.window.openResponseChartsModal('GENERAL');
  assert.equal(h.node('activityResponseChartsModal').style.display, 'block');
  assert.ok(h.effects.some(x => x.name === 'loadActivityRangeAnalysisData'), 'Respuestas no se bloquearon junto a las exportaciones'); h.noIO();
});
