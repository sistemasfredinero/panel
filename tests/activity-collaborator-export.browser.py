#!/usr/bin/env python3
"""HTML/CSS y exportador reales. Sólo fixture QA; cero Firebase o conexiones externas."""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/tmp/activity-collaborator-export-evidence')
OUT.mkdir(exist_ok=True)
html = (ROOT / 'index.html').read_text()
library = Path('/home/ubuntu/panel-colaboradores-20261128/xlsx.full.min.js')
assert library.exists(), 'QA requiere copia local de la biblioteca XLSX 0.18.5 del panel'
FUNCTIONS = {m[1]: m[0] for m in re.finditer(r'^  (?:async )?function (\w+)\([^\n]*\) \{(?:[^\n]*\}$|\n[\s\S]*?^  \})', html, re.M)}
ACTIONS = {m[1]: m[0] for m in re.finditer(r'^  window\.(\w+) = (?:async )?function\([^\n]*\) \{(?:[^\n]*\};$|\n[\s\S]*?^  \};)', html, re.M)}
DECLS = {m[1]: m[0] for m in re.finditer(r'^  (?:const|let) (\w+) = (?:[^\n]+;|[\s\S]*?^  [^\n]*;)', html, re.M)}
selected = {}
roots = ['renderActivityPerformanceDashboard', 'downloadActivityCollaboratorsExcel', 'showActivityPerformanceTooltip', 'hideActivityPerformanceTooltip', 'tidyActivityDataReading']

def add(kind, name):
    if name in {'auth', 'database', 'app', 'firebaseConfig'}:
        return
    key = kind + ':' + name
    if key in selected:
        return
    code = {'f':FUNCTIONS, 'a':ACTIONS, 'd':DECLS}[kind][name]
    selected[key] = code
    for dep in FUNCTIONS:
        if re.search(r'(?<![\w.])' + re.escape(dep) + r'\b', code):
            add('f', dep)
    for dep in DECLS:
        if re.search(r'\b' + re.escape(dep) + r'\b', code):
            add('d', dep)
    for dep in roots:
        if re.search(r'window\.' + re.escape(dep) + r'\b', code):
            add('a', dep)

for name in roots:
    add('a', name)
declarations = sorted((value for key,value in selected.items() if key.startswith('d:')), key=html.index)
code = "const auth={currentUser:{uid:'offline-admin',email:'qa@example.invalid'}};\n" + '\n'.join(declarations + [value for key,value in selected.items() if not key.startswith('d:')]) + "\n_activityProfile={rol:'ADMINISTRATIVO',plaza:'ADMINISTRATIVO'};"
css = '\n'.join(re.findall(r'<style>([\s\S]*?)</style>', html))
rows = []
plazas = ['TAMPICO','VALLES','MADERO','PAPANTLA','MANTE','XALAPA','POZA','TUXPAN','SALTILLO','CHIHUAHUA']
for i in range(19):
    name = '=QA fórmula literal' if i == 0 else f'QA Colaborador {i:02d}'
    for category, count in [('GENERAL',2 if i == 0 else i%3+1),('COBRANZA',5 if i == 0 else i%5+1),('PROSPECCION',10 if i == 0 else i%4+1)]:
        for j in range(count):
            rows.append({'uid':f'qa-{i:02d}','nombre_usuario':name,'rol':'LIDER A','plaza':plazas[i%10],'tipo':category,'created_at':1794326400000+j})
markup = '<div style="padding:20px"><div hidden><input id="activityStartDate" value="2026-11-03"><input id="activityEndDate" value="2026-11-10"><select id="activityRole" multiple></select><input id="activityType"><input id="activityPlaza"><input id="activityUser"></div><div id="activityPerformanceContainer"></div></div>'
fixture = '<!doctype html><html lang="es"><meta charset="UTF-8"><style>'+css+'</style><body>'+markup+'<script>'+library.read_text()+'</script><script>'+code+'</script></body></html>'
checks = 0

def check(condition, description):
    global checks
    assert condition, description
    checks += 1

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox','--disable-dev-shm-usage'])
    for width in [1852,1280,390]:
        page = browser.new_page(viewport={'width':width,'height':1000}, accept_downloads=True)
        requests, errors = [], []
        page.route('**/*', lambda route:(requests.append(route.request.url),route.abort()))
        page.on('pageerror', lambda error:errors.append(str(error)))
        page.set_content(fixture)
        page.evaluate('(rows)=>{window.renderActivityPerformanceDashboard(rows);window.tidyActivityDataReading();}',rows)
        geometry = page.evaluate('''() => {
          const c=document.getElementById('activityCollaboratorCard'),b=document.getElementById('activityBranchBarsCard'),list=document.getElementById('activityCollaboratorBars');
          return {c:c.getBoundingClientRect().toJSON(),b:b.getBoundingClientRect().toJSON(),height:list.clientHeight,scroll:list.scrollHeight,overflow:getComputedStyle(list).overflowY,rows:list.children.length};
        }''')
        check(geometry['rows']==19,'19 colaboradores, sin truncar')
        check(geometry['overflow']=='visible' and geometry['scroll']<=geometry['height']+1,'sin scroll interno')
        check(page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'gráfica cabe en pantalla')
        if width>760:
            check(abs(geometry['c']['height']-geometry['b']['height'])<2,'tarjetas igualan altura en la misma fila')
            page.evaluate("document.getElementById('activityBranchBarsCard').insertAdjacentHTML('beforeend','<div style=\"height:500px\"></div>')")
            grown = page.locator('#activityCollaboratorCard').bounding_box()
            check(grown['height']>=geometry['c']['height']+490,'colaboradores crece automáticamente con sucursal')
            check(page.locator('#activityCollaboratorBars').evaluate('(node)=>node.scrollHeight<=node.clientHeight+1'),'sin scroll al crecer sucursal')
        snapshot = page.evaluate('JSON.parse(JSON.stringify(_activityPerformanceExport))')
        page.evaluate("document.getElementById('activityStartDate').value='2020-01-01'")
        button = page.locator('#activityCollaboratorExportButton')
        button.focus()
        with page.expect_download() as download_info:
            page.keyboard.press('Enter')
        download = download_info.value
        check(download.suggested_filename=='Actividad_por_colaborador_2026-11-03_2026-11-10.xlsx','nombre desde gráfico, no filtros editados')
        output = OUT/f'colaboradores-{width}.xlsx'
        download.save_as(output)
        book = load_workbook(output, data_only=False)
        sheet = book['Por colaborador']
        check([sheet.cell(5,c).value for c in range(1,8)]==['Plaza','Nombre','Rol','General','Cobranza','Prospección','Total'],'siete columnas solicitadas')
        for index,person in enumerate(snapshot['collaborators'],start=6):
            check([sheet.cell(index,c).value for c in range(1,8)]==[person['plaza'],person['name'],person['role'],person['general'],person['cobranza'],person['prospeccion'],person['total']],'fila coincide con barra')
            check(all(sheet.cell(index,c).data_type=='s' for c in range(1,4)) and all(sheet.cell(index,c).data_type=='n' for c in range(4,8)),'nombre literal y cantidades numéricas')
        last = 6+len(snapshot['collaborators'])
        check(sheet.cell(last,1).value=='TOTAL','fila final TOTAL')
        for c,key in enumerate(['general','cobranza','prospeccion','total'],start=4):
            check(sheet.cell(last,c).value==sum(person[key] for person in snapshot['collaborators']),'total coincide')
        check(sheet.auto_filter.ref=='A5:G24','filtro sólo encabezado y colaboradores')
        check('2026-11-03 a 2026-11-10' in sheet['A2'].value,'periodo del gráfico conservado')
        check(len(sheet.merged_cells.ranges)==3,'título y notas legibles')
        page.screenshot(path=str(OUT/f'grafica-{width}.png'),full_page=True)
        check(not requests,'descargar no inicia conexiones externas')
        check(not errors,'sin errores JavaScript')
        page.close()
    browser.close()
report={'checks':checks,'passed':True,'external_requests':0,'viewports':[1852,1280,390]}
(OUT/'result.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report))
