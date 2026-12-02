#!/usr/bin/env python3
"""Permisos por Plaza, DOM real y consultas reales con SDK sintético: cero red/Firebase.

Reutiliza la extracción transitiva del navegador de rangos; sólo se simulan identidad,
SDK y telemetría. Las acciones denegadas se invocan directamente para no depender
únicamente de que un botón esté oculto.
"""
import importlib.util
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/home/ubuntu/qa-activity-plaza')
OUT.mkdir(exist_ok=True)
spec = importlib.util.spec_from_file_location('table_range_qa', ROOT / 'tests/activity-table-direct-range.browser.py')
table = importlib.util.module_from_spec(spec)
spec.loader.exec_module(table)
table.ROOT_ACTIONS += ['renderActivityPerformanceDashboard', 'renderActivityResponseCharts',
                       'loadActivityGraphics', 'tidyActivityDataReading', 'initializeActivityGraphics',
                       'loadTodayProspectAppointments']
code, manifest = table.make_script()
blocked = ['exportActivitiesCsv', 'downloadFotosActividades', 'downloadActivityCollaboratorsExcel',
           'openAnnualFeedbackModal', 'loadAnnualFeedback', 'downloadAnnualFeedbackExcel',
           'openPendingProspectsModal', 'loadProspectSection', 'selectProspectSectionsPlaza',
           'openProspectAppointmentsCalendar', 'selectProspectCalendarPlaza',
           'moveProspectCalendar', 'selectProspectCalendarDay', 'moveProspectCalendarDay']
for name in blocked + ['loadTodayProspectAppointments', 'initializeActivityGraphics']:
    if 'a:' + name not in manifest['real_symbols']:
        code += '\n' + table.ACTIONS[name]
for name in ['activityCanUseProspectCalendar', 'loadProspectCalendar', 'resolveActivitySearchSource']:
    if 'f:' + name not in manifest['real_symbols']:
        code += '\n' + table.FUNCTIONS[name]
code += r'''
const priorGet=get;
const priorOnValue=onValue;
onValue=(request,success,failure,options)=>{
 if(typeof request!=='string'||!request.startsWith('gestor_activities/'))return priorOnValue(request,success,failure,options);
 if(options?.onlyOnce!==true)throw Error('Listener persistente prohibido');
 let canceled=false;
 priorGet(request).then(value=>{if(!canceled)success(value)},error=>{if(!canceled)failure(error)});
 return()=>{canceled=true};
};
const agendaReads=[];
get=async request=>{
 const path=typeof request==='string'?request:request.route;
 if(!/^activity_summaries\/(calendar\/by_plaza|open_payment_followups\/plazas|prospect_pages\/by_plaza)\//.test(path||''))return priorGet(request);
 const plaza=path.match(/\/(TAMPICO|MADERO)(?:\/|$)/)?.[1];
 if(!plaza||!prospectSectionPlazas().includes(plaza))throw Error('Otra plaza prohibida: '+path);
 agendaReads.push({path,constraints:request.constraints||[]});
 const today=new Date();today.setHours(12,0,0,0);
 const common={plaza,created_at:today.getTime()-86400000,nombre_usuario:'Responsable de '+plaza};
 let row;
 if(path.endsWith('/citas'))row={...common,tipo:'PROSPECCION',nombre_prospecto:'Cita de '+plaza,se_agenda_cita:true,cita_timestamp:today.getTime()};
 else if(path.endsWith('/promesas'))row={...common,tipo:'COBRANZA',gestion_realizada:'PROMESA DE PAGO',nombre_contacto:'Promesa de '+plaza,promesa_timestamp:today.getTime()};
 else if(path.endsWith('/PENDIENTES'))row={...common,tipo:'PROSPECCION',estado_expediente:'ESPERA_CIRCULO_CREDITO',nombre_prospecto:'Prospecto pendiente de '+plaza};
 else row={...common,tipo:'COBRANZA',gestion_realizada:'RECEPCION DE PAGO',nombre_contacto:'Recepción pendiente de '+plaza};
 return snapshot({qa_local:row,qa_other:{...row,plaza:plaza==='TAMPICO'?'MADERO':'XALAPA',nombre_contacto:'SECRETO OTRA PLAZA',nombre_prospecto:'SECRETO OTRA PLAZA'}});
};
window.qaScope={
 setProfile(role,plaza,email='qa@example.invalid'){
  auth.currentUser={uid:'synthetic-'+role,email,getIdToken:async()=> 'OFFLINE_SYNTHETIC_TOKEN'};
  _activityProfile={rol:role,plaza};invalidateActivityQueryCache();applyActivityPlazaAccess();
 },
 noReads:()=>({queries:calls.queries.length,identities:calls.identities.length,shallow:calls.shallow.length,agenda:agendaReads.length}),
 criteria:()=>{const value=currentActivityFilterCriteria();return {...value,actions:[...value.actions]};},
 reads:()=>agendaReads,
 collaborators:()=>_activityPerformanceCollaborators.map(person=>({name:person.name,plaza:person.plaza,total:person.total})),
 dualFixture(){
  for(const plaza of ['MADERO','XALAPA']){
   const summaries=store.activity_summaries.plazas[plaza]={};
   for(let i=0;i<3;i++){
    const id=makeId(base,1000+(plaza==='MADERO'?0:100)+i);
    const row={plaza,tipo:'GENERAL',created_at:base,uid:'synthetic-'+plaza,user_uid:'synthetic-'+plaza,
     nombre_usuario:'PERSONA '+plaza,correo_usuario:plaza.toLowerCase()+'@example.invalid',rol:'LIDER A',gestion_realizada:'LLAMADA'};
    summaries[id]=row;store.gestor_activities[id]={...row,foto_base64:'PRIVATE_IMAGE',historial_expediente:{secret:'PRIVATE_HISTORY'}};
   }
  }
 },
};
'''
ids = ['activityExportGENERAL', 'activityExportCOBRANZA', 'activityExportPROSPECCION',
       'activityPhotoExportButton', 'activityExportStatus', 'activityLocalEvidenceOptions',
       'activityPlazaFilter', 'activityUserFilter', 'pendingProspectsButton',
       'activityAnnualFeedbackButton', 'prospectCalendarBtn', 'deleteActivitiesBtn']
checks = 0

def check(condition, label):
    global checks
    assert condition, label
    checks += 1

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    results = []
    for width in [1440, 768, 390]:
        context = browser.new_context(viewport={'width':width,'height':1000}, offline=True, accept_downloads=True)
        requests, errors, downloads = [], [], []
        context.route('**/*', lambda route:(requests.append(route.request.url),route.abort()))
        page = context.new_page()
        page.on('pageerror', lambda error:errors.append(str(error)))
        page.on('download', lambda item:downloads.append(item.suggested_filename))
        page.set_content(table.document())
        check(all(not page.locator('#'+id_).is_visible() for id_ in ids), 'herramientas ocultas antes de validar perfil')
        page.add_script_tag(content=code)
        check(page.locator('#activityExportGENERAL').is_visible(), 'ADMINISTRATIVO conserva herramientas')
        check(page.locator('#activityPlazaFilter').is_visible(), 'ADMINISTRATIVO conserva selector')
        check(page.evaluate("resolveActivitySearchSource({plaza:'MADERO'})")["path"]=='activity_summaries/plazas/MADERO', 'cuenta administrativa puede consultar otra plaza')
        table.reset(page, count=23, exterior=24000)
        page.evaluate("qaScope.setProfile('LIDER A','TAMPICO')")
        check(all(not page.locator('#'+id_).is_visible() for id_ in ids), 'sucursal sin herramientas administrativas')
        check(all(page.locator('#'+id_).is_visible() for id_ in ['activityStartDate','activityEndDate','activityType','activityActionTrigger','activityRole']), 'rango, actividad y roles visibles')
        # DOM manipulado: ni otra plaza ni un filtro de usuario oculto alteran el alcance.
        page.evaluate("document.getElementById('activityPlaza').value='MADERO';document.getElementById('activityUser').value='OTRO USUARIO'")
        criteria=page.evaluate('qaScope.criteria()')
        check(criteria['plaza']=='TAMPICO' and criteria['userSearch']=='', 'filtros ocultos no abren ni sesgan el alcance')
        table.click_search(page)
        query_audit=page.evaluate('({queries:calls.queries,forbidden:calls.forbidden,alerts:calls.alerts})')
        check(not query_audit['forbidden'], query_audit)
        check(len(query_audit['queries'])>0 and all(item['route']=='activity_summaries/plazas/TAMPICO' for item in query_audit['queries']), 'Buscar sólo consulta índice de su plaza')
        check(page.evaluate('calls.shallow.length')==0, 'sin enumeración de otras plazas')
        check('Error al cargar' not in page.locator('#activitiesTableContainer').inner_text(), page.locator('#activitiesTableContainer').inner_text())
        check(page.evaluate('testTable.stats().data')==23, '23 fichas propias cargadas sin leer los 24000 señuelos de otras fechas')
        check('MADERO' not in page.locator('#activitiesTableContainer').inner_text(), 'registros sin otra plaza')
        before=page.evaluate('qaScope.noReads()')
        for name in blocked:
            page.evaluate('(name)=>window[name]("GENERAL")', name)
        check(page.evaluate('qaScope.noReads()')==before and not downloads, 'invocación directa de herramientas denegada sin lecturas ni descargas')
        page.locator('#activityGraphicsSection').evaluate('(node)=>node.open=true')
        data=[{'id':'own','uid':'own','nombre_usuario':'PERSONA PROPIA','rol':'LIDER A','plaza':'TAMPICO','tipo':'GENERAL','gestion_realizada':'LLAMADA','created_at':1790848800000},
              {'id':'other','uid':'other','nombre_usuario':'SECRETO OTRA PLAZA','rol':'LIDER A','plaza':'MADERO','tipo':'GENERAL','gestion_realizada':'LLAMADA','created_at':1790848800000}]
        page.evaluate('(data)=>window.renderActivityPerformanceDashboard(data)', data)
        text=page.locator('#activityPerformanceContainer').inner_text()
        check('PERSONA PROPIA' in text and 'SECRETO OTRA PLAZA' not in text and 'MADERO' not in text, 'gráfica descarta fuentes ajenas')
        check(page.locator('#activityCollaboratorExportButton').count()==0, 'título de gráfica sin Excel')
        check(page.evaluate('qaScope.noReads()')==before, 'renderizar datos locales no consulta Firebase')
        # La agenda se solicita explícitamente y muestra cuatro bloques, nunca calendario mensual.
        page.evaluate('window.loadTodayProspectAppointments()')
        agenda=page.locator('#activityTodayAppointments').inner_text()
        for label in ['Citas de hoy: 1','Promesas de pago de hoy: 1','Recepciones pendientes de comprobación: 1','Prospecciones pendientes: 1']:
            check(label in agenda, label)
        check('SECRETO OTRA PLAZA' not in agenda and 'MADERO' not in agenda, 'agenda descarta fichas de otras plazas')
        check(page.locator('#activityTodayAppointments button[onclick*="openProspectAppointmentsCalendar"]').count()==0, 'agenda sin botón mensual')
        reads=page.evaluate('qaScope.reads()')
        check(len(reads)==4 and all(re.search(r'/TAMPICO(?:/|$)', item['path']) for item in reads), 'sólo cuatro proyecciones locales')
        check(all(item['constraints'][-1]['count']==11 for item in reads if item['constraints']), 'pendientes paginados 10+1')
        page.evaluate('window.loadTodayProspectAppointments()')
        check(len(page.evaluate('qaScope.reads()'))==4, 'repetir no duplica consultas inmediatas')
        # La excepción autorizada consulta ambas plazas sin selector, no toda la BD.
        page.evaluate('qaScope.dualFixture()')
        page.evaluate("qaScope.setProfile('GERENTE','TAMPICO','gerente.tampico@fredinero.com')")
        check(all(not page.locator('#'+id_).is_visible() for id_ in ids), 'Gerencia Tampico mantiene ocultas todas las herramientas')
        page.evaluate("document.getElementById('activityPlaza').value='XALAPA';document.getElementById('activityUser').value='EXTERIOR'")
        criteria=page.evaluate('qaScope.criteria()')
        check(criteria['plaza']=='' and criteria['userSearch']=='', 'cobertura doble automática e inmune a selector manipulado')
        query_start=page.evaluate('calls.queries.length')
        table.click_search(page)
        audit=page.evaluate('(offset)=>({queries:calls.queries.slice(offset),forbidden:calls.forbidden,shallow:calls.shallow})', query_start)
        check(not audit['forbidden'] and not audit['shallow'], 'excepción sin lecturas prohibidas ni enumeración de plazas')
        check(sorted(item['route'] for item in audit['queries'])==['activity_summaries/plazas/MADERO','activity_summaries/plazas/TAMPICO'], 'dos consultas exclusivamente al rango y plazas autorizadas')
        check(page.evaluate('testTable.stats().data')==26, '23 fichas Tampico más 3 Madero, sin señuelos de Xalapa ni otras fechas')
        text=page.locator('#activitiesTableContainer').inner_text()
        check('TAMPICO' in text and 'MADERO' in text and 'XALAPA' not in text, 'registros agrupados en ambas plazas, ninguna tercera')
        before_graph=page.evaluate('qaScope.noReads()')
        page.evaluate('window.loadActivityGraphics()')
        collaborators=page.evaluate('qaScope.collaborators()')
        check(set(item['plaza'] for item in collaborators)=={'TAMPICO','MADERO'} and sum(item['total'] for item in collaborators)==26, 'gráficas reales usan rango de ambas plazas')
        check(page.evaluate('qaScope.noReads()')==before_graph, 'gráficas reutilizan las fichas del rango ya cargado')
        check(page.locator('#activityCollaboratorExportButton').count()==0, 'ambas plazas no recuperan exportación por colaborador')
        for name in blocked:
            page.evaluate('(name)=>window[name]("GENERAL")', name)
        check(page.evaluate('qaScope.noReads()')==before_graph and not downloads, 'excepción mantiene bloqueados loaders y descargas administrativas')
        before_agenda=len(page.evaluate('qaScope.reads()'))
        page.evaluate('window.loadTodayProspectAppointments()')
        agenda=page.locator('#activityTodayAppointments').inner_text()
        check('Agenda de hoy · TAMPICO' in agenda and 'Agenda de hoy · MADERO' in agenda, 'agenda doble etiquetada por plaza')
        for label in ['Citas de hoy: 1','Promesas de pago de hoy: 1','Recepciones pendientes de comprobación: 1','Prospecciones pendientes: 1']:
            check(agenda.count(label)==2, 'ambas plazas: '+label)
        reads=page.evaluate('qaScope.reads()')[before_agenda:]
        check(len(reads)==8 and sum('/TAMPICO/' in item['path'] or item['path'].endswith('/TAMPICO') for item in reads)==4 and sum('/MADERO/' in item['path'] or item['path'].endswith('/MADERO') for item in reads)==4, 'ocho proyecciones: cuatro por plaza, nunca una tercera')
        check('SECRETO OTRA PLAZA' not in agenda and 'XALAPA' not in agenda, 'agenda doble descarta fichas cruzadas y de tercera plaza')
        check(page.locator('#activityTodayAppointments button[onclick*="openProspectAppointmentsCalendar"]').count()==0, 'excepción tampoco muestra calendario mensual')
        page.evaluate('window.loadTodayProspectAppointments()')
        check(len(page.evaluate('qaScope.reads()'))==before_agenda+8, 'TTL reutiliza ambas agendas sin duplicar consultas')
        page.screenshot(path=str(OUT/f'acceso-tampico-madero-{width}.png'), full_page=True)
        # La Plaza prevalece sobre el rol o el correo de Soporte.
        for role,email in [('GERENTE','gerente.tampico@fredinero.com'),('GESTOR','cobranza.tampico@fredinero.com'),('ADMINISTRATIVO','admin@example.invalid'),('ADMINISTRATIVO','soporte@fredinero.com')]:
            page.evaluate('(v)=>qaScope.setProfile(v[0],"TAMPICO",v[1])', [role,email])
            check(all(not page.locator('#'+id_).is_visible() for id_ in ids), 'Plaza sucursal sigue restringida con '+role+' '+email)
        page.evaluate("qaScope.setProfile('ADMINISTRATIVO','ADMINISTRATIVO')")
        check(all(page.locator('#'+id_).is_visible() for id_ in ids if id_!='deleteActivitiesBtn'), 'herramientas restauradas sólo al validar Plaza ADMINISTRATIVO')
        check(not page.locator('#deleteActivitiesBtn').is_visible(), 'borrado sigue exclusivo de Soporte')
        page.evaluate("qaScope.setProfile('LIDER A','TAMPICO')")
        check(not errors, errors)
        check(not requests and not downloads, 'cero conexiones externas y descargas restringidas')
        page.screenshot(path=str(OUT/f'acceso-plaza-{width}.png'), full_page=True)
        results.append({'width':width,'local_index_only':True,'agenda_sources':4,'authorized_exception_agenda_sources':8,'authorized_exception_records':26,'restricted_downloads':0,'errors':errors})
        context.close()
    browser.close()
report={'passed':True,'checks':checks,'results':results,'network':'namespace sin red + offline + route.abort','data':'sintética; no Firebase de producción'}
(OUT/'plaza-access-browser.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(report,ensure_ascii=False,indent=2))
