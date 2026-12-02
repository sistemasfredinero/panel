#!/usr/bin/env python3
"""QA de los controles y descargas reales: datos sintéticos; red bloqueada.

Ejecutar también en namespace sin red. No ejecuta Firebase ni el módulo principal.
La paginación/alcance real del recolector se comprueba en activity-export-range.test.cjs.
"""
import base64
import io
import json
import os
import re
import zipfile
from pathlib import Path

from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / 'index.html').read_text()
XLSX = Path(os.environ.get('XLSX_LOCAL', '/home/ubuntu/panel-colaboradores-20261128/xlsx.full.min.js'))
JSZIP = Path(os.environ.get('JSZIP_LOCAL', '/home/ubuntu/qa-excel-local-tools/node_modules/jszip/dist/jszip.min.js'))
OUT = Path(os.environ.get('QA_OUTPUT', '/home/ubuntu/qa-excel-local'))
OUT.mkdir(parents=True, exist_ok=True)

def function(name):
    match = re.search(r'^  (?:async )?function ' + name + r'\([^\n]*\) \{(?:[^\n]*\}$|\n[\s\S]*?^  \})', HTML, re.M)
    assert match, name
    return match.group(0)

def action(name):
    match = re.search(r'^  window\.' + name + r' = (?:async )?function\([^\n]*\) \{(?:[^\n]*\};$|\n[\s\S]*?^  \};)', HTML, re.M)
    assert match, name
    return match.group(0)

SOURCES = {name: (ROOT / 'excel-local' / name).read_text() for name in ['FredineroEvidencias.bas', 'INSTRUCCIONES.txt']}
FUNCTIONS = ['activityExportContextKey', 'setActivityExportProgress', 'setActivityExportBusy', 'activityExportTextRecord',
             'activityExportCsvQ', 'activityExportValue', 'downloadActivitiesCsv', 'downloadActivitiesLocalEvidence',
             'validateActivityExportProfile', 'descargarBlob', 'activityCanManageAll', 'activityIsAdministrative',
             'activityCanExport', 'applyActivityPlazaAccess', 'setActivityModalVisibility']
SCRIPT = r'''
const JSZip=window.JSZip;
const auth={currentUser:{uid:'synthetic-session',email:'synthetic@example.invalid'}};
const database={};
let _activityProfile={rol:'ADMINISTRATIVO',plaza:'ADMINISTRATIVO'},_activityExportInFlight=false;
let _activityLocalEvidenceSelection=null,_activityPhotoExportInFlight=false,_activityLocalEvidenceAssets=null;
let _activitiesFiltered=[{id:'SCREEN_ONLY_DO_NOT_EXPORT'}];
window.qa={photoReads:[],profileReads:[],assets:[],alerts:[],confirmations:[],usage:[],delay:false,failAssets:false,blocked:[]};
window.alert=text=>qa.alerts.push(text);
window.confirm=text=>{qa.confirmations.push(text);return true;};
function ref(db,path){return path;}
async function get(path){
 if(/^users\/synthetic-session\/(rol|plaza)$/.test(path)){
  qa.profileReads.push(path);return {val:()=>'ADMINISTRATIVO'};
 }
 if(!/^gestor_photos\/synthetic_[0-9]+_ABC123$/.test(path)){qa.blocked.push(path);throw Error('Lectura prohibida '+path);}
 qa.photoReads.push(path);
 const index=Number(path.match(/synthetic_([0-9]+)/)[1]);
 const b64=btoa('FOTO_SINTETICA_'+index);
 let value=index===0?b64:index===1?{foto_base64:b64,firma_promesa_base64:b64,verificacion_base64:'data:image/jpeg;base64,'+b64,comentarios:'NO_EXPORTAR'}:null;
 if(qa.delay) await new Promise(resolve=>setTimeout(resolve,100));
 return {exists:()=>value!==null,val:()=>value};
}
window.fetch=async url=>{
 qa.assets.push(url);
 const name=url.replace(/^.*\//,'').split('?')[0];
 if(!Object.hasOwn(window.qaSources,name)){qa.blocked.push(url);throw Error('Fetch prohibido '+url);}
 if(qa.delay) await new Promise(resolve=>setTimeout(resolve,100));
 return {ok:!qa.failAssets,text:async()=>window.qaSources[name]};
};
function normaliseActivityText(v){return String(v||'').toUpperCase().trim();}
function activityCategoryLabel(v){return {GENERAL:'General',COBRANZA:'Cobranza',PROSPECCION:'Prospección'}[v];}
function currentActivityFilterCriteria(){
 const startValue=document.getElementById('activityStartDate').value,endValue=document.getElementById('activityEndDate').value;
 return {startValue,endValue,start:new Date(startValue+'T00:00:00').getTime(),end:new Date(endValue+'T23:59:59.999').getTime(),type:document.getElementById('activityType').value,actions:new Set()};
}
function activityFilterSignature(value){return JSON.stringify({...value,actions:[...value.actions]});}
function csvQ(value){return '"'+String(value??'').replace(/"/g,'""')+'"';}
function activityCreatedTimestamp(value){return value.created_at;}
function formatRecordDateTime(value){return new Date(value).toISOString();}
function recordPanelDataUsage(name,payload){qa.usage.push({name,records:payload.records});}
async function loadActivityExportRecords(criteria,ensureActive){
 await new Promise(resolve=>setTimeout(resolve,40));ensureActive();
 return Array.from({length:123},(_,index)=>activityExportTextRecord({id:'synthetic_'+index+'_ABC123',tipo:criteria.type,
  created_at:Date.parse('2026-11-03T10:00:00Z'),plaza:'PLAZA SINTETICA',nombre_usuario:index===0?'=HYPERLINK("https://example.invalid")':'Persona sintética '+index,
  comentarios:'Texto, completo\ny segunda línea',tiene_evidencia:index<3,foto_base64:'NO_INCRUSTAR_FOTO_384729',
  prospecto_raiz_id:'EXPEDIENTE_COMPARTIDO_NO_CONSOLIDAR',
  historial_expediente:{misma_clave:{fecha:'1999-01-01',texto:'Original '+index},texto:'=SIN_FORMULA',numero:0,nulo:null,arreglo:[{campo_original:true},false]}}));
}
''' + '\n\n'.join(function(name) for name in FUNCTIONS) + '\n' + action('exportActivitiesCsv') + '\n' + action('downloadFotosActividades')


def workbook_from_zip(data, expected_type):
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        assert len(package.namelist()) == 3
        assert set(name for name in package.namelist() if not name.endswith('.xlsx')) == {'FredineroEvidencias.bas', 'INSTRUCCIONES.txt'}
        assert package.read('FredineroEvidencias.bas').decode().replace('\r\n', '\n') == SOURCES['FredineroEvidencias.bas']
        xlsx_name = next(name for name in package.namelist() if name.endswith('.xlsx'))
        xlsx_bytes = package.read(xlsx_name)
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as xml_zip:
        assert not any(name.startswith(('xl/media/', 'xl/drawings/', 'xl/externalLinks/')) for name in xml_zip.namelist())
        assert not any(name.endswith(('vbaProject.bin', 'connections.xml')) for name in xml_zip.namelist())
        for name in xml_zip.namelist():
            payload = xml_zip.read(name)
            assert b'NO_INCRUSTAR_FOTO_384729' not in payload
            if name.endswith('.rels'):
                assert b'TargetMode="External"' not in payload
    book = load_workbook(io.BytesIO(xlsx_bytes), read_only=True, data_only=False)
    assert book.sheetnames == ['Registros', 'Evidencias', 'Instrucciones', 'Bitacora']
    records = list(book['Registros'].values)
    evidence = list(book['Evidencias'].values)
    assert len(records) == len(evidence) == 124
    assert evidence[1][0] == 'synthetic_0_ABC123'
    assert evidence[-1][0] == 'synthetic_122_ABC123'
    assert all(row[3] == expected_type for row in evidence[1:])
    assert evidence[1][2].startswith('=HYPERLINK')
    movements = list(book['Bitacora'].values)
    assert movements[0] == ('ID de actividad', 'Ruta de actividad', 'Clave del movimiento', 'Detalle completo (JSON original)', 'Parte', 'Total de partes')
    assert len(movements) == 616, '123 actividades con cinco movimientos cada una; nunca 615 actividades ni una sola por expediente'
    expected_keys = ['misma_clave', 'texto', 'numero', 'nulo', 'arreglo']
    for index in range(123):
        per_id = movements[1 + index * 5:1 + (index + 1) * 5]
        activity_id = f'synthetic_{index}_ABC123'
        assert all(row[0] == activity_id and row[1] == 'gestor_activities/' + activity_id for row in per_id)
        assert [row[2] for row in per_id] == expected_keys
        assert [json.loads(row[3]) for row in per_id] == [
            {'fecha': '1999-01-01', 'texto': 'Original ' + str(index)}, '=SIN_FORMULA', 0, None, [{'campo_original': True}, False]]
        assert all(row[4:] == ('1', '1') for row in per_id)
    notes = ' '.join(str(row[0] or '') for row in book['Instrucciones'].values)
    assert 'una actividad por ID' in notes and 'movimientos de otras fechas' in notes
    for sheet in book:
        for row in sheet:
            assert all(cell.data_type != 'f' for cell in row)
    book.close()
    return xlsx_name, xlsx_bytes

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    context = browser.new_context(viewport={'width':1440,'height':1000}, offline=True, accept_downloads=True)
    context.route('**/*', lambda route: route.abort())
    page = context.new_page()
    page.set_content(HTML, wait_until='domcontentloaded')
    page.evaluate('''() => {
      for(const id of ['loginOverlay','moduleLanding','attendanceWorkspace']) document.getElementById(id).style.display='none';
      document.getElementById('app').style.display='block';document.getElementById('activitiesSection').style.display='block';
      document.getElementById('activityStartDate').value='2026-11-01';document.getElementById('activityEndDate').value='2026-11-07';
    }''')
    page.add_script_tag(path=str(XLSX))
    page.add_script_tag(path=str(JSZIP))
    page.add_script_tag(path=str(ROOT / 'activity-local-evidence.js'))
    page.evaluate('(sources)=>window.qaSources=sources', SOURCES)
    page.add_script_tag(content=SCRIPT)
    page.evaluate('applyActivityPlazaAccess()')
    errors=[]
    downloads=[]
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('download', lambda download: downloads.append(download.suggested_filename))
    assert not page.locator('#activityExportLocalEvidence').is_checked()
    # Verificación independiente del JSON largo: Chromium escribe XLSX y openpyxl lo lee.
    large_text = 'x' * 32756 + '\U0001F680' * 20000 + '\n=NO_EJECUTAR'
    long_json_b64 = page.evaluate('''text => {
      const record={id:'actividad_historial_largo',historial_expediente:{original:{texto:text,desconocido:[false,0,null]},simple:'=FORMULA',numero:0,nulo:null,arreglo:[{original:true}]}};
      const book=FredineroLocalEvidence.buildWorkbook(XLSX,{headers:['ID de actividad'],rows:[[record.id]],records:[record],type:'GENERAL'});
      return XLSX.write(book,{type:'base64',bookType:'xlsx',compression:true});
    }''', large_text)
    fragment_book = load_workbook(io.BytesIO(base64.b64decode(long_json_b64)), read_only=True, data_only=False)
    assert fragment_book.sheetnames == ['Registros', 'Evidencias', 'Instrucciones', 'Bitacora']
    assert len(list(fragment_book['Registros'].values)) == len(list(fragment_book['Evidencias'].values)) == 2
    fragment_rows = list(fragment_book['Bitacora'].values)[1:]
    parts = [row for row in fragment_rows if row[2] == 'original']
    assert len(parts) >= 3 and len(fragment_rows) == len(parts) + 4
    assert [row[4] for row in parts] == [str(i + 1) for i in range(len(parts))]
    assert all(row[5] == str(len(parts)) and len(row[3].encode('utf-16-le')) // 2 <= 32767 for row in parts)
    assert json.loads(''.join(row[3] for row in parts)) == {'texto': large_text, 'desconocido': [False, 0, None]}
    assert all(cell.data_type != 'f' for sheet in fragment_book for row in sheet for cell in row)
    fragment_book.close()
    page.locator('#activityExportLocalEvidence').check()
    # En modo local no se descargan fotos sin una exportación previa que defina los IDs.
    page.evaluate('window.downloadFotosActividades()')
    assert page.evaluate('qa.photoReads.length') == 0
    assert 'Primero exporta' in page.evaluate('qa.alerts.at(-1)')
    results=[]
    for kind in ['GENERAL','COBRANZA','PROSPECCION']:
        before=page.evaluate('qa.photoReads.length')
        with page.expect_download() as event:
            page.locator('#activityExport'+kind).click()
            assert page.locator('#activityExportLocalEvidence').is_disabled()
        download=event.value
        data=Path(download.path()).read_bytes()
        assert download.suggested_filename==f'actividades_{kind.lower()}_2026-11-01_a_2026-11-07_local.zip'
        xlsx_name,xlsx_bytes=workbook_from_zip(data,kind)
        assert page.evaluate('qa.photoReads.length') == before, 'Exportar texto nunca lee fotos'
        assert '123 registro(s)' in page.locator('#activityExportStatus').inner_text()
        assert not page.locator('#activityExportLocalEvidence').is_disabled()
        if kind=='COBRANZA':
            (OUT / 'ejemplo-cobranza-local.xlsx').write_bytes(xlsx_bytes)
        results.append({'type':kind,'records':123,'bytes_zip':len(data),'photo_queries':0})
    assert page.evaluate('qa.assets.length')==2, 'Módulo y guía se cargan una sola vez; no fotos'
    with page.expect_download() as event:
        page.get_by_role('button',name='Fotos Actividades').click()
    photos_zip=Path(event.value.path()).read_bytes()
    with zipfile.ZipFile(io.BytesIO(photos_zip)) as archive:
        names=archive.namelist()
        expected=['evidencia~synthetic_0_ABC123~foto_base64.jpg',
                  'evidencia~synthetic_1_ABC123~foto_base64.jpg',
                  'evidencia~synthetic_1_ABC123~firma_promesa_base64.jpg',
                  'evidencia~synthetic_1_ABC123~verificacion_base64.jpg','LEER_FOTOS.txt']
        assert sorted(names)==sorted(expected), names
        assert archive.read(expected[0])==b'FOTO_SINTETICA_0'
        assert archive.read(expected[3])==b'FOTO_SINTETICA_1'
    reads=page.evaluate('qa.photoReads')
    assert len(reads)==len(set(reads))==3, 'No se consultan las otras 120 actividades declaradas sin evidencia'
    assert all(name.startswith('gestor_photos/synthetic_') for name in reads)
    assert not any('SCREEN_ONLY' in name for name in reads), 'Usa el reporte completo, no la pantalla'
    # Cambiar un filtro invalida el alcance anterior: no consulta una selección obsoleta.
    page.locator('#activityEndDate').fill('2026-11-08')
    page.evaluate('window.downloadFotosActividades()')
    assert page.evaluate('qa.photoReads.length')==3
    assert 'Primero exporta' in page.evaluate('qa.alerts.at(-1)')
    page.locator('#activityEndDate').fill('2026-11-07')
    # Una sesión distinta tampoco puede reutilizar los IDs anteriores.
    page.evaluate("auth.currentUser.uid='other-session';window.downloadFotosActividades()")
    assert page.evaluate('qa.photoReads.length')==3
    page.evaluate("auth.currentUser.uid='synthetic-session'")
    # El CSV normal sigue disponible sin generar fotos, paquete ni cargar assets.
    page.locator('#activityExportLocalEvidence').uncheck()
    with page.expect_download() as event:
        page.locator('#activityExportGENERAL').click()
    assert event.value.suggested_filename.endswith('.csv')
    assert page.evaluate('qa.photoReads.length')==3
    assert page.evaluate('qa.assets.length')==2
    assert page.evaluate('qa.blocked')==[]
    # Cambiar filtros con una foto en vuelo detiene la siguiente lectura y no baja ZIP parcial.
    page.locator('#activityExportLocalEvidence').check()
    before_downloads=len(downloads)
    page.evaluate('() => { qa.delay=true; window.pendingPhotos=window.downloadFotosActividades(); }')
    page.wait_for_function('qa.photoReads.length===4')
    page.locator('#activityEndDate').fill('2026-11-08')
    page.evaluate('() => window.pendingPhotos')
    assert page.evaluate('qa.photoReads.length')==4
    assert len(downloads)==before_downloads
    assert 'cancelada' in page.evaluate('qa.alerts.at(-1)')
    assert not page.locator('#activityExportLocalEvidence').is_disabled()
    page.locator('#activityEndDate').fill('2026-11-07')
    # Sin BAS/guía disponibles se muestra error; no se cambia a un supuesto XLSM vacío.
    page.evaluate('() => { qa.delay=false;qa.failAssets=true;_activityLocalEvidenceAssets=null; }')
    page.evaluate("() => window.exportActivitiesCsv('GENERAL')")
    assert len(downloads)==before_downloads
    assert 'No se pudo completar' in page.evaluate('qa.alerts.at(-1)')
    assert not page.locator('#activityExportLocalEvidence').is_disabled()
    assert page.evaluate('qa.blocked')==[]
    assert not errors, errors
    # La opción y su explicación siguen disponibles en pantalla pequeña.
    page.set_viewport_size({'width':390,'height':1000})
    assert page.locator('#activityExportLocalEvidence').is_visible()
    page.locator('#activityExportLocalEvidence').scroll_into_view_if_needed()
    page.screenshot(path=str(OUT / 'opcion-excel-local-mobile.png'))
    context.close();browser.close()
    print(json.dumps({'exports':results,'movements_per_export':615,'long_json_fragments':len(parts),'photo_zip_images':4,'photo_leaf_reads':3,'skipped_without_evidence':120,'assets_loaded_once':2,
        'network':'namespace sin red + Playwright offline y route.abort','data':'sintética; sin Firebase real',
        'limitations':'No ejecuta Excel/VBA nativo; sólo genera y verifica XLSX y ZIP reales'},ensure_ascii=False,indent=2))
