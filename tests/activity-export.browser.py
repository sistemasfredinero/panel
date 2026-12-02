#!/usr/bin/env python3
"""Prueba DOM/descarga real de los botones; fuente de datos simulada, toda red bloqueada.

La paginación y el recolector real se prueban por separado en activity-export-range.test.cjs.
"""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
html = (root / 'index.html').read_text()

def function(name):
    match = re.search(r'^  (?:async )?function ' + name + r'\([^\n]*\) \{(?:[^\n]*\}$|\n[\s\S]*?^  \})', html, re.M)
    assert match, name
    return match.group(0)

match = re.search(r'^  window\.exportActivitiesCsv = async function\([^\n]*\) \{\n[\s\S]*?^  \};', html, re.M)
assert match
functions = ['activityCanManageAll', 'activityIsAdministrative', 'activityCanExport', 'applyActivityPlazaAccess', 'setActivityModalVisibility', 'activityExportContextKey', 'setActivityExportProgress', 'setActivityExportBusy', 'activityExportTextRecord', 'activityExportCsvQ', 'activityExportValue', 'downloadActivitiesCsv', 'validateActivityExportProfile']
script = '''
const auth = {currentUser:{uid:'offline-synthetic',email:'soporte@fredinero.com'}};
let _activityProfile={rol:'ADMINISTRATIVO',plaza:'ADMINISTRATIVO'},_activityExportInFlight=false;
const database={};
function ref(_database,path){return path;}
async function get(path){return {val:()=>'ADMINISTRATIVO'};}
function normaliseActivityText(v){return String(v||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toUpperCase().trim();}
function activityCategoryLabel(v){return {GENERAL:'General',COBRANZA:'Cobranza',PROSPECCION:'Prospección'}[v];}
function currentActivityFilterCriteria(){
 const startValue=document.getElementById('activityStartDate').value,endValue=document.getElementById('activityEndDate').value;
 return {startValue,endValue,start:new Date(startValue+'T00:00:00').getTime(),end:new Date(endValue+'T23:59:59.999').getTime(),type:'',actions:new Set()};
}
function activityFilterSignature(v){return JSON.stringify({...v,actions:[...v.actions]});}
function csvQ(v){return '"'+String(v??'').replace(/"/g,'""')+'"';}
function activityCreatedTimestamp(v){return v.created_at;}
function formatRecordDateTime(v){return new Date(v).toISOString();}
const captureAt=new Date('2026-11-06T10:00:00').getTime();
const syntheticRows=['GENERAL','COBRANZA','PROSPECCION'].flatMap(tipo=>Array.from({length:200},(_,i)=>({
 id:'synthetic-'+tipo+'-'+i,_activity_path:'gestor_activities/synthetic-'+tipo+'-'+i,tipo,
 created_at:captureAt+i,actualizado_en:new Date('2026-11-08T10:00:00').getTime(),
 uid:'author-'+tipo+'-'+i,nombre_usuario:'Autor '+tipo+' '+i,
 nombre_contacto:'Prueba, sintética',comentarios:'Texto\\ncompleto',monto:i+1,
 ...(tipo==='PROSPECCION'?{
  expediente_prospeccion_id:'synthetic-PROSPECCION-'+(Math.floor(i/5)*5),
  seguimiento_de:i%5?'synthetic-PROSPECCION-'+(Math.floor(i/5)*5):'',
  numero_seguimiento:i%5,campo_intermedio:'Paso propio '+i,
  historial_expediente:Object.fromEntries(Array.from({length:i===0?5:1},(_,event)=>['evento_'+event,{fecha:captureAt+i+event,texto:'Historia propia '+i+'/'+event}]))
 }:{})
})));
async function loadActivityExportRecords(criteria,ensureActive){
 await new Promise(r=>setTimeout(r,150));ensureActive();
 return syntheticRows.filter(row=>row.tipo===criteria.type&&row.created_at>=criteria.start&&row.created_at<=criteria.end);
}
''' + '\n\n'.join(function(n) for n in functions) + '\n' + match.group(0)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    results = []
    for width in [1440, 768, 390]:
        context = browser.new_context(viewport={'width':width,'height':1000}, offline=True, accept_downloads=True)
        context.route('**/*', lambda route: route.abort())
        page = context.new_page()
        page.set_content(html, wait_until='domcontentloaded')
        page.evaluate("""() => {
 document.getElementById('loginOverlay').style.display='none';document.getElementById('app').style.display='block';
 document.getElementById('moduleLanding').style.display='none';document.getElementById('attendanceWorkspace').style.display='none';
 document.getElementById('activitiesSection').style.display='block';
 document.getElementById('activityStartDate').value='2026-11-01';document.getElementById('activityEndDate').value='2026-11-07';
} """)
        page.add_script_tag(content=script)
        page.evaluate('applyActivityPlazaAccess()')
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        exported_ids=[]
        for kind in ['GENERAL','COBRANZA','PROSPECCION']:
            with page.expect_download() as download_event:
                page.locator('#activityExport'+kind).click()
                assert page.locator('#activityExport'+kind).is_disabled()
            download=download_event.value
            data=Path(download.path()).read_text(encoding='utf-8-sig')
            import csv,io
            rows=list(csv.reader(io.StringIO(data)))
            assert len(rows)==201, (kind,len(rows))
            assert '200 registro(s)' in page.locator('#activityExportStatus').inner_text()
            assert not page.locator('#activityExport'+kind).is_disabled()
            assert download.suggested_filename==f'actividades_{kind.lower()}_2026-11-01_a_2026-11-07.csv'
            assert rows[1][rows[0].index('Tipo de actividad')]==kind
            by_id={row[rows[0].index('ID de actividad')]:row for row in rows[1:]}
            assert set(by_id)=={f'synthetic-{kind}-{i}' for i in range(200)}
            exported_ids.extend(by_id)
            for i in range(200):
                row=by_id[f'synthetic-{kind}-{i}']
                assert row[rows[0].index('_activity_path')]==f'gestor_activities/synthetic-{kind}-{i}'
                assert row[rows[0].index('UID')]==f'author-{kind}-{i}'
                assert row[rows[0].index('Nombre de usuario')]==f'Autor {kind} {i}'
                if kind=='PROSPECCION':
                    assert row[rows[0].index('campo_intermedio')]==f'Paso propio {i}'
                    history=json.loads(row[rows[0].index('historial_expediente')])
                    assert len(history)==(5 if i==0 else 1)
                    assert history['evento_0']['texto']==f'Historia propia {i}/0'
            assert page.locator('#activityExportStatus').inner_text().startswith('Exportación completa: 200 registro(s)')
        assert len(exported_ids)==len(set(exported_ids))==600
        assert not errors,errors
        results.append({'width':width,'buttons':3,'records_per_csv':200,'exact_union_ids':len(set(exported_ids)),'prospect_files':40,'steps_per_file':5,'single_id_history_entries':5,'errors':errors})
        context.close()
    browser.close()
    print(json.dumps({'results':results,'network':'offline + route abort','data':'synthetic; no Firebase, writes or notices','coverage':'actual onclick, export action, CSV and downloads; collector covered by Node tests'},ensure_ascii=False,indent=2))
