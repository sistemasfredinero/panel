#!/usr/bin/env python3
"""Casillas de roles: HTML/funciones reales, sin SDK, datos o conexiones productivas."""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/tmp/role-multiselect-browser-evidence')
OUT.mkdir(exist_ok=True)
html = (ROOT / 'index.html').read_text()
FUNCTIONS = {m[1]: m[0] for m in re.finditer(r'^  (?:async )?function (\w+)\([^\n]*\) \{(?:[^\n]*\}$|\n[\s\S]*?^  \})', html, re.M)}
ACTIONS = {m[1]: m[0] for m in re.finditer(r'^  window\.(\w+) = (?:async )?function\([^\n]*\) \{(?:[^\n]*\};$|\n[\s\S]*?^  \};)', html, re.M)}
code = '\n'.join(FUNCTIONS[name] for name in ['getSelectedRoleValues', 'matchesSelectedRoles', 'updateRoleMultiselectUI', 'closeRoleFilterMenus', 'initRoleMultiselects', 'currentActivityFilterCriteria', 'normaliseActivityText', 'activityFilterSignature'])
code += '\n' + '\n'.join(ACTIONS[name] for name in ['toggleRoleFilterMenu', 'setRoleFilterSelection', 'clearRoleFilterSelection'])
fixture = re.sub(r'<script\b[^>]*>[\s\S]*?</script>', '', html, flags=re.I)
fixture = re.sub(r'<(?:link|img)\b[^>]*>', '', fixture, flags=re.I)
setup = '''
let _selectedActivityActionFilters = new Set();
window.__qaChanges = {};
window.addEventListener('click', () => closeRoleFilterMenus());
initRoleMultiselects();
for (const id of ['filtroRol','activityRole','vpRol']) {
 document.getElementById(id).addEventListener('change', () => {window.__qaChanges[id]=(window.__qaChanges[id]||0)+1;});
}
document.getElementById('app').style.display='block';
document.getElementById('loginOverlay').style.display='none';
document.querySelectorAll('[id*="Home"]').forEach(node=>node.style.display='none');
window.qaSection = section => {
 for (const id of ['attendanceWorkspace','activitiesSection','vacPermSection']) {
  document.getElementById(id).style.display=id===section?'block':'none';
 }
 window.scrollTo(0,0);
};
'''
fixture = fixture.replace('</body>', '<script>' + code + setup + '</script></body>')
checks = 0

def check(condition, description):
    global checks
    assert condition, description
    checks += 1

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox', '--disable-dev-shm-usage'])
    for width, height in [(1280, 900), (390, 844)]:
        page = browser.new_page(viewport={'width': width, 'height': height})
        requests, errors = [], []
        page.route('**/*', lambda route: (requests.append(route.request.url), route.abort()))
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content(fixture)
        for id, section in [('filtroRol','attendanceWorkspace'),('activityRole','activitiesSection'),('vpRol','vacPermSection')]:
            page.evaluate('(section)=>qaSection(section)', section)
            trigger = page.locator('#' + id + 'Trigger')
            menu = page.locator('#' + id + 'Menu')
            check(trigger.inner_text().startswith('Todos los roles'), id + ' inicia en Todos')
            check(page.locator('#' + id).evaluate('(node)=>node.multiple && node.hidden'), id + ' respaldo multiselección')
            trigger.click()
            check(menu.is_visible(), id + ' abre con clic')
            check(menu.locator('input[value=""]').is_checked(), id + ' Todos marcado')
            menu.locator('input[value="GERENTE"]').check()
            menu.locator('input[value="GESTOR"]').check()
            check(page.evaluate('(id)=>getSelectedRoleValues(id)', id) == ['GERENTE','GESTOR'], id + ' unión de dos roles')
            check(not menu.locator('input[value=""]').is_checked(), id + ' Todos mutuamente excluyente')
            check('Gerente' in trigger.inner_text() and 'Gestor' in trigger.inner_text(), id + ' resumen de selección')
            check(menu.is_visible(), id + ' permanece abierto para varias casillas')
            menu.locator('input[value="LIDER A"]').check()
            check('3 roles seleccionados' in trigger.inner_text(), id + ' resumen de tres roles')
            rectangle = menu.bounding_box()
            check(rectangle['x'] >= 0 and rectangle['x'] + rectangle['width'] <= width, id + ' menú cabe en viewport')
            page.screenshot(path=str(OUT / f'{id}-{width}.png'))
            menu.get_by_role('button', name='Limpiar').click()
            check(page.evaluate('(id)=>getSelectedRoleValues(id)', id) == [], id + ' Limpiar vuelve a Todos')
            menu.locator('input[value="GESTOR"]').check()
            menu.locator('input[value="GESTOR"]').uncheck()
            check(menu.locator('input[value=""]').is_checked(), id + ' último desmarcado vuelve a Todos')
            page.keyboard.press('Escape')
            check(not menu.is_visible(), id + ' Escape cierra')
            check(trigger.evaluate('(node)=>node===document.activeElement'), id + ' Escape devuelve foco')
            page.keyboard.press('ArrowDown')
            check(menu.is_visible(), id + ' flecha abajo abre')
            check(menu.locator('input[value=""]').evaluate('(node)=>node===document.activeElement'), id + ' foco en casilla')
            page.keyboard.press('Space')
            page.keyboard.press('Escape')
            trigger.click()
            page.locator('body').click(position={'x': 5, 'y': 5})
            check(not menu.is_visible(), id + ' clic exterior cierra')
            check(trigger.get_attribute('aria-expanded') == 'false', id + ' aria-expanded consistente')
        page.evaluate('''() => {
          qaSection('activitiesSection');
          document.getElementById('activityStartDate').value='2026-11-03';
          document.getElementById('activityEndDate').value='2026-11-10';
          document.getElementById('activityPlaza').value='TAMPICO';
          document.getElementById('activityUser').value='Carla';
          window.setRoleFilterSelection('activityRole','GESTOR',true);
          window.setRoleFilterSelection('activityRole','LIDER A',true);
        }''')
        criteria = page.evaluate('currentActivityFilterCriteria()')
        check(criteria['roles'] == ['GESTOR','LIDER A'], 'criterios incluyen ambos roles')
        check(criteria['startValue']=='2026-11-03' and criteria['endValue']=='2026-11-10' and criteria['plaza']=='TAMPICO' and criteria['userSearch']=='Carla', 'otros filtros conservados')
        check(page.evaluate("getSelectedRoleValues('filtroRol').length===0 && getSelectedRoleValues('vpRol').length===0"), 'selecciones independientes entre módulos')
        check(not page.locator('#supportProfileRole').evaluate('(node)=>node.multiple'), 'perfil conserva rol único')
        check(not requests, 'abrir y marcar no provoca solicitudes externas')
        check(not errors, 'sin errores JavaScript')
        page.close()
    browser.close()
report = {'checks':checks,'result':'OK','external_requests':0,'viewports':[1280,390]}
(OUT / 'result.json').write_text(json.dumps(report, indent=2)+'\n')
print(json.dumps(report))
