// Runs against mock/server.py only. On http://localhost:8765, in the console: await (await import('/run-tests.js')).run()
// Pages are loaded in a frame, so each test starts clean and page changes can be checked.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what = f) => { for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await wait(20); } throw new Error('timed out: ' + what); };
const flat = (n) => (n ? n.innerText.replace(/\s*\n\s*/g, ' | ') : '');
const state = () => fetch('/state').then((r) => r.json());
const W = 'aaaaaaaaaaa1';
const D = (n) => 'bbbbbbbbbbbb'.slice(0, 12 - String(n).length) + n;
let frame;
const doc = () => frame.contentDocument;
const root = () => doc().querySelector('#hudu-merge-panel')?.shadowRoot;
const q = (s) => root().querySelector(s);
const boxes = () => [...root().querySelectorAll('.box')].map(flat).join(' || ');
const row = (slug) => [...root().querySelectorAll('.asset')].find((r) => r.querySelector('.name').getAttribute('href') === '/a/' + slug);
const mainBtn = () => q('footer [data-key="run"]');
const click = async (sel) => { (typeof sel === 'string' ? q(sel) : sel).click(); await wait(20); };
const finishAs = (v) => click(`[data-key="finish-${v}"]`);
const ready = () => until(() => root() && mainBtn(), 'panel ready');

async function visit(path, reset = true) {
  if (reset) { await fetch('/reset'); sessionStorage.clear(); }
  frame?.remove();
  frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff;z-index:9';
  document.body.append(frame);
  await new Promise((r) => { frame.onload = r; frame.src = path; });
}
async function add(value) {
  q('input[type=text]').value = value;
  q('form.find button').click();
  await wait(30); await ready();
}
async function fromAsset(value, reset = true) {
  await visit('/a/' + W, reset);
  doc().querySelector('.hudu-merge-open').click();
  await ready();
  await add(value);
}
const tick = (slugs) => slugs.forEach((s) => [...doc().querySelectorAll('tbody tr')].find((r) => r.querySelector(`a[href="/a/${s}"]`)).querySelector('input').click());
let v = 'new'; // which Hudu table to test: new is 2.50.3, old is 2.50.0
async function fromTable(slugs, winner = W) {
  await visit('/table?v=' + v);
  tick(slugs);
  doc().querySelector('.hudu-merge-open').click();
  await ready();
  if (winner) await click(`[data-key="win-${winner}"]`);
}
async function merge() {
  mainBtn().click();
  await until(() => q('.done') || q('ol.log ~ .box.bad'), 'merge finished');
  return { text: flat(q('main')), ...(await state()) };
}

export async function run() {
  if (location.host !== 'localhost:8765') throw new Error('Mock only');
  const results = [];
  const test = async (name, fn) => {
    const bad = [];
    const ok = (cond, what) => { if (!cond) bad.push(what || 'check failed'); };
    try { await fn(ok); } catch (e) { bad.push(String(e)); }
    results.push((bad.length ? 'FAIL ' : 'pass ') + name + (bad.length ? ': ' + bad.join('; ') : ''));
  };
  const rejects = (name, value, expected) => test(name, async (ok) => { await fromAsset(value); ok(boxes().includes(expected), boxes()); ok(row(W), 'open asset stays listed'); });

  // Asset page
  await rejects('rejects empty input', '', 'Paste an asset URL');
  await rejects('rejects integer IDs', '1234', 'not an asset slug');
  await rejects('rejects company URLs', location.origin + '/c/c00000000001', 'not an asset page');
  await rejects('rejects other hosts', 'https://example.com/a/' + D(1), 'That URL is for example.com');
  await rejects('rejects the open asset', W, 'already in the list');
  await rejects('reports unknown slugs', '0123456789ab', 'no asset with the slug');
  await test('asset page: open asset is the winner, clean duplicate is deleted', async (ok) => {
    await fromAsset(`${location.origin}/a/${D(1)}?tab=1`);
    ok(flat(row(W)).includes('Winner') && flat(row(D(1))).includes('Will be deleted'), 'roles');
    ok(flat(row(W)).includes('Computers / Laptops,'), 'layout name should have no count');
    ok(mainBtn().innerText === 'Move 1 card, delete 1 duplicate', mainBtn().innerText);
    const r = await merge();
    ok(r.assets[W].cards.join() === '101,102' && !r.assets[D(1)], 'merged');
    ok(r.log.length === 2 && r.log[0][0] === '/cards/102/change_asset' && r.log[0][1].asset_id === '5001', 'move goes first');
  });
  await test('extras: listed, and kept unless ticked', async (ok) => {
    await fromAsset(D(2));
    for (const t of ['1 related item: Example Host', '1 file', '2 linked passwords', '"Location": Shelf 3', '"Backed Up": Yes']) ok(boxes().includes(t), 'missing ' + t);
    ok(!boxes().includes('Leased'), 'a "no" field is not a loss'); ok(mainBtn().innerText === 'Move 1 card, keep 1 duplicate', mainBtn().innerText);
    const r = await merge(); ok(r.assets[D(2)]?.cards.length === 0 && r.assets[W].cards.includes(103), 'kept, card moved');
  });
  await test('extras: deleted once ticked', async (ok) => { await fromAsset(D(2)); await click(`[data-key="ok-${D(2)}"]`); ok(mainBtn().innerText.includes('delete 1'), mainBtn().innerText); const r = await merge(); ok(!r.assets[D(2)], 'deleted'); });
  await test('different company is blocked', async (ok) => { await fromAsset(D(3)); ok(mainBtn().disabled && boxes().includes('different company'), boxes()); });
  await test('silent move failure keeps the duplicate', async (ok) => { await fromAsset(D(4)); const r = await merge(); ok(r.text.includes('Stopped.') && r.assets[D(4)] && r.log.length === 1, r.text); });
  await test('card without Move is blocked', async (ok) => { await fromAsset(D(5)); ok(mainBtn().disabled && boxes().includes('no Move button') && !boxes().includes('nothing to move'), boxes()); });
  await test('two cards, other layout, hostile name', async (ok) => {
    await fromAsset(D(6)); ok(boxes().includes("Layout is Retired Gear, but the winner's is Computers / Laptops"), boxes());
    const r = await merge(); ok(r.assets[W].cards.join() === '101,107,108' && !r.assets[D(6)], 'both moved'); ok(!frame.contentWindow.__xss && !q('img'), 'name must stay text');
  });
  await test('archived duplicate is not un-archived; archived winner is blocked', async (ok) => {
    await fromAsset(D(7)); await finishAs('archive'); ok(flat(row(D(7))).includes('Will be kept'), 'archive would unarchive it');
    await click(`[data-key="win-${D(7)}"]`); ok(mainBtn().disabled && boxes().includes('winner is archived'), 'blocked');
  });
  await test('refused delete is reported', async (ok) => { await fromAsset(D(8)); const r = await merge(); ok(r.text.includes('still there (Hudu returned 403)') && r.assets[D(8)], r.text); });
  await test('same integration on both warns', async (ok) => { await fromAsset(D(9)); ok(boxes().includes('end up with 2 Ninja cards'), boxes()); });
  await test('relation to the winner is not a loss', async (ok) => { await fromAsset(D(10)); ok(mainBtn().innerText.includes('delete 1') && !boxes(), boxes()); });
  await test('archive option', async (ok) => { await fromAsset(D(1)); await finishAs('archive'); const r = await merge(); ok(r.assets[D(1)]?.archived && r.assets[W].cards.includes(102), 'archived'); });
  await test('change after preview stops before any write', async (ok) => { await fromAsset(D(1)); await fetch('/addpw?slug=' + D(1)); const r = await merge(); ok(r.text.includes('Nothing was done') && r.log.length === 0, r.text); });
  await test('choosing the other winner reverses the direction', async (ok) => {
    await fromAsset(D(1)); await click(`[data-key="win-${D(1)}"]`); const r = await merge(); ok(r.assets[D(1)].cards.join() === '102,101' && r.assets[W], 'moved the other way; winner-only field kept the old asset');
  });

  // Tables
  for (v of ['new', 'old']) {
    await test(`${v} table: no winner until one is chosen`, async (ok) => {
      await fromTable([W, D(1), D(10)], null);
      ok(root().querySelectorAll('.asset').length === 3, 'three rows'); ok(!q('[name=winner]:checked') && mainBtn().disabled && mainBtn().innerText === 'Choose the winner', mainBtn().innerText);
    });
    await test(`${v} table: merges several, one at a time, then refreshes the table`, async (ok) => {
      await fromTable([D(1), W, D(6)]);
      ok(mainBtn().innerText === 'Move 3 cards, delete 2 duplicates', mainBtn().innerText);
      const r = await merge();
      ok(r.assets[W].cards.join() === '101,102,107,108' && !r.assets[D(1)] && !r.assets[D(6)], 'all merged');
      ok(r.log.map((l) => l[0]).join() === `/cards/102/change_asset,/a/${D(1)},/cards/107/change_asset,/cards/108/change_asset,/a/${D(6)}`, 'order ' + r.log.map((l) => l[0]));
      const old = doc(); [...root().querySelectorAll('footer button')].find((b) => b.innerText === 'Back to the table').click();
      await until(() => doc() !== old && doc().readyState === 'complete' && doc().querySelector('tbody'), 'table reload'); ok(!doc().querySelector(`a[href="/a/${D(1)}"]`), 'row gone');
    });
    await test(`${v} table: clean ones are deleted, one with extras is kept`, async (ok) => {
      await fromTable([W, D(1), D(2)]); ok(mainBtn().innerText === 'Move 2 cards, delete 1 duplicate, keep 1 duplicate', mainBtn().innerText);
      const r = await merge(); ok(!r.assets[D(1)] && r.assets[D(2)] && r.assets[W].cards.join() === '101,102,103', 'mixed result');
    });
    await test(`${v} table: ticks reset when the winner changes`, async (ok) => {
      await fromTable([W, D(1), D(2)]); await click(`[data-key="ok-${D(2)}"]`); await click(`[data-key="win-${D(1)}"]`); await click(`[data-key="win-${W}"]`); ok(mainBtn().innerText.includes('keep 1'), mainBtn().innerText);
    });
    await test(`${v} table: stops at a failure, then resumes with the rest`, async (ok) => {
      await fromTable([W, D(1), D(4), D(10)]);
      const r = await merge(); ok(r.text.includes('1 of 3 duplicates finished'), r.text); ok(!r.assets[D(1)] && r.assets[D(4)] && r.assets[D(10)].cards.length === 1, 'later ones untouched');
      await click('footer button'); await ready(); ok(root().querySelectorAll('.asset').length === 3 && !row(D(1)), 'finished one dropped');
      await click(row(D(4)).querySelector('button')); const r2 = await merge(); ok(!r2.assets[D(10)] && r2.assets[D(4)], 'rest merged');
    });
    await test(`${v} table: one blocked asset blocks all until removed`, async (ok) => { await fromTable([W, D(1), D(5)]); ok(mainBtn().disabled, 'blocked'); await click(row(D(5)).querySelector('button')); ok(!mainBtn().disabled, 'free again'); });
    await test(`${v} table: warns when separate devices are probably mixed`, async (ok) => { await fromTable([W, D(1), D(10)]); ok(flat(q('.box')).includes('end up with 2 Huntress cards') && q('main').firstElementChild.matches('.box'), 'must be first: ' + boxes()); });
    await test(`${v} table: can add an asset that is not in the table`, async (ok) => { await fromTable([W, D(1)]); await add(D(6)); ok(row(D(6)) && row(W).querySelector('input').checked && !mainBtn().disabled, 'added, winner kept'); });
    await test(`${v} table: "select all" over the limit is refused`, async (ok) => {
      await visit('/table?v=' + v); const t = doc().querySelector('tbody'); t.append(t.lastElementChild.cloneNode(true)); t.lastElementChild.querySelector('input').value = '9999'; t.lastElementChild.querySelector('a[data-turbo-frame=_top]').setAttribute('href', '/a/cccccccccccc');
      doc().querySelector('thead input').click(); doc().querySelector('.hudu-merge-open').click(); await ready(); ok(boxes().includes('at most 10') && !root().querySelector('.asset'), boxes());
    });
    await test(`${v} table: button survives a table refresh, without doubling`, async (ok) => {
      await visit('/table?v=' + v); const html = await fetch('/table_frame?v=' + v).then((r) => r.text());
      doc().querySelector('#results').outerHTML = html; const send = () => doc().querySelector('#results').dispatchEvent(new Event('turbo:frame-load', { bubbles: true })); send(); send();
      ok(doc().querySelectorAll('.hudu-merge-open').length === 1, 'exactly one');
    });
    await test(`${v} table: no button on a passwords table`, async (ok) => { await visit('/table?type=AssetPassword&v=' + v); ok(!doc().querySelector('.hudu-merge-open'), 'must not appear'); });
  }

  // Only in the newer table, which keeps the selection when rows leave the screen or the page reloads
  v = 'new';
  const showOnly = async (slugs) => {
    const html = await fetch('/table_frame?only=' + slugs).then((r) => r.text());
    doc().querySelector('#results').outerHTML = html;
    doc().querySelector('#results').dispatchEvent(new Event('turbo:frame-load', { bubbles: true }));
    frame.contentWindow.connect();
  };
  await test('selection: Hudu rebuilding its actions does not remove the button', async (ok) => {
    await visit('/table'); tick([W]); frame.contentWindow.connect();
    ok(doc().querySelectorAll('.floating-menu--visible .hudu-merge-open').length === 1 && doc().querySelector('.hudu-merge-open').nextElementSibling.matches('.floating-menu__close'), 'beside Clear');
  });
  await test('selection: assets ticked before the rows changed are included', async (ok) => {
    await visit('/table'); tick([W, D(1)]); await showOnly([D(6)]); tick([D(6)]);
    doc().querySelector('.hudu-merge-open').click(); await ready(); ok(root().querySelectorAll('.asset').length === 3 && row(W) && row(D(1)) && row(D(6)), 'all three listed');
  });
  await test('selection: rows it has never seen stop it, and nothing is opened', async (ok) => {
    await visit('/table'); tick([W, D(1)]); await visit('/table?only=' + D(6), false);
    let said = ''; frame.contentWindow.alert = (m) => { said = m; }; doc().querySelector('.hudu-merge-open').click(); await wait(100);
    ok(said.startsWith("2 selected assets can't be read") && !root(), said);
  });
  await test('selection: cleared after a merge, so deleted assets do not stay selected', async (ok) => {
    await fromTable([W, D(1)]); await merge(); ok(sessionStorage.length === 0 && !doc().querySelector('.floating-menu--visible'), 'cleared');
  });

  await fetch('/reset'); frame.remove();
  return results;
}
