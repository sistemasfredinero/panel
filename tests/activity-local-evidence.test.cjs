'use strict';

// Ejecutar: node --test tests/activity-local-evidence.test.cjs
// Implementación REAL UMD/CommonJS + SheetJS REAL; sin app, Firebase, PII ni red.
// JSZip real opcional: JSZIP_LOCAL=/ruta/local/jszip.min.js node --test ...
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Blob } = require('node:buffer');

const ROOT = path.join(__dirname, '..');
const MODULE_PATH = path.join(ROOT, 'activity-local-evidence.js');
const XLSX_PATH = process.env.XLSX_LOCAL || '/home/ubuntu/panel-colaboradores-20261128/xlsx.full.min.js';
const XLSX = require(XLSX_PATH);
const implementation = fs.readFileSync(MODULE_PATH, 'utf8');
const commonjs = require(MODULE_PATH);
const TYPES = ['GENERAL', 'COBRANZA', 'PROSPECCION'];
const EVIDENCE_HEADERS = ['ID de actividad', 'Plaza', 'Nombre de usuario', 'Tipo', 'Gestión', 'Fecha', 'Evidencia fotográfica', 'Estado de evidencia'];
const HEADERS = ['ID de actividad', 'Plaza', 'Nombre de usuario', 'Tipo', 'Gestión', 'Fecha y hora de registro', 'Comentarios', 'Cantidad textual'];
const START = '2026-11-01', END = '2026-11-30';
const FORMULA = '=HYPERLINK("https://example.invalid","NO_EJECUTAR")';
const PHOTO_SECRET = 'FOTO_BASE64_SINTETICA_NO_EXPORTAR_726381';
const PRIVATE_SECRET = 'DETALLE_PRIVADO_SINTETICO_NO_EXPORTAR_983475';
const OUTSIDE_ID = 'REGISTRO_NO_SELECCIONADO_527681';
const BAS = 'Attribute VB_Name = "FredineroEvidencias"\nOption Explicit\nPublic Sub MostrarEvidenciasLocales()\nEnd Sub\n';
const INSTRUCTIONS = 'PRUEBA SINTÉTICA: importar FredineroEvidencias.bas en Excel de escritorio.\nNo contiene fotografías.\n';

function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze);
  return Object.freeze(value);
}
const plain = value => JSON.parse(JSON.stringify(value));
const textRows = sheet => XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
const cellAt = (sheet, r, c) => sheet[XLSX.utils.encode_cell({ r, c })];
function humanDate(value) {
  const date = new Date(value), two = n => String(n).padStart(2, '0');
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
function fixture(type = 'GENERAL') {
  // Los dos primeros IDs tienen iguales últimos seis caracteres y nombres idénticos.
  // El resto conserva mayúsculas/minúsculas, ceros iniciales, guiones y Unicode en texto.
  const ids = ['actividad_A_ABC123', 'actividad_B_ABC123', '0000123', '-Push_Id_Exacto-aZ09', 'FormulaRecord', 'UnicodeRecord'];
  const names = ['Persona sintética repetida', 'Persona sintética repetida', '+SUM(1,1)', '-1+2', FORMULA, 'Persona sintética Ñ · 李 <&>'];
  const records = ids.map((id, i) => ({
    id, plaza: i === 4 ? '@SUM(1,1)' : 'PLAZA SINTÉTICA', nombre_usuario: names[i], nombre: names[i], tipo: type,
    gestion_realizada: i === 4 ? '+SUM(2,2)' : 'GESTIÓN SINTÉTICA',
    created_at: new Date(`2026-11-15T14:0${i}:00`).getTime(), tiene_evidencia: i % 2 === 0,
    foto_base64: PHOTO_SECRET, firma_promesa_base64: PHOTO_SECRET,
    private_payload: { contenido: PRIVATE_SECRET, fotos: [PHOTO_SECRET] },
  }));
  const rows = records.map((record, i) => [record.id, record.plaza, record.nombre_usuario, type,
    record.gestion_realizada, humanDate(record.created_at), ['Texto íntegro, con coma\ny salto', FORMULA, '+1+2', '-1+2', '@SUM(1,1)', 'https://example.invalid/no-enlace'][i],
    i === 0 ? '000037' : String(i)]);
  return { headers: [...HEADERS], rows, records, type,
    criteria: { startValue: START, endValue: END, plaza: 'PLAZA SINTÉTICA' } };
}
function harness() {
  const io = [];
  const deny = name => () => { io.push(name); throw new Error(`I/O prohibido: ${name}`); };
  const sandbox = { console, Blob, Uint8Array, ArrayBuffer, Date, TextEncoder, TextDecoder };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'get', 'ref', 'query', 'onValue', 'set', 'update', 'remove',
    'getDatabase', 'getAuth', 'loadFullActivityRecord', 'loadActivityExportRecords', 'recordPanelDataUsage']) sandbox[name] = deny(name);
  for (const name of ['firebase', 'database', 'auth', 'document', 'localStorage', 'sessionStorage',
    '_activitiesData', '_activitiesFiltered', '_activityAnalysisData', '_activityDetailCache']) {
    Object.defineProperty(sandbox, name, { configurable: true, get() { return deny(`global:${name}`)(); } });
  }
  const context = vm.createContext(sandbox);
  vm.runInContext(implementation, context, { filename: 'activity-local-evidence.js:real-UMD' });
  const api = context.window.FredineroLocalEvidence;
  assert.ok(api, 'UMD publica window.FredineroLocalEvidence sin DOM ni red');
  return { api, io };
}
function assertNoIO(h) { assert.deepEqual(h.io, [], 'La biblioteca sólo consume los argumentos; no consulta red, Firebase, DOM ni cachés'); }
function workbookBytes(book) { return Buffer.from(XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true })); }
function zipEntries(bytes) {
  // El lector ZIP REAL incluido en SheetJS permite inspeccionar también el OOXML.
  const cfb = XLSX.CFB.read(Buffer.from(bytes), { type: 'buffer' });
  return cfb.FullPaths.map((fullPath, index) => ({ name: fullPath.replace(/^[^/]+\//, ''), entry: cfb.FileIndex[index] }))
    .filter(item => item.entry.type === 2 && item.name !== '\u0001Sh33tJ5')
    .map(item => ({ name: item.name, bytes: Buffer.from(item.entry.content) }));
}
function assertSafeWorkbook(book) {
  assert.deepEqual(Array.from(book.SheetNames), ['Registros', 'Evidencias', 'Instrucciones', 'Bitacora']);
  for (const name of book.SheetNames) {
    for (const [address, cell] of Object.entries(book.Sheets[name])) {
      if (address.startsWith('!')) continue;
      assert.equal(cell.t, 's', `${name}!${address}: texto explícito, incluso fechas/IDs/cantidades`);
      assert.equal(Object.hasOwn(cell, 'f'), false, `${name}!${address}: ninguna fórmula ejecutable`);
      assert.equal(Object.hasOwn(cell, 'l'), false, `${name}!${address}: ningún vínculo externo`);
    }
  }
  const serialized = JSON.stringify(book);
  for (const secret of [PHOTO_SECRET, PRIVATE_SECRET, OUTSIDE_ID]) assert.equal(serialized.includes(secret), false, `No exporta ${secret}`);
  return book;
}
function assertSafeOOXML(bytes) {
  const entries = zipEntries(bytes);
  assert.ok(entries.some(entry => entry.name === 'xl/workbook.xml'), 'Es un XLSX real, no JSON con extensión XLSX');
  for (const entry of entries) {
    assert.doesNotMatch(entry.name, /(?:^|\/)(?:media|drawings|externalLinks)\//i, 'Sin imágenes, dibujos ni conexiones externas');
    assert.doesNotMatch(entry.name, /(?:vbaProject\.bin|connections\.xml)$/i, 'XLSX sin macros ocultas ni conexiones');
    const text = entry.bytes.toString('utf8');
    for (const secret of [PHOTO_SECRET, PRIVATE_SECRET, OUTSIDE_ID]) assert.equal(text.includes(secret), false, `${entry.name}: no hay payload privado`);
    assert.doesNotMatch(text, /data:image\//i, 'No se incrustan imágenes base64');
    if (/\.xml$/i.test(entry.name)) assert.doesNotMatch(text, /<(?:\w+:)?(?:f|hyperlink|drawing)(?:\s|\/?>)/, `${entry.name}: sin fórmulas, hipervínculos ni fotos`);
    if (/\.rels$/i.test(entry.name)) assert.doesNotMatch(text, /TargetMode\s*=\s*["']External["']/i, 'Sin relaciones externas');
  }
  return entries;
}
async function findJSZip() {
  const candidates = [process.env.JSZIP_LOCAL, path.join(ROOT, 'jszip.min.js'), path.join(ROOT, 'vendor', 'jszip.min.js'),
    '/home/ubuntu/panel-colaboradores-20261128/jszip.min.js', 'jszip',
    '/home/ubuntu/panel-diagnostico-csp-20261201/jszip.txt'].filter(Boolean);
  for (const candidate of candidates) {
    let resolved;
    try { resolved = require.resolve(candidate, { paths: [ROOT, __dirname] }); }
    catch (error) { if (error.code === 'MODULE_NOT_FOUND') continue; throw error; }
    if (path.extname(resolved) === '.txt') {
      // Copia ESM ya presente: importarla tal cual desde memoria, sin transpilar
      // ni reemplazar la lógica de JSZip y sin escribir archivos auxiliares.
      return (await import(`data:text/javascript;base64,${fs.readFileSync(resolved).toString('base64')}`)).default;
    }
    return require(resolved);
  }
  return null;
}
const JSZipPromise = findJSZip();

test('contrato público: CommonJS y UMD exportan las tres funciones reales sin I/O', () => {
  const h = harness();
  for (const key of ['photoFilename', 'buildWorkbook', 'createPackage']) {
    assert.equal(typeof commonjs[key], 'function');
    assert.equal(typeof h.api[key], 'function');
  }
  const record = { id: '-ID-Sintetico_0123' };
  assert.equal(commonjs.photoFilename(record, 'foto_base64'), h.api.photoFilename(record, 'foto_base64'));
  assertNoIO(h);
});

test('photoFilename: ID completo/case exacto, misma terminación no colisiona y cada clave tiene nombre distinto', () => {
  const h = harness(), { records } = fixture();
  const names = [];
  for (const record of records) for (const key of ['foto_base64', 'firma_promesa_base64', 'verificacion_domiciliaria_base64']) {
    const name = h.api.photoFilename(record, key);
    assert.equal(typeof name, 'string');
    assert.equal(name, `evidencia~${record.id}~${key}.jpg`, 'ID y clave completos; delimitador fuera del alfabeto de ID y clave');
    assert.equal(path.basename(name), name, 'Es un nombre de archivo, no una ruta');
    assert.doesNotMatch(name, /[\\/\u0000-\u001f:]/);
    assert.equal(h.api.photoFilename(record, key), name, 'Resultado estable');
    names.push(name);
  }
  assert.equal(new Set(names).size, names.length, 'No se asocia por nombre humano ni últimos seis caracteres');
  assertNoIO(h);
});

test('photoFilename: acepta los extremos del ID definido por ^[A-Za-z0-9_-]{1,160}$', () => {
  const h = harness();
  for (const id of ['A', '-', '_', '0', 'a'.repeat(160), 'Case-sensitive_Z9']) {
    assert.equal(h.api.photoFilename({ id }, 'foto_base64'), `evidencia~${id}~foto_base64.jpg`);
  }
  assertNoIO(h);
});

test('photoFilename: el patrón de ID admite dobles guiones bajos sin truncar la identidad', () => {
  const h = harness();
  for (const id of ['parte__otra', '__', 'prefix__ABC123', 'other__ABC123']) {
    assert.equal(h.api.photoFilename({ id }, 'foto_base64'), `evidencia~${id}~foto_base64.jpg`, 'El contrato no reserva un subconjunto del alfabeto válido');
  }
  assertNoIO(h);
});

test('photoFilename: rechaza traversal, separadores, caracteres fuera del contrato y claves arbitrarias', () => {
  const h = harness();
  for (const id of ['', '../actividad', 'a/b', 'a\\b', '..', 'a.jpg', 'a:b', 'a~b', 'a\0b', 'a\nb', 'a b', 'á', '%2e%2e', 'a'.repeat(161)]) {
    assert.throws(() => h.api.photoFilename({ id }, 'foto_base64'), undefined, `ID inválido ${JSON.stringify(id)}`);
  }
  for (const key of ['', 'foto', 'foto.jpg', '../foto_base64', 'a/b_base64', 'a\\b_base64', 'a~b_base64', 'foto_base64\0', 'foto_base64\n', 'x.jpg_base64', 'foto_BASE64', '_base64']) {
    assert.throws(() => h.api.photoFilename({ id: 'safe-id' }, key), undefined, `Clave inválida ${JSON.stringify(key)}`);
  }
  assertNoIO(h);
});

for (const type of TYPES) {
  test(`buildWorkbook ${type}: Registros preserva columnas, filas textuales y orden; Evidencias indexa IDs completos`, () => {
    const h = harness(), options = freeze(fixture(type)), before = JSON.stringify(options);
    const book = assertSafeWorkbook(h.api.buildWorkbook(XLSX, options));
    assert.deepEqual(textRows(book.Sheets.Registros), [options.headers, ...options.rows]);
    const evidence = textRows(book.Sheets.Evidencias);
    assert.deepEqual(evidence[0], EVIDENCE_HEADERS, 'Los ocho encabezados comienzan en fila 1');
    assert.equal(evidence.length, options.records.length + 1);
    evidence.slice(1).forEach((row, i) => {
      const record = options.records[i];
      assert.equal(row.length, 8);
      assert.equal(row[0], record.id, 'Columna A contiene el ID exacto, no un sufijo ni nombre humano');
      assert.deepEqual(row.slice(1, 6), [record.plaza, record.nombre_usuario, type, record.gestion_realizada, options.rows[i][5]]);
      assert.equal(typeof row[6], 'string'); assert.ok(row[6].includes(record.id), 'Referencia local específica de la identidad completa');
      assert.ok(row[7], 'Existe estado explícito sin fingir foto ya cargada');
    });
    assert.ok(textRows(book.Sheets.Instrucciones).length > 0);
    assert.equal(JSON.stringify(options), before, 'No muta records, rows, headers ni criteria congelados');
    assertNoIO(h);
  });
}

test('buildWorkbook: fechas humanas textuales derivadas de scalars Date, no epochs crudos ni fechas seriales Excel', () => {
  const h = harness(), options = fixture();
  const times = [new Date('2026-11-15T10:11:00').getTime(), '2026-11-16T12:13:00', new Date('2026-11-17T14:15:00').getTime()];
  options.records = options.records.slice(0, 3);
  options.rows = options.rows.slice(0, 3);
  options.records.forEach((record, i) => {
    delete record.created_at;
    record[['created_at', 'timestamp', 'cita_timestamp'][i]] = times[i];
    options.rows[i][5] = humanDate(times[i]);
  });
  const book = assertSafeWorkbook(h.api.buildWorkbook(XLSX, freeze(options)));
  options.rows.forEach((row, i) => {
    const main = cellAt(book.Sheets.Registros, i + 1, 5), evidence = cellAt(book.Sheets.Evidencias, i + 1, 5);
    assert.equal(main.v, row[5]); assert.equal(evidence.v, row[5]);
    assert.match(evidence.v, /^\d{2}\/\d{2}\/2026 \d{2}:\d{2}$/);
    assert.equal(main.t, 's'); assert.equal(evidence.t, 's');
  });
  assertNoIO(h);
});

test('buildWorkbook: fórmula en nombre/gestión/plaza/comentario sigue siendo texto exacto antes y después del roundtrip XLSX', () => {
  const h = harness(), options = fixture();
  const book = assertSafeWorkbook(h.api.buildWorkbook(XLSX, freeze(options)));
  const bytes = workbookBytes(book);
  assertSafeOOXML(bytes);
  const reread = assertSafeWorkbook(XLSX.read(bytes, { type: 'buffer', cellFormula: true }));
  assert.deepEqual(textRows(reread.Sheets.Registros), [options.headers, ...options.rows]);
  assert.deepEqual(textRows(reread.Sheets.Evidencias), textRows(book.Sheets.Evidencias));
  const formulaCells = Object.values(reread.Sheets.Evidencias).filter(cell => cell && cell.v === FORMULA);
  assert.equal(formulaCells.length, 1, 'El nombre formula-like se preserva literalmente, sin prefijo extra');
  assert.equal(formulaCells[0].t, 's'); assert.equal(Object.hasOwn(formulaCells[0], 'f'), false);
  assertNoIO(h);
});

test('buildWorkbook: rechaza IDs repetidos/invalidos y filas desalineadas, sin producir reporte parcial', () => {
  const h = harness();
  for (const mutate of [
    options => { options.records[1].id = options.records[0].id; },
    options => { options.records[0].id = '../escape'; },
    options => { options.records[0].id = 'a'.repeat(161); },
    options => { options.rows.pop(); },
    options => { options.records.pop(); },
    options => { options.type = 'TIPO_DESCONOCIDO'; },
  ]) {
    const options = fixture(); mutate(options);
    assert.throws(() => h.api.buildWorkbook(XLSX, freeze(options)));
  }
  assertNoIO(h);
});

test('buildWorkbook: IDs con __ conservan identidad exacta sin truncarla', () => {
  const h = harness(), options = fixture();
  const ids = ['actividad__ABC123', 'ACTIVIDAD__DEF123', 'otra__ABC123', '__', '-push__Exacto', '00000'];
  options.records.forEach((record, i) => { record.id = ids[i]; options.rows[i][0] = ids[i]; });
  const book = assertSafeWorkbook(h.api.buildWorkbook(XLSX, freeze(options)));
  assert.deepEqual(textRows(book.Sheets.Evidencias).slice(1).map(row => row[0]), ids);
  const names = options.records.map(record => h.api.photoFilename(record, 'foto_base64'));
  assert.equal(new Set(names).size, ids.length, 'No se normaliza el case del ID ni se usa sólo el suffix6');
  assertSafeOOXML(workbookBytes(book));
  assertNoIO(h);
});

test('buildWorkbook: aborta si dos IDs sólo difieren en mayúsculas, porque Windows no conservaría ambos archivos', () => {
  const h = harness(), options = fixture();
  options.records[1].id = options.records[0].id.toUpperCase();
  assert.throws(() => h.api.buildWorkbook(XLSX, freeze(options)), /Windows/);
  assertNoIO(h);
});

test('buildWorkbook: no depende de listas globales, no incluye payload de fotos y exporta sólo records recibidos', () => {
  const h = harness(), options = fixture();
  options.records = [options.records[1]];
  options.rows = [options.rows[1]];
  const book = assertSafeWorkbook(h.api.buildWorkbook(XLSX, freeze(options)));
  assert.deepEqual(textRows(book.Sheets.Evidencias).slice(1).map(row => row[0]), [options.records[0].id]);
  assert.deepEqual(textRows(book.Sheets.Registros).slice(1), options.rows);
  assertSafeOOXML(workbookBytes(book));
  assertNoIO(h);
});

test('createPackage: ZIP REAL contiene únicamente XLSX seguro + módulo revisable + instrucciones, sin fotografías', async t => {
    const JSZip = await JSZipPromise;
    if (!JSZip) return t.skip('JSZip local no disponible: preparar jszip.min.js o JSZIP_LOCAL; no se usa red');
    const h = harness(), options = freeze(fixture('COBRANZA')), before = JSON.stringify(options);
    const result = await h.api.createPackage({ ...options, XLSX, JSZip, basSource: BAS, instructionsSource: INSTRUCTIONS });
    assert.ok(result.blob instanceof Blob, 'La salida es Blob real');
    assert.match(result.filename, /\.zip$/i);
    assert.equal(path.basename(result.filename), result.filename);
    const bytes = Buffer.from(await result.blob.arrayBuffer());
    assert.equal(bytes.readUInt32LE(0), 0x04034b50, 'Firma de ZIP real');
    const entries = zipEntries(bytes);
    assert.equal(entries.length, 3, 'Nada de fotos, dumps de records, bases de datos ni bibliotecas adicionales');
    const workbook = entries.filter(entry => /\.xlsx$/i.test(entry.name));
    assert.equal(workbook.length, 1);
    assert.deepEqual(entries.filter(entry => !/\.xlsx$/i.test(entry.name)).map(entry => entry.name).sort(), ['FredineroEvidencias.bas', 'INSTRUCCIONES.txt']);
    for (const entry of entries) {
      assert.equal(path.basename(entry.name), entry.name, 'Entradas sin rutas traversal');
      assert.doesNotMatch(entry.name, /\.(?:jpg|jpeg|png|gif|webp|xlsm)$/i);
    }
    const normalize = value => value.replace(/\r\n/g, '\n');
    assert.equal(normalize(entries.find(entry => entry.name === 'FredineroEvidencias.bas').bytes.toString('utf8')), BAS);
    assert.equal(normalize(entries.find(entry => entry.name === 'INSTRUCCIONES.txt').bytes.toString('utf8')), INSTRUCTIONS);
    assertSafeOOXML(workbook[0].bytes);
    const book = assertSafeWorkbook(XLSX.read(workbook[0].bytes, { type: 'buffer', cellFormula: true }));
    assert.deepEqual(textRows(book.Sheets.Registros), [options.headers, ...options.rows]);
    assert.deepEqual(textRows(book.Sheets.Evidencias).slice(1).map(row => row[0]), options.records.map(record => record.id));
    assert.equal(JSON.stringify(options), before);
    assertNoIO(h);
});

test('createPackage: dependencias/fuentes ausentes o módulo distinto se rechazan antes de hacer I/O', async () => {
  const h = harness(), options = fixture();
  for (const missing of [{}, { JSZip: () => {} }, { JSZip: () => {}, basSource: BAS },
    { JSZip: () => {}, basSource: 'Attribute VB_Name = "OtroModulo"', instructionsSource: INSTRUCTIONS }]) {
    await assert.rejects(h.api.createPackage({ ...options, XLSX, ...missing }));
  }
  assertNoIO(h);
});

test('photoCandidates: omite false, permite históricos sin flag y firmas, deduplica y sólo conserva IDs', () => {
  const h = harness();
  const records = freeze([
    { id: 'SIN_FOTO', tiene_evidencia: false, foto_base64: PHOTO_SECRET },
    { id: 'FOTO', tiene_evidencia: true, comentarios: PRIVATE_SECRET },
    { id: 'HISTORICO_SIN_FLAG', campo_privado: PRIVATE_SECRET },
    { id: 'FIRMA', tiene_evidencia: false, tiene_firma_promesa: true },
    { id: 'OTRO_FLAG', tiene_evidencia: false, has_evidence: true },
    { id: 'FOTO', tiene_evidencia: true },
  ]);
  assert.deepEqual(plain(h.api.photoCandidates(records)), ['FOTO', 'HISTORICO_SIN_FLAG', 'FIRMA', 'OTRO_FLAG'].map(id => ({ id })));
  assertNoIO(h);
});

test('photoCandidates: rechaza rutas inseguras o IDs sólo diferenciados por case antes de descargar', () => {
  const h = harness();
  assert.throws(() => h.api.photoCandidates([{ id: '../salir' }]));
  assert.throws(() => h.api.photoCandidates([{ id: 'Case' }, { id: 'case' }]), /Windows/);
  assertNoIO(h);
});

test('VBA REAL: módulo revisable ASCII, ID exacto con ~, vínculos sin incrustar y limpieza acotada', () => {
  const source = fs.readFileSync(path.join(ROOT, 'excel-local', 'FredineroEvidencias.bas'), 'utf8');
  assert.match(source, /^Attribute VB_Name = "FredineroEvidencias"/m);
  assert.ok([...source].every(character => character.charCodeAt(0) < 128), 'Importación independiente de página de códigos');
  for (const sub of ['MostrarEvidenciasLocales', 'OcultarEvidenciasLocales', 'Auto_Open']) assert.match(source, new RegExp('Public Sub ' + sub + '\\(\\)'));
  assert.match(source, /folder = ThisWorkbook\.Path/);
  assert.match(source, /Split\(stem, "~"\)/);
  assert.match(source, /ids\.CompareMode = vbBinaryCompare/);
  assert.match(source, /MAX_PICTURES As Long = 3/);
  assert.match(source, /If ws\.Rows\(r\)\.Hidden Then/);
  assert.match(source, /LinkToFile:=msoTrue/);
  assert.match(source, /SaveWithDocument:=msoFalse/);
  assert.match(source, /picture\.LockAspectRatio = msoTrue/);
  assert.match(source, /picture\.Placement = xlMoveAndSize/);
  assert.match(source, /SHAPE_PREFIX As String = "FredineroEvidence_"/);
  assert.match(source, /StrComp\(Left\$\(ws\.Shapes\(i\)\.Name, Len\(SHAPE_PREFIX\)\), SHAPE_PREFIX, vbBinaryCompare\) = 0/);
  const executable = source.split('\n').filter(line => !line.trimStart().startsWith("'")).join('\n');
  assert.doesNotMatch(executable, /\b(?:Shell|Declare|VBProject|WinHttp|XMLHTTP|URLDownloadToFile|OpenTextFile|Kill|SaveAs|SaveCopyAs)\b/i);
  assert.doesNotMatch(executable, /https?:\/\/|firebase|gestor_photos/i);
  // Sólo se enumeran archivos una vez; la continuación usa Dir$() sin ruta.
  assert.equal([...source.matchAll(/name = Dir\$\(JoinPath/g)].length, 1);
  assert.match(source, /Application\.EnableEvents = oldEvents/);
  assert.match(source, /Application\.ScreenUpdating = oldScreen/);
});

const HISTORY_HEADERS = ['ID de actividad', 'Ruta de actividad', 'Clave del movimiento', 'Detalle completo (JSON original)', 'Parte', 'Total de partes'];
function selected(options, count) {
  options.records = options.records.slice(0, count);
  options.rows = options.rows.slice(0, count);
  return options;
}
function historyRoundtrip(h, options) {
  const book = assertSafeWorkbook(h.api.buildWorkbook(XLSX, freeze(options)));
  const bytes = workbookBytes(book);
  assertSafeOOXML(bytes);
  const reread = assertSafeWorkbook(XLSX.read(bytes, { type: 'buffer', cellFormula: true }));
  assert.deepEqual(textRows(reread.Sheets.Registros), [options.headers, ...options.rows]);
  assert.deepEqual(textRows(reread.Sheets.Evidencias), textRows(book.Sheets.Evidencias));
  assert.deepEqual(textRows(reread.Sheets.Bitacora), textRows(book.Sheets.Bitacora));
  assertNoIO(h);
  return reread;
}

test('Bitacora: 1 ID con 5 movimientos sigue siendo 1 actividad; conserva JSON y claves originales en XLSX real', () => {
  const h = harness(), options = selected(fixture('PROSPECCION'), 1);
  options.records[0]._activity_path = 'gestor_activities/PLAZA_HISTORICA/' + options.records[0].id;
  const history = {
    inicio: { fecha: '2020-01-01', comentarios: 'Movimiento fuera del rango seleccionado', original: { sin_asumir: true } },
    avance: { arbitrario: ['A', { intacto: 7 }, false, null] },
    texto: FORMULA,
    numero: 0,
    vacio: null,
  };
  options.records[0].historial_expediente = history;
  const before = JSON.stringify(options);
  const book = historyRoundtrip(h, options), bitacora = textRows(book.Sheets.Bitacora);
  assert.deepEqual(bitacora[0], HISTORY_HEADERS);
  assert.equal(textRows(book.Sheets.Registros).length, 2);
  assert.equal(textRows(book.Sheets.Evidencias).length, 2);
  assert.equal(bitacora.length, 6);
  bitacora.slice(1).forEach((row, i) => {
    const [key, original] = Object.entries(history)[i];
    assert.deepEqual(row, [options.records[0].id, options.records[0]._activity_path, key, JSON.stringify(original), '1', '1']);
    assert.deepEqual(JSON.parse(row[3]), original);
  });
  assert.equal(JSON.stringify(options), before, 'Historial, registros y filas no se modifican');
  const instructions = textRows(book.Sheets.Instrucciones).flat().join(' ');
  assert.match(instructions, /una actividad por ID/);
  assert.match(instructions, /movimientos de otras fechas/);
  assert.match(instructions, /no aumenta el contador/);
});

test('Bitacora: 5 IDs del mismo expediente son 5 registros/evidencias y conservan los 5 movimientos de CADA ID sin deduplicar historyKey', () => {
  const h = harness(), options = selected(fixture('PROSPECCION'), 5);
  const sharedHistory = Object.fromEntries(Array.from({ length: 5 }, (_, i) => ['misma_clave_' + i, { original: i, fecha: '1999-01-01' }]));
  options.records.forEach(record => {
    record.prospecto_raiz_id = 'EXPEDIENTE_COMPARTIDO';
    record.historial_expediente = sharedHistory;
  });
  const book = historyRoundtrip(h, options), movements = textRows(book.Sheets.Bitacora).slice(1);
  assert.equal(textRows(book.Sheets.Registros).length, 6);
  assert.equal(textRows(book.Sheets.Evidencias).length, 6);
  assert.equal(movements.length, 25);
  options.records.forEach(record => {
    const perId = movements.filter(row => row[0] === record.id);
    assert.equal(perId.length, 5);
    assert.deepEqual(perId.map(row => row[2]), Object.keys(sharedHistory));
    perId.forEach(row => {
      assert.equal(row[1], 'gestor_activities/' + record.id);
      assert.deepEqual(JSON.parse(row[3]), sharedHistory[row[2]]);
    });
  });
});

test('Bitacora: arreglos, valores simples, null, objetos anidados y campos desconocidos se conservan sin fabricar movimientos', () => {
  const h = harness(), options = selected(fixture(), 5);
  const array = [{ sin_fecha: 'completo' }, 'texto', false, 0, null, [{ desconocido: ['x', null] }]];
  options.records[0].historial_expediente = array;
  options.records[1].historial_expediente = { arr: [1, 'dos', false], objeto_vacio: {}, array_vacio: [] };
  options.records[2].historial_expediente = '=VALOR_SIMPLE_DEL_HISTORIAL';
  options.records[3].historial_expediente = [];
  // El quinto ID carece de historial: no se inventa una entrada vacía.
  const book = historyRoundtrip(h, options), movements = textRows(book.Sheets.Bitacora).slice(1);
  assert.equal(movements.length, 10);
  array.forEach((value, i) => {
    const row = movements[i];
    assert.equal(row[2], String(i));
    assert.deepEqual(JSON.parse(row[3]), value);
  });
  assert.deepEqual(movements.slice(6, 9).map(row => JSON.parse(row[3])), [[1, 'dos', false], {}, []]);
  assert.deepEqual(movements[9], [options.records[2].id, 'gestor_activities/' + options.records[2].id, '', JSON.stringify(options.records[2].historial_expediente), '1', '1']);
  assert.equal(movements.some(row => row[0] === options.records[3].id || row[0] === options.records[4].id), false);
});

test('Bitacora: IDs, rutas y claves formula-like son texto literal sin fórmulas ni enlaces tras escribir y leer XLSX', () => {
  const h = harness(), options = selected(fixture(), 1);
  options.records[0]._activity_path = FORMULA;
  options.records[0].historial_expediente = { [FORMULA]: { texto: FORMULA, extra: '\n<&> Ñ 李' }, '+SUM(1,1)': '-1+2' };
  const book = historyRoundtrip(h, options), rows = textRows(book.Sheets.Bitacora);
  assert.equal(rows[1][1], FORMULA);
  assert.equal(rows[1][2], FORMULA);
  assert.equal(rows[2][2], '+SUM(1,1)');
  assert.deepEqual(JSON.parse(rows[1][3]), options.records[0].historial_expediente[FORMULA]);
});

test('Bitacora: JSON >32767 caracteres se fragmenta y se reconstruye íntegro en XLSX real sin separar pares Unicode', () => {
  const h = harness(), options = selected(fixture(), 1);
  // El primer emoji comienza justo en el límite del primer fragmento.
  const movement = { texto: 'x'.repeat(32756) + '\u{1F680}'.repeat(20000) + '\n' + FORMULA, extras: [null, false, 0] };
  options.records[0].historial_expediente = { clave_larga: movement };
  const book = historyRoundtrip(h, options), rows = textRows(book.Sheets.Bitacora).slice(1);
  assert.ok(rows.length >= 3);
  const json = rows.map(row => row[3]).join('');
  assert.equal(json, JSON.stringify(movement));
  assert.deepEqual(JSON.parse(json), movement);
  rows.forEach((row, i) => {
    assert.ok(row[3].length <= 32767);
    assert.equal(row[4], String(i + 1));
    assert.equal(row[5], String(rows.length));
    assert.equal(row[2], 'clave_larga');
    assert.doesNotMatch(row[3], /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
  });
  assert.equal(textRows(book.Sheets.Registros).length, 2, 'Los fragmentos no crean actividades');
  assert.equal(textRows(book.Sheets.Evidencias).length, 2);
});

test('Bitacora: un JSON de exactamente 32767 caracteres cabe en una celda y un carácter más se divide', () => {
  const h = harness(), options = selected(fixture(), 1);
  options.records[0].historial_expediente = { limite: 'a'.repeat(32765), excede: 'b'.repeat(32766) };
  const rows = textRows(historyRoundtrip(h, options).Sheets.Bitacora).slice(1);
  assert.equal(rows.length, 3);
  assert.equal(rows[0][3].length, 32767);
  assert.equal(rows[0][5], '1');
  assert.deepEqual(rows.slice(1).map(row => row[5]), ['2', '2']);
  assert.equal(rows.slice(1).map(row => row[3]).join(''), JSON.stringify(options.records[0].historial_expediente.excede));
});

test('Bitacora: rechaza JSON no representable o circular de forma clara, sin pérdida silenciosa', () => {
  const h = harness();
  const circular = {}; circular.self = circular;
  for (const original of [undefined, () => {}, Symbol('s'), 3n, NaN, Infinity, { dato: undefined }, circular]) {
    const options = selected(fixture(), 1);
    options.records[0].historial_expediente = { movimiento: original };
    assert.throws(() => h.api.buildWorkbook(XLSX, options), /JSON original de Bitacora.*No se generó un reporte parcial/);
  }
  assertNoIO(h);
});

test('límites Excel: Bitacora aborta antes de construir hojas cuando los movimientos exceden 1048575 filas útiles', () => {
  const h = harness(), options = fixture();
  // Se cuentan movimientos por ID, incluso si el mismo objeto aparece en seis actividades.
  const history = new Array(180000).fill(false);
  options.records.forEach(record => { record.historial_expediente = history; });
  const noSheets = { utils: { book_new() { throw new Error('No debe crear un libro parcial'); } } };
  assert.throws(() => h.api.buildWorkbook(noSheets, options), /Bitacora supera el límite de 1048576 filas/);
  assertNoIO(h);
});

test('límites Excel: textos demasiado largos fuera del JSON fragmentable dan error explícito y no se truncan', () => {
  const h = harness();
  for (const mutate of [
    options => { options.rows[0][6] = 'x'.repeat(32768); },
    options => { options.headers[0] = 'x'.repeat(32768); },
    options => { options.records[0]._activity_path = 'x'.repeat(32768); options.records[0].historial_expediente = { k: 'v' }; },
    options => { options.records[0].historial_expediente = { ['x'.repeat(32768)]: 'v' }; },
  ]) {
    const options = selected(fixture(), 1); mutate(options);
    assert.throws(() => h.api.buildWorkbook(XLSX, freeze(options)), /32767 caracteres.*no se truncó/i);
  }
  const columns = selected(fixture(), 1); columns.rows[0] = new Array(16385).fill('');
  assert.throws(() => h.api.buildWorkbook(XLSX, columns), /16384 columnas/);
  assertNoIO(h);
});

test('createPackage: el ZIP real también conserva todos los movimientos en Bitacora sin cambiar Evidencias', async t => {
  const JSZip = await JSZipPromise;
  if (!JSZip) return t.skip('JSZip local no disponible; no se usa red');
  const h = harness(), options = selected(fixture('PROSPECCION'), 1);
  options.records[0].historial_expediente = { a: 'primero', b: [false, 0, null], c: { original: 'sin campos inferidos' }, d: -1, e: null };
  const result = await h.api.createPackage({ ...freeze(options), XLSX, JSZip, basSource: BAS, instructionsSource: INSTRUCTIONS });
  const entries = zipEntries(Buffer.from(await result.blob.arrayBuffer()));
  assert.equal(entries.length, 3);
  const xlsx = entries.find(entry => entry.name.endsWith('.xlsx'));
  assertSafeOOXML(xlsx.bytes);
  const book = assertSafeWorkbook(XLSX.read(xlsx.bytes, { type: 'buffer', cellFormula: true }));
  assert.equal(textRows(book.Sheets.Bitacora).length, 6);
  assert.equal(textRows(book.Sheets.Registros).length, 2);
  assert.equal(textRows(book.Sheets.Evidencias).length, 2);
  assert.deepEqual(textRows(book.Sheets.Evidencias)[0], EVIDENCE_HEADERS);
  assertNoIO(h);
});

test('Bitacora: siempre existe aunque no haya historial; false y cero disponibles no se descartan por falsy', () => {
  const h = harness(), options = selected(fixture(), 3);
  options.records[0].historial_expediente = {};
  options.records[1].historial_expediente = [];
  options.records[2].historial_expediente = null;
  const book = historyRoundtrip(h, options);
  assert.deepEqual(textRows(book.Sheets.Bitacora), [HISTORY_HEADERS]);
  const simple = selected(fixture(), 2);
  simple.records[0].historial_expediente = false;
  simple.records[1].historial_expediente = 0;
  const movements = textRows(historyRoundtrip(h, simple).Sheets.Bitacora).slice(1);
  assert.equal(movements.length, 2);
  assert.deepEqual(movements.map(row => JSON.parse(row[3])), [false, 0]);
});
