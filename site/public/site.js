// Small helpers. Every page works without them.
const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];

const menu = $('.menu'), nav = $('#nav');
menu?.addEventListener('click', () => { const open = nav.classList.toggle('open'); menu.setAttribute('aria-expanded', open); });

// The list of headings follows the reader.
const links = $$('nav.side a[href^="#"]');
if (links.length) {
  const heads = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  const mark = () => { const n = heads.findLastIndex((h) => h && h.getBoundingClientRect().top < 140); links.forEach((a, i) => a.classList.toggle('now', i === Math.max(0, n))); };
  addEventListener('scroll', mark, { passive: true });
  mark();
}

// Ticks of the checklist
const checks = $('#checks');
if (checks) {
  const boxes = $$('input', checks);
  let ticked = [];
  try { ticked = JSON.parse(localStorage.getItem('checks') ?? '[]'); } catch { /* They start empty. */ }
  boxes.forEach((b, i) => { b.checked = ticked.includes(i); });
  checks.addEventListener('change', () => { try { localStorage.setItem('checks', JSON.stringify(boxes.flatMap((b, i) => (b.checked ? [i] : [])))); } catch { /* They last until the page closes. */ } });
}

// The tree of extensions
const tree = $('.tree');
if (tree) {
  const data = JSON.parse($('#tree-data').textContent), info = $('#tree-info'), wires = $('.wires', tree), chips = $$('.chip', tree), intro = info.innerHTML;
  const at = (id) => $(`#at-${id}`, tree);
  const edges = tree.dataset.edges.split(' ').map((e) => { const [a, b] = e.split('-'); const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.dataset.edge = e; wires.append(path); return { a, b, path }; });
  function draw() {
    const o = tree.getBoundingClientRect();
    for (const { a, b, path } of edges) {
      const p = at(a).getBoundingClientRect(), q = at(b).getBoundingClientRect();
      const mid = (r) => [r.left + r.width / 2 - o.left, r.top + r.height / 2 - o.top];
      const [px, py] = mid(p), [qx, qy] = mid(q);
      let d;
      const within = (x, r) => x > r.left - o.left + 8 && x < r.right - o.left - 8;
      const x = within(qx, p) ? qx : within(px, q) ? px : null;
      if (x !== null && q.top >= p.bottom) d = `M${x} ${p.bottom - o.top}V${q.top - o.top}`;
      else {
        const s = Math.sign(qx - px), x1 = (s > 0 ? p.right : p.left) - o.left, x2 = (s > 0 ? q.left : q.right) - o.left, m = (x1 + x2) / 2;
        const y1 = Math.min(Math.max(qy, p.top - o.top + 14), p.bottom - o.top - 14), y2 = Math.abs(y1 - qy) < q.height / 2 - 8 ? y1 : qy;
        d = `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`;
      }
      path.setAttribute('d', d);
    }
  }
  new ResizeObserver(draw).observe(tree);
  document.fonts?.ready.then(draw);

  const el = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
  let group = '';
  function rest() {
    for (const c of chips) { c.classList.remove('hot', 'need'); c.classList.toggle('dim', !!group && c.dataset.group !== group); }
    for (const e of $$('.lit', tree)) e.classList.remove('lit');
  }
  function show(slug) {
    const e = data[slug];
    rest();
    const own = new Set();
    for (const c of chips) {
      const hot = c.dataset.slug === slug, need = e.needs.includes(c.dataset.slug);
      c.classList.toggle('hot', hot); c.classList.toggle('need', need); c.classList.toggle('dim', !hot && !need);
      if (hot) own.add(c.closest('.obj').dataset.id);
    }
    // The way from the document down to each place where the extension sits
    const lit = new Set(own);
    for (let grew = true; grew;) { grew = false; for (const { a, b, path } of edges) if (lit.has(b) && a !== 'animation' && !path.classList.contains('lit')) { path.classList.add('lit'); if (!lit.has(a)) lit.add(a); grew = true; } }
    for (const id of own) at(id).classList.add('lit');
    info.replaceChildren(el('h3', e.title), ...e.names.map((n) => el('code', n)), el('p', e.lead));
    if (e.needs.length) info.append(el('p', `Builds on: ${e.needs.map((n) => data[n].title.toLowerCase()).join(', ')}.`));
    info.append(el('p', `${e.since}. In our viewer: ${e.viewer.toLowerCase()}.`, 'quiet'));
  }
  for (const c of chips) { c.addEventListener('pointerenter', () => show(c.dataset.slug)); c.addEventListener('focus', () => show(c.dataset.slug)); }
  tree.addEventListener('pointerleave', () => { rest(); info.innerHTML = intro; });
  for (const b of $$('h3 button', tree)) b.addEventListener('click', () => { rest(); b.closest('.obj').classList.add('lit'); info.replaceChildren(el('h3', b.textContent), el('p', b.dataset.info)); });
  const filters = $$('.filters button');
  for (const b of filters) b.addEventListener('click', () => { group = b.dataset.group; filters.forEach((x) => x.setAttribute('aria-pressed', x === b)); rest(); });
}
