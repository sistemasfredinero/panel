/* Reporte local: ninguna lectura Firebase, fotografía, token ni macro ejecutada en navegador. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FredineroLocalEvidence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const TYPES = ['GENERAL', 'COBRANZA', 'PROSPECCION'];
  const MAX_ROWS = 1048576, MAX_COLUMNS = 16384, MAX_CELL_TEXT = 32767;
  const evidenceHeaders = ['ID de actividad', 'Plaza', 'Nombre de usuario', 'Tipo', 'Gestión', 'Fecha', 'Evidencia fotográfica', 'Estado de evidencia'];
  const historyHeaders = ['ID de actividad', 'Ruta de actividad', 'Clave del movimiento', 'Detalle completo (JSON original)', 'Parte', 'Total de partes'];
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
  function textSheet(XLSX, matrix, name) {
    if (matrix.length > MAX_ROWS) throw new Error('La hoja ' + name + ' supera el límite de 1048576 filas de Excel. Reduce el rango; no se generó un reporte parcial.');
    // Todas las entradas son texto explícito; nunca convertir comentarios en fórmulas.
    const values = matrix.map((row, r) => {
      if (row.length > MAX_COLUMNS) throw new Error('La hoja ' + name + ' supera el límite de 16384 columnas de Excel. Reduce el reporte.');
      return row.map((value, c) => {
        const text = asText(value);
        if (text.length > MAX_CELL_TEXT) throw new Error('La hoja ' + name + ', fila ' + (r + 1) + ', columna ' + (c + 1) + ' supera 32767 caracteres por celda de Excel. Reduce el contenido o el rango; no se truncó ni generó un reporte parcial.');
        return text;
      });
    });
    const sheet = XLSX.utils.aoa_to_sheet(values);
    for (const address of Object.keys(sheet)) {
      if (address[0] === '!') continue;
      sheet[address].t = 's';
      delete sheet[address].f;
      delete sheet[address].l;
    }
    return sheet;
  }
  function historyRows(records) {
    const capacityError = () => new Error('Bitacora supera el límite de 1048576 filas de Excel (incluido el encabezado y los fragmentos JSON). Reduce el rango; no se truncó ni generó un reporte parcial.');
    let minimumRows = 1;
    const sources = records.map(record => {
      const history = record.historial_expediente;
      // No se consultan expedientes raíz, cachés, fotos ni registros fuera de records.
      // Claves e índices originales, incluidos valores simples, nulos y arreglos anidados.
      const keys = history === undefined || history === null ? [] : typeof history === 'object' ? Object.keys(history) : [''];
      minimumRows += keys.length;
      if (minimumRows > MAX_ROWS) throw capacityError();
      return { record, history, keys };
    });
    const rows = [historyHeaders];
    sources.forEach(({ record, history, keys }) => {
      keys.forEach(key => {
        let json;
        try {
          const value = typeof history === 'object' ? history[key] : history;
          json = JSON.stringify(value, (field, item) => {
            if (['undefined', 'function', 'symbol', 'bigint'].includes(typeof item) || (typeof item === 'number' && !Number.isFinite(item))) throw new Error('valor no representable en JSON');
            return item;
          });
          if (json === undefined) throw new Error('valor no representable en JSON');
        } catch (error) {
          throw new Error('No se pudo conservar el JSON original de Bitacora para la actividad ' + record.id + ', movimiento ' + key + '. No se generó un reporte parcial.');
        }
        const parts = [];
        for (let start = 0; start < json.length;) {
          let end = Math.min(start + MAX_CELL_TEXT, json.length);
          // No separar un par sustituto UTF-16 (p. ej. emoji) entre dos celdas.
          if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1]) && /[\uDC00-\uDFFF]/.test(json[end])) end--;
          parts.push(json.slice(start, end));
          start = end;
        }
        if (rows.length + parts.length > MAX_ROWS) throw capacityError();
        parts.forEach((part, index) => rows.push([record.id, record._activity_path || 'gestor_activities/' + record.id, key, part, String(index + 1), String(parts.length)]));
      });
    });
    return rows;
  }
  function buildWorkbook(XLSX, options) {
    const { headers, rows, records, type, criteria = {} } = options;
    if (!XLSX || !XLSX.utils || !TYPES.includes(type)) throw new Error('No se pudo preparar el libro local.');
    if (!Array.isArray(headers) || !Array.isArray(rows) || !Array.isArray(records) || rows.length !== records.length) throw new Error('El reporte y su evidencia no coinciden.');
    if (rows.length >= MAX_ROWS || headers.length > MAX_COLUMNS) throw new Error('El reporte supera la capacidad de una hoja de Excel. Reduce el rango.');
    const ids = new Set();
    const windowsIds = new Set();
    records.forEach(record => {
      const id = validId(record.id);
      if (ids.has(id)) throw new Error('ID de actividad duplicado; no se generó un reporte parcial.');
      if (windowsIds.has(id.toLowerCase())) throw new Error('Hay IDs que sólo difieren en mayúsculas; Windows podría confundir sus fotos. Exporta estos registros por separado.');
      ids.add(id);
      windowsIds.add(id.toLowerCase());
    });
    const movements = historyRows(records);
    const book = XLSX.utils.book_new();
    const main = textSheet(XLSX, [headers, ...rows], 'Registros');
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
    const evidence = textSheet(XLSX, [evidenceHeaders, ...evidenceRows], 'Evidencias');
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
      ['La primera importación del módulo requiere Excel de escritorio; el navegador no compila VBA.'],
      ['Unidad: una actividad por ID en Registros y Evidencias. Bitacora conserva los movimientos del historial de cada actividad seleccionada; no aumenta el contador de actividades.'],
      ['El historial disponible de las actividades seleccionadas puede incluir movimientos de otras fechas; no se filtra ni se consultan expedientes fuera de la selección.'],
      ['JSON largo en Bitacora: concatena Detalle completo (JSON original) por Parte, para el mismo ID de actividad y Clave del movimiento, antes de leer el JSON. Total de partes indica los fragmentos.'],
      ['Los límites de Excel se validan: Bitacora fragmenta JSON de más de 32767 caracteres; otras celdas demasiado largas o demasiadas filas provocan un error explícito, nunca recortes silenciosos.']
    ], 'Instrucciones');
    instructions['!cols'] = [{ wch: 115 }, { wch: 16 }, { wch: 16 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(book, instructions, 'Instrucciones');
    const history = textSheet(XLSX, movements, 'Bitacora');
    history['!cols'] = [{ wch: 28 }, { wch: 55 }, { wch: 30 }, { wch: 100 }, { wch: 10 }, { wch: 16 }];
    history['!autofilter'] = { ref: history['!ref'] };
    XLSX.utils.book_append_sheet(book, history, 'Bitacora');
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
