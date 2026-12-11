#!/usr/bin/env python3
"""Formulario real y funciones reales, Firebase sustituido; sin red ni producción."""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / 'index.html').read_text()

def fn(name):
    m = re.search(r'^  (?:async )?function ' + re.escape(name) + r'\([^\n]*\) \{(?:[^\n]*\}$|\n[\s\S]*?^  \})', HTML, re.M)
    assert m, name
    return m[0]

def action(name):
    m = re.search(r'^  window\.' + re.escape(name) + r' = (?:async )?function\([^\n]*\) \{(?:[^\n]*\};$|\n[\s\S]*?^  \};)', HTML, re.M)
    assert m, name
    return m[0]

fragment = re.search(r'<section id="supportProfileSection"[\s\S]*?</section>', HTML)[0]
styles = '\n'.join(re.findall(r'<style[^>]*>([\s\S]*?)</style>', HTML))
constants = '\n'.join(re.search(r'^  const ' + n + r' = [^\n]*;', HTML, re.M)[0] for n in ['SUPPORT_PROFILE_ROLES', 'SUPPORT_NOTICE_FIELDS'])
names = ['privacyIsSupport', 'privacyEscape', 'normaliseActivityText', 'supportNoticeKey', 'supportNoticeLabel', 'supportNoticeProfile', 'managerProfilePlazas', 'buildSupportNoticeDirectory', 'normalizedSupportProfile', 'supportProfileFingerprint', 'supportProfileNoticePlan', 'supportProfileAvailability', 'supportProfileWait', 'supportProfileInput', 'supportProfileSetBusy', 'supportProfileMessage']
script = r'''
const auth={currentUser:{uid:'support_fixture',email:'soporte@fredinero.com'}},database={};
const TAMPICO_MADERO_MANAGER_EMAIL='gerente.tampico@fredinero.com';
let _supportProfileChecked=null,_supportProfileBusy=false,_supportProfileLastAttemptAt=0;
window.fixture={reads:[],writes:[],store:{}};
const ref=(_,path='')=>({path});
const query=(r,...constraints)=>({...r,constraints});
const orderByChild=field=>({field}),equalTo=value=>({value}),limitToLast=value=>({limit:value});
const get=async r=>{window.fixture.reads.push(r);return {exists:()=>false,val:()=>null};};
const update=async(r,changes)=>{if(r.path!=='')throw Error('No multipath');window.fixture.writes.push(changes);};
const serverTimestamp=()=>({'.sv':'timestamp'});
''' + constants + '\n' + '\n'.join(fn(n) for n in names) + '\n' + '\n'.join(action(n) for n in ['resetSupportProfileCheck', 'checkSupportProfile', 'saveSupportProfile'])

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox', '--disable-dev-shm-usage'])
    for width, height in [(1440, 1000), (390, 844)]:
        page = browser.new_page(viewport={'width': width, 'height': height})
        network, errors = [], []
        page.route('**/*', lambda route: (network.append(route.request.url), route.abort()))
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + styles + '</style></head><body>' + fragment + '</body></html>')
        page.evaluate("document.getElementById('supportProfileSection').style.display='block'")
        page.add_script_tag(content=script)
        values={'supportProfileUid':'fixture_chihuahua_uid','supportProfileEmail':'gestor.fixture@fredinero.com','supportProfileName':'GESTOR SINTETICO CHIHUAHUA','supportProfileSurname':'SINTETICO','supportProfilePlaza':'CHIHUAHUA'}
        for key,value in values.items(): page.locator('#'+key).fill(value)
        page.locator('#supportProfileRole').select_option('GESTOR')
        page.locator('#supportProfileAuthConfirmed').check()
        page.locator('#supportProfileCheckButton').click()
        page.wait_for_function("!document.getElementById('supportProfileSaveButton').disabled")
        assert len(page.evaluate('window.fixture.reads')) == 4
        assert 'Perfil y directorio' in page.locator('#supportProfilePreview').inner_text()
        page.locator('#supportProfileSaveButton').click()
        page.wait_for_function("document.getElementById('supportProfileStatus').textContent.includes('Alta creada')")
        data = page.evaluate('window.fixture')
        assert len(data['writes']) == 1
        assert len(data['writes'][0]) == 3
        assert len(data['reads']) == 8
        assert data['writes'][0]['notice_directory/by_uid/fixture_chihuahua_uid']['plaza'] == 'CHIHUAHUA'
        assert not network, network
        assert not errors, errors
        print(json.dumps({'width':width,'status':'PASS','reads':8,'atomicWrites':1,'networkRequests':len(network),'pageErrors':errors}))
        page.close()
    browser.close()
