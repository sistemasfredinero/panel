/* Reporte local: ninguna lectura Firebase, fotografía, token ni macro ejecutada en navegador. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FredineroLocalEvidence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const TYPES = ['GENERAL', 'COBRANZA', 'PROSPECCION'];
  const evidenceHeaders = ['ID de actividad', 'Plaza', 'Nombre de usuario', 'Tipo', 'Gestión', 'Fecha', 'Evidencia fotográfica', 'Estado de evidencia'];
  function validId(value) {
    const id = String(value || '');
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error('ID de evidencia inválido; no se generaron vínculos ambiguos.');
    return id;
  }
  function photoFilename(record, key) {
    const id = validId(record && record.id);
    if (!/^[A-Za-z0-9_]+_base64$/.test(String(key || ''))) throw new Error('Tipo de fotografía inválido.');
    // ~ no pertenece al alfabeto de IDs admitidos: incluso __ es inequívoco.
    return 'evidencia~' + id + '~' + key + '.jpg';
  }
  function photoCandidates(records) {
    const ids = new Map();
    const windowsIds = new Set();
    records.forEach(record => {
      // Un flag ausente en históricos no demuestra que falte la foto; false sí.
      if (record.tiene_evidencia === false && record.has_evidence !== true && record.tiene_firma_promesa !== true) return;
      const id = validId(record.id);
      if (ids.has(id)) return;
      if (windowsIds.has(id.toLowerCase())) throw new Error('Windows no puede conservar dos fotos cuyos IDs sólo difieren en mayúsculas. Descárgalas por separado.');
      ids.set(id, { id });
      windowsIds.add(id.toLowerCase());
    });
    return Array.from(ids.values());
  }
  function asText(value) {
    if (value === undefined || value === null) return '';
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    return String(value);
  }
  function textSheet(XLSX, matrix) {
    // Todas las entradas son texto explícito; nunca convertir comentarios en fórmulas.
    const sheet = XLSX.utils.aoa_to_sheet(matrix.map(row => row.map(asText)));
    for (const address of Object.keys(sheet)) {
      if (address[0] === '!') continue;
      sheet[address].t = 's';
      delete sheet[address].f;
      delete sheet[address].l;
    }
    return sheet;
  }
  function buildWorkbook(XLSX, options) {
    const { headers, rows, records, type, criteria = {} } = options;
    if (!XLSX || !XLSX.utils || !TYPES.includes(type)) throw new Error('No se pudo preparar el libro local.');
    if (!Array.isArray(headers) || !Array.isArray(rows) || !Array.isArray(records) || rows.length !== records.length) throw new Error('El reporte y su evidencia no coinciden.');
    if (rows.length > 1048575 || headers.length > 16384) throw new Error('El reporte supera la capacidad de una hoja de Excel. Reduce el rango.');
    const ids = new Set();
    const windowsIds = new Set();
    records.forEach(record => {
      const id = validId(record.id);
      if (ids.has(id)) throw new Error('ID de actividad duplicado; no se generó un reporte parcial.');
      if (windowsIds.has(id.toLowerCase())) throw new Error('Hay IDs que sólo difieren en mayúsculas; Windows podría confundir sus fotos. Exporta estos registros por separado.');
      ids.add(id);
      windowsIds.add(id.toLowerCase());
    });
    const book = XLSX.utils.book_new();
    const main = textSheet(XLSX, [headers, ...rows]);
    main['!autofilter'] = { ref: main['!ref'] };
    main['!cols'] = headers.map((label, index) => ({ wch: index === 0 ? 26 : Math.min(45, Math.max(18, String(label).length + 3)) }));
    XLSX.utils.book_append_sheet(book, main, 'Registros');
    const evidenceRows = records.map((record, index) => {
      const dateColumn = headers.indexOf('Fecha y hora de registro');
      return [record.id, record.plaza, record.nombre_usuario, type, record.gestion_realizada || record.tipo_accion || '',
        dateColumn >= 0 ? rows[index][dateColumn] : '',
        'Fotos locales: evidencia~' + record.id + '~',
        record.tiene_evidencia === true || record.has_evidence === true ? 'Pendiente de cargar fotos locales' : 'Sin evidencia indicada; se verificará la carpeta local'];
    });
    const evidence = textSheet(XLSX, [evidenceHeaders, ...evidenceRows]);
    evidence['!cols'] = [{ wch: 28 }, { wch: 16 }, { wch: 35 }, { wch: 18 }, { wch: 28 }, { wch: 25 }, { wch: 75 }, { wch: 48 }];
    evidence['!autofilter'] = { ref: evidence['!ref'] };
    XLSX.utils.book_append_sheet(book, evidence, 'Evidencias');
    const instructions = textSheet(XLSX, [
      ['EVIDENCIAS LOCALES · FREDINERO'],
      ['Periodo', criteria.startValue || '', criteria.endValue || '', type],
      ['Este libro no contiene fotografías ni macros ocultas. No se conecta a Firebase al abrirlo.'],
      ['1. Extrae el ZIP del reporte y el ZIP de Fotos Actividades en la MISMA carpeta local.'],
      ['2. Usa fotos descargadas con el nuevo nombre evidencia~ID_COMPLETO~tipo_base64.jpg. No renombres los archivos.'],
      ['3. Abre INSTRUCCIONES.txt para importar el módulo VBA revisable y guardar el libro como .xlsm.'],
      ['4. Ejecuta MostrarEvidenciasLocales (Alt+F8). Carga hasta tres imágenes por fila y muestra faltantes.'],
      ['5. Después de ordenar o filtrar, vuelve a ejecutar la macro para reajustar las imágenes.'],
      ['Las fotos son vínculos locales: al compartir o mover, conserva libro y fotos juntos.'],
      ['No habilites todas las macros ni el acceso programático al proyecto VBA.'],
      ['Con el modo Excel local marcado, Fotos Actividades descarga sólo los IDs del último reporte exportado con los filtros actuales.'],
      ['Las fotos faltantes se reportan, no se inventan. Reutiliza las fotos locales sin descargarlas de nuevo.'],
      ['La primera importación del módulo requiere Excel de escritorio; el navegador no compila VBA.']
    ]);
    instructions['!cols'] = [{ wch: 115 }, { wch: 16 }, { wch: 16 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(book, instructions, 'Instrucciones');
    book.Props = { Title: 'Fredinero · ' + type + ' · Evidencias locales', Author: 'Fredinero', Subject: 'Libro sin fotos incrustadas ni conexiones externas' };
    return book;
  }
  async function createPackage(options) {
    const { XLSX, JSZip, basSource, instructionsSource, type, criteria = {} } = options;
    if (typeof JSZip !== 'function' || !basSource || !instructionsSource) throw new Error('No están disponibles las instrucciones o el módulo local.');
    if (!/^Attribute VB_Name = "FredineroEvidencias"/m.test(basSource)) throw new Error('El módulo de evidencias no es válido.');
    const book = buildWorkbook(XLSX, options);
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : 'sin_fecha';
    const base = 'actividades_' + type.toLowerCase() + '_' + validDate(criteria.startValue) + '_a_' + validDate(criteria.endValue) + '_local';
    const zip = new JSZip();
    zip.file(base + '.xlsx', XLSX.write(book, { bookType: 'xlsx', type: 'array', compression: true }));
    zip.file('FredineroEvidencias.bas', basSource.replace(/\r?\n/g, '\r\n'));
    zip.file('INSTRUCCIONES.txt', instructionsSource.replace(/\r?\n/g, '\r\n'));
    return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), filename: base + '.zip' };
  }
  return Object.freeze({ photoFilename, photoCandidates, buildWorkbook, createPackage, evidenceHeaders });
});
