'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function fn(name) {
  const match = html.match(new RegExp(`^  (?:async )?function ${name}\\([^\\n]*\\) \\{(?:[^\\n]*\\}$|\\n[\\s\\S]*?^  \\})`, 'm'));
  assert.ok(match,name);return match[0];
}
function harness({ clipboard, signedIn = true } = {}) {
  const nodes = new Map(), copies = [], prompts = [];
  const user = { uid: 'fixture-uid' };
  const ctx = vm.createContext({
    window: { prompt: (label,value)=>prompts.push(value) }, auth: { currentUser: signedIn ? user : null },
    navigator: { clipboard: clipboard === false ? undefined : { writeText: async value => { if (typeof clipboard === 'function') await clipboard(value); copies.push(value); } } },
    document: { getElementById(id) { if (!nodes.has(id)) nodes.set(id,{innerHTML:'',textContent:'',style:{},removeAttribute(){},classList:{add(){}}});return nodes.get(id); } },
    activityCategory: record => record.tipo, prospectWorkflowLabel: record => record.estado_expediente || 'Etapa',
    prospectHistoryDetails: () => [], prospectHistoryDisplayLabel: entry => entry.etapa || 'Cambio', prospectClosureData: () => null,
    formatDate: value => String(value), activityCreatedTimestamp: record => record.created_at || 0,
    get() { throw new Error('This display-only change must not query Firebase'); }, update() { throw new Error('Must not write Firebase'); },
  });
  const copier=html.match(/^  window\.copyActivityFirebasePath = async function\([^\n]*\) \{\n[\s\S]*?^  \};/m);
  assert.ok(copier);
  vm.runInContext(['activityRecordPath','activityText','activityFirebasePath','activityFirebasePathHtml','detailValue','detailRowsHtml','detailDateTime','paymentStepDetail','renderFullActivityDetail'].map(fn).join('\n')+'\n'+copier[0]+'\nglobalThis.api={activityFirebasePath,activityFirebasePathHtml,renderFullActivityDetail};',ctx);
  return {ctx,api:ctx.api,nodes,copies,prompts};
}
for(const base of ['','legacy/']) test(`detalle de actividad y cambios ${base || 'plano'} usa sus claves reales, no fechas o posiciones`,()=>{
  const h=harness();const route=`gestor_activities/${base}-root`;
  const record={id:'-root',_activity_path:route,tipo:'PROSPECCION',nombre_prospecto:'Caso de verificación',estado_expediente:'PENDIENTE_REVISION_CREDITO_RIESGO',created_at:1,
    historial_expediente:{'fecha_uid-original':{fecha:100,etapa:'Verificación'},'-push-real':{fecha:200,etapa:'Crédito y Riesgo'},invalid:null}};
  h.api.renderFullActivityDetail(record);const output=h.nodes.get('modalInfo').innerHTML;
  assert.ok(output.includes(`data-activity-firebase-path="${route}"`));
  assert.ok(output.includes(`${route}/historial_expediente/fecha_uid-original`));
  assert.ok(output.includes(`${route}/historial_expediente/-push-real`));
  assert.equal((output.match(/Ruta Firebase de este cambio/g)||[]).length,2);
  assert.ok(output.indexOf('/historial_expediente/-push-real')<output.indexOf('/historial_expediente/fecha_uid-original'));
  assert.ok(!output.includes('/historial_expediente/200'));
});
for(const tipo of ['GENERAL','COBRANZA']) test(`ruta disponible en detalle ${tipo} sin descargas extras`,()=>{
  const h=harness();h.api.renderFullActivityDetail({id:'-activity',tipo,created_at:1});
  assert.ok(h.nodes.get('modalInfo').innerHTML.includes('gestor_activities/-activity'));
});
test('clave de origen legada prevalece sobre el ID incluido y una ruta desconocida no se inventa',()=>{
  const h=harness();assert.equal(h.api.activityFirebasePath({id:'wrong',_activity_path:'gestor_activities/old-container/actual'}),'gestor_activities/old-container/actual');
  for(const source of ['users/u','gestor_activities','gestor_activities/a/b/c','gestor_activities/a?bad#','gestor_activities/a\\bad']) assert.equal(h.api.activityFirebasePath({id:'valid',_activity_path:source}),'');
  assert.equal(h.api.activityFirebasePath({}),'');
  assert.equal(h.api.activityFirebasePath({id:'valid'},'invalid/key'),'');
});
test('rutas con caracteres HTML válidos en Firebase se escapan al mostrar y en data attributes',()=>{
  const h=harness();const out=h.api.activityFirebasePathHtml({id:'<img onerror="bad()">'});
  assert.ok(out.includes('&lt;img'));assert.ok(out.includes('&quot;'));assert.ok(!out.includes('<img'));
});
test('copiar ruta de cambio utiliza clipboard, sin leer ni modificar registros',async()=>{
  const h=harness();const button={dataset:{activityFirebasePath:'gestor_activities/legacy/a/historial_expediente/k'},textContent:'Copiar ruta'};
  await h.ctx.window.copyActivityFirebasePath(button);assert.deepEqual(h.copies,[button.dataset.activityFirebasePath]);assert.equal(button.textContent,'Ruta copiada');
});
test('clipboard no disponible ofrece copia manual',async()=>{
  const h=harness({clipboard:false});const button={dataset:{activityFirebasePath:'gestor_activities/a'}};
  await h.ctx.window.copyActivityFirebasePath(button);assert.deepEqual(h.prompts,['gestor_activities/a']);
});
test('sin sesión o ruta alterada no copia',async()=>{
  const h=harness({signedIn:false});await h.ctx.window.copyActivityFirebasePath({dataset:{activityFirebasePath:'gestor_activities/a'}});assert.equal(h.copies.length,0);
  const active=harness();await active.ctx.window.copyActivityFirebasePath({dataset:{activityFirebasePath:'users/other'}});assert.equal(active.copies.length,0);
});
test('cambio de sesión durante copia no modifica la pantalla ni muestra fallback tardío',async()=>{
  let h;h=harness({clipboard:async()=>{h.ctx.auth.currentUser={uid:'new'};throw Error('blocked');}});
  const button={dataset:{activityFirebasePath:'gestor_activities/a'},textContent:'Copiar ruta'};
  await h.ctx.window.copyActivityFirebasePath(button);assert.equal(button.textContent,'Copiar ruta');assert.equal(h.prompts.length,0);
});
test('detalle no cambia los campos canónicos ni agrega consultas para resolver rutas',()=>{
  const h=harness();const record={id:'a',tipo:'PROSPECCION',historial_expediente:{actual:{fecha:1,etapa:'Pendiente'}}};const before=JSON.stringify(record);
  h.api.renderFullActivityDetail(record);assert.equal(JSON.stringify(record),before);
  for(const name of ['activityFirebasePath','activityFirebasePathHtml','renderFullActivityDetail']) assert.doesNotMatch(fn(name),/\b(?:get|update|set|fetch)\s*\(/);
});
