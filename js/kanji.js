(function () {
  const FJ = (globalThis.FJ = globalThis.FJ || {});

  // ---------- Le paquet Kanji ----------
  // Des caractères (pas des mots) : liste de base Genki + « Hors Genki », décrite dans js/kanjidata.js (généré).
  // Une carte Kanji est une vraie carte de la collection (c.kj = 1, recto = le kanji, verso = son sens) : elle se synchronise
  // et se range par leçon comme les autres, mais elle ne se mélange jamais aux cartes de révision classiques.
  const ITEMS = (FJ.kdata && FJ.kdata.items) || [];
  const BY_CHAR = new Map(ITEMS.map((i) => [i.c, i]));

  const info = (ch) => BY_CHAR.get(ch) || null;
  const isKanjiCard = (c) => !!c.kj;
  const canAssemble = (ch) => { const i = info(ch); return !!i && i.p.length > 1; };

  // ---------- Graphismes : tracé animé, cases « morceau + morceau = kanji », histoire colorée ----------
  const NS = 'http://www.w3.org/2000/svg';
  const PAL = ['var(--kc0)', 'var(--kc1)', 'var(--kc2)', 'var(--kc3)', 'var(--kc4)'];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const color = (i) => PAL[i % PAL.length];

  const stageHtml = () => `<div class="kstage-wrap"><svg class="kstage" viewBox="0 0 109 109" aria-label="Tracé du kanji" role="img"></svg>
    <button type="button" class="kreplay" data-action="k-replay" title="Rejouer l'animation" aria-label="Rejouer l'animation">▶</button></div>`;

  // Histoire : le nom de chaque morceau y est coloré comme dans l'animation
  function storyHtml(ch) {
    const i = info(ch);
    if (!i || !i.s) return '';
    let t = esc(i.s);
    i.p.forEach(([, name], k) => {
      if (!name) return; // kanji sans décomposition : rien à colorer
      const re = new RegExp(`(^|[^\\p{L}])(${escRe(esc(name))}(?:s|x)?)(?![\\p{L}])`, 'iu');
      t = t.replace(re, `$1\u0001${k}|$2\u0002`);
    });
    t = t.replace(/\u0001(\d+)\|([^\u0002]*)\u0002/g, (m, k, w) => `<b style="color:${color(+k)}">${w}</b>`);
    return `<p class="kstory">${t}</p>`;
  }

  // Cases : [亻 personne] + [木 arbre] = [休 se reposer]
  function miniSvg(pathsHtml, box) {
    const pad = 5;
    const s = Math.max(box.width, box.height) + pad * 2;
    const vx = box.x + box.width / 2 - s / 2;
    const vy = box.y + box.height / 2 - s / 2;
    return `<svg class="kmini" viewBox="${vx} ${vy} ${s} ${s}" aria-hidden="true">${pathsHtml}</svg>`;
  }
  const pathsOf = (ds) => ds.map((d) => `<path d="${d}"/>`).join('');
  let probe = null;
  function bbox(ds) { // taille d'un groupe de traits (il faut un élément réellement dans la page pour la mesurer)
    if (!probe) {
      probe = document.createElementNS(NS, 'svg');
      probe.setAttribute('viewBox', '0 0 109 109');
      probe.style.cssText = 'position:absolute;width:0;height:0;opacity:0;pointer-events:none';
      document.body.appendChild(probe);
    }
    const g = document.createElementNS(NS, 'g');
    ds.forEach((d) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); g.appendChild(p); });
    probe.appendChild(g);
    const b = g.getBBox();
    probe.removeChild(g);
    return b;
  }

  function eqHtml(ch) {
    const i = info(ch);
    if (!i || i.p.length < 2) return '';
    const boxes = i.p.map(([el, name, ds], k) =>
      `<div class="keqbox" style="color:${color(k)}">${miniSvg(`<g>${pathsOf(ds)}</g>`, bbox(ds))}<b lang="ja">${esc(el)}</b><small>${esc(name)}</small></div>`);
    const all = i.p.map(([, , ds], k) => `<g style="color:${color(k)}">${pathsOf(ds)}</g>`).join('');
    const result = `<div class="keqbox result">${miniSvg(all, { x: 0, y: 0, width: 109, height: 109 })}<b lang="ja">${esc(ch)}</b><small>${esc(i.m.split(',')[0])}</small></div>`;
    return `<div class="keq">${boxes.join('<span class="kop">+</span>')}<span class="kop">=</span>${result}</div>`;
  }

  // ----- Animation : les morceaux se tracent à l'écart, puis glissent ensemble -----
  let runId = 0;
  const mounted = { svg: null, parts: [], offs: [], root: null };

  function mount(root, ch) {
    const svg = root.querySelector('.kstage');
    const i = info(ch);
    if (!svg || !i) return false;
    svg.innerHTML = '<g class="kguide"><line x1="54.5" y1="2" x2="54.5" y2="107"/><line x1="2" y1="54.5" x2="107" y2="54.5"/></g>';
    const parts = i.p.map(([, , ds], k) => {
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'kpart');
      g.style.color = i.p.length > 1 ? color(k) : 'var(--ink)';
      ds.forEach((d) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); g.appendChild(p); });
      svg.appendChild(g);
      return g;
    });
    const offs = parts.map((g, k) => {
      if (parts.length < 2) return { x: 0, y: 0 };
      const b = g.getBBox();
      let dx = b.x + b.width / 2 - 54.5;
      let dy = b.y + b.height / 2 - 54.5;
      const len = Math.hypot(dx, dy);
      if (len < 4) { dx = k % 2 ? 1 : -1; dy = 0; } else { dx /= len; dy /= len; }
      return { x: dx * 20, y: dy * 20 };
    });
    parts.forEach((g) => g.querySelectorAll('path').forEach((p) => { p.dataset.len = p.getTotalLength(); }));
    Object.assign(mounted, { svg, parts, offs, root });
    return true;
  }

  function mark(i) { // i >= 0 : morceau en cours ; -1 : aucun ; -2 : tout est terminé
    if (!mounted.root) return;
    mounted.root.querySelectorAll('.keqbox').forEach((b, k) => {
      const isRes = b.classList.contains('result');
      b.classList.toggle('on', isRes ? i === -2 : k === i);
      b.classList.toggle('done', !isRes && (i === -2 || (i >= 0 && k < i)));
    });
  }

  function cancel() {
    runId++;
    if (mounted.svg && mounted.svg.isConnected) mounted.svg.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  }

  function showFinal(root, ch) {
    cancel();
    if (!mount(root, ch)) return;
    mounted.parts.forEach((g) => {
      g.style.transform = 'translate(0px, 0px)';
      g.querySelectorAll('path').forEach((p) => { p.style.strokeDasharray = 'none'; p.style.strokeDashoffset = '0'; });
    });
    mark(-2);
  }

  async function play(root, ch) {
    cancel();
    if (!mount(root, ch)) return;
    const id = ++runId;
    const alive = () => id === runId && mounted.svg && mounted.svg.isConnected;
    const { svg, parts, offs } = mounted;
    parts.forEach((g, i) => {
      g.style.transform = `translate(${offs[i].x}px, ${offs[i].y}px)`;
      g.querySelectorAll('path').forEach((p) => { p.style.strokeDasharray = p.dataset.len; p.style.strokeDashoffset = p.dataset.len; p.style.opacity = '0'; });
    });
    mark(-1);
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return showFinal(root, ch);
    try {
      await sleep(125);
      for (let i = 0; i < parts.length; i++) {
        if (!alive()) return;
        if (parts.length > 1) mark(i);
        for (const p of parts[i].querySelectorAll('path')) {
          const len = +p.dataset.len;
          await p.animate([{ strokeDashoffset: len, opacity: 1 }, { strokeDashoffset: 0, opacity: 1 }], { duration: clamp(len * 6.5, 160, 380), easing: 'ease-in-out', fill: 'forwards' }).finished;
          if (!alive()) return;
        }
        await sleep(110);
      }
      if (parts.length > 1) {
        if (!alive()) return;
        mark(-1);
        await sleep(150);
        await Promise.all(parts.map((g, i) => g.animate(
          [{ transform: `translate(${offs[i].x}px, ${offs[i].y}px)` }, { transform: 'translate(0px, 0px)' }],
          { duration: 500, easing: 'cubic-bezier(.3,.8,.3,1)', fill: 'forwards' }).finished));
        if (!alive()) return;
      }
      mark(-2);
      svg.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 480, easing: 'ease-out' });
    } catch (e) { /* animation interrompue par un nouveau lancement : normal */ }
  }

  // ---------- Assemblage (phase 1) ----------
  // 6 morceaux au choix (les bons + des intrus), autant de cases « ? » que de morceaux ; réponse juste = phase 2.
  let POOL = null;
  function pool() {
    if (!POOL) {
      const m = new Map();
      for (const i of ITEMS) if (i.p.length > 1) for (const [el, name] of i.p) if (!m.has(name)) m.set(name, { el, name });
      POOL = [...m.values()];
    }
    return POOL;
  }
  const shuffled = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

  function exercise(ch) {
    const i = info(ch);
    const need = i.p.map(([el, name]) => ({ el, name }));
    const names = new Set(need.map((n) => n.name));
    const decoys = shuffled(pool().filter((p) => !names.has(p.name))).slice(0, Math.max(0, 6 - need.length));
    const tiles = shuffled([...need, ...decoys]).map((t) => ({ el: t.el, name: t.name, used: false }));
    return { ch, tiles, sel: need.map(() => null), need: need.map((n) => n.name), state: null, done: false, shake: false };
  }

  // Les noms comptent, pas les caractères : 亻 et 人 sont tous deux « personne ».
  function checkExercise(ex) {
    const got = ex.sel.map((t) => ex.tiles[t].name);
    const left = ex.need.slice();
    ex.state = got.map((n) => { const k = left.indexOf(n); if (k >= 0) { left.splice(k, 1); return true; } return false; });
    return ex.state.every(Boolean);
  }

  function exerciseHtml(ex) {
    const i = info(ex.ch);
    const slots = ex.sel.map((t, k) => {
      const tile = t === null ? null : ex.tiles[t];
      const cls = `kslot${tile ? ' filled' : ''}${ex.state ? (ex.state[k] ? ' ok' : ' bad') : ''}`;
      return `<div class="${cls}" data-action="k-slot" data-i="${k}" role="button" tabindex="0">${tile ? `<span><span lang="ja">${esc(tile.el)}</span><small>${esc(tile.name)}</small></span>` : '?'}</div>`;
    }).join('<span class="kop">+</span>');
    const tiles = ex.tiles.map((t, k) => `<button type="button" class="ktile" data-action="k-tile" data-i="${k}"${t.used ? ' disabled' : ''}><b lang="ja">${esc(t.el)}</b><small>${esc(t.name)}</small></button>`).join('');
    return `<h2 class="kmeaning">${esc(i.m)}</h2>
      <div class="kslots${ex.shake ? ' shake' : ''}">${slots}</div>
      <div class="ktiles">${tiles}</div>`;
  }

  FJ.kanji = { items: ITEMS, info, isKanjiCard, canAssemble, stageHtml, storyHtml, eqHtml, play, showFinal, cancel, exercise, checkExercise, exerciseHtml };
})();
