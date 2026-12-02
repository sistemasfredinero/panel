#!/usr/bin/env python3
"""Paridad de actividad por ID/captura: frontend real, SDK sintético, cero red.

Desde la raíz del repo:
  sudo unshare --net -- runuser -u ubuntu -- env PATH="$PATH" python3 tests/activity-count-parity.browser.py

Reutiliza extracción transitiva, documento, SDK acotado y reset del harness de
rango directo. No copia loaders, filtros, agrupación ni agregación del producto.
Sólo añade fixture y observadores que siempre delegan a las funciones reales.
No prueba exportaciones ni abre detalle remoto; toda evidencia vive fuera del repo.
"""
import importlib.util
import json
import re
import traceback
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/home/ubuntu/qa-activity-count')
OUT.mkdir(parents=True, exist_ok=True)
spec = importlib.util.spec_from_file_location('table_count_parity', ROOT / 'tests/activity-table-direct-range.browser.py')
table = importlib.util.module_from_spec(spec)
spec.loader.exec_module(table)
table.OUT = OUT
for action in ['renderActivityPerformanceDashboard', 'loadActivityGraphics',
               'tidyActivityDataReading', 'initializeActivityGraphics',
               'showActivityPerformanceTooltip', 'hideActivityPerformanceTooltip']:
    if action not in table.ROOT_ACTIONS:
        table.ROOT_ACTIONS.append(action)

FIXTURE_AND_OBSERVERS = r'''
let parityRows=[],parityRenderInputs=[];
function parityFixture(){
 fixture(0,24000);
 delete store.activity_summaries.plazas.TAMPICO['legacy-no-cronologico'];
 delete store.gestor_activities['legacy-sin-indice'];
 parityRows=[];parityRenderInputs=[];
 for(let i=0;i<600;i++){
  const type=i<200?'GENERAL':i<400?'COBRANZA':'PROSPECCION';
  const id=makeId(base,i),rootIndex=400+Math.floor((i-400)/5)*5;
  const row={id,tipo:type,created_at:base,
   actualizado_en:base+(type==='PROSPECCION'||i%2?36:-36)*86400000+i,
   plaza:'TAMPICO',uid:'person-'+i,user_uid:'person-'+i,
   nombre_usuario:'Responsable '+String(i).padStart(3,'0'),correo_usuario:'qa'+i+'@example.invalid',
   rol:['GESTOR','LIDER A','GERENTE'][i%3],
   gestion_realizada:type==='GENERAL'?'LLAMADA':type==='COBRANZA'?'AVISO EN PUERTA':'VISITA EN DOMICILIO',
   tipo_accion:'VISITA EN DOMICILIO',nombre_contacto:'Contacto '+i};
  if(type==='PROSPECCION')Object.assign(row,{
   nombre_prospecto:'Prospecto '+rootIndex,estado_expediente:'PENDIENTE_VERIFICACION',
   es_expediente_prospeccion:i===rootIndex,expediente_prospeccion_id:makeId(base,rootIndex),
   ...(i!==rootIndex?{seguimiento_de:makeId(base,rootIndex)}:{})});
  store.activity_summaries.plazas.TAMPICO[id]={...row};
  store.gestor_activities[id]={...row,
   historial_expediente:{['history-'+i]:{fecha:base,comentario:'PRIVATE_HISTORY'}},
   foto_base64:'PRIVATE_IMAGE',firma_base64:'PRIVATE_SIGNATURE',latitud:22.3,longitud:-97.8};
  parityRows.push({...row});
 }
}
// Observación únicamente: cada invocación continúa al renderer REAL.
const parityRealDashboard=window.renderActivityPerformanceDashboard;
window.renderActivityPerformanceDashboard=function(records){
 parityRenderInputs.push(JSON.parse(JSON.stringify(records)));
 return parityRealDashboard.apply(this,arguments);
};
window.parity={
 fixture:parityFixture,
 rows:()=>parityRows,
 state:()=>({
  table:testTable.stats(),
  raw:_activitiesData.map(r=>({id:r.id,uid:r.uid,user_uid:r.user_uid,nombre_usuario:r.nombre_usuario,tipo:r.tipo})),
  ids:_activitiesFiltered.map(r=>r.id).sort(),
  counters:Object.fromEntries(['activityTotal','activityGeneral','activityCobranza','activityProspeccion'].map(id=>[id,Number(document.getElementById(id).textContent)])),
  caption:document.getElementById('activityRecordCount').textContent,
  cards:buildActivityDisplayItems(_activitiesFiltered).map(item=>({
   key:'card:'+item.key,kind:item.kind,root:item.root_id,owner:item.owner,loadedCount:item.loadedCount,
   ids:item.relatedRecords.map(r=>r.id).sort(),
   authors:item.relatedRecords.map(r=>({id:r.id,uid:r.uid,name:r.nombre_usuario}))})),
  renderedCards:Array.from(document.querySelectorAll('.activity-board-card'),node=>({
   key:node.dataset.boardKey,
   owner:node.closest('.activity-board-user')?.querySelector(':scope > summary .activity-board-heading')?.textContent||'',
   timeline:Array.from(node.querySelectorAll('.activity-board-timeline > li'),stage=>stage.textContent)})),
  graphCalls:parityRenderInputs.length,
  graphInput:parityRenderInputs[parityRenderInputs.length-1]||null,
  analysisIds:(_activityAnalysisData||[]).map(r=>r.id).sort(),
  collaborators:_activityPerformanceCollaborators,
  directEntryIds:(_activityPageSession?.directEntry?.records||[]).map(r=>r.id).sort(),
 }),
 // Canonical objects never pass through the SDK. Exercise the REAL date/filter
 // function on BOTH synthetic sources, including all 24k outside-capture decoys.
 sourceDateAudit:()=>{
  const criteria=currentActivityFilterCriteria();
  const inspect=source=>{
   const rows=Object.entries(source).map(([id,row])=>({...row,id}));
   return {matched:rows.filter(r=>activityMatchesCriteria(r,criteria)).map(r=>r.id).sort(),
    capturedInsideUpdatedOutside:rows.filter(r=>r.created_at===base&&(r.actualizado_en<criteria.start||r.actualizado_en>criteria.end)).length,
    capturedOutsideUpdatedInside:rows.filter(r=>(r.created_at<criteria.start||r.created_at>criteria.end)&&r.actualizado_en===base).length};
  };
  return {summary:inspect(store.activity_summaries.plazas.TAMPICO),canonical:inspect(store.gestor_activities)};
 }
};
'''


def state(page):
    return page.evaluate('parity.state()')


def reset(page):
    table.reset(page, 0, 0)
    page.evaluate('parity.fixture()')
    # Closing/opening the REAL details remains local, including its ontoggle.
    page.locator('#activityGraphicsSection').evaluate('(node)=>{node.open=false}')
    page.wait_for_timeout(30)


def expected_rows(page):
    """Independent oracle over fixture fields, not product matching/grouping."""
    rows = page.evaluate('parity.rows()')
    type_ = page.locator('#activityType').input_value()
    role = page.locator('#activityRole').input_value()
    user = page.locator('#activityUser').input_value().upper()
    actions = page.evaluate('Array.from(document.querySelectorAll("#activityActionOptions input:checked"),n=>n.value)')
    return [r for r in rows if (not type_ or r['tipo'] == type_)
            and (not role or r['rol'] == role)
            and (not user or any(all(token in (r['nombre_usuario'] + ' ' + r['correo_usuario']).upper()
                                    for token in term.split()) for term in user.split(',')))
            and (not actions or r['tipo'] + '|' + r['gestion_realizada'] in actions)]


def assert_parity(page, expected, *, complete=False):
    s = state(page)
    oracle = {r['id']: r for r in expected}
    ids = s['ids']
    assert len(ids) == len(set(ids)), 'ID duplicado en conteos raw'
    assert set(ids) <= set(oracle), {'unexpected_ids': sorted(set(ids) - set(oracle))}
    raw = s['raw']
    assert len(raw) == s['table']['data'] == s['table']['projected'] == s['table']['filtered'] == len(ids), s['table']
    assert sorted(r['id'] for r in raw) == ids
    counts = {'activityTotal': len(ids), 'activityGeneral': 0, 'activityCobranza': 0, 'activityProspeccion': 0}
    categories = {'GENERAL': 'activityGeneral', 'COBRANZA': 'activityCobranza', 'PROSPECCION': 'activityProspeccion'}
    for record in raw:
        original = oracle[record['id']]
        for field in ['uid', 'user_uid', 'nombre_usuario', 'tipo']:
            assert record[field] == original[field], (field, record, original)
        counts[categories[original['tipo']]] += 1
    assert s['counters'] == counts, {'actual': s['counters'], 'expected': counts}
    assert sum(s['counters'][k] for k in categories.values()) == s['counters']['activityTotal']
    assert re.match(rf"^{len(ids)} registro\(s\) cargado\(s\)", s['caption']), s['caption']
    assert s['table']['sources']['direct'] == len(ids), s['table']['sources']
    assert s['table']['cards'] == len(s['cards'])
    card_ids = [id_ for item in s['cards'] for id_ in item['ids']]
    assert sorted(card_ids) == ids, 'Tarjetas no deben duplicar, perder o inventar IDs'
    rendered = {item['key']: item for item in s['renderedCards']}
    fixture_by_id = {r['id']: r for r in page.evaluate('parity.rows()')}
    for item in s['cards']:
        assert item['loadedCount'] == len(item['ids'])
        dom = rendered[item['key']]
        assert item['owner']['name'] in dom['owner'], 'Tarjeta renderizada bajo un autor distinto'
        if item['kind'] == 'prospect':
            root = oracle.get(item['root'])
            # Role/user filters may legitimately leave the creator outside the
            # matching set; compare original fixture identity, not the last step.
            if root is None:
                root = fixture_by_id[item['root']]
            assert item['owner']['uid'] == root['uid'], item
            assert item['owner']['name'] == root['nombre_usuario'], item
            assert len(dom['timeline']) == item['loadedCount'], dom
            assert all(any(author['name'] in stage for stage in dom['timeline']) for author in item['authors']), dom
        for author in item['authors']:
            assert author['uid'] == oracle[author['id']]['uid'], author
            assert author['name'] == oracle[author['id']]['nombre_usuario'], author
    if complete:
        assert ids == sorted(oracle), {'loaded': len(ids), 'expected': len(oracle)}
        assert not s['table']['hasMore'], s['table']
    table.coverage(page)
    return {'loaded': len(ids), 'counters': counts, 'cards': len(s['cards']),
            'prospect_cards': sum(item['kind'] == 'prospect' for item in s['cards']),
            'index_queries': len(page.evaluate('testTable.calls.queries'))}


def assert_graph(page, expected):
    s = state(page)
    oracle = {r['id']: r for r in expected}
    records = s['graphInput']
    assert records is not None
    assert len(records) == len(oracle), {'graph_input': len(records), 'expected': len(oracle)}
    assert sorted(r['id'] for r in records) == sorted(oracle), 'Gráficas deben recibir todos los IDs, no tarjetas'
    assert s['analysisIds'] == sorted(oracle)
    assert not re.search(r'PRIVATE_HISTORY|PRIVATE_IMAGE|PRIVATE_SIGNATURE|historial_expediente|foto_base64|firma_base64|latitud|longitud', json.dumps(records))
    people = {}
    for record in records:
        original = oracle[record['id']]
        assert record['uid'] == record['user_uid'] == original['uid']
        assert record['nombre_usuario'] == original['nombre_usuario']
        people[original['uid']] = {'uid': original['uid'], 'name': original['nombre_usuario'], 'role': original['rol'],
                                   'plaza': 'TAMPICO', 'general': int(original['tipo'] == 'GENERAL'),
                                   'cobranza': int(original['tipo'] == 'COBRANZA'),
                                   'prospeccion': int(original['tipo'] == 'PROSPECCION'), 'total': 1}
    actual = {person['uid']: {key: person[key] for key in next(iter(people.values()), {})}
              for person in s['collaborators']}
    assert actual == people, 'Cada ID corresponde a su responsable; no atribuir los cinco al último/creador'
    totals = {key: sum(person[key] for person in s['collaborators']) for key in ['general', 'cobranza', 'prospeccion', 'total']}
    assert totals['general'] + totals['cobranza'] + totals['prospeccion'] == totals['total'] == len(oracle)
    assert f"Análisis general · {len(oracle)} actividad(es) filtrada(s)" in page.locator('#activityPerformanceContainer').inner_text()
    usage = page.evaluate('testTable.calls.usage.filter(r=>r.name==="PANEL_ACTIVITY_GRAPHICS_RANGE")')
    assert usage and usage[-1]['records'] == len(oracle), usage
    return {'input_records': len(records), 'totals': totals, 'collaborators': len(actual), 'per_id_author_preserved': True}


def open_local(page):
    before = table.budget(page)
    graph_calls = state(page)['graphCalls']
    graphics = page.locator('#activityGraphicsSection')
    if not graphics.evaluate('(node)=>node.open'):
        graphics.locator(':scope > summary').click()
    plaza = page.locator('.activity-board-plaza').first
    if not plaza.evaluate('(node)=>node.open'):
        plaza.locator(':scope > summary').click()
    users = plaza.locator('.activity-board-user')
    first = users.first
    if not first.evaluate('(node)=>node.open'):
        first.locator(':scope > summary').click()
    card = first.locator('.activity-board-card').first
    if not card.evaluate('(node)=>node.open'):
        card.locator(':scope > summary').click()
    assert card.locator('.activity-board-card-content').is_visible()
    page.wait_for_timeout(60)
    assert table.budget(page) == before, 'Abrir gráficos/plaza/integrante/tarjeta no debe leer'
    assert state(page)['graphCalls'] == graph_calls, 'Abrir gráficos no genera análisis automáticamente'
    return {'local_expansion_additional_reads': 0}


def load_graph(page):
    previous = state(page)['graphCalls']
    page.locator('#activityGraphicsLoadButton').click()
    page.wait_for_function('!document.getElementById("activityGraphicsLoadButton").disabled && testTable.stats().active===0')
    assert state(page)['graphCalls'] == previous + 1, page.locator('#activityPerformanceContainer').inner_text()


def paginate(page, expected, errors, network, *, no_reads=False):
    milestones = [assert_parity(page, expected)]
    before = table.budget(page)
    while table.stats(page)['hasMore']:
        assert len(milestones) < 13, 'Paginación no termina dentro de las 12 páginas del rango'
        previous = milestones[-1]['loaded']
        previous_queries = len(page.evaluate('testTable.calls.queries'))
        graph_calls = state(page)['graphCalls']
        page.locator('[onclick="window.loadMoreActivities()"]').click()
        table.settled(page)
        milestones.append(assert_parity(page, expected))
        assert previous <= milestones[-1]['loaded'] <= previous + 50
        if milestones[-1]['loaded'] == previous:
            assert milestones[-1]['index_queries'] > previous_queries, 'Ni IDs ni cursor avanzaron'
        assert state(page)['graphCalls'] == graph_calls, 'Cargar más no genera gráficos aunque estén abiertos'
        table.safe(page, errors, network)
        if no_reads:
            assert table.budget(page) == before, 'Paginación debe reutilizar las fichas ya leídas para gráficos'
    assert_parity(page, expected, complete=True)
    return milestones


def filters(page, errors, network):
    results = []
    cases = [('activityType', 'PROSPECCION'), ('activityType', 'COBRANZA'), ('activityType', 'GENERAL'),
             ('activityRole', 'GESTOR'), ('activityRole', 'LIDER A'), ('activityRole', 'GERENTE'),
             ('activityUser', 'Responsable 404'), ('activityUser', 'qa550@example.invalid'),
             ('activityUser', 'qa400@example.invalid,qa404@example.invalid')]
    for field, value in cases:
        reset(page)
        node = page.locator('#' + field)
        if node.evaluate('(n)=>n.tagName') == 'SELECT':
            node.select_option(value)
        else:
            node.fill(value)
        expected = expected_rows(page)
        table.click_search(page)
        milestones = paginate(page, expected, errors, network)
        assert state(page)['graphCalls'] == 0
        before = table.budget(page)
        page.locator('#activityGraphicsSection > summary').click()
        page.wait_for_timeout(30)
        assert table.budget(page) == before
        load_graph(page)
        assert table.budget(page) == before
        graph = assert_graph(page, expected)
        table.safe(page, errors, network)
        results.append({'field': field, 'value': value, 'milestones': milestones, 'graphics': graph})
    reset(page)
    page.locator('#activityActionTrigger').click()
    for action in ['GENERAL|LLAMADA', 'COBRANZA|AVISO EN PUERTA']:
        page.locator(f'#activityActionOptions input[value="{action}"]').check()
    page.locator('#activityActionTrigger').click()
    expected = expected_rows(page)
    table.click_search(page)
    milestones = paginate(page, expected, errors, network)
    before = table.budget(page)
    page.locator('#activityGraphicsSection > summary').click()
    page.wait_for_timeout(30)
    assert table.budget(page) == before
    load_graph(page)
    assert table.budget(page) == before
    graph = assert_graph(page, expected)
    table.safe(page, errors, network)
    results.append({'multiple_actions': ['GENERAL|LLAMADA', 'COBRANZA|AVISO EN PUERTA'],
                    'milestones': milestones, 'graphics': graph})
    return results


def run():
    script, manifest = table.make_script()
    required = {'f:activityMatchesCriteria', 'f:activityDirectConsolidateRecords', 'f:loadActivityRangeAnalysisData',
                'f:activityCopyDisplayMetadata', 'f:buildActivityDisplayItems',
                'a:renderActivityPerformanceDashboard', 'a:loadActivityGraphics'}
    assert required <= set(manifest['real_symbols']), required - set(manifest['real_symbols'])
    script += FIXTURE_AND_OBSERVERS
    (OUT / 'real-count-frontend-extracted.js').write_text(script + '\n')
    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width in [1440, 768, 390]:
            context = browser.new_context(viewport={'width': width, 'height': 1000}, locale='es-MX',
                                          timezone_id='America/Mexico_City', offline=True)
            context.route('**/*', lambda route: route.abort())
            page = context.new_page()
            errors, network = [], []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('request', lambda r: network.append(r.url))
            try:
                page.set_content(table.document())
                page.add_script_tag(content=script)
                reset(page)
                expected = expected_rows(page)
                assert len(expected) == 600
                expected_ids = sorted(r['id'] for r in expected)
                date_audit = page.evaluate('parity.sourceDateAudit()')
                for source, audit in date_audit.items():
                    assert audit['matched'] == expected_ids, source
                    assert audit['capturedInsideUpdatedOutside'] == 600, audit
                    assert audit['capturedOutsideUpdatedInside'] == 24000, audit
                table.click_search(page)
                first = assert_parity(page, expected)
                assert first['loaded'] == first['counters']['activityTotal'] == 50
                assert len(page.evaluate('testTable.calls.queries')) == 1
                assert state(page)['graphCalls'] == 0
                local = open_local(page)
                page.screenshot(path=str(OUT / f'counts-{width}-first50.png'), full_page=True)
                milestones = paginate(page, expected, errors, network)
                assert [step['loaded'] for step in milestones] == list(range(50, 601, 50))
                final = state(page)
                prospect_cards = [item for item in final['cards'] if item['kind'] == 'prospect']
                assert final['counters'] == {'activityTotal': 600, 'activityGeneral': 200, 'activityCobranza': 200, 'activityProspeccion': 200}
                assert len(final['cards']) == 440 and len(prospect_cards) == 40
                assert all(item['loadedCount'] == 5 for item in prospect_cards)
                assert final['ids'] == final['directEntryIds'] == expected_ids
                assert final['graphCalls'] == 0, 'Ni Buscar ni 11 Cargar más deben disparar gráficos'
                budget = table.budget(page)
                assert budget['queries'] == 12 and budget['returned'] == 611, budget
                assert [q['returned'] for q in budget['pages']] == [51] * 11 + [50]
                assert budget['identity_leaves'] == [] and budget['shallow'] == []
                assert all(set(q['keys']) <= set(expected_ids) for q in budget['pages']), 'Se leyó un señuelo fuera de rango'
                open_local(page)
                assert table.budget(page) == budget
                load_graph(page)
                complete_graph = assert_graph(page, expected)
                assert complete_graph['totals'] == {'general': 200, 'cobranza': 200, 'prospeccion': 200, 'total': 600}
                assert table.budget(page) == budget, 'Gráfico tras paginar no vuelve a leer'
                load_graph(page)
                assert_graph(page, expected)
                assert table.budget(page) == budget, 'Repetir gráfico usa el rango ya leído'
                table.safe(page, errors, network)
                # A bounded viewport screenshot avoids a 600-author full-page image.
                page.locator('#activityGraphicsSection').scroll_into_view_if_needed()
                page.screenshot(path=str(OUT / f'counts-{width}-graphics600.png'))
                # New run: 100 table records, graphic explicitly completes 600;
                # later table pagination consumes those records without I/O.
                reset(page)
                table.click_search(page)
                page.locator('[onclick="window.loadMoreActivities()"]').click()
                table.settled(page)
                assert assert_parity(page, expected)['loaded'] == 100
                assert len(page.evaluate('testTable.calls.queries')) == 2
                assert state(page)['graphCalls'] == 0
                open_local(page)
                assert len(page.evaluate('testTable.calls.queries')) == 2
                load_graph(page)
                partial_graph = assert_graph(page, expected)
                assert len(page.evaluate('testTable.calls.queries')) == 12
                assert assert_parity(page, expected)['loaded'] == 100, 'Gráfico no debe fingir 600 ya visibles en tabla'
                assert state(page)['directEntryIds'] == expected_ids
                cached = paginate(page, expected, errors, network, no_reads=True)
                assert [item['loaded'] for item in cached] == list(range(100, 601, 50))
                assert table.budget(page)['pages'] == budget['pages'], 'Mismas páginas acotadas en ambos recorridos'
                assert_graph(page, expected)
                table.safe(page, errors, network)
                result = {'width': width, 'first_page': first, 'all_pages': milestones,
                          'final': {'ids': expected_ids, 'raw_count': 600, 'cards': 440, 'prospect_cards': 40,
                                    'five_records_per_prospect': True},
                          'date_sources': {name: {k: v for k, v in audit.items() if k != 'matched'} for name, audit in date_audit.items()},
                          'graphics_after_full_pagination': complete_graph,
                          'graphics_explicitly_complete_after100': partial_graph,
                          'cached_table_pagination': cached, 'budget': budget, **local,
                          'network': network, 'errors': errors}
                if width == 1440:
                    result['filters'] = filters(page, errors, network)
                results.append(result)
                (OUT / 'count-progress.json').write_text(json.dumps(results, indent=2, ensure_ascii=False) + '\n')
            except Exception:
                (OUT / f'count-failure-{width}.json').write_text(json.dumps({
                    'errors': errors, 'network': network,
                    'state': page.evaluate('window.parity?.state() || null'),
                    'calls': page.evaluate('window.testTable?.calls || null'),
                    'text': page.locator('body').inner_text()}, indent=2, ensure_ascii=False) + '\n')
                page.screenshot(path=str(OUT / f'count-failure-{width}.png'))
                raise
            finally:
                context.close()
        browser.close()
    report = {'passed': True, 'network_isolation': 'Linux unshare --net + Playwright offline + route abort',
              'fixture': {'raw_records': 600, 'general': 200, 'cobranza': 200, 'prospeccion': 200,
                          'prospect_flows': 40, 'records_per_prospect': 5, 'outside_capture_range_decoys': 24000,
                          'capture_and_update_diverge_in_summary_and_canonical': True},
              'results': results, 'extraction': manifest}
    (OUT / 'count-results.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps({'passed': True, 'viewports': [r['width'] for r in results],
                      'all_page_counts': [[s['loaded'] for s in r['all_pages']] for r in results],
                      'graphics': [r['graphics_after_full_pagination'] for r in results],
                      'filter_cases': len(results[0]['filters']), 'evidence_dir': str(OUT),
                      'index_sha256': manifest['index_sha256']}, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    try:
        run()
    except Exception as exc:
        failure = {'passed': False, 'error': str(exc), 'traceback': traceback.format_exc(), 'evidence_dir': str(OUT)}
        (OUT / 'count-failure.json').write_text(json.dumps(failure, indent=2, ensure_ascii=False) + '\n')
        print(json.dumps(failure, indent=2, ensure_ascii=False), flush=True)
        raise
