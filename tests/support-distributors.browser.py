#!/usr/bin/env python3
"""QA local: HTML y módulos reales, XLSX real; Firebase sintético y red bloqueada.
XLSX_QA_LIBRARY debe señalar la copia local de SheetJS ya usada por el panel.
"""
import json
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / 'index.html').read_text()
LIB = Path(os.environ.get('XLSX_QA_LIBRARY', '/tmp/panel-qa-xlsx.full.min.js'))
OUT = Path('/tmp/panel-distributors-browser-evidence')
OUT.mkdir(exist_ok=True)
markup = re.sub(r'<script\b[^>]*>[\s\S]*?</script>', '', HTML, flags=re.I)
markup = re.sub(r'<link\b[^>]*>', '', markup, flags=re.I)
def function(name):
    match = re.search(r'^  (?:async )?function ' + re.escape(name) + r'\([^\n]*\) \{(?:[^\n]*\}$|\n[\s\S]*?^  \})', HTML, re.M)
    assert match, name
    return match.group(0)
SDK = """
const SUPPORT_WORKER_UID='5dVKDIhQZlbzonMbSG9mX1pXHYg1';
const auth={currentUser:{uid:SUPPORT_WORKER_UID,email:'soporte@fredinero.com'}};
const database={};window.calls=[];
const syntheticStore={'Distribuidoras/TAMPICO/10016':'Nombre anterior conservado'};
function ref(_db,path){return path;}
async function runTransaction(path, updater, options){
 if(!/^Distribuidoras\\/[^/]+\\/[^/]+$/.test(path))throw Error('Ruta prohibida');
 if(options.applyLocally!==false)throw Error('Escritura local no confirmada');
 calls.push(path);
 const value=updater(Object.hasOwn(syntheticStore,path)?syntheticStore[path]:null);
 if(value!==undefined)syntheticStore[path]=value;
 return {committed:value!==undefined};
}
window.syntheticStore=syntheticStore;
"""
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    failures = []
    page.on('pageerror', lambda error: failures.append(str(error)))
    requests = []
    page.route('**/*', lambda route: (requests.append(route.request.url), route.abort()))
    page.set_content(markup, wait_until='domcontentloaded')
    page.add_script_tag(content=LIB.read_text())
    page.add_script_tag(content=(ROOT / 'support-distributors.js').read_text())
    page.add_script_tag(content=(ROOT / 'support-distributors-ui.js').read_text())
    page.add_script_tag(content=SDK + '\n' + function('supportWorkerIsAuthorized') + '\n' + function('importSupportDistributorRow') + """
window.controller=FredineroDistributorsUI.mount({document,getCurrentUser:()=>auth.currentUser,isAuthorized:supportWorkerIsAuthorized,importRow:importSupportDistributorRow,getXLSX:()=>window.XLSX,knownPlazas:FredineroDistributors.constants.DEFAULT_PLAZAS});
document.getElementById('app').style.display='block';
document.getElementById('loginOverlay').style.display='none';
document.getElementById('moduleLanding').style.display='block';
document.getElementById('supportDistributorsEntry').style.display='block';
""")
    page.locator('#supportDistributorsEntry summary').click()
    assert page.evaluate('calls.length') == 0
    with page.expect_download() as download_info:
        page.locator('#supportDistributorsLayout').click()
    download = download_info.value
    download.save_as(OUT / download.suggested_filename)
    assert page.evaluate('calls.length') == 0
    data = page.evaluate("""() => {const sheet=XLSX.utils.aoa_to_sheet([['PLAZA','ID','NOMBRE'],['TAMPICO','10016','Primitiva Gonzalez'],['TAMPICO','10018','Jorge Gonzalez'],['Poza Rica','00102','Prueba Poza']]);const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Distribuidoras');return Array.from(new Uint8Array(XLSX.write(book,{type:'array',bookType:'xlsx'})));}""")
    page.locator('#supportDistributorsFile').set_input_files({'name':'layout-prueba.xlsx','mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','buffer':bytes(data)})
    page.locator('#supportDistributorsCheck').click()
    page.wait_for_function("document.getElementById('supportDistributorsStatus').textContent.includes('Layout válido')")
    assert page.evaluate('calls.length') == 0
    assert 'POZA (1)' in page.locator('#supportDistributorsPreview').inner_text()
    assert '00102' in page.locator('#supportDistributorsPreview').inner_text()
    page.locator('#supportDistributorsEntry').screenshot(path=str(OUT / 'vista-previa.png'))
    page.locator('#supportDistributorsSave').click()
    assert page.evaluate('calls.length') == 0
    page.locator('#supportDistributorsConfirmed').check()
    page.locator('#supportDistributorsSave').click()
    page.wait_for_function("document.getElementById('supportDistributorsStatus').textContent.includes('Importación terminada')")
    store = page.evaluate('syntheticStore')
    assert store['Distribuidoras/TAMPICO/10016'] == 'Nombre anterior conservado'
    assert store['Distribuidoras/TAMPICO/10018'] == 'Jorge Gonzalez'
    assert store['Distribuidoras/POZA/00102'] == 'Prueba Poza'
    assert page.evaluate('calls.length') == 3
    page.locator('#supportDistributorsEntry').screenshot(path=str(OUT / 'resultado.png'))
    page.set_viewport_size({'width':390,'height':844})
    page.locator('#supportDistributorsEntry').screenshot(path=str(OUT / 'movil.png'))
    assert not failures, failures
    audit={'real_html':str(ROOT/'index.html'),'local_workbook':True,'firebase':'SINTETICO','before_import_calls':0,'transactions':page.evaluate('calls'),'preserved_existing_id':True,'plaza_alias':'POZA','leading_zero':'00102','page_errors':failures,'blocked_external_requests':len(requests)}
    (OUT/'audit.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(audit,ensure_ascii=False,indent=2))
    browser.close()
