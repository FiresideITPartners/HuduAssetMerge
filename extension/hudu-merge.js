/*
 * Hudu's public API cannot move integration cards, so this uses the same requests
 * the Hudu web page sends when you click Move and Permanent delete, in your own session:
 *
 *   GET  /cards/<card id>/move?company=<company slug>   the Move form
 *   PUT  /cards/<card id>/change_asset                  asset_id = winner
 *   DEL  /a/<asset slug>                                Permanent delete
 *
 * People only ever supply slugs. The integer IDs Hudu needs are read from the asset page.
 * These routes are not documented by Hudu and may change in an update. Every step is
 * checked by re-reading both assets, and anything unexpected stops before the delete.
 */
(() => {
  'use strict';
  if (window.__huduAssetMerge) return;
  window.__huduAssetMerge = true;

  const SLUG = /^[0-9a-f]{12}$/;
  const MAX_ASSETS = 10;
  const ASSET_PATH = /^\/a\/([0-9a-f]{12})\/?$/;

  class MergeError extends Error {}
  const fail = (msg) => { throw new MergeError(msg); };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  // ---------- slugs ----------

  function parseAssetSlug(input) {
    const text = clean(input);
    if (!text) fail('Paste an asset URL or slug.');
    let slug = text;
    if (text.includes('/')) {
      let url;
      try { url = new URL(text, location.origin); } catch { fail('That is not a valid URL.'); }
      if (url.host !== location.host) fail(`That URL is for ${url.host}, not ${location.host}.`);
      const m = url.pathname.toLowerCase().match(ASSET_PATH);
      if (!m) fail('That URL is not an asset page. Asset URLs look like /a/0a1b2c3d4e5f.');
      slug = m[1];
    }
    slug = slug.toLowerCase();
    if (!SLUG.test(slug)) {
      fail(`"${text}" is not an asset slug. Use the 12 characters after /a/ in the URL, like 0a1b2c3d4e5f.`);
    }
    return slug;
  }

  // ---------- reading Hudu ----------

  async function request(url, options = {}) {
    let res;
    try {
      res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    } catch {
      fail('Could not reach Hudu. Check your connection.');
    }
    if (new URL(res.url).pathname.startsWith('/login')) fail('Your Hudu session has ended. Sign in and try again.');
    return res;
  }

  async function getJson(url) {
    const res = await request(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) fail(`Hudu returned ${res.status} for ${url.split('?')[0]}.`);
    try { return await res.json(); } catch { fail(`Hudu sent an unreadable answer for ${url.split('?')[0]}.`); }
  }

  const parseHtml = async (res) => new DOMParser().parseFromString(await res.text(), 'text/html');

  function readCards(doc) {
    const cards = new Map();
    for (const link of doc.querySelectorAll('a[href*="/cards/"][href*="/move"]')) {
      const m = link.getAttribute('href').match(/\/cards\/(\d+)\/move/);
      if (!m) continue;
      const box = link.closest('.card--synced');
      const synced = box?.querySelector('[data-tippy-content*="ID:"]')?.dataset.tippyContent || '';
      cards.set(m[1], {
        id: m[1],
        moveUrl: link.getAttribute('href'),
        source: clean(box?.querySelector('h1, h2')?.textContent).replace(/^In /, '') || 'Unknown source',
        externalId: (synced.match(/ID:\s*(\S+)/) || [])[1] || '',
      });
    }
    return [...cards.values()];
  }

  function readFields(doc) {
    const fields = [];
    for (const item of doc.querySelectorAll('main .card:not(.card--synced) .card__item')) {
      if (item.closest('.card--synced')) continue;
      const slots = item.querySelectorAll(':scope > .card__item-slot');
      if (slots.length < 2) continue;
      const valueEl = slots[1].cloneNode(true);
      valueEl.querySelectorAll('button, script, style, template').forEach((e) => e.remove());
      let value = clean(valueEl.textContent);
      if (!value) {
        // Yes/no fields are drawn as an icon with no text.
        if (valueEl.querySelector('.fa-check-circle, .fa-circle-check')) value = 'Yes';
        else if (!valueEl.querySelector('.fa-times-circle, .fa-circle-xmark')
          && valueEl.querySelector('i, svg, img, iframe, video, object, embed')) value = '(shown as an image or icon)';
      }
      fields.push({ label: clean(slots[0].textContent), value });
    }
    return fields;
  }

  // null means "Hudu did not show this section", which is not the same as zero.
  function sidebarCount(doc, name) {
    for (const h of doc.querySelectorAll('aside h2')) {
      const m = clean(h.textContent).match(/^(.*?)\s*\((\d+)\)$/);
      if (m && m[1] === name) return Number(m[2]);
    }
    return null;
  }

  async function loadAsset(slug) {
    const res = await request(`/a/${slug}`, { headers: { Accept: 'text/html' } });
    if (res.status === 404) fail(`There is no asset with the slug ${slug}.`);
    if (!res.ok) fail(`Hudu returned ${res.status} for asset ${slug}.`);
    const landed = new URL(res.url).pathname.match(ASSET_PATH);
    if (!landed || landed[1] !== slug) fail(`Hudu did not open asset ${slug}. You may not have access to it.`);
    const doc = await parseHtml(res);

    const rel = doc.querySelector('[data-relater-type-value="Asset"][data-relater-id-value]');
    const flagHref = doc.querySelector('a[href*="/flags/new?"][href*="record_type=Asset"]')?.getAttribute('href');
    const idA = rel?.dataset.relaterIdValue;
    const idB = flagHref && new URL(flagHref, location.origin).searchParams.get('record_id');
    const id = idA || idB;
    if (!/^\d+$/.test(id || '') || (idA && idB && idA !== idB)) {
      fail(`Could not read the internal ID for ${slug}. Hudu's page layout may have changed.`);
    }

    const cards = readCards(doc);
    // The sidebar has the same links with item counts added, so only read the breadcrumb.
    const crumbs = [...doc.querySelectorAll('[class*="breadcrumb"] a[href^="/c/"]')]
      .map((link) => ({ path: link.getAttribute('href').split('/').slice(2), text: clean(link.textContent) }));
    const archiveLink = [...doc.querySelectorAll('a[href*="/bulk_operations/archive_records"]')]
      .find((a) => /^(un)?archive$/i.test(clean(a.textContent)));

    // The page itself always says "Related Items (0)" until its own script runs, so ask for the real lists.
    const [relations, uploads] = await Promise.all([
      getJson(`/relations/get_relations?id=${id}&type=Asset`),
      getJson(`/uploads?id=${slug}&type=Asset`),
    ]);
    if (typeof relations?.total_size !== 'number' || !Array.isArray(uploads)) {
      fail(`Could not read related items or files for ${slug}. Hudu may have changed.`);
    }
    const related = Object.values(relations.relations || {}).flatMap((g) => g.items || []);

    return {
      slug,
      id,
      url: `/a/${slug}`,
      name: clean(doc.querySelector('#newNameInput')?.getAttribute('value')) || clean(doc.title) || slug,
      companyId: rel?.dataset.relaterCompanyIdValue || '',
      companyName: rel?.dataset.relaterCompanyNameValue || '',
      companySlug: crumbs[0]?.path[0] || '',
      layout: crumbs.find((c) => c.path.length === 2)?.text || '',
      archived: /^unarchive$/i.test(clean(archiveLink?.textContent))
        || /^Archived on /.test(clean(doc.querySelector('.entity_flags')?.textContent)),
      archiveUrl: archiveLink?.getAttribute('href') || '',
      canDelete: !!doc.querySelector(`a[data-method="delete"][href="/a/${slug}"]`),
      csrf: doc.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '',
      cards,
      stuckCards: Math.max(0, doc.querySelectorAll('.card--synced').length - cards.length),
      fields: readFields(doc),
      related,
      relatedTotal: Math.max(relations.total_size, related.length),
      files: uploads.length,
      counts: Object.fromEntries(['Passwords', 'Runs', 'Photos', 'Comments', 'Labels', 'Expirations']
        .map((n) => [n, sidebarCount(doc, n)])),
    };
  }

  // Returns one { slug, asset } or { slug, error } per slug, in order.
  async function loadMany(slugs) {
    const results = new Array(slugs.length);
    let next = 0;
    const worker = async () => {
      while (next < slugs.length) {
        const i = next++;
        try { results[i] = { slug: slugs[i], asset: await loadAsset(slugs[i]) }; }
        catch (error) { results[i] = { slug: slugs[i], error }; }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return results;
  }

  // ---------- deciding ----------

  function reviewDuplicate(winner, dup) {
    const blocks = [];
    const warnings = [];
    const losses = [];

    if (!winner.companyId || winner.companyId !== dup.companyId) {
      blocks.push(`Belongs to a different company (${dup.companyName || 'unknown'}, not ${winner.companyName || 'unknown'}). Move it to the right company in Hudu first.`);
    }
    if (dup.stuckCards) {
      blocks.push(`${plural(dup.stuckCards, 'card')} has no Move button, so it can't be moved. You may need an admin role.`);
    }
    if (winner.layout !== dup.layout) warnings.push(`Layout is ${dup.layout || 'unknown'}, but the winner's is ${winner.layout || 'unknown'}.`);
    if (!dup.cards.length && !dup.stuckCards) warnings.push('Has no integration cards, so there is nothing to move.');

    const others = dup.related.filter((r) => r.slug !== winner.slug);
    const relatedCount = Math.max(others.length, dup.relatedTotal - (dup.related.length - others.length));
    if (relatedCount) {
      const names = others.slice(0, 4).map((r) => r.name).filter(Boolean).join(', ');
      losses.push(`${plural(relatedCount, 'related item')}${names ? `: ${names}${relatedCount > 4 ? ', …' : ''}` : ''}`);
    }
    if (dup.files) losses.push(plural(dup.files, 'file'));
    for (const [name, one] of [['Passwords', 'linked password'], ['Runs', 'process run'], ['Photos', 'photo'], ['Comments', 'comment']]) {
      const n = dup.counts[name];
      if (n === null) losses.push(`${name}: Hudu did not show this section, so it could not be checked`);
      else if (n) losses.push(plural(n, one));
    }
    const winnerFields = new Map(winner.fields.map((f) => [f.label, f.value]));
    for (const f of dup.fields) {
      if (!f.value) continue;
      const w = winnerFields.get(f.label);
      if (!w) losses.push(`Field "${f.label}": ${f.value.slice(0, 120)}`);
      else if (w !== f.value) warnings.push(`"${f.label}" differs. Keeping "${w.slice(0, 80)}", not "${f.value.slice(0, 80)}".`);
    }
    if (dup.counts.Labels) warnings.push(`${plural(dup.counts.Labels, 'label')} will not be copied.`);
    return { blocks, warnings, losses };
  }

  function reviewSet(winner, dups) {
    const blocks = [];
    const warnings = [];
    if (winner.archived) blocks.push('The winner is archived. Unarchive it first, or choose another winner.');
    for (const source of new Set(dups.flatMap((d) => d.cards.map((c) => c.source)))) {
      const n = [winner, ...dups].flatMap((a) => a.cards).filter((c) => c.source === source).length;
      if (n > 1) warnings.push(`The winner would end up with ${n} ${source} cards. That can mean these are separate records, not duplicates.`);
    }
    return { blocks, warnings };
  }

  // "keep" is always the fallback: a duplicate is only deleted when nothing is lost or the person said so.
  function outcomeFor(finish, dup, losses, accepted) {
    if (finish === 'delete') return dup.canDelete && (!losses.length || accepted) ? 'delete' : 'keep';
    if (finish === 'archive') return dup.archiveUrl && !dup.archived ? 'archive' : 'keep';
    return 'keep';
  }

  // What the person agreed to. If this changes between preview and merge, stop.
  const fingerprint = (winner, dups) => JSON.stringify([
    [winner, ...dups].map((a) => [a.slug, a.id, a.archived, a.cards.map((c) => c.id).sort()]),
    dups.map((d) => reviewDuplicate(winner, d)),
    reviewSet(winner, dups),
  ]);

  // ---------- changing Hudu ----------

  async function moveCard(card, winner) {
    const res = await request(card.moveUrl, { headers: { Accept: 'text/html', 'Turbo-Frame': 'modal' } });
    if (!res.ok) fail(`Hudu returned ${res.status} when opening Move for the ${card.source} card.`);
    const doc = await parseHtml(res);
    const action = `/cards/${card.id}/change_asset`;
    const form = [...doc.querySelectorAll('form')].find((f) => f.getAttribute('action') === action);
    if (!form || !form.querySelector('[name="asset_id"]')) fail("Hudu's Move form has changed, so the card was not moved.");
    const body = new URLSearchParams();
    form.querySelectorAll('input[type="hidden"][name]').forEach((i) => body.set(i.name, i.getAttribute('value') || ''));
    if (body.get('company_id') !== winner.companyId) fail(`The ${card.source} card belongs to a different company, so it was not moved.`);
    body.set('asset_id', winner.id);
    const done = await request(action, { method: 'POST', body, headers: { Accept: 'text/html' } });
    if (!done.ok) fail(`Hudu returned ${done.status} when moving the ${card.source} card.`);
  }

  async function assetIsGone(slug) {
    const res = await request(`/a/${slug}`, { headers: { Accept: 'text/html' } });
    if (res.status === 404) return true;
    return res.ok && !ASSET_PATH.test(new URL(res.url).pathname);
  }

  // Moves every card off one duplicate, then deletes, archives or keeps it. Returns the winner as it is now.
  async function mergeOne(winner, dup, outcome, agreedLosses, log) {
    const moving = dup.cards;
    for (const card of moving) {
      log(`Moving the ${card.source} card from "${dup.name}"`);
      await moveCard(card, winner);
      winner = await loadAsset(winner.slug);
      if (!winner.cards.some((c) => c.id === card.id)) {
        fail(`Hudu accepted the move, but the ${card.source} card is not on "${winner.name}". "${dup.name}" was kept.`);
      }
    }
    dup = await loadAsset(dup.slug);
    if (dup.cards.length || dup.stuckCards) fail(`"${dup.name}" still has integration cards, so it was kept.`);

    if (outcome === 'archive') {
      if (dup.archived || !dup.archiveUrl) fail(`Hudu did not offer Archive for "${dup.name}", so it was kept.`);
      const res = await request(dup.archiveUrl, {
        method: 'POST', body: new URLSearchParams({ authenticity_token: dup.csrf }), headers: { Accept: 'text/html' },
      });
      if (!res.ok || !(await loadAsset(dup.slug)).archived) fail(`Could not confirm that "${dup.name}" was archived. Check it in Hudu.`);
      log(`Archived "${dup.name}"`);
    } else if (outcome === 'delete') {
      if (!dup.canDelete) fail(`Your Hudu account cannot delete "${dup.name}", so it was kept.`);
      const added = reviewDuplicate(winner, dup).losses.filter((l) => !agreedLosses.includes(l));
      if (added.length) fail(`"${dup.name}" was kept, because deleting it would now also lose: ${added.join('; ')}.`);
      const res = await request(dup.url, {
        method: 'POST',
        body: new URLSearchParams({ _method: 'delete', authenticity_token: dup.csrf }),
        headers: { Accept: 'text/html' },
      });
      // After a delete, Hudu may send the browser somewhere else, so check the asset and not this answer.
      if (!(await assetIsGone(dup.slug))) fail(`"${dup.name}" is still there (Hudu returned ${res.status}). Its cards were moved.`);
      log(`Deleted "${dup.name}"`);
    } else {
      log(`Kept "${dup.name}"`);
    }
    return winner;
  }

  // plan: { winner, dups, finish, accepted: Set of slugs }. One duplicate is finished before the next starts.
  async function mergeAll(plan, log, onFinished) {
    log('Checking that nothing changed since the preview');
    const fresh = await loadMany([plan.winner.slug, ...plan.dups.map((d) => d.slug)]);
    const broken = fresh.find((r) => r.error);
    if (broken) fail(`${broken.error.message} Nothing was done.`);
    let [winner, ...dups] = fresh.map((r) => r.asset);
    if (fingerprint(winner, dups) !== fingerprint(plan.winner, plan.dups)) {
      fail('One of these assets changed since you loaded the preview. Nothing was done. Reload the preview and check again.');
    }
    const reviews = dups.map((d) => reviewDuplicate(winner, d));
    if (reviewSet(winner, dups).blocks.length || reviews.some((r) => r.blocks.length)) fail('These assets cannot be merged. Nothing was done.');

    const outcomes = dups.map((d, i) => outcomeFor(plan.finish, d, reviews[i].losses, plan.accepted.has(d.slug)));
    for (const [i, dup] of dups.entries()) {
      winner = await mergeOne(winner, dup, outcomes[i], reviews[i].losses, log);
      onFinished(dup.slug);
    }
    return winner;
  }

  // ---------- screen ----------

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    dialog { width: min(820px, calc(100vw - 32px)); max-height: calc(100vh - 48px); padding: 0; border: 0; border-radius: 8px;
      background: var(--bg); color: var(--fg); font: 15px/1.45 "Segoe UI", system-ui, sans-serif; box-shadow: 0 12px 48px rgba(0,0,0,.35); }
    dialog[open] { display: flex; flex-direction: column; }
    dialog::backdrop { background: rgba(0,0,0,.45); }
    .light { --bg:#fff; --fg:#1d1f23; --dim:#5b616b; --line:#d9dce1; --soft:#f4f5f7; --go:#1f5fbf; --bad:#b3261e; --badbg:#fdeceb; --warn:#7a4b00; --warnbg:#fff4dc; --ok:#1b6e3c; }
    .dark { --bg:#23262c; --fg:#eceef1; --dim:#a9b0bb; --line:#3d424b; --soft:#2c3037; --go:#6fa3f0; --bad:#ff9d95; --badbg:#45211f; --warn:#f3c677; --warnbg:#3d3119; --ok:#7fd6a0; }
    header, footer { display:flex; align-items:center; gap:12px; padding:16px 20px; flex:none; }
    header { border-bottom:1px solid var(--line); } footer { border-top:1px solid var(--line); justify-content:flex-end; flex-wrap:wrap; }
    footer:empty { display:none; }
    h1 { font-size:18px; font-weight:600; margin:0; flex:1; } p { margin:0; }
    main { padding:20px; display:grid; gap:16px; overflow:auto; }
    form.find { display:flex; gap:8px; align-items:end; flex-wrap:wrap; } form.find label { flex:1 1 280px; display:grid; gap:4px; }
    input[type=text] { font:inherit; padding:8px 10px; border:1px solid var(--line); border-radius:6px; background:var(--bg); color:inherit; width:100%; }
    button { font:inherit; padding:8px 14px; border-radius:6px; border:1px solid var(--line); background:var(--soft); color:inherit; cursor:pointer; }
    button.go { background:#1f5fbf; border-color:#1f5fbf; color:#fff; } button.danger { background:#b3261e; border-color:#b3261e; color:#fff; }
    button.small { padding:4px 10px; font-size:13px; }
    button:disabled { opacity:.5; cursor:not-allowed; } :focus-visible { outline:2px solid var(--go); outline-offset:2px; }
    .assets { list-style:none; margin:0; padding:0; border:1px solid var(--line); border-radius:8px; }
    .asset { display:grid; grid-template-columns:auto 1fr auto auto; gap:4px 12px; align-items:center; padding:12px 14px; }
    .asset + .asset { border-top:1px solid var(--line); } .asset > .wide { grid-column:2 / -1; }
    .asset.win { box-shadow: inset 4px 0 0 var(--ok); }
    .name { font-weight:600; overflow-wrap:anywhere; } .meta { color:var(--dim); overflow-wrap:anywhere; }
    .role { font-size:13px; color:var(--dim); } .role.win { color:var(--ok); font-weight:600; } .role.gone { color:var(--bad); }
    .box { border-radius:6px; padding:10px 14px; } .box ul { margin:4px 0 0; padding-left:20px; } .box li { overflow-wrap:anywhere; }
    .bad { background:var(--badbg); color:var(--bad); } .warn { background:var(--warnbg); color:var(--warn); }
    fieldset { border:1px solid var(--line); border-radius:8px; margin:0; padding:10px 14px; display:grid; gap:6px; min-width:0; } legend { padding:0 4px; font-weight:600; }
    fieldset label, .box label { display:flex; gap:8px; align-items:baseline; } .box label { margin-top:6px; }
    ol.log { margin:0; padding-left:20px; } .done { color:var(--ok); font-weight:600; } a { color:var(--go); }`;

  // Text only ever goes in through textContent: asset names and fields come from outside systems.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'class') node.className = v;
      else if (k in node) node[k] = v;
      else node.setAttribute(k, v);
    }
    node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }
  const list = (items) => el('ul', {}, items.map((t) => el('li', {}, t)));

  function pageIsDark() {
    const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
    return !!rgb && (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 110;
  }

  let active = null;

  // On an asset page, winnerSlug is that asset. From a table there is no winner until the person picks one.
  function openPanel(slugs, { winnerSlug = null, fromTable = false } = {}) {
    active?.close(true);
    const host = el('div', { id: 'hudu-merge-panel' });
    const root = host.attachShadow({ mode: 'open' });
    const body = el('main');
    const foot = el('footer');
    const dialog = el('dialog', { class: pageIsDark() ? 'dark' : 'light', 'aria-labelledby': 'hm-title' },
      el('header', {}, el('h1', { id: 'hm-title' }, 'Merge assets'), el('button', { type: 'button', onclick: () => close() }, 'Close')),
      body, foot);
    root.append(el('style', {}, CSS), dialog);
    document.documentElement.append(host);

    const state = { assets: [], winner: winnerSlug, finish: 'delete', accepted: new Set(), busy: false, ranFor: null };
    const warnLeave = (e) => { e.preventDefault(); e.returnValue = ''; };

    function close(force) {
      if (state.busy && !force) return;
      window.removeEventListener('beforeunload', warnLeave);
      host.remove();
      if (active?.host === host) active = null;
      // After a merge the page behind is out of date.
      if (state.ranFor && !force) { if (fromTable) location.reload(); else location.assign(`/a/${state.ranFor}`); }
    }
    active = { host, close, get busy() { return state.busy; } };
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });

    const input = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: '0a1b2c3d4e5f or the full asset URL' });
    const addBtn = el('button', { type: 'submit' }, 'Add');
    const finder = el('form', { class: 'find', onsubmit: (e) => { e.preventDefault(); addTyped(); } },
      el('label', {}, 'Add another asset (URL or slug)', input), addBtn);

    const errorText = (e) => {
      if (!(e instanceof MergeError)) console.error('[Hudu merge]', e);
      return e instanceof MergeError ? e.message : `Unexpected problem: ${e.message}`;
    };

    function addTyped() {
      let slug;
      try {
        slug = parseAssetSlug(input.value);
        if (state.assets.some((a) => a.slug === slug)) fail('That asset is already in the list.');
      } catch (e) { render([errorText(e)]); return; }
      load([...state.assets.map((a) => a.slug), slug]);
    }

    async function load(wanted) {
      if (state.busy) return;
      const unique = [...new Set(wanted)];
      if (unique.length > MAX_ASSETS) {
        render([`You chose ${unique.length} assets. Merge at most ${MAX_ASSETS} at a time, and only assets that are all the same thing.`]);
        return;
      }
      state.busy = true; addBtn.disabled = true;
      body.replaceChildren(el('p', {}, `Loading ${plural(unique.length, 'asset')}…`)); foot.replaceChildren();
      const results = await loadMany(unique);
      state.assets = results.filter((r) => r.asset).map((r) => r.asset);
      if (!state.assets.some((a) => a.slug === state.winner)) state.winner = null;
      state.accepted.clear();
      state.busy = false; addBtn.disabled = false;
      const errors = results.filter((r) => r.error).map((r) => errorText(r.error));
      if (!errors.length) input.value = '';
      render([...new Set(errors)]);
    }

    const current = () => {
      const winner = state.assets.find((a) => a.slug === state.winner) || null;
      return { winner, dups: winner ? state.assets.filter((a) => a !== winner) : [] };
    };

    function assetRow(asset, winner) {
      const isWinner = asset === winner;
      const review = winner && !isWinner ? reviewDuplicate(winner, asset) : null;
      const outcome = review && outcomeFor(state.finish, asset, review.losses, state.accepted.has(asset.slug));
      const role = isWinner ? 'Winner' : review && { delete: 'Will be deleted', archive: 'Will be archived', keep: 'Will be kept' }[outcome];
      const cards = asset.cards.map((c) => (c.externalId ? `${c.source} (ID ${c.externalId})` : c.source)).join(', ');
      return el('li', { class: `asset ${isWinner ? 'win' : ''}` },
        el('input', { type: 'radio', name: 'winner', checked: isWinner, 'data-key': `win-${asset.slug}`, 'aria-label': `Keep ${asset.name} as the winner`,
          onchange: () => { state.winner = asset.slug; state.accepted.clear(); render(); } }),
        el('a', { class: 'name', href: asset.url, target: '_blank', rel: 'noopener' }, asset.name),
        el('span', { class: `role ${isWinner ? 'win' : outcome === 'delete' ? 'gone' : ''}` }, role || ''),
        el('button', { type: 'button', class: 'small', 'aria-label': `Remove ${asset.name} from this merge`,
          onclick: () => {
            state.assets = state.assets.filter((a) => a !== asset);
            state.accepted.delete(asset.slug);
            if (isWinner) { state.winner = null; state.accepted.clear(); }
            render();
          } }, 'Remove'),
        el('div', { class: 'wide meta' }, `${asset.slug}, ${asset.layout || 'unknown layout'}, ${asset.companyName}${asset.archived ? ', archived' : ''}`),
        el('div', { class: 'wide' }, `Cards: ${cards || 'none'}`),
        review?.blocks.length ? el('div', { class: 'wide box bad' }, "Can't be merged:", list(review.blocks)) : null,
        review?.warnings.length ? el('div', { class: 'wide box warn' }, 'Check:', list(review.warnings)) : null,
        review?.losses.length ? el('div', { class: 'wide box bad' }, 'Only on this asset. This tool does not move these, so deleting would lose them:', list(review.losses),
          state.finish === 'delete' && asset.canDelete ? el('label', {}, el('input', { type: 'checkbox', checked: state.accepted.has(asset.slug), 'data-key': `ok-${asset.slug}`,
            onchange: (e) => { state.accepted[e.target.checked ? 'add' : 'delete'](asset.slug); render(); } }), "I don't need these. Delete it anyway.") : null) : null,
        review && state.finish === 'delete' && !asset.canDelete ? el('div', { class: 'wide meta' }, 'Your Hudu account is not allowed to delete this asset.') : null);
    }

    function render(errors = []) {
      const focused = root.activeElement?.dataset?.key;
      const { winner, dups } = current();
      const parts = [];
      if (errors.length) parts.push(el('div', { class: 'box bad', role: 'alert' }, errors.length === 1 ? errors[0] : list(errors)));
      const overall = dups.length ? reviewSet(winner, dups) : { blocks: [], warnings: [] };
      const reviews = dups.map((d) => reviewDuplicate(winner, d));
      if (overall.blocks.length) parts.push(el('div', { class: 'box bad', role: 'alert' }, list(overall.blocks)));
      if (overall.warnings.length) parts.push(el('div', { class: 'box warn' }, 'Check first:', list(overall.warnings)));
      if (state.assets.length) {
        parts.push(el('p', {}, state.assets.length < 2 ? 'Add the duplicate you want to merge.'
          : winner ? 'Everything below will be merged into the winner.' : 'Choose the winner. The others will be merged into it.'));
        parts.push(el('ul', { class: 'assets' }, state.assets.map((a) => assetRow(a, winner))));
      }
      if (dups.length) {
        const option = (value, text) => el('label', {}, el('input', { type: 'radio', name: 'finish', checked: state.finish === value, 'data-key': `finish-${value}`,
          onchange: () => { state.finish = value; state.accepted.clear(); render(); } }), text);
        parts.push(el('fieldset', {}, el('legend', {}, 'After the cards are moved'),
          option('delete', 'Delete the duplicates permanently'),
          option('archive', 'Archive the duplicates (you can undo this in Hudu)'),
          option('keep', 'Keep the duplicates as they are')));
      }
      body.replaceChildren(...parts, finder);

      const outcomes = dups.map((d, i) => outcomeFor(state.finish, d, reviews[i].losses, state.accepted.has(d.slug)));
      const count = (o) => outcomes.filter((x) => x === o).length;
      const cards = dups.reduce((n, d) => n + d.cards.length, 0);
      const work = [cards && `move ${plural(cards, 'card')}`, count('delete') && `delete ${plural(count('delete'), 'duplicate')}`,
        count('archive') && `archive ${plural(count('archive'), 'duplicate')}`, count('keep') && `keep ${plural(count('keep'), 'duplicate')}`].filter(Boolean).join(', ');
      const nothing = !cards && !count('delete') && !count('archive');
      const label = state.assets.length < 2 ? 'Add another asset' : !winner ? 'Choose the winner' : nothing ? 'Nothing to do' : work[0].toUpperCase() + work.slice(1);
      foot.replaceChildren(el('button', { type: 'button', class: count('delete') ? 'danger' : 'go', 'data-key': 'run',
        disabled: !dups.length || nothing || !!overall.blocks.length || reviews.some((r) => r.blocks.length), onclick: run }, label));
      if (focused) root.querySelector(`[data-key="${focused}"]`)?.focus();
    }

    async function run() {
      const { winner, dups } = current();
      if (state.busy || !dups.length) return;
      state.busy = true;
      state.ranFor = winner.slug;
      window.addEventListener('beforeunload', warnLeave);
      const steps = el('ol', { class: 'log', 'aria-live': 'polite' });
      const log = (t) => steps.append(el('li', {}, t));
      const left = new Set(dups.map((d) => d.slug));
      body.replaceChildren(el('p', {}, `Merging ${plural(dups.length, 'duplicate')} into "${winner.name}". Keep this tab open.`), steps);
      foot.replaceChildren();
      let failed = false;
      try {
        const now = await mergeAll({ winner, dups, finish: state.finish, accepted: state.accepted }, log, (slug) => left.delete(slug));
        body.append(el('p', { class: 'done' }, `Done. "${now.name}" now has ${plural(now.cards.length, 'card')}.`));
      } catch (e) {
        failed = true;
        const finished = dups.length - left.size;
        body.append(el('div', { class: 'box bad', role: 'alert' }, `Stopped. ${errorText(e)}`,
          dups.length > 1 ? ` ${finished} of ${plural(dups.length, 'duplicate')} finished.` : ''));
      } finally {
        state.busy = false;
        window.removeEventListener('beforeunload', warnLeave);
        if (fromTable) clearTableSelection();
        const open = el('button', { type: 'button', class: fromTable ? '' : 'go', onclick: () => { state.ranFor = null; close(); location.assign(winner.url); } }, 'Open the winner');
        foot.replaceChildren(...[
          failed && el('button', { type: 'button', onclick: () => load([winner.slug, ...left]) }, 'Reload the preview'),
          open,
          fromTable && el('button', { type: 'button', class: 'go', onclick: () => close() }, 'Back to the table'),
        ].filter(Boolean));
        foot.lastElementChild.focus();
      }
    }

    dialog.showModal();
    load(slugs).then(() => { if (state.assets.length < 2) input.focus(); });
  }

  // ---------- buttons ----------

  const mergeButton = (title, onclick, look = 'button button--secondary') => el('button', { type: 'button', title, onclick,
    class: `hudu-merge-open ${look}` }, 'Merge');

  function addAssetPageButton() {
    const m = location.pathname.match(ASSET_PATH);
    if (!m) return;
    const button = mergeButton('Merge duplicates into this asset', () => openPanel([m[1]], { winnerSlug: m[1] }));
    const bar = document.querySelector('.name__buttons .button-group');
    if (bar) bar.append(button);
    else {
      button.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:9999';
      document.body.append(button);
    }
  }

  // Hudu 2.50.3 has a floating toolbar, 2.50.0 a bar above the table. Hudu uses the same ones for
  // passwords, websites and so on, so both check that the table lists assets.
  function addTableButtons() {
    for (const table of document.querySelectorAll('[data-bulk-selector-entity-value="asset"]')) {
      // Hudu rebuilds the list of actions when the page starts, so go beside that list and not in it.
      const clear = table.querySelector('.floating-menu__close');
      if (!clear) continue;
      const button = tableButton(table, 'floating-menu__action');
      button.style.cssText = 'width:auto;height:auto;padding:8px 12px;font-weight:600';
      clear.before(button);
    }
    for (const bulk of document.querySelectorAll('.table-scroll__bulk')) {
      const table = bulk.closest('[data-controller~="checkbox-select-all"]');
      const forAssets = [...bulk.querySelectorAll('[href*="record_type="], [action*="record_type="]')].some((e) =>
        new URL(e.getAttribute('href') || e.getAttribute('action'), location.origin).searchParams.get('record_type') === 'Asset');
      if (!table || !forAssets) continue;
      const button = tableButton(table);
      button.style.marginLeft = '8px';
      bulk.append(button);
    }
  }

  function tableButton(table, look) {
    rememberRows(table);
    return mergeButton('Merge the selected assets', () => {
      rememberRows(table);
      const slugs = selectedIds(table).map((id) => slugById.get(id));
      const unknown = slugs.filter((s) => !s).length;
      if (unknown) {
        alert(`${plural(unknown, 'selected asset')} can't be read, because the row is not on this page. Nothing was done. Clear the selection, then tick the assets again.`);
        return;
      }
      openPanel(slugs, { fromTable: true });
    }, look);
  }

  // Hudu 2.50.3 keeps assets selected when their rows are no longer on screen, so remember every row seen.
  const slugById = new Map();
  const BOXES = 'tbody input[type="checkbox"][name="ids[]"]';
  function rememberRows(table) {
    for (const box of table.querySelectorAll(BOXES)) {
      const slug = [...box.closest('tr').querySelectorAll('a[href]')]
        .map((a) => new URL(a.getAttribute('href'), location.origin).pathname.match(ASSET_PATH)).find(Boolean)?.[1];
      if (slug) slugById.set(box.value, slug);
    }
  }

  function selectedIds(table) {
    const stored = JSON.parse(table.dataset.bulkSelectorSelectedIdsValue || '[]').map(String);
    return [...new Set([...stored, ...[...table.querySelectorAll(`${BOXES}:checked`)].map((box) => box.value)])];
  }

  // Hudu 2.50.3 also remembers the selection after a reload, which would leave deleted assets selected.
  function clearTableSelection() {
    document.querySelectorAll('[data-bulk-selector-entity-value="asset"] .floating-menu__close').forEach((b) => b.click());
  }

  function addButtons() {
    document.querySelectorAll('.hudu-merge-open').forEach((b) => b.remove());
    addAssetPageButton();
    addTableButtons();
  }

  // Hudu changes pages, and reloads tables when you search, sort or page, without a full reload.
  document.addEventListener('turbo:load', () => { if (active && !active.busy) active.close(true); addButtons(); });
  document.addEventListener('turbo:frame-load', addButtons);
  addButtons();
})();
