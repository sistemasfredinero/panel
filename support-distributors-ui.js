/* Interfaz del catálogo: ninguna lectura de Firebase al abrir o revisar XLSX. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./support-distributors.js'));
  else root.FredineroDistributorsUI = factory(root.FredineroDistributors);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  function mount(options) {
    const { document, getCurrentUser, isAuthorized, importRow, knownPlazas } = options;
    const node = id => document.getElementById(id);
    const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let generation = 0, preview = null, busy = false, preparedBy = null;
    const message = (text, error = false) => {
      const target = node('supportDistributorsStatus');
      if (target) { target.textContent = text; target.style.color = error ? '#B91C1C' : '#14532D'; }
    };
    function controls() {
      const check = node('supportDistributorsCheck');
      const save = node('supportDistributorsSave');
      const file = node('supportDistributorsFile');
      if (check) check.disabled = busy || !isAuthorized();
      if (save) save.disabled = busy || !isAuthorized() || !preview?.valid || preparedBy !== getCurrentUser();
      if (file) file.disabled = busy;
    }
    function reset() {
      generation++;
      preview = null; preparedBy = null; busy = false;
      const target = node('supportDistributorsPreview');
      if (target) target.innerHTML = '';
      const file = node('supportDistributorsFile');
      if (file) file.value = '';
      const confirmed = node('supportDistributorsConfirmed');
      if (confirmed) confirmed.checked = false;
      message('Selecciona un layout y pulsa Revisar. Abrir esta sección no consulta Firebase.');
      controls();
    }
    function changed() {
      generation++; preview = null; preparedBy = null;
      const target = node('supportDistributorsPreview');
      if (target) target.innerHTML = '';
      const confirmed = node('supportDistributorsConfirmed');
      if (confirmed) confirmed.checked = false;
      message('Archivo cambiado. Pulsa Revisar layout; aún no se ha escrito nada.');
      controls();
    }
    async function check() {
      if (busy || !isAuthorized()) return;
      const file = node('supportDistributorsFile')?.files?.[0];
      if (!file || !/\.xlsx$/i.test(file.name)) { message('Selecciona un archivo .xlsx.', true); return; }
      if (file.size > core.constants.MAX_BYTES) { message('El archivo supera 10 MiB. Divide el layout.', true); return; }
      const user = getCurrentUser(), run = ++generation;
      preview = null; preparedBy = null; busy = true; controls();
      message('Validando el archivo localmente. No se consulta Firebase.');
      const active = () => run === generation && getCurrentUser() === user && isAuthorized();
      try {
        const bytes = await file.arrayBuffer();
        if (!active()) return;
        const result = core.parseWorkbook(options.getXLSX(), bytes, knownPlazas);
        if (!active()) return;
        preview = result; preparedBy = user;
        const target = node('supportDistributorsPreview');
        if (target) {
          const rows = result.rows.slice(0, 100).map(row => `<tr><td style="padding:7px">${escape(row.rowNumber)}</td><td style="padding:7px">${escape(row.plaza)}</td><td style="padding:7px">${escape(row.id)}</td><td style="padding:7px">${escape(row.name)}</td></tr>`).join('');
          const plazaCounts = {};
          result.rows.forEach(row => { plazaCounts[row.plaza] = (plazaCounts[row.plaza] || 0) + 1; });
          const errors = result.errors.slice(0, 50).map(item => `<li>Fila ${escape(item.rowNumber)}: ${escape(item.message)}</li>`).join('');
          target.innerHTML = `<p><b>${result.rows.length} distribuidora(s) validada(s).</b> Plazas: ${Object.entries(plazaCounts).map(([plaza, count]) => `${escape(plaza)} (${escape(count)})`).join(', ') || '—'}.</p>${errors ? `<div style="color:#B91C1C"><b>Corrige todos los errores antes de importar (${result.errors.length}).</b><ul>${errors}</ul></div>` : ''}<div style="overflow:auto;max-height:390px;border:1px solid #CBD5E1;border-radius:8px"><table style="width:100%;text-align:left;border-collapse:collapse;background:#fff"><thead><tr><th style="padding:7px">Fila</th><th style="padding:7px">PLAZA</th><th style="padding:7px">ID</th><th style="padding:7px">NOMBRE</th></tr></thead><tbody>${rows}</tbody></table></div><p style="font-size:12px">Vista previa: primeras 100 filas. El guardado incluye las ${result.rows.length} filas validadas. POZA RICA se guarda como POZA, usando la clave de la operación.</p>`;
        }
        message(result.valid ? 'Layout válido. Revisa la vista previa y confirma antes de Importar. No se han realizado lecturas ni escrituras de Firebase.' : 'Layout bloqueado: ningún registro se guardará hasta corregir todos los errores.', !result.valid);
      } catch (error) {
        if (active()) message(error.message || 'No se pudo leer el archivo .xlsx.', true);
      } finally { if (run === generation) { busy = false; controls(); } }
    }
    async function save() {
      if (busy || !isAuthorized() || !preview?.valid || preparedBy !== getCurrentUser()) return;
      if (!node('supportDistributorsConfirmed')?.checked) { message('Confirma que revisaste las filas y las plazas.', true); return; }
      const user = getCurrentUser(), run = generation, rows = preview.rows;
      const active = () => {
        if (run !== generation || user !== getCurrentUser() || !isAuthorized()) throw new Error('La sesión o el archivo cambió; no se enviarán nuevas filas.');
      };
      busy = true; controls();
      let offset = 0, created = 0, existing = 0, failed = 0, cancelled = false;
      const failures = [];
      message('Importando únicamente las rutas PLAZA/ID revisadas; los IDs existentes se conservan.');
      try {
        await Promise.all(Array.from({ length: Math.min(6, rows.length) }, async () => {
          while (offset < rows.length) {
            try { active(); } catch { cancelled = true; return; }
            const row = rows[offset++];
            try {
              const committed = await importRow(row, active);
              if (committed) created++; else existing++;
            } catch (error) {
              failed++;
              failures.push(`${row.plaza}/${row.id}: ${error.code || error.message || 'No confirmado'}`);
              // Fallo: detener filas nuevas. Las ya enviadas pueden completarse;
              // nunca reintentar ni sobrescribir automáticamente.
              cancelled = true; offset = rows.length;
            }
            if (run === generation && user === getCurrentUser()) message(`Confirmadas: ${created}. IDs existentes conservados: ${existing}. No confirmadas: ${failed}.`);
          }
        }));
        if (run !== generation || user !== getCurrentUser()) return;
        message(`${cancelled ? 'Importación detenida; no es un lote atómico. ' : 'Importación terminada. '}${created} creadas; ${existing} IDs existentes conservados; ${failed} no confirmadas. No se eliminó ni sobrescribió ningún ID.${failed ? ' Revisa Firebase y vuelve a revisar el layout antes de reintentar manualmente.' : ''}`, failed > 0);
        const target = node('supportDistributorsPreview');
        if (failures.length && target) target.innerHTML += `<ul style="color:#B91C1C">${failures.slice(0, 25).map(text => `<li>${escape(text)}</li>`).join('')}</ul>`;
        preview = null; preparedBy = null;
      } finally { if (run === generation) { busy = false; controls(); } }
      return { created, existing, failed, cancelled };
    }
    function downloadLayout() {
      if (!isAuthorized()) return;
      const XLSX = options.getXLSX();
      if (!XLSX?.utils) { message('SheetJS no está disponible. Recarga el panel.', true); return; }
      const book = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([['PLAZA', 'ID', 'NOMBRE']]);
      sheet['!cols'] = [{ wch: 22 }, { wch: 18 }, { wch: 45 }];
      XLSX.utils.book_append_sheet(book, sheet, 'Distribuidoras');
      XLSX.writeFile(book, 'Layout_Distribuidoras.xlsx', { compression: true });
    }
    node('supportDistributorsFile')?.addEventListener('change', changed);
    node('supportDistributorsCheck')?.addEventListener('click', check);
    node('supportDistributorsSave')?.addEventListener('click', save);
    node('supportDistributorsLayout')?.addEventListener('click', downloadLayout);
    reset();
    return { reset, changed, check, save, downloadLayout };
  }
  return Object.freeze({ mount });
});
