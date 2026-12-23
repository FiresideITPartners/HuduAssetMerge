"""Mock Hudu for testing hudu-merge.js. All data is fake. Markup copies the structure of real Hudu pages."""
import copy, html, json, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
JS = Path(__file__).resolve().parent.parent / 'extension' / 'hudu-merge.js'
TOKEN = 'tok123'
CO = {'1': ('c00000000001', 'Acme'), '2': ('c00000000002', 'Other Co')}
LAY = {'1': ('d00000000001', 'Computers / Laptops'), '2': ('retired-gear', 'Retired Gear')}
def A(id, name, cards=(), co='1', lay='1', **k):
    return dict(id=id, name=name, cards=[dict(id=c[0], src=c[1], ext=c[2], movable=(len(c) < 4)) for c in cards], co=co, lay=lay,
                fields=k.get('fields', {}), rel=k.get('rel', []), files=k.get('files', 0), pw=k.get('pw', 0), labels=k.get('labels', 0),
                archived=k.get('archived', False), fault=k.get('fault'))
SEED = {
 'aaaaaaaaaaa1': A(5001, 'Winner PC', [(101, 'Ninja', '9001')], fields={'Notes': 'keep me'}),
 'bbbbbbbbbbb1': A(5002, 'WINNER-PC-HOST', [(102, 'Huntress', '7001')], labels=1),
 'bbbbbbbbbbb2': A(5003, 'Dup with extras', [(103, 'Huntress', '77')], rel=[('Example Host', 'ccccccccccc9')], pw=2, files=1, fields={'Notes': 'other', 'Location': 'Shelf 3', 'Backed Up': True, 'Leased': False}),
 'bbbbbbbbbbb3': A(5004, 'Wrong company', [(104, 'Huntress', '78')], co='2'),
 'bbbbbbbbbbb4': A(5005, 'Silent failure', [(105, 'Huntress', '79')], fault='move_noop'),
 'bbbbbbbbbbb5': A(5006, 'Stuck card', [(106, 'Huntress', '80', 'stuck')]),
 'bbbbbbbbbbb6': A(5007, '<img src=x onerror="window.__xss=1">', [(107, 'Auvik', 'x1'), (108, 'HaloPSA', '8001')], lay='2'),
 'bbbbbbbbbbb7': A(5008, 'Archived PC', [(109, 'Huntress', '81')], archived=True),
 'bbbbbbbbbbb8': A(5009, 'Delete refused', [(110, 'Huntress', '82')], fault='delete_403'),
 'bbbbbbbbbbb9': A(5010, 'Second Ninja', [(111, 'Ninja', '9002')]),
 'bbbbbbbbbb10': A(5011, 'Only related to winner', [(112, 'Huntress', '83')], rel=[('Winner PC', 'aaaaaaaaaaa1')]),
}
DB = copy.deepcopy(SEED); LOG = []
e = lambda s: html.escape(str(s), quote=True)
def page(slug):
    a = DB[slug]; cs, cn = CO[a['co']]; ls, ln = LAY[a['lay']]
    item = lambda l, v: f'<div class="card__item "><div class="card__item-slot"> {e(l)} </div><div class="card__item-slot"> <div class="field">{'<i class="fas fa-check-circle success"></i>' if v is True else '<i class="fas fa-times-circle"></i>' if v is False else e(v)}</div><button>Copy</button></div></div>'
    side = lambda n, c, t='': f'<div class="asset-sidebar__group"><header><h2><button type="button"><i></i><span>{n}</span> <span {t}>({c})</span></button></h2></header></div>'
    cards = ''.join(f'''<div class="card card--synced"><header class="card--synced__header"><h1>In {e(c["src"])}</h1><i data-tippy-content="Last synced: 23 Dec. 2026 7:00 am. ID: {e(c["ext"])}"></i></header>
      <div class="button-group">{f'<a class="button" data-turbo-frame="modal" href="/cards/{c["id"]}/move?company={cs}">Move</a>' if c["movable"] else ''}<a data-method="delete" href="/cards/{c["id"]}">Delete</a></div>{item("Name", a["name"])}</div>''' for c in a['cards'])
    return f'''<!doctype html><html><head><title>{e(a["name"])} - Test</title><meta name="csrf-token" content="{TOKEN}">
    <style>body{{background:rgb(245,245,245);font-family:Segoe UI;margin:0;padding:20px}}aside{{margin-top:20px}}</style></head><body>
    <div class="sidebar"><a href="/c/{cs}/{ls}">{ln} <span>{a["id"]}</span></a></div>
    <nav class="breadcrumb breadcrumb--content"><a href="/c">Clients</a> <a href="/c/{cs}">{cn}</a> <a href="/c/{cs}/{ls}">{ln}</a></nav>
    <form action="/a/{slug}" method="post"><input id="newNameInput" name="asset[name]" value="{e(a["name"])}"></form>
    <div class="name__buttons"><div class="button-group"><a id="edit-shortcut" href="/a/{slug}/edit">Edit</a>
      <a href="/flags/new?record_id={a["id"]}&amp;record_type=Asset">Flag</a>
      <a data-method="post" href="/bulk_operations/archive_records?ids%5B%5D={a["id"]}&amp;record_type=Asset"><i></i>{"Unarchive" if a["archived"] else "Archive"}</a>
      <a data-method="delete" href="/a/{slug}">Permanent delete</a></div></div>
    <main class="cpanel__main"><div class="entity_flags">{"Archived on Wednesday, 1 Jan. 2025" if a["archived"] else ""}</div>
      <div class="card">{"".join(item(k, v) for k, v in a["fields"].items())}</div>{cards}</main>
    <aside class="cpanel__aside"><div data-relater-id-value="{a["id"]}" data-relater-type-value="Asset" data-relater-company-id-value="{a["co"]}" data-relater-company-name-value="{cn}">{side("Related Items", 0)}</div>
      {side("Passwords", a["pw"])}{side("Labels", a["labels"])}{side("Runs", 0)}{side("Photos", 0)}{side("Files", 0)}{side("Comments", 0)}<h2>Activity</h2></aside>
    <script src="/hudu-merge.js"></script></body></html>'''
ENTITY = {'Asset': 'asset', 'AssetPassword': 'asset_password'}
def table(rtype='Asset', v='new', only=''):
    pick = only.split(',') if only else list(DB)
    rows = ''.join(f'''<tr><th class="table__asset__name"><a data-turbo-frame="sidepanel" style="display:none" href="/a/{s}/preview?company=1">Preview</a>
      <div class="table-scroll__check"><input type="checkbox" name="ids[]" value="{a["id"]}"></div>
      <a data-turbo-frame="_top" href="/{'a' if rtype == 'Asset' else 'passwords'}/{s}"> {e(a["name"])} </a></th></tr>''' for s, a in DB.items() if s in pick and (a['co'] == '1' or rtype != 'Asset'))
    grid = f'<div class="table-scroll"><table><thead><tr><th><input type="checkbox"> Name</th></tr></thead><tbody>{rows}</tbody></table></div>'
    if v == 'old':  # Hudu 2.50.0
        return f'''<turbo-frame id="results"><div id="datatable" data-controller="checkbox-select-all"><div class="table-scroll__actions"><aside>
      <div class="table-scroll__bulk" data-checkbox-select-all-target="actions" style="display:none"><span class="count"></span>
      <div class="dropdown"><a class="button button--secondary">Bulk Actions</a><div class="dropdown__content hidden" hidden>
      <a href="/bulk_operations/change_labels/new?company_id=1&amp;record_type={rtype}">Change labels</a>
      <form action="/bulk_operations/delete_records?record_type={rtype}" method="post"><input type="hidden" name="ids"></form></div></div></div></aside></div>{grid}</div></turbo-frame>'''
    # Hudu 2.50.3
    return f'''<turbo-frame id="results"><div class="bulk-selector-container" data-controller="bulk-selector floating-action-menu" data-bulk-selector-entity-value="{ENTITY[rtype]}" data-bulk-selector-selected-ids-value="[]">
      <div id="datatable">{grid}</div><div data-floating-action-menu-target="menu" class="floating-menu floating-menu--hidden"><div class="floating-menu__content"><span class="floating-menu__counter"></span>
      <div class="floating-menu__actions"></div><button class="floating-menu__close">x</button></div></div></div></turbo-frame>'''
# Stands in for Hudu's own page script: connect() is what runs when a table appears.
TABLE_JS = '''
const KEY = 'bulk_selection_asset_' + location.pathname, $ = (s) => document.querySelector(s), boxes = () => [...document.querySelectorAll('tbody input')];
function show(ids) {
  const c = $('.bulk-selector-container');
  if (!c) { $('.table-scroll__bulk').style.display = ids.length ? '' : 'none'; $('.count').textContent = ids.length + ' selected '; return; }
  c.dataset.bulkSelectorSelectedIdsValue = JSON.stringify(ids);
  ids.length ? sessionStorage.setItem(KEY, JSON.stringify(ids)) : sessionStorage.removeItem(KEY);
  boxes().forEach((b) => { b.checked = ids.includes(b.value); });
  $('.floating-menu').className = 'floating-menu floating-menu--' + (ids.length ? 'visible' : 'hidden');
  $('.floating-menu__counter').textContent = ids.length ? ids.length + ' selected' : '';
}
function connect() {
  if (!$('.bulk-selector-container')) return;
  $('.floating-menu__actions').innerHTML = '<button class="floating-menu__action">Archive</button>';
  $('.floating-menu__close').onclick = () => show([]);
  show(JSON.parse(sessionStorage.getItem(KEY) || '[]'));
}
document.addEventListener('change', (ev) => {
  if (ev.target.closest('thead')) boxes().forEach((b) => { b.checked = ev.target.checked; });
  const here = boxes().map((b) => b.value), c = $('.bulk-selector-container');
  const kept = c ? JSON.parse(c.dataset.bulkSelectorSelectedIdsValue).filter((id) => !here.includes(id)) : [];
  show([...kept, ...boxes().filter((b) => b.checked).map((b) => b.value)]);
});'''
def table_page(rtype, v, only):
    return f'''<!doctype html><html><head><title>Table</title><meta name="csrf-token" content="{TOKEN}">
    <style>.floating-menu{{position:fixed;bottom:20px;left:30%;background:#fff;padding:12px}}.floating-menu--hidden{{display:none}}.floating-menu__content{{display:flex;gap:12px}}</style></head>
    <body style="background:rgb(245,245,245);font-family:Segoe UI">{table(rtype, v, only)}
    <script>{TABLE_JS}</script><script src="/hudu-merge.js"></script><script>connect()</script></body></html>'''
def find_card(cid):
    for s, a in DB.items():
        for c in a['cards']:
            if str(c['id']) == cid: return s, a, c
    return None, None, None
by_id = lambda i: next((s for s, a in DB.items() if str(a['id']) == i), None)
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, code, body='', ct='text/html; charset=utf-8', loc=None):
        b = body.encode(); self.send_response(code); self.send_header('Content-Type', ct); self.send_header('Content-Length', str(len(b)))
        if loc: self.send_header('Location', loc)
        self.end_headers(); self.wfile.write(b)
    js = lambda self, o: self.out(200, json.dumps(o), 'application/json')
    def do_GET(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}; p = u.path
        if p == '/hudu-merge.js': return self.out(200, JS.read_text(encoding='utf-8'), 'text/javascript; charset=utf-8')
        if p == '/run-tests.js': return self.out(200, (Path(__file__).parent / 'run-tests.js').read_text(encoding='utf-8'), 'text/javascript; charset=utf-8')
        if p == '/state': return self.js({'assets': {s: {'name': a['name'], 'cards': [c['id'] for c in a['cards']], 'archived': a['archived']} for s, a in DB.items()}, 'log': LOG})
        if p == '/reset': DB.clear(); DB.update(copy.deepcopy(SEED)); LOG.clear(); return self.js({'ok': True})
        if p == '/addpw': DB[q['slug']]['pw'] += 1; return self.js({'ok': True})
        if p == '/': return self.out(302, loc='/a/aaaaaaaaaaa1')
        if p == '/relations/get_relations':
            r = DB[by_id(q['id'])]['rel']; return self.js({'relations': {'0': {'name': 'x', 'items': [{'name': n, 'slug': s} for n, s in r]}} if r else {}, 'total_size': len(r)})
        if p == '/uploads': return self.js([{'id': i} for i in range(DB[q['id']]['files'])])
        opts = (q.get('type', 'Asset'), q.get('v', 'new'), q.get('only', ''))
        if p == '/table': return self.out(200, table_page(*opts))
        if p == '/table_frame': return self.out(200, table(*opts))
        m = re.fullmatch(r'/a/([0-9a-f]{12})', p)
        if m: return self.out(200, page(m[1])) if m[1] in DB else self.out(404, '<title>404</title>')
        m = re.fullmatch(r'/cards/(\d+)/move', p)
        if m:
            s, a, c = find_card(m[1]); hid = f'<input type="hidden" name="_method" value="put"><input type="hidden" name="authenticity_token" value="{TOKEN}"><input type="hidden" name="card_id" value="{m[1]}"><input type="hidden" name="company_id" value="{a["co"]}">'
            return self.out(200, f'<turbo-frame id="modal"><form action="/cards/{m[1]}/create_asset" method="post">{hid}<input name="name"></form><form action="/cards/{m[1]}/change_asset" method="post">{hid}<select name="asset_id"></select></form></turbo-frame>')
        self.out(404, 'nope')
    def do_POST(self):
        u = urlparse(self.path); p = u.path
        f = {k: v[0] for k, v in parse_qs(self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode()).items()}
        LOG.append([p, {k: v for k, v in f.items() if k != 'authenticity_token'}])
        if f.get('authenticity_token') != TOKEN: return self.out(422, 'bad token')
        m = re.fullmatch(r'/cards/(\d+)/change_asset', p)
        if m and f.get('_method') == 'put':
            s, a, c = find_card(m[1]); t = by_id(f['asset_id'])
            if a['fault'] != 'move_noop': a['cards'].remove(c); DB[t]['cards'].append(c)
            return self.out(302, loc=f'/a/{t}')
        m = re.fullmatch(r'/a/([0-9a-f]{12})', p)
        if m and f.get('_method') == 'delete':
            if DB[m[1]]['fault'] == 'delete_403': return self.out(403, 'no')
            del DB[m[1]]; return self.out(302, loc='/c/c00000000001/d00000000001')
        if p == '/bulk_operations/archive_records':
            s = by_id(parse_qs(u.query)['ids[]'][0]); DB[s]['archived'] = not DB[s]['archived']; return self.out(302, loc=f'/a/{s}')
        self.out(404, 'nope')
ThreadingHTTPServer(('127.0.0.1', 8765), H).serve_forever()
