/* Local-only XLSX preview. This module never renders HTML or writes to Firebase.
 * API: parseWorkbook(XLSX, ArrayBuffer|ArrayBufferView, knownPlazas?)
 *      validateRows([{plaza, id, name, rowNumber?}], knownPlazas?)
 * knownPlazas: array/Set of canonical keys, or object whose own keys are canonical.
 * Omitted knownPlazas uses DEFAULT_PLAZAS; an explicit empty collection allows none.
 * Text names/IDs are trimmed, never case-converted. Numeric IDs must be safe integers.
 * Preview: {valid, rows, errors, counts, sheetName}. All returned objects are frozen.
 * counts: totalRows (nonempty), validRows, invalidRows, emptyRows, duplicateRows,
 *         plazas (distinct plazas among valid rows). Any error blocks the entire import.
 * Duplicate keys exclude ALL participating rows, even if one has another error.
 * Workbook headers are trimmed/case-insensitive; only PLAZA, ID, NOMBRE are allowed.
 * Blank sheets/rows and purely formatted blank cells are ignored. The first nonempty
 * row is the header. Workbook rowNumber is the original 1-based Excel row number.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FredineroDistributors = factory();
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var DEFAULT_PLAZAS = Object.freeze([
    'TAMPICO', 'MADERO', 'MANTE', 'POZA', 'TUXPAN', 'PAPANTLA', 'VALLES',
    'XALAPA', 'SALTILLO', 'CHIHUAHUA', 'ADMINISTRATIVO'
  ]);
  var constants = Object.freeze({
    MAX_ROWS: 10000,
    MAX_BYTES: 10 * 1024 * 1024,
    MAX_NAME_LENGTH: 250, // JavaScript UTF-16 code units, after trimming.
    MAX_KEY_BYTES: 768,
    DEFAULT_PLAZAS: DEFAULT_PLAZAS
  });
  var CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
  var INVALID_KEY = /[.#$\[\]\/\u0000-\u001f\u007f-\u009f]/;
  var DANGEROUS = /^(?:__proto__|constructor|prototype)$/i;
  var ALIASES = new Map([
    ['POZA RICA', 'POZA'], ['CIUDAD MADERO', 'MADERO'],
    ['CIUDAD VALLES', 'VALLES'], ['EL MANTE', 'MANTE']
  ]);

  function byteLength(text) {
    var bytes = 0;
    for (var char of text) {
      var code = char.codePointAt(0);
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    }
    return bytes;
  }

  function keyError(text) {
    if (!text) return 'es obligatorio';
    if (INVALID_KEY.test(text)) return 'contiene caracteres no permitidos en claves Firebase';
    if (DANGEROUS.test(text)) return 'es una clave peligrosa';
    if (/[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/.test(text)) {
      return 'contiene Unicode inválido';
    }
    if (byteLength(text) > constants.MAX_KEY_BYTES) return 'excede 768 bytes';
    return null;
  }

  function blank(value) {
    return value == null || (typeof value === 'string' && !CONTROL.test(value) && value.trim() === '');
  }

  function plazaKeys(knownPlazas) {
    var values;
    if (knownPlazas === undefined) values = DEFAULT_PLAZAS;
    else if (Array.isArray(knownPlazas)) values = knownPlazas;
    else if (knownPlazas instanceof Set) values = Array.from(knownPlazas);
    else if (knownPlazas && typeof knownPlazas === 'object' &&
             (Object.getPrototypeOf(knownPlazas) === Object.prototype || Object.getPrototypeOf(knownPlazas) === null)) {
      values = Object.keys(knownPlazas);
    } else throw new Error('knownPlazas debe ser un array, Set u objeto de claves canónicas');
    var keys = new Set();
    values.forEach(function (value) {
      if (typeof value !== 'string' || CONTROL.test(value) || keyError(value.trim())) {
        throw new Error('knownPlazas contiene una clave inválida');
      }
      var key = value.trim().toUpperCase();
      if (ALIASES.has(key)) throw new Error('knownPlazas debe contener claves canónicas, no aliases');
      keys.add(key);
    });
    return keys;
  }

  function error(rowNumber, message) {
    return Object.freeze({ rowNumber: rowNumber, message: message });
  }

  function preview(rows, errors, total, empty, duplicates, sheetName) {
    var frozenRows = rows.map(function (row) { return Object.freeze(row); });
    return Object.freeze({
      valid: errors.length === 0,
      rows: Object.freeze(frozenRows),
      errors: Object.freeze(errors.map(function (entry) {
        return Object.isFrozen(entry) ? entry : error(entry.rowNumber, entry.message);
      })),
      counts: Object.freeze({
        totalRows: total,
        validRows: frozenRows.length,
        invalidRows: Math.max(0, total - frozenRows.length),
        emptyRows: empty,
        duplicateRows: duplicates,
        plazas: new Set(frozenRows.map(function (row) { return row.plaza; })).size
      }),
      sheetName: sheetName || null
    });
  }

  function failed(message, rowNumber, total, empty, sheetName) {
    return preview([], [error(rowNumber == null ? null : rowNumber, message)], total || 0, empty || 0, 0, sheetName);
  }

  function validateRows(input, knownPlazas) {
    if (!Array.isArray(input)) return failed('Las filas deben ser un array de objetos');
    var keys;
    try { keys = plazaKeys(knownPlazas); }
    catch (err) { return failed(err.message); }
    var entries = [], groups = new Map(), errors = [], empty = 0;
    for (var index = 0; index < input.length; index += 1) {
      var source = input[index];
      if (source == null) { empty += 1; continue; }
      var isObject = typeof source === 'object' && !Array.isArray(source);
      if (isObject && blank(source.plaza) && blank(source.id) && blank(source.name) && !source._cellErrors) {
        empty += 1; continue;
      }
      var rowNumber = isObject && Number.isSafeInteger(source.rowNumber) && source.rowNumber > 0
        ? source.rowNumber : index + 2;
      var entry = { rowNumber: rowNumber, messages: [], plaza: null, id: null, name: null };
      entries.push(entry);
      if (entries.length > constants.MAX_ROWS) {
        return failed('Máximo 10000 filas con datos; no se puede importar este archivo', rowNumber, entries.length, empty);
      }
      if (!isObject) { entry.messages.push('La fila debe ser un objeto {plaza, id, name}'); continue; }
      // Internal workbook errors are kept alongside field validation, not rendered as HTML.
      if (Array.isArray(source._cellErrors)) entry.messages = source._cellErrors.slice();
      if (typeof source.plaza !== 'string' || CONTROL.test(source.plaza)) {
        entry.messages.push('PLAZA debe ser texto sin caracteres de control');
      } else {
        var plaza = source.plaza.trim().toUpperCase();
        var plazaIssue = keyError(plaza);
        if (plazaIssue) entry.messages.push('PLAZA ' + plazaIssue);
        else {
          plaza = ALIASES.get(plaza) || plaza;
          if (!keys.has(plaza)) entry.messages.push('PLAZA desconocida: ' + source.plaza.trim());
          else entry.plaza = plaza;
        }
      }
      var id = source.id;
      if (typeof id === 'number') {
        if (!Number.isSafeInteger(id)) entry.messages.push('ID numérico debe ser un entero seguro, sin decimales');
        else id = String(id);
      } else if (typeof id !== 'string') entry.messages.push('ID debe ser texto o un entero seguro');
      if (typeof id === 'string') {
        // Validate before trimming too: tabs/newlines cannot disappear into a valid key.
        var idIssue = CONTROL.test(id) ? 'contiene caracteres de control' : keyError(id.trim());
        if (idIssue) entry.messages.push('ID ' + idIssue);
        else entry.id = id.trim();
      }
      if (typeof source.name !== 'string') entry.messages.push('NOMBRE debe ser texto');
      else if (CONTROL.test(source.name)) entry.messages.push('NOMBRE contiene caracteres de control');
      else {
        var name = source.name.trim();
        if (!name) entry.messages.push('NOMBRE es obligatorio');
        else if (name.length > constants.MAX_NAME_LENGTH) entry.messages.push('NOMBRE excede 250 caracteres');
        else entry.name = name;
      }
      if (entry.plaza !== null && entry.id !== null) {
        var pair = JSON.stringify([entry.plaza, entry.id]);
        if (!groups.has(pair)) groups.set(pair, []);
        groups.get(pair).push(entry);
      }
    }
    var duplicateRows = 0;
    groups.forEach(function (group) {
      if (group.length < 2) return;
      duplicateRows += group.length;
      group.forEach(function (entry) {
        entry.messages.push('Duplicado PLAZA + ID (' + entry.plaza + ', ' + entry.id +
          '), primera fila ' + group[0].rowNumber + '; ' + group.length + ' coincidencias');
      });
    });
    var rows = [];
    entries.forEach(function (entry) {
      if (entry.messages.length) entry.messages.forEach(function (message) { errors.push(error(entry.rowNumber, message)); });
      else rows.push({ plaza: entry.plaza, id: entry.id, name: entry.name, rowNumber: entry.rowNumber });
    });
    return preview(rows, errors, entries.length, empty, duplicateRows);
  }

  function cellHasData(cell) {
    if (!cell) return false;
    if (typeof cell !== 'object') return !blank(cell);
    return cell.f != null || cell.F != null || cell.t === 'e' || !blank(cell.v);
  }

  function cellValue(XLSX, cell, field, messages) {
    if (!cell) return undefined;
    if (typeof cell !== 'object') { messages.push(field + ': celda inválida'); return undefined; }
    if (cell.f != null || cell.F != null) {
      messages.push(field + ': no se permiten fórmulas'); return undefined;
    }
    if (cell.t === 'e') { messages.push(field + ': no se permiten celdas de error'); return undefined; }
    if (blank(cell.v)) return undefined;
    if (field === 'ID' && (cell.t === 'n' || typeof cell.v === 'number')) {
      if (!Number.isSafeInteger(cell.v)) {
        messages.push('ID numérico debe ser un entero seguro, sin decimales'); return undefined;
      }
      try {
        // SheetJS 0.18.5 returns cached .w first. Recompute from .v and .z instead.
        var formatSource = Object.assign({}, cell);
        delete formatSource.w;
        var formatted = XLSX.utils.format_cell(formatSource);
        if (typeof formatted !== 'string' || !/^-?\d+$/.test(formatted)) {
          messages.push('ID numérico no admite exponentes, decimales ni formatos no enteros'); return undefined;
        }
        return formatted;
      } catch (_) { messages.push('ID: no se pudo formatear la celda numérica'); return undefined; }
    }
    if (cell.t !== 's' && cell.t !== 'str' && cell.t !== undefined) {
      messages.push(field + ': debe ser una celda de texto'); return undefined;
    }
    return cell.v;
  }

  function parseWorkbook(XLSX, arrayBuffer, knownPlazas) {
    var view;
    if (Object.prototype.toString.call(arrayBuffer) === '[object ArrayBuffer]') view = new Uint8Array(arrayBuffer);
    else if (ArrayBuffer.isView(arrayBuffer)) view = new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
    else return failed('El archivo debe proporcionarse como ArrayBuffer o vista de bytes');
    if (!view.byteLength) return failed('El archivo está vacío');
    if (view.byteLength > constants.MAX_BYTES) return failed('El archivo excede el máximo de 10 MiB');
    if (!XLSX || typeof XLSX.read !== 'function' || !XLSX.utils ||
        typeof XLSX.utils.decode_cell !== 'function' || typeof XLSX.utils.format_cell !== 'function') {
      return failed('SheetJS XLSX y sus utilidades son obligatorios');
    }
    try {
      plazaKeys(knownPlazas);
      var workbook = XLSX.read(view, {
        type: 'array', cellFormula: true, cellNF: true, cellText: true,
        cellDates: false, dense: false
      });
      if (!workbook || !Array.isArray(workbook.SheetNames) || !workbook.Sheets ||
          new Set(workbook.SheetNames).size !== workbook.SheetNames.length) {
        return failed('El libro no tiene una estructura válida');
      }
      var sheets = [];
      for (var sheetName of workbook.SheetNames) {
        var sheet = workbook.Sheets[sheetName];
        if (typeof sheetName !== 'string' || !Object.prototype.hasOwnProperty.call(workbook.Sheets, sheetName) ||
            !sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return failed('Hoja inválida en el libro');
        var rowMap = new Map();
        for (var address of Object.keys(sheet)) {
          if (address.charAt(0) === '!' || !cellHasData(sheet[address])) continue;
          if (!/^[A-Z]+[1-9]\d*$/.test(address)) return failed('Dirección de celda inválida en ' + sheetName);
          var position = XLSX.utils.decode_cell(address);
          if (!position || !Number.isInteger(position.r) || !Number.isInteger(position.c) ||
              position.r < 0 || position.r >= 1048576 || position.c < 0 || position.c >= 16384) {
            return failed('Dirección de celda fuera de rango en ' + sheetName);
          }
          if (!rowMap.has(position.r)) rowMap.set(position.r, new Map());
          rowMap.get(position.r).set(position.c, sheet[address]);
          if (rowMap.size > constants.MAX_ROWS + 1) {
            return failed('Máximo 10000 filas con datos; no se puede importar este archivo', position.r + 1, rowMap.size - 1, 0, sheetName);
          }
        }
        if (rowMap.size) sheets.push({ name: sheetName, rows: rowMap });
      }
      if (sheets.length !== 1) return failed('El libro debe contener exactamente una hoja con datos');
      var dataSheet = sheets[0];
      var rowIndices = Array.from(dataSheet.rows.keys()).sort(function (a, b) { return a - b; });
      var headerIndex = rowIndices.shift();
      var headerCells = dataSheet.rows.get(headerIndex);
      var headers = new Map(), headerErrors = [];
      headerCells.forEach(function (cell, column) {
        var messages = [];
        var value = cellValue(XLSX, cell, 'Encabezado', messages);
        messages.forEach(function (message) { headerErrors.push(error(headerIndex + 1, message)); });
        var label = typeof value === 'string' && !CONTROL.test(value) ? value.trim().toUpperCase() : '';
        if (!['PLAZA', 'ID', 'NOMBRE'].includes(label) || Array.from(headers.values()).includes(label)) {
          headerErrors.push(error(headerIndex + 1, 'Encabezados inválidos: se requieren sólo PLAZA, ID y NOMBRE, sin duplicados'));
        } else headers.set(column, label);
      });
      if (headers.size !== 3 || headerCells.size !== 3) {
        headerErrors.push(error(headerIndex + 1, 'Se requieren exactamente los tres encabezados PLAZA, ID y NOMBRE'));
      }
      if (headerErrors.length) return preview([], headerErrors, rowIndices.length, 0, 0, dataSheet.name);
      var input = rowIndices.map(function (rowIndex) {
        var cells = dataSheet.rows.get(rowIndex), messages = [];
        var row = { rowNumber: rowIndex + 1 };
        headers.forEach(function (label, column) {
          var field = label === 'NOMBRE' ? 'name' : label.toLowerCase();
          row[field] = cellValue(XLSX, cells.get(column), label, messages);
        });
        cells.forEach(function (cell, column) {
          if (!headers.has(column)) {
            messages.push('La fila tiene datos fuera de las columnas PLAZA, ID y NOMBRE');
            cellValue(XLSX, cell, 'Columna adicional', messages);
          }
        });
        if (messages.length) row._cellErrors = messages;
        return row;
      });
      var result = validateRows(input, knownPlazas);
      var emptyRows = rowIndices.length ? rowIndices[rowIndices.length - 1] - headerIndex - rowIndices.length : 0;
      if (!rowIndices.length) return failed('La hoja no contiene filas de distribuidoras', headerIndex + 1, 0, 0, dataSheet.name);
      return preview(result.rows, result.errors, result.counts.totalRows, emptyRows + result.counts.emptyRows,
        result.counts.duplicateRows, dataSheet.name);
    } catch (_) {
      return failed('No se pudo leer o validar el archivo XLSX');
    }
  }

  return Object.freeze({ parseWorkbook: parseWorkbook, validateRows: validateRows, constants: constants });
}));
