(function () {
  const FJ = globalThis.FJ;
  const { store, srs, levels, audio, kanji } = FJ;

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hasCjk = (s) => /[぀-ヿ㐀-鿿]/.test(s);
  const lang = (s) => (hasCjk(s) ? 'ja' : 'fr');
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const fmtN = (n) => n.toLocaleString('fr-FR');

  const CARD_TIME_CAP = 60 * 1000; // une carte laissée ouverte ne compte pas plus d'une minute de "temps passé"
  const ADVANCE_DELAY = 380;
  const POP_DURATION = 2400;
  const MASTER_XP = 100; // bonus unique quand on déclare un mot "masterisé"
  const PRACTICE_XP = 4; // une carte ratée puis réussie à la repasse rapporte un peu d'XP (moins qu'une vraie révision, mais jamais 0)

  let view = 'home'; // home | session | summary | words
  // L'écran affiché est aussi publié sur <body> (data-view) : le CSS s'en sert, par exemple pour n'afficher l'interrupteur de thème que sur l'accueil.
  function setView(v) {
    view = v;
    document.body.dataset.view = v;
  }
  let sess = null;
  let wordsFilter = 'all';
  let wordsQuery = '';
  let wordsCat = null; // null = toutes les catégories, '' = sans catégorie
  let expandedId = null;

  // ---------- Utilitaires ----------
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function toast(msg, gold) {
    const el = document.createElement('div');
    el.className = 'toast' + (gold ? ' gold' : '');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), gold ? 4600 : 3200);
  }

  // Sauvegarde immédiate après chaque action (localStorage est synchrone : rien n'est en attente).
  let saveWarned = false;
  function persist() {
    if (store.save() || saveWarned) return;
    saveWarned = true;
    toast("⚠ Enregistrement impossible dans ce navigateur. Exportez une sauvegarde (Accueil > Données).");
  }

  // ---------- Lecture audio (voix du navigateur, gratuite) ----------
  // On précharge la liste des voix : sur Chrome elle arrive de façon asynchrone (événement voiceschanged),
  // et sans ça le premier clic sur 🔊 risque de ne pas trouver de voix japonaise installée.
  let jaVoice = null;
  function pickJaVoice() {
    if (!('speechSynthesis' in window)) return;
    const voices = speechSynthesis.getVoices();
    jaVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja')) || null;
  }
  if ('speechSynthesis' in window) {
    pickJaVoice();
    speechSynthesis.addEventListener('voiceschanged', pickJaVoice);
  }

  // Nettoie le texte avant de le lire : retire la lecture entre parenthèses en double, ex. "空港 (くうこう)" -> "空港"
  // (sinon la voix lit parfois le mot deux fois de suite).
  function speakJapanese(text) {
    if (!('speechSynthesis' in window)) return toast("Ce navigateur ne sait pas lire de texte à voix haute.");
    const clean = text.replace(/[（(][^）)]*[）)]\s*$/, '').trim();
    if (!clean) return;
    try {
      speechSynthesis.cancel(); // interrompt une lecture en cours plutôt que de les superposer
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'ja-JP';
      u.rate = 0.95;
      if (jaVoice) u.voice = jaVoice;
      speechSynthesis.speak(u);
    } catch (e) {
      toast('Lecture audio impossible.');
    }
  }

  function speakBtn(text) {
    const first = text.split('\n')[0];
    if (!hasCjk(first)) return '';
    return `<button type="button" class="speak" data-action="speak" data-text="${esc(first)}" aria-label="Écouter la prononciation" title="Écouter">🔊</button>`;
  }

  // ---------- Fenêtre de confirmation ----------
  let modalResolve = null;

  function askConfirm({ title, text, ok, cancel = 'Annuler' }) {
    return new Promise((resolve) => {
      modalResolve = resolve;
      $('#modalTitle').textContent = title;
      $('#modalText').textContent = text;
      $('#modalOk').textContent = ok;
      $('#modalCancel').textContent = cancel;
      $('#modal').hidden = false;
      $('#modalOk').focus();
    });
  }

  function closeModal(value) {
    $('#modal').hidden = true;
    const resolve = modalResolve;
    modalResolve = null;
    if (resolve) resolve(value);
  }

  const modalOpen = () => !$('#modal').hidden;

  function imgHtml(src) {
    return src ? `<img class="card-img" src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : '';
  }

  function textBlock(text) {
    const lines = text.split('\n');
    const first = lines[0];
    const long = first.length > 45 ? ' long' : '';
    return (
      `<div class="main${long}" lang="${lang(first)}">${esc(first)}</div>` +
      lines.slice(1).map((l) => `<div class="note" lang="${lang(l)}">${esc(l)}</div>`).join('')
    );
  }

  // ---------- En-tête niveau / XP / rang ----------
  function updateHeader(pulse) {
    const L = levels.fromXp(store.state.stats.xp);
    const t = L.tierInfo;
    const badge = $('#lvlBadge');
    $('#lvlNum').textContent = L.level;
    $('#lvlSeal').textContent = t.kanji;
    $('#lvlTitle').textContent = L.title;
    $('#lvlTier').textContent = `· ${t.name}`;
    $('#lvlFill').style.width = L.pct + '%';
    $('#lvlXp').textContent = `${fmtN(L.into)} / ${fmtN(L.need)} XP`;
    badge.style.setProperty('--tier', t.color);
    badge.style.setProperty('--tier-ink', t.ink);
    badge.dataset.tier = L.tier;
    if (pulse) {
      badge.classList.remove('pulse');
      void badge.offsetWidth;
      badge.classList.add('pulse');
    }
  }

  // ---------- Files de révision ----------
  // Au lancement, on décide de TOUT ce qui sera révisé dans la série (le plan) : les nouvelles cartes choisies, puis les
  // révisions en attente. Le plan est coupé en blocs de BLOCK cartes au plus, enchaînés à volonté ; le dernier bloc
  // s'adapte à ce qui reste. On peut s'arrêter après n'importe quel bloc.
  const BLOCK = 30;

  // Priorité : ★ (cartes classiques seulement : les kanji n'ont pas de priorité)
  const isPrioCard = (c) => !!c.prio;

  // track : 'main' (cartes, recto/verso, sens au choix) ou 'kanji' (le paquet Kanji, c.kj, 4 phases)
  // Renvoie les identifiants du plan, dans l'ordre : ★ d'abord, puis les nouvelles cartes, puis les révisions les plus en retard.
  function buildPlan(track) {
    const { cards } = store.state;
    const now = Date.now();
    const P = (c) => store.progress(c, track);
    const pool = cards.filter((c) => store.isActive(c) && store.inPool(c, track) && !!c.kj === (track === 'kanji'));
    const done = srs.validatedFor(track);

    const due = pool.filter((c) => P(c).stage >= 1 && P(c).stage < done && P(c).due <= now).sort((a, b) => P(a).due - P(b).due);
    const fresh = pool.filter((c) => P(c).stage === 0);
    const normal = shuffle(fresh.filter((c) => !isPrioCard(c, track)));
    const news = [...fresh.filter((c) => isPrioCard(c, track)), ...normal.slice(0, store.newCount(track, normal.length))];

    const plan = [...news, ...due];
    plan.sort((a, b) => (isPrioCard(b, track) ? 1 : 0) - (isPrioCard(a, track) ? 1 : 0)); // prioritaires d'abord (tri stable)
    return { ids: plan.map((c) => c.id), dueN: due.length, newN: news.length };
  }

  // Cartes encore à faire dans la série : celles du bloc interrompu (si on a quitté avant la fin), puis le reste du plan.
  function pendingIds(s) {
    const active = (id) => { const c = store.byId(id); return !!c && store.isActive(c); };
    const left = [];
    const seen = new Set();
    for (const it of s.queue) {
      if (it.practice || s.done.has(it.id) || seen.has(it.id) || !active(it.id)) continue;
      seen.add(it.id);
      left.push(it.id);
    }
    return [...left, ...s.run.rest.filter(active)];
  }

  // ---------- Graphique de progression par jour ----------
  const METRICS = {
    reviews: { label: 'Cartes', unit: '', get: (d) => d.reviews },
    xp: { label: 'XP', unit: ' XP', get: (d) => d.xp },
    ms: { label: 'Temps', unit: ' min', get: (d) => Math.round(d.ms / 60000) },
  };

  function chartInner() {
    const s = store.state.settings;
    const metric = METRICS[s.chartMetric] ? s.chartMetric : 'reviews';
    const m = METRICS[metric];
    const days = s.chartRange === 30 ? 30 : 7;

    const pts = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const entry = store.state.daily[store.dayKey(d.getTime())];
      pts.push({ date: d, v: entry ? m.get(entry) : 0, today: i === 0 });
    }
    const total = pts.reduce((a, p) => a + p.v, 0);
    const max = Math.max(...pts.map((p) => p.v), 1);
    const best = Math.max(...pts.map((p) => p.v));

    const W = 320, H = 150, top = 18, bottom = 22, slot = W / days, bw = slot * (days === 7 ? 0.56 : 0.66);
    const plotH = H - top - bottom;
    const fmtDay = (d) => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const bars = pts.map((p, i) => {
      const x = i * slot + (slot - bw) / 2;
      const h = p.v ? Math.max(plotH * (p.v / max), 3) : 2;
      const y = top + plotH - h;
      const label = days === 7
        ? p.date.toLocaleDateString('fr-FR', { weekday: 'narrow' })
        : (i % 5 === 0 || p.today ? String(p.date.getDate()) : '');
      return `<g><title>${esc(fmtDay(p.date))} : ${fmtN(p.v)}${m.unit}</title>
        <rect class="cbar${p.v ? '' : ' zero'}${p.today ? ' today' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3"/>
        ${days === 7 && p.v ? `<text class="val" x="${(x + bw / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${fmtN(p.v)}</text>` : ''}
        ${label ? `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${label}</text>` : ''}</g>`;
    }).join('');

    const chip = (act, val, label, on) => `<button class="chip" data-action="${act}" data-val="${val}" aria-pressed="${on}">${label}</button>`;
    return `
      <div class="chart-controls">
        <div class="chips">${Object.entries(METRICS).map(([k, v]) => chip('chart-metric', k, v.label, k === metric)).join('')}</div>
        <div class="segment" role="group" aria-label="Période">
          <button data-action="chart-range" data-val="7" aria-pressed="${days === 7}">7 j</button>
          <button data-action="chart-range" data-val="30" aria-pressed="${days === 30}">30 j</button>
        </div>
      </div>
      ${total
        ? `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.label)} par jour sur ${days} jours">${bars}</svg>
           <p class="recent">Total : <b>${fmtN(total)}${m.unit}</b> · Moyenne : <b>${fmtN(Math.round(total / days))}${m.unit}</b>/jour · Meilleur jour : <b>${fmtN(best)}${m.unit}</b></p>`
        : '<p class="muted" style="text-align:center;margin:18px 0">Pas encore de données sur cette période. Lancez une session !</p>'}`;
  }

  function refreshChart() {
    const box = $('#chartBox');
    if (box) box.innerHTML = chartInner();
  }

  // ---------- Synchronisation (l'état est tenu à jour par js/sync.js) ----------
  FJ.syncUi = FJ.syncUi || { phase: /^https?:$/.test(location.protocol) ? 'loading' : 'unavailable', status: 'connecting', email: '' };

  function syncInner() {
    const u = FJ.syncUi;
    if (u.phase === 'unavailable') return '<p class="muted small">Mode local : vos données restent sur cet appareil. La synchronisation fonctionne depuis l\'adresse en ligne de l\'appli.</p>';
    if (u.phase === 'loading') return '<p class="muted small">⟳ Chargement du service de synchronisation…</p>';
    if (u.phase === 'signedout') {
      return `<div class="sync-row"><div><b>Sauvegarde et synchronisation</b>
        <p class="muted small">Connectez-vous pour retrouver vos cartes et votre progression sur tous vos appareils. Vos données actuelles sont conservées.</p></div>
        <button class="btn primary" data-action="sync-signin">Se connecter avec Google</button></div>`;
    }
    const label = {
      connecting: '⟳ Connexion…', syncing: '⟳ Envoi en cours…', synced: '✓ Synchronisé',
      offline: '⚠ Hors-ligne : les changements partiront au retour du réseau', error: '⚠ ' + (u.error || 'Erreur'),
    }[u.status] || '';
    return `<div class="sync-row"><div><b>${esc(u.email || 'Connecté')}</b><p class="muted small sync-${u.status}">${esc(label)}</p></div>
        <button class="btn" data-action="sync-signout">Se déconnecter</button>
      </div>`;
  }

  // Distance en français pour un horodatage passé (petits mots des amis)
  function agoText(ts) {
    const min = Math.round((Date.now() - ts) / 60000);
    if (min < 1) return "à l'instant";
    if (min < 60) return `il y a ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `il y a ${h} h`;
    return `il y a ${Math.round(h / 24)} j`;
  }

  // ---------- Retour au créateur : un message anonyme (500 caractères), lisible seulement par l'administrateur ----------
  // Remplace l'ancien mur de « petits mots » publics, qui n'était pas utilisé. Le message ne contient aucun identifiant.
  // Un garde-fou côté appareil limite à 3 envois par jour (les règles Firestore bornent la taille, pas le nombre).
  const MOODS = ['😍', '🙂', '😐', '🐛', '💡'];
  const FB_MAX = 500;
  const FB_PER_DAY = 3;
  const FB_SENT_KEY = 'flashjap.fbSent';
  const fbDraft = { open: false, text: '', mood: null, inbox: false };

  function fbSentToday() {
    try { return JSON.parse(localStorage.getItem(FB_SENT_KEY) || '[]').filter((d) => d === store.dayKey()).length; } catch (e) { return 0; }
  }
  function fbMarkSent() {
    try {
      const a = JSON.parse(localStorage.getItem(FB_SENT_KEY) || '[]').slice(-20);
      a.push(store.dayKey());
      localStorage.setItem(FB_SENT_KEY, JSON.stringify(a));
    } catch (e) { /* stockage indisponible */ }
  }

  function feedbackInner() {
    const admin = !!(FJ.packsUi && FJ.packsUi.admin);
    const items = (FJ.feedbackUi && FJ.feedbackUi.items) || [];
    const form = `<details id="fbDetails"${fbDraft.open ? ' open' : ''}>
        <summary>✏️ Écrire un retour</summary>
        <form id="fbForm" class="add-form">
          <p class="fb-privacy">Un bug, une idée, un merci ? Ton message est <b>anonyme</b> : seul le créateur de l'appli peut le lire.</p>
          <textarea id="fbText" rows="5" maxlength="${FB_MAX}" placeholder="Ton retour sur l'appli…">${esc(fbDraft.text)}</textarea>
          <div class="fb-count" id="fbCount">${fbDraft.text.length} / ${FB_MAX}</div>
          <div class="mood-row">
            ${MOODS.map((m) => `<button type="button" class="mood" data-action="fb-mood" data-val="${m}" aria-pressed="${fbDraft.mood === m}">${m}</button>`).join('')}
          </div>
          <button class="btn primary" type="submit" style="margin-top:10px">Envoyer</button>
        </form>
      </details>`;
    // Boîte de réception : seulement sur le profil administrateur
    const inbox = admin ? `<details id="fbInbox" class="fb-inbox"${fbDraft.inbox ? ' open' : ''}>
        <summary>📥 Retours reçus (${items.length})</summary>
        ${items.length ? items.map((it) => `<div class="fb-item">
          <div class="fb-head">${it.mood ? `<span class="fb-mood">${esc(it.mood)}</span>` : ''}<span class="muted small">${agoText(it.createdAt)}</span>
            <button class="fb-x" data-action="fb-delete" data-id="${esc(it.id)}" aria-label="Supprimer ce retour" title="Supprimer">✕</button></div>
          <p class="fb-text">${esc(it.text)}</p></div>`).join('') : '<p class="muted small" style="margin:8px 0 0">Aucun retour pour le moment.</p>'}
      </details>` : '';
    return `<h2>💬 Faire un retour au créateur</h2>${form}${inbox}`;
  }

  // Ne touche qu'à cette zone (jamais tout l'accueil) pour ne pas perdre un message en cours de rédaction
  function refreshFeedback() {
    const box = $('#feedbackBox');
    if (box) box.innerHTML = feedbackInner();
  }

  async function submitFeedback(e) {
    e.preventDefault();
    const text = $('#fbText').value.trim();
    if (!text) return toast('Écris quelques mots avant d\'envoyer.');
    if (fbSentToday() >= FB_PER_DAY) return toast(`Déjà ${FB_PER_DAY} retours aujourd'hui, merci ! À demain.`);
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    const res = await (FJ.sync ? FJ.sync.sendFeedback({ text, mood: fbDraft.mood }) : 'error');
    if (res === 'ok') {
      Object.assign(fbDraft, { open: false, text: '', mood: null });
      fbMarkSent();
      toast('Merci pour ton retour !', true);
      FJ.ach.unlockId('note');
    } else if (res === 'denied') toast("Envoi refusé par le serveur (règles Firestore à mettre à jour). Prévenez l'administrateur.");
    else toast('Envoi impossible : vérifiez votre connexion.');
    refreshFeedback();
  }

  function updateSyncBadge() {
    const b = $('#syncBadge');
    const u = FJ.syncUi;
    if (u.phase !== 'signedin') { b.hidden = true; return; }
    b.hidden = false;
    b.textContent = '☁';
    b.dataset.state = u.status;
    b.title = { synced: 'Synchronisé', syncing: 'Envoi en cours…', connecting: 'Connexion…', offline: 'Hors-ligne', error: 'Erreur de synchronisation' }[u.status] || '';
  }

  let backupTried = false;
  function syncChanged() {
    updateSyncBadge();
    if (FJ.syncUi.phase === 'signedin' && FJ.syncUi.status === 'synced' && !backupTried && FJ.sync && FJ.sync.saveBackup) {
      const b = store.kanjiBackup();
      if (b) { backupTried = true; FJ.sync.saveBackup(b.text, b.at); } // copie de sécurité d'avant les kanji, une seule fois par compte
    }
    if (FJ.syncUi.phase === 'signedin' && !(FJ.store.state.settings.ach || {}).cloud) scheduleAchCheck(); // succès "Nuagiste"
    const box = $('#syncBox');
    if (box) box.innerHTML = syncInner();
    if (view === 'home' && (!!$('#feedbackBox') || !!$('#packsBox')) && FJ.syncUi.phase !== 'signedin') renderHome(); // déconnexion : les zones disparaissent
  }

  // Appelé quand des données arrivent d'un autre appareil : rafraîchit l'affichage sans toucher à une session en cours.
  function refresh() {
    store.migrateKanji();
    applySound();
    updateHeader();
    scheduleAchCheck(); // des données d'un autre appareil peuvent débloquer des succès
    if (view === 'home') renderHome();
    else if (view === 'options') renderOptions(optTrack);
    else if (view === 'words') renderWordsList();
  }

  function feedbackChanged() {
    if (view !== 'home') return;
    const shown = !!$('#feedbackBox');
    if (shown !== (FJ.syncUi.phase === 'signedin')) renderHome(); // la zone apparaît / disparaît avec la connexion
    else refreshFeedback();
  }

  // Bulle publique : total des cartes révisées par tous les comptes (publié par js/sync.js, lu en une agrégation serveur)
  const communityTotal = () => (FJ.communityUi && FJ.communityUi.total != null ? FJ.communityUi.total : null);
  let communityAnimated = false; // le chiffre monte de 0 une seule fois par chargement
  const COMMUNITY_GOAL = 5000; // objectif affiché sous le compteur (et barre de progression)
  const communityPct = (n) => Math.min(100, Math.round((n / COMMUNITY_GOAL) * 1000) / 10);

  function communityHtml() {
    const total = FJ.syncUi.phase === 'signedin' ? communityTotal() : null;
    if (total === null) return '';
    return `<section class="panel community" id="communityBox">
      <div class="community-line"><span class="community-num" id="communityNum">${communityAnimated ? fmtN(total) : '0'}</span><small class="community-goal">/${COMMUNITY_GOAL}</small></div>
      <p class="community-label">Nombre de cartes cumulées depuis le début</p>
      <p class="community-sub">(Tous les apprenants confondus)</p>
      <p class="community-obj">Objectif ${COMMUNITY_GOAL} Cartes avant 2027 !</p>
      <p class="community-ja" lang="ja">(がんばってください)</p>
      <div class="community-bar" aria-hidden="true"><i id="communityBar" style="width:${communityAnimated ? communityPct(total) : 0}%"></i></div>
    </section>`;
  }

  function animateCommunity() {
    const el = $('#communityNum');
    const total = communityTotal();
    if (!el || total === null) return;
    const bar = $('#communityBar');
    const fillBar = () => { if (bar) bar.style.width = communityPct(total) + '%'; };
    if (communityAnimated) { el.textContent = fmtN(total); fillBar(); return; }
    communityAnimated = true;
    FJ.fx.countUp(el, total, 1600);
    requestAnimationFrame(() => requestAnimationFrame(fillBar)); // la barre se remplit en même temps que le chiffre monte
  }

  function communityChanged() {
    if (view !== 'home') return;
    const should = FJ.syncUi.phase === 'signedin' && communityTotal() !== null;
    if (!!$('#communityBox') !== should) renderHome(); // la bulle apparaît dès que le total arrive
    else animateCommunity();
    const m = $('#memberCount'); // compteur de comptes (administrateur), mis à jour sans refaire le formulaire
    if (m && FJ.communityUi && FJ.communityUi.members != null) m.textContent = fmtN(FJ.communityUi.members);
  }

  FJ.ui = { refresh, syncChanged, feedbackChanged, communityChanged, packsChanged: (...a) => packsChanged(...a), achChanged: () => achChanged(), openAch: () => renderAchievements(), toast };

  // ---------- Accueil ----------
  // Une colonne de la bulle « Réviser » : titre, un bouton qui ouvre l'écran d'options, deux lignes de chiffres
  // (les chiffres sont ceux de toute la collection : le choix des leçons se fait sur l'écran d'options).
  function revCol(track, title, counts) {
    const now = Date.now();
    let btn;
    let sub;
    if (!counts.total) {
      btn = '<button class="btn primary col-btn" disabled>Réviser</button>';
      sub = '';
    } else if (!counts.due && !counts.fresh) {
      btn = '<button class="btn primary col-btn" disabled>Rien à réviser</button>';
      sub = counts.nextDue ? `Prochaine<br>${esc(srs.fmtDue(counts.nextDue, now))}` : 'Tout est validé,<br>bravo !';
    } else {
      btn = `<button class="btn primary col-btn" data-action="opts" data-track="${track}">Réviser</button>`;
      sub = '<span class="nowrap">Révision <b>disponible</b></span>';
    }
    return `<div class="col"><i class="col-ico ico-${track === 'kanji' ? 'kanji' : 'cards'}" aria-hidden="true"></i><h3 class="col-title">${title}</h3>${btn}<p class="col-sub">${sub}</p></div>`;
  }

  // Colonne Conjugaison (en version BETA) : bouton, nombre de questions, et l'icône ⓘ qui ouvre la fiche
  function conjCol() {
    return `<div class="col"><i class="col-ico ico-conj" aria-hidden="true"></i><h3 class="col-title">Conjugaison</h3>
      <button class="btn primary col-btn" data-action="conj-start">Conjuguer</button>
      <p class="col-sub">15 questions<br><span class="beta">BETA</span> <button class="info-link" data-action="conj-fiche" aria-label="Fiche de conjugaison" title="Fiche de conjugaison">${INFO_SVG}</button></p></div>`;
  }

  // ---------- Écran d'options d'une révision ----------
  // Chaque bulle (Cartes, Kanji) a son propre écran d'options et ses propres choix, retenus d'une fois sur l'autre :
  // leçons à réviser, nouvelles cartes du premier bloc et, pour les Cartes seulement, le sens. La Conjugaison n'en a pas.
  let optTrack = 'main';
  const NEW_CHOICES = [0, 5, 10, 20, 50, -1]; // -1 = toutes

  // Enregistre la sélection de leçons de la piste ; null = « Toutes ».
  function setPool(pool) {
    store.setPool(optTrack, pool && pool.length ? pool : null);
    persist();
    renderOptions(optTrack);
  }

  // Leçons/catégories à réviser (le "pool") : par défaut toutes ; toucher une leçon depuis "Toutes" l'isole (mode
  // concentration), ensuite chaque touche ajoute ou retire une leçon (coche ✓ quand elle est choisie). Les compteurs sont
  // ceux de la piste affichée : une leçon à « 0 » en Cartes peut avoir des kanji à revoir, et inversement.
  function catChips(track, list) {
    // Jamais de disparition silencieuse : sans aucune leçon dans les cartes, on le dit au lieu de cacher la rubrique.
    if (!list.some((e) => e.key !== '')) {
      return `<div class="set-block"><h3 class="sub">Leçons à réviser</h3>
        <p class="muted small" style="margin:0">Aucune de vos cartes n'a de leçon. Le pack de base (accueil → Packs de démarrage) les range par leçon Genki.</p></div>`;
    }
    const pool = store.getPool(track);
    const tick = '<span class="tick" aria-hidden="true">✓</span>';
    const chips = list.map((e) => `<button class="chip" data-action="cat-toggle" data-key="${esc(e.key)}" aria-pressed="${!!pool && pool.includes(e.key)}"
      title="${esc(`${plural(e.total, 'carte', 'cartes')} · ${e.due} à réviser · ${e.fresh} nouvelles`)}">${tick}${esc(e.key || 'Sans catégorie')}${e.due ? ` <b class="badge-due">${e.due}</b>` : ''}</button>`).join('');
    return `<div class="set-block">
      <h3 class="sub">Leçons à réviser</h3>
      <div class="chips"><button class="chip" data-action="cat-all" aria-pressed="${!pool}">${tick}Toutes</button>${chips}</div>
    </div>`;
  }

  function renderOptions(track, enter) {
    optTrack = track;
    setView('options');
    const now = Date.now();
    const list = store.categoryList(now, track);
    const pool = store.getPool(track);
    // Une sélection qui ne contient aucune leçon de cette piste (ex. choisie en Cartes, sans aucun kanji) ne montrerait
    // aucune coche : on revient à « Toutes ».
    if (pool && !pool.some((k) => list.some((e) => e.key === k))) { store.setPool(track, null); persist(); }
    const planned = buildPlan(track).ids.length;
    const newN = store.newPerSession(track);

    $('#app').innerHTML = `
      <section class="panel opts">
        <button class="btn ghost opts-back" data-action="home">← Accueil</button>
        <p class="opt-kicker">${track === 'kanji' ? 'Kanji' : 'Cartes'}</p>
        <h2 class="opts-title">Personnalise ta session !</h2>
        ${catChips(track, list)}
        ${track === 'main' ? `<div class="set-block">
          <h3 class="sub">Sens des cartes</h3>
          <div class="segment" role="group" aria-label="Sens des cartes">
            <button data-action="set-reverse" data-val="0" aria-pressed="${!store.state.settings.reverse}">Recto → Verso</button>
            <button data-action="set-reverse" data-val="1" aria-pressed="${store.state.settings.reverse}">Verso → Recto</button>
          </div>
        </div>` : ''}
        <div class="set-block">
          <h3 class="sub">${track === 'kanji' ? 'Nouveaux kanji' : 'Nouvelles cartes'}</h3>
          <div class="segment" role="group" aria-label="${track === 'kanji' ? 'Nouveaux kanji' : 'Nouvelles cartes'}">
            ${NEW_CHOICES.map((n) => `<button data-action="opt-new" data-val="${n}" aria-pressed="${newN === n}">${n < 0 ? 'Toutes' : n || 'Aucune'}</button>`).join('')}
          </div>
        </div>
        <div class="actions" style="justify-content:center">
          <button class="btn primary big" data-action="opts-go" ${planned ? '' : 'disabled'}>${planned ? 'Commencer' : 'Rien à réviser'}</button>
        </div>
        ${track === 'kanji' ? '<p class="muted small" style="text-align:center;margin:14px 0 0">Tracés des kanji : <a href="https://kanjivg.tagaini.net" target="_blank" rel="noopener">KanjiVG</a> © Ulrich Apel, licence CC BY-SA 3.0. Origines des caractères : <a href="https://en.wiktionary.org" target="_blank" rel="noopener">Wiktionnaire anglais</a> (CC BY-SA), reformulées.</p>' : ''}
      </section>`;
    if (enter) window.scrollTo(0, 0);
  }

  function stackBlock(c) {
    const pct = (n) => (c.total ? (n / c.total) * 100 : 0);
    return `<div class="stack" aria-hidden="true">
        <span style="width:${pct(c.validated)}%;background:var(--done)"></span>
        <span style="width:${pct(c.learning)}%;background:var(--learning)"></span>
        <span style="width:${pct(c.fresh)}%;background:var(--new)"></span>
      </div>
      <div class="legend">
        <span><i class="dot" style="background:var(--done)"></i><b>${fmtN(c.validated)}</b> validés</span>
        <span><i class="dot" style="background:var(--learning)"></i><b>${fmtN(c.learning)}</b> en cours</span>
        <span><i class="dot" style="background:var(--new)"></i><b>${fmtN(c.fresh)}</b> nouveaux</span>
      </div>`;
  }

  function renderHome() {
    setView('home');
    const s = store.state;
    const now = Date.now();
    const c = store.counts(now, 'main');
    const k = store.counts(now, 'kanji');
    const todayReviews = (s.daily[store.dayKey()] || {}).reviews || 0;

    // Bulle principale : la révision, en trois colonnes (Cartes, Kanji, Conjugaison), pour tout le monde. La conjugaison est
    // intégrée à l'appli : elle est là dès le départ, sans rien importer. Sans carte, la colonne Cartes propose le pack de
    // base. Un clic sur Cartes ou Kanji ouvre l'écran d'options de cette révision (leçons, nouvelles cartes, sens).
    const empty = !c.total;
    const cardsCol = empty
      ? '<div class="col"><i class="col-ico ico-cards" aria-hidden="true"></i><h3 class="col-title">Cartes</h3><button class="btn primary col-btn" data-action="starter-vocab">Importer le pack de base</button><p class="col-sub">1000 mots<br>de base</p></div>'
      : revCol('main', 'Cartes', c);
    const review = `<section class="panel review"><img class="xmas-hat" src="assets/xmas/hat.svg" alt="" aria-hidden="true">
          <div class="review-head">
            <h2>Réviser</h2>
          </div>
          <div class="cols">
            ${cardsCol}
            ${revCol('kanji', 'Kanji', k)}
            ${conjCol()}
          </div>
          ${empty
            ? '<p class="start-sub">ou <button class="linkish" data-action="import-csv">importer votre CSV</button> · <button class="linkish" data-action="add-card">ajouter une carte</button></p>'
            : ''}
        </section>`;

    const extras = [];
    if (c.priority) extras.push(`★ ${plural(c.priority, 'carte prioritaire', 'cartes prioritaires')}`);
    if (c.mastered) extras.push(`✓ ${plural(c.mastered, 'mot masterisé', 'mots masterisés')}`);
    if (c.aside) extras.push(`⏸ ${c.aside} de côté`);

    $('#app').innerHTML = `
      ${review}

      ${packsVisible() ? `<section class="panel packs" id="packsBox">${packsInner()}</section>` : ''}

      <section class="panel">
        <h2>🧠 Ma progression</h2>
        <div class="prog-sec">
          <h3 class="sub">Mémoire</h3>
          ${stackBlock(c)}
          <p class="recent">Aujourd'hui : ${plural(todayReviews, 'carte revue', 'cartes revues')} · 7 derniers jours : ${fmtN(store.periodTotals(7))}${extras.length ? '<br>' + extras.join(' · ') : ''}</p>
          <p class="recent">${k.total ? `Kanji connus : <b>${fmtN(k.known)}</b> / ${fmtN(k.total)}<br>` : ''}Conjugaisons révisées : <b>${fmtN(cjDone())}</b></p>
        </div>
        <div class="prog-sec">
          <h3 class="sub">Compteurs</h3>
          <div class="tiles">
            <div class="tile"><b>${fmtN(s.stats.reviews)}</b><small>cartes révisées</small></div>
            <div class="tile"><b>${fmtN(s.stats.sessions)}</b><small>sessions de révision</small></div>
            <div class="tile"><b>${fmtN(c.known)}</b><small>mots connus</small></div>
            <div class="tile"><b>${srs.fmtDuration(s.stats.ms)}</b><small>temps en session</small></div>
          </div>
        </div>
        <div class="prog-sec">
          <h3 class="sub">Par jour</h3>
          <div id="chartBox">${chartInner()}</div>
        </div>
      </section>

      <section class="panel">
        <h2>Cartes</h2>
        <div class="actions">
          <button class="btn" data-action="add-card">＋ Ajouter une carte</button>
          <button class="btn" data-action="import-csv">Importer un CSV</button>
          <button class="btn" data-action="wiz-open">Importer depuis un autre site…</button>
          <button class="btn" data-action="words">Voir mes mots (${fmtN(c.total + c.aside)})</button>
        </div>
        <details>
          <summary>Packs de démarrage</summary>
          <p class="muted small">Ajoute des cartes toutes prêtes (jamais de remplacement, seulement de l'ajout — comme un import CSV classique). Les kanji sont déjà là : ils ont leur propre bulle.</p>
          <div class="actions">
            <button class="btn" data-action="starter-vocab">📦 Vocabulaire de base (1000 mots)</button>
          </div>
        </details>
        <details>
          <summary>Données</summary>
          <p class="muted small">Chaque carte est enregistrée dès que vous la validez, sur cet appareil : pas besoin de réimporter le CSV ni de sauvegarder à la main.</p>
          <div class="actions">
            <button class="btn" data-action="export-json">Exporter une sauvegarde</button>
            <button class="btn" data-action="import-json">Restaurer une sauvegarde</button>
            ${store.kanjiBackup() ? '<button class="btn" data-action="export-backup">Sauvegarde d\'avant les kanji</button>' : ''}
            <button class="btn danger" data-action="reset">Tout réinitialiser</button>
          </div>
        </details>
      </section>

      ${communityHtml()}

      ${FJ.syncUi.phase === 'signedin' ? `<section class="panel feedback" id="feedbackBox">${feedbackInner()}</section>` : ''}

      <div class="acct-row">
        <section class="panel sync-panel" id="syncBox">${syncInner()}</section>
        <button type="button" class="ach-bubble" id="achBubble" data-action="ach-open" aria-label="Mes succès" title="Mes succès"${FJ.ach.count() ? '' : ' hidden'}>🏆<i class="ach-dot" id="achDot"${FJ.ach.count() > achSeen() ? '' : ' hidden'}></i></button>
      </div>`;
    animateCommunity();
    if (FJ.syncUi.phase === 'signedin' && FJ.sync && FJ.sync.refreshCommunity) FJ.sync.refreshCommunity(); // relu au plus toutes les 2 min
  }

  // ---------- Session ----------
  const heatOf = (n) => (n >= 20 ? 4 : n >= 10 ? 3 : n >= 5 ? 2 : n >= 3 ? 1 : 0);

  // prev : le bloc précédent de la même série, pour enchaîner le bloc suivant (la suite du plan décidé au lancement).
  // Une série = un lancement depuis l'écran d'options + tous les blocs enchaînés ensuite : elle compte pour UNE session
  // (compteur et succès), et ses cartes se cumulent pour « Marathonien » / « Sans faute ».
  function startSession(track, prev) {
    audio.playXmas(); // morceau de Noël, une seule fois par chargement, au premier lancement d'une session
    const ids = prev ? pendingIds(prev) : buildPlan(track).ids;
    if (!ids.length) return;
    const block = prev ? prev.run.block + 1 : 1;
    const rest = ids.slice(BLOCK);
    // Dans le bloc, l'ordre est mélangé, ★ d'abord
    const items = shuffle(ids.slice(0, BLOCK)).map((id) => ({ id, practice: false }));
    items.sort((a, b) => (isPrioCard(store.byId(b.id), track) ? 1 : 0) - (isPrioCard(store.byId(a.id), track) ? 1 : 0));
    sess = {
      track,
      run: { block, blocks: block + Math.ceil(rest.length / BLOCK), rest, done: prev ? prev.run.done : 0, ko: prev ? prev.run.ko : 0 },
      queue: items,
      idx: 0,
      total: items.length,
      done: new Set(),
      flipped: false,
      busy: false,
      combo: 0,
      bestCombo: 0,
      bump: false,
      dots: [], // une série de combo terminée (3 réussites d'affilée ou plus) laisse un point : { h: chaleur atteinte, n: longueur }
      dotFresh: false,
      bonusDone: false,
      xp: 0,
      startXp: store.state.stats.xp,
      ok: 0,
      ko: 0,
      ms: 0,
      counted: !!prev, // un bloc suivant ne compte pas une session de plus
      levelUps: [],
      cardStart: 0,
    };
    renderSession();
  }

  // Chaque face porte l'image de son côté (recto_image / verso_image).
  function faces(card) {
    return store.state.settings.reverse
      ? { q: card.verso, a: card.recto, qi: card.vimg, ai: card.rimg }
      : { q: card.recto, a: card.verso, qi: card.rimg, ai: card.vimg };
  }

  function renderSession() {
    if ('speechSynthesis' in window) speechSynthesis.cancel(); // pas de lecture qui continue sur la carte suivante
    if (sess.idx >= sess.queue.length) return sess.done.size ? renderSummary() : (sess = null, renderHome());
    setView('session');
    sess.flipped = false;
    sess.busy = false;
    sess.cardStart = Date.now();

    const item = sess.queue[sess.idx];
    const card = store.byId(item.id);
    const isK = sess.track === 'kanji';
    let cardHtml;
    if (isK) {
      // Kanji : une seule face, le kanji reste toujours visible ; la phase (1 à 4) vient de l'étape de la carte
      sess.kphase = kPhaseOf(item, card);
      sess.ex = sess.kphase === 1 ? kanji.exercise(card.recto) : null;
      sess.hold = false;
      cardHtml = `<div class="fcard kanji kcard" id="fcard"><div class="face" id="kface">${kanjiFaceHtml(item, card, false)}</div></div>`;
    } else {
      const { q, a, qi, ai } = faces(card);
      const tag = item.practice ? 'À repasser' : card.stage === 0 ? 'Nouvelle' : `Étape ${card.stage}/${srs.VALIDATED}`;
      cardHtml = `<div class="fcard" id="fcard" role="button" tabindex="0" aria-label="Retourner la carte" data-action="flip">
            <div class="face front"><span class="tag">${tag}</span>${speakBtn(q)}${imgHtml(qi)}${textBlock(q)}</div>
            <div class="face back">${speakBtn(a)}${card.emoji ? `<div class="card-emoji" aria-hidden="true">${esc(card.emoji)}</div>` : ''}${imgHtml(ai)}${textBlock(a)}</div>
          </div>`;
    }
    const pct = Math.round((sess.done.size / sess.total) * 100);

    $('#app').innerHTML = `
      <section class="session" data-heat="${heatOf(sess.combo)}">
        <div class="s-top">
          <button class="btn ghost" data-action="quit">✕ Terminer</button>
          <span class="s-count">${sess.done.size} / ${sess.total}<small class="s-bloc">Bloc ${sess.run.block} / ${sess.run.blocks}</small></span>
          <div class="combo-wrap">
            <span class="combo" id="combo"></span>
            <div class="combo-dots" id="comboDots">${dotsHtml()}</div>
          </div>
        </div>
        <div class="bar thin"><div class="fill" style="width:${pct}%"></div></div>
        <div class="scene" id="scene">
          ${sess.combo >= 10 ? burnHtml() : ''}
          ${sess.combo >= 10 ? ringHtml() : ''}
          ${cardHtml}
        </div>
        <div class="controls" id="controls"></div>
        <div class="tools">
          ${isK ? '' : '<button class="btn ghost small-text" id="prioBtn" data-action="prio"></button>'}
          <button class="btn ghost small-text" data-action="master" title="Je maîtrise ce mot : il ne reviendra plus en révision">✓ Masterisé</button>
          <button class="btn ghost small-text" data-action="aside" title="Retire cette carte des sessions ; récupérable dans Mes mots">⏸ De côté</button>
        </div>
        ${isK && sess.kphase === 1 ? '' : '<p class="hint">Espace : retourner · ← à revoir · ↓ repasser · → je savais</p>'}
      </section>`;
    renderControls();
    updateCombo(sess.bump);
    sess.bump = false;
    sess.dotFresh = false;
    updatePrioBtn(card);
  }

  // Dès 10 réussites d'affilée : une grosse lueur de braise qui respire derrière la carte, de rares braises qui montent,
  // et un arc de lumière qui parcourt lentement son contour. Tout est lent : aucune pression.
  const EMBERS = 6;
  function burnHtml() {
    const embers = Array.from({ length: EMBERS }, (_, i) =>
      `<b class="em" style="--x:${Math.round(12 + i * 15)}%;--d:${(5.5 + (i % 3)).toFixed(1)}s;--t:${(-(i * 1.9) % 7).toFixed(2)}s"></b>`).join('');
    return `<div class="burn" aria-hidden="true"><i class="burn-glow"></i>${embers}</div>`;
  }
  function ringHtml() {
    return '<div class="sheen" aria-hidden="true"><i class="sheen-ring"></i></div>';
  }

  // Les points de combo : un par série terminée, de la couleur de la chaleur atteinte
  function dotsHtml() {
    return sess.dots.map((d, i) =>
      `<i class="dot${sess.dotFresh && i === sess.dots.length - 1 ? ' new' : ''}" data-heat="${d.h}" title="Série de ${d.n}"></i>`).join('');
  }

  // Une série de combo vient de s'achever (échec, ou fin de session) : elle laisse un point si elle comptait.
  function endStreak() {
    const h = heatOf(sess.combo);
    if (!h) return false;
    sess.dots.push({ h, n: sess.combo });
    sess.dotFresh = true;
    return true;
  }

  const SKIP_BTN = '<button class="btn big small" data-action="skip" title="Repasser à la fin de la boucle" aria-label="Repasser à la fin">↻</button>';

  function renderControls() {
    const box = $('#controls');
    const assembling = sess.track === 'kanji' && sess.kphase === 1; // l'assemblage se joue sur les tuiles, sans boutons de notation
    box.classList.toggle('solo', assembling);
    if (assembling) {
      box.innerHTML = sess.hold ? '<button class="btn primary big" data-action="k-next">Continuer</button>' : SKIP_BTN;
      return;
    }
    box.innerHTML = sess.flipped
      ? `<button class="btn ko big" data-action="ko">✗ À revoir</button>
         ${SKIP_BTN}
         <button class="btn ok big" data-action="ok">✓ Je savais</button>`
      : `<button class="btn primary big" data-action="flip">Retourner</button>
         ${SKIP_BTN}`;
  }

  // ---------- Kanji : une seule face, le kanji reste toujours visible ----------
  // Phase 1 : assemblage (sens + cases « ? » + 6 morceaux) · 2 : nouvelle (tracé animé, composants, histoire)
  // 3 : en cours (dessin sur demande) · 4 : connue (kanji, sens, lecture). Rien de tout cela n'est écrit au joueur.
  function kPhaseOf(item, card) {
    return item.practice ? 2 : srs.kphase(card.stage, kanji.canAssemble(card.recto));
  }

  function kanjiFaceHtml(item, card, back) {
    const ch = card.recto;
    const i = kanji.info(ch);
    const ph = sess.kphase;
    const meaning = i ? i.m : card.verso.split('\n')[0];
    const reading = i ? i.r : '';
    const tag = item.practice ? 'À repasser' : card.stage === 0 ? 'Nouveau' : '';
    const t = tag ? `<span class="tag">${tag}</span>` : '';
    if (!back) {
      if (ph === 1) return t + kanji.exerciseHtml(sess.ex);
      return `${t}<div class="kfront" data-action="flip" role="button" tabindex="0" aria-label="Retourner la carte"><div class="kbig" lang="ja">${esc(ch)}</div></div>`;
    }
    const head = `${t}${speakBtn(reading || ch)}`;
    const text = `<h2 class="kmeaning">${esc(meaning)}</h2>${reading ? `<p class="kreading" lang="ja">${esc(reading)}</p>` : ''}`;
    if (ph === 4 || !i) return `${head}<div class="kbig-sm" lang="ja">${esc(ch)}</div>${text}`;
    return `${head}${text}${kanji.stageHtml()}${kanji.eqHtml(ch)}${kanji.storyHtml(ch)}`;
  }

  function kanjiShow(back) {
    const item = sess.queue[sess.idx];
    const card = store.byId(item.id);
    $('#kface').innerHTML = kanjiFaceHtml(item, card, back);
    if (!back) return;
    if (sess.kphase === 3) kanji.showFinal($('#kface'), card.recto);
    else if (sess.kphase !== 4) kanji.play($('#kface'), card.recto);
  }

  function kanjiTile(i) {
    const ex = sess && sess.ex;
    if (!ex || ex.done || ex.locked || sess.busy) return;
    const t = ex.tiles[i];
    const slot = ex.sel.indexOf(null);
    if (!t || t.used || slot < 0) return;
    ex.sel[slot] = i;
    t.used = true;
    if (ex.sel.includes(null)) return kanjiShow(false);
    if (kanji.checkExercise(ex)) {
      ex.done = true;
      sess.flipped = true;
      grade('ok'); // réussi : la carte reste affichée, avec son tracé, jusqu'à « Continuer » (voir grade)
    } else {
      ex.locked = true;
      ex.shake = true;
      kanjiShow(false);
      audio.play('skip');
      setTimeout(() => {
        if (!sess || sess.ex !== ex) return;
        ex.sel = ex.sel.map(() => null);
        ex.tiles.forEach((x) => { x.used = false; });
        ex.state = null;
        ex.shake = false;
        ex.locked = false;
        kanjiShow(false);
      }, 750);
    }
  }

  function kanjiUntile(k) {
    const ex = sess && sess.ex;
    if (!ex || ex.done || ex.locked || sess.busy || ex.sel[k] === null) return;
    ex.tiles[ex.sel[k]].used = false;
    ex.sel[k] = null;
    ex.state = null;
    kanjiShow(false);
  }

  // Assemblage réussi : la carte révèle le tracé complet et attend « Continuer »
  function kanjiAssembled() {
    sess.busy = false;
    kanjiShow(true);
    renderControls();
  }

  function kanjiNext() {
    if (!sess || !sess.hold) return;
    sess.hold = false;
    sess.idx++;
    renderSession();
  }

  function updatePrioBtn(card) {
    const b = $('#prioBtn');
    if (b) b.textContent = card.prio ? '★ Prioritaire' : '☆ Priorité';
  }

  // Le combo "s'échauffe" : taille, couleur, lueur autour de la carte et flammes montent avec le score.
  function updateCombo(bump) {
    const el = $('#combo');
    if (!el) return;
    const h = heatOf(sess.combo);
    $('.session').dataset.heat = h;
    el.dataset.heat = h;
    el.textContent = h ? `${h >= 2 ? '🔥'.repeat(Math.min(h - 1, 2)) + ' ' : ''}${h <= 2 ? 'Combo ' : ''}×${sess.combo}` : '';
    el.title = h ? `Combo ×${sess.combo}` : '';
    el.classList.toggle('shake', sess.combo > 10); // au-delà de 10, le combo tremble
    if (bump && h) {
      el.classList.add('bump');
      setTimeout(() => el.classList.remove('bump'), 500); // laisse la place au tremblement ensuite
    }
  }

  function flip() {
    if (!sess || sess.flipped || sess.busy) return;
    if (sess.track === 'kanji') {
      if (sess.kphase === 1) return;
      sess.flipped = true;
      kanjiShow(true);
      renderControls();
      audio.play('flip');
      return;
    }
    sess.flipped = true;
    $('#fcard').classList.add('flipped');
    $('#fcard').setAttribute('aria-label', 'Carte retournée');
    renderControls();
    audio.play('flip');
  }

  // Le pop-up vit hors de l'écran de session : il continue de flotter pendant que la carte suivante s'affiche.
  function pop(main, sub, kind) {
    const rect = $('#scene').getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'xp-pop' + (kind ? ' ' + kind : '');
    el.style.left = rect.left + rect.width / 2 + 'px';
    el.style.top = rect.top + 30 + 'px';
    el.innerHTML = `<b>${esc(main)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), POP_DURATION + 100);
  }

  function addTime(ms) {
    const capped = Math.min(ms, CARD_TIME_CAP);
    store.state.stats.ms += capped;
    store.today().ms += capped;
    if (sess) sess.ms += capped; // (pas de session de flashcards pendant une série de conjugaison)
  }

  function advance() {
    setTimeout(() => {
      if (!sess || view !== 'session') return;
      sess.idx++;
      renderSession();
    }, ADVANCE_DELAY);
  }

  // kind : 'ok' | 'ko' | 'skip'
  function grade(kind) {
    if (!sess || sess.busy || sess.hold) return;
    if (kind !== 'skip' && !sess.flipped) return;
    sess.busy = true;

    const s = store.state;
    const now = Date.now();
    const item = sess.queue[sess.idx];
    const card = store.byId(item.id);
    addTime(now - sess.cardStart);

    let sound = 'skip';
    let flash = '';

    if (kind === 'skip') {
      sess.queue.push({ id: item.id, practice: item.practice });
    } else {
      const ok = kind === 'ok';
      flash = ok ? 'flash-ok' : 'flash-ko';
      sound = ok ? 'ok' : 'ko';

      if (item.practice) {
        // Repasse (carte ratée ou repassée) : sans effet sur le planning ni sur le combo, mais la réussir rapporte un peu d'XP.
        if (!ok) sess.queue.push({ id: item.id, practice: true });
        if (ok) { gainXp(PRACTICE_XP); pop(`+${PRACTICE_XP} XP`, 'Bien vu !'); }
        else pop('On la reverra', '', 'miss');
      } else {
        if (!sess.counted) { sess.counted = true; s.stats.sessions++; }
        if (!ok) endStreak(); // l'échec achève la série : elle laisse son point
        sess.combo = ok ? sess.combo + 1 : 0;
        sess.bestCombo = Math.max(sess.bestCombo, sess.combo);
        sess.bump = ok;
        if (sess.combo >= 10) FJ.ach.check(['cb10', 'cb20', 'cb30'], { combo: sess.combo });
        FJ.ach.tick(); // succès liés à l'heure de la révision

        const isK = sess.track === 'kanji';
        const r = isK ? srs.reviewK(card, ok, now, kanji.canAssemble(card.recto)) : srs.review(card, ok, now);
        const xp = srs.xpFor(r, ok, sess.combo);
        s.stats.reviews++;
        store.today().reviews++;
        gainXp(xp);
        ok ? sess.ok++ : sess.ko++;
        sess.done.add(item.id);
        if (!ok) sess.queue.push({ id: item.id, practice: true });

        if (ok) pop(`+${xp} XP`, r.validated ? (isK ? 'Kanji validé !' : 'Carte validée !') : `Revient ${srs.fmtDue(r.due, now)}`);
        else pop('À revoir', `Revient ${srs.fmtDue(r.due, now)}`, 'miss');
        if (r.validated) sound = 'validated';
      }
    }

    persist();
    audio.play(sound);
    if (flash) $('#fcard').classList.add(flash);
    updateCombo(false);
    if (sess.track === 'kanji' && sess.kphase === 1 && kind === 'ok') {
      sess.hold = true; // assemblage réussi : on garde la carte à l'écran jusqu'à « Continuer »
      kanjiAssembled();
    } else advance();
  }

  // Ajoute de l'XP partout où elle est affichée (total, jour, session) et annonce les niveaux / rangs gagnés.
  function gainXp(xp) {
    if (!xp) return;
    const s = store.state;
    const before = levels.fromXp(s.stats.xp);
    s.stats.xp += xp;
    store.today().xp += xp;
    if (sess) sess.xp += xp;
    const after = levels.fromXp(s.stats.xp);
    updateHeader(after.level > before.level);
    if (after.level > before.level) {
      if (sess) sess.levelUps.push(after.level);
      const newTier = after.tier > before.tier;
      toast(newTier
        ? `Niveau ${after.level} · nouveau rang ${after.tierInfo.name} ${after.tierInfo.kanji}`
        : `Niveau ${after.level} : ${after.title}`, true);
      setTimeout(() => audio.play('levelup'), 350);
      FJ.fx.confetti({ count: newTier ? 160 : 70 });
    }
  }

  // Sort la carte courante de la file de session (mise de côté ou masterisée).
  function leaveSession(card) {
    sess.queue = sess.queue.filter((it, i) => i <= sess.idx || it.id !== card.id);
    if (!sess.done.has(card.id)) sess.total--;
  }

  // Retire la carte courante des sessions (récupérable depuis "Mes mots").
  function setAside() {
    if (!sess || sess.busy) return;
    sess.busy = true;
    const card = store.byId(sess.queue[sess.idx].id);
    addTime(Date.now() - sess.cardStart);
    card.state = 'aside';
    leaveSession(card);
    persist();
    toast('Carte mise de côté · à retrouver dans Mes mots');
    audio.play('skip');
    advance();
  }

  // "Masterisé" : le mot est parfaitement maîtrisé. Il sort de toutes les pistes de révision et rapporte MASTER_XP
  // (une seule fois par carte, même si on le remet ensuite en révision). Toujours après confirmation.
  async function confirmMaster(card) {
    const title = card.recto.split('\n')[0];
    const gain = card.masterXp ? 0 : MASTER_XP;
    return askConfirm({
      title: 'Marquer comme masterisé ?',
      text: `« ${title} » ne sera plus jamais proposé en révision` +
        (gain ? ` et vous gagnez ${gain} XP.` : '. (Vous avez déjà reçu l\'XP de ce mot.)') +
        ' Vous pourrez le remettre en révision depuis Mes mots.',
      ok: gain ? `Oui, +${gain} XP` : 'Oui, masteriser',
    });
  }

  function applyMaster(card) {
    const xp = card.masterXp ? 0 : MASTER_XP;
    card.state = 'mastered';
    card.masterXp = true;
    return xp;
  }

  async function masterFromSession() {
    if (!sess || sess.busy) return;
    sess.busy = true; // bloque les réponses pendant la fenêtre de confirmation
    const card = store.byId(sess.queue[sess.idx].id);
    if (!(await confirmMaster(card))) { sess.busy = false; return; }
    addTime(Date.now() - sess.cardStart);
    const xp = applyMaster(card);
    leaveSession(card);
    gainXp(xp);
    persist();
    audio.play('master');
    pop(xp ? `+${xp} XP` : 'Masterisé', 'Mot masterisé !');
    FJ.fx.confetti({ count: 50 });
    advance();
  }

  function togglePrio() {
    if (!sess) return;
    const card = store.byId(sess.queue[sess.idx].id);
    card.prio = !card.prio;
    persist();
    updatePrioBtn(card);
  }

  function quitSession() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    // Le temps de la carte en cours compte : il n'y a de "temps passé" que pendant une session.
    if (sess && view === 'session' && !sess.busy && !sess.hold) { addTime(Date.now() - sess.cardStart); persist(); }
    if (sess && sess.done.size) return renderSummary();
    sess = null;
    renderHome();
  }

  function renderSummary() {
    setView('summary');
    if (FJ.sync && FJ.sync.flushTally) FJ.sync.flushTally(); // fin de session : le cumul part tout de suite
    // Bonus des séries de combo : la série en cours s'achève avec la session ; chaque point rapporte 1 XP
    if (!sess.bonusDone) {
      sess.bonusDone = true;
      endStreak();
      sess.combo = 0;
      if (sess.dots.length) { gainXp(sess.dots.length); persist(); }
      sess.run.done += sess.done.size; // cumul de la série (blocs enchaînés), pour les succès de fin de session
      sess.run.ko += sess.ko;
    }
    const bonus = sess.dots.length;
    // Le décompte des points commence une fois la fanfare passée ; chaque point apparaît avec son "ding" et fait monter le compteur
    const TALLY_START = 1100;
    const tallyStep = bonus ? Math.min(220, 1500 / bonus) : 0;
    const done = sess.done.size;
    const rate = sess.ok + sess.ko ? Math.round((sess.ok / (sess.ok + sess.ko)) * 100) : 0;
    const pending = pendingIds(sess).length; // ce qui reste du plan de la série (bloc interrompu compris)
    const more = pending > 0;
    const lastLevel = sess.levelUps[sess.levelUps.length - 1];

    // Étoiles selon la réussite (sans pression : une étoile minimum) + niveau atteint avec barre animée
    const stars = rate >= 90 ? 3 : rate >= 70 ? 2 : 1;
    const headline = ['', 'Belle séance !', 'Bien joué !', 'Parfait !'][stars];
    const from = levels.fromXp(sess.startXp);
    const to = levels.fromXp(store.state.stats.xp);
    const startPct = to.level === from.level ? from.pct : 0;

    $('#app').innerHTML = `
      <section class="panel summary">
        <div class="stars" role="img" aria-label="${stars} étoile${stars > 1 ? 's' : ''} sur 3">
          ${[1, 2, 3].map((n) => `<i class="${n <= stars ? 'on' : ''}" style="--d:${0.15 + n * 0.22}s">★</i>`).join('')}
        </div>
        <h1>${headline}</h1>
        <p class="muted">${sess.track === 'kanji' ? 'Session Kanji · ' : ''}${sess.run.blocks > 1 ? `Bloc ${sess.run.block} sur ${sess.run.blocks} · ` : ''}${plural(done, 'carte revue', 'cartes revues')}</p>
        ${lastLevel ? `<p class="lvl-up">Niveau ${lastLevel} atteint : ${esc(levels.titleOf(lastLevel))}</p>` : ''}
        <div class="lvl-block">
          <div class="lvl-line"><span>Niveau ${to.level} · ${esc(to.title)}</span><span>${fmtN(to.into)} / ${fmtN(to.need)} XP</span></div>
          <div class="bar"><div class="fill" id="sumFill" style="width:${startPct}%"></div></div>
        </div>
        <div class="tiles">
          <div class="tile gold"><b id="sumXp">+0</b><small>XP gagnés</small></div>
          <div class="tile"><b>${rate} %</b><small>réussite</small></div>
          <div class="tile"><b>${srs.fmtDuration(sess.ms)}</b><small>temps passé</small></div>
          <div class="tile"><b>×${sess.bestCombo}</b><small>meilleur combo</small></div>
        </div>
        ${bonus ? `<div class="bonus">
          <div class="bonus-dots">${sess.dots.map((d, i) => `<i class="dot pop" data-heat="${d.h}" title="Série de ${d.n}" style="animation-delay:${Math.round(TALLY_START + tallyStep * i)}ms"></i>`).join('')}</div>
          <p class="muted small">Séries de combo : <b id="bonusXp">+0</b> XP bonus <span class="muted">(inclus ci-dessus)</span></p>
        </div>` : ''}
        <div class="actions" style="justify-content:center">
          ${more
            ? `<button class="btn primary" data-action="next-block">Bloc suivant · ${plural(Math.min(pending, BLOCK), 'carte', 'cartes')}</button>
               <button class="btn" data-action="home">Retour à l'accueil</button>`
            : '<button class="btn primary" data-action="home">Retour à l\'accueil</button>'}
        </div>
      </section>`;

    document.querySelectorAll('.xp-pop').forEach((el) => el.remove()); // évite un pop-up qui flotte sur le bilan

    // Fête : fanfare, confettis (plus généreux si la séance est réussie), XP qui monte, barre qui se remplit
    audio.play('victory');
    FJ.fx.confetti({ count: [0, 70, 120, 180][stars] });
    FJ.fx.countUp($('#sumXp'), sess.xp, 1000, '+');
    const s0 = sess;
    for (let i = 0; i < bonus; i++) {
      setTimeout(() => {
        if (view !== 'summary' || sess !== s0) return; // on a déjà quitté ce bilan
        audio.ding(i);
        const b = $('#bonusXp');
        if (b) b.textContent = '+' + (i + 1);
      }, Math.round(TALLY_START + tallyStep * i));
    }
    setTimeout(() => { const f = $('#sumFill'); if (f) f.style.width = to.pct + '%'; }, 80);
    // Succès de fin de session, une fois le décompte et la fanfare passés (sans rien superposer)
    const doneN = sess.run.done;
    const koN = sess.run.ko;
    setTimeout(() => FJ.ach.check(null, { done: doneN, sessKo: koN }), Math.round(TALLY_START + tallyStep * bonus + 900));
  }

  // ---------- Ajouter une carte à la main ----------
  let addedThisSession = []; // {recto, verso} les plus récentes en premier, pour la relecture rapide

  function renderAddCard() {
    setView('add');
    $('#app').innerHTML = `
      <section class="panel">
        <div class="words-head">
          <button class="btn ghost" data-action="home">← Accueil</button>
          <h2 style="margin:0">Ajouter une carte</h2>
        </div>
        <form id="addForm" class="add-form">
          <label for="addRecto">Recto (français)</label>
          <input id="addRecto" type="text" lang="fr" autocomplete="off" autocapitalize="sentences" placeholder="Ex. Manger">
          <label for="addVerso">Verso (japonais)</label>
          <input id="addVerso" type="text" lang="ja" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Ex. たべる">
          <p class="muted small">Sur téléphone, le clavier passe en japonais tout seul si vous avez installé un clavier japonais (Gboard : Réglages → Langues → 日本語). Sur PC, basculez votre clavier système (ex. Windows + Barre d'espace, ou l'IME que vous utilisez).</p>
          <label for="addEmoji">Emoji (facultatif)</label>
          <input id="addEmoji" type="text" autocomplete="off" placeholder="🍚" maxlength="8" class="add-emoji">
          <label for="addCat">Catégorie (leçon, thème…)</label>
          <div id="addCatWrap">${catPickerHtml('addCat', store.state.settings.addCat || '')}</div>
          <button class="btn primary big" type="submit">Ajouter la carte</button>
        </form>
      </section>
      <section class="panel" id="addRecent"></section>`;
    renderAddRecent();
    $('#addRecto').focus();
  }

  // Sélecteur de catégorie réutilisable (ajout et modification de carte) : catégories existantes + création à la volée.
  function catPickerHtml(id, current) {
    const opts = ['<option value="">Sans catégorie</option>']
      .concat(store.categoryList().filter((e) => e.key !== '').map((e) => `<option value="${esc(e.key)}"${e.key === current ? ' selected' : ''}>${esc(e.key)}</option>`));
    opts.push('<option value="__new__">＋ Nouvelle catégorie…</option>');
    return `<select id="${id}" data-catpicker="${id}Text">${opts.join('')}</select>
      <input id="${id}Text" type="text" maxlength="60" placeholder="Nom de la nouvelle catégorie" autocomplete="off" hidden>`;
  }

  // Lit le choix : { cat, isNew } ou { error }
  function readCatPicker(id) {
    const value = $('#' + id).value;
    if (value !== '__new__') return { cat: value, isNew: false };
    const name = FJ.csv.cleanCategory($('#' + id + 'Text').value);
    if (!name) return { error: 'Donnez un nom à la nouvelle catégorie.' };
    return { cat: name, isNew: !store.categoryList().some((e) => e.key === name) };
  }

  function renderAddRecent() {
    const box = $('#addRecent');
    if (!box) return;
    if (!addedThisSession.length) { box.innerHTML = '<p class="muted small" style="text-align:center">Les cartes que vous ajoutez apparaissent ici.</p>'; return; }
    box.innerHTML = '<h2>Ajoutées à l\'instant</h2>' + addedThisSession.slice(0, 12).map((c) =>
      `<div class="word"><div class="word-main" style="cursor:default"><div class="w-text">
        <div class="w-a" lang="${lang(c.recto)}">${c.emoji ? esc(c.emoji) + ' ' : ''}${esc(c.recto)}</div>
        <div class="w-b" lang="${lang(c.verso)}">${esc(c.verso)}</div>
      </div></div></div>`
    ).join('');
  }

  function submitAddCard(e) {
    e.preventDefault();
    const recto = FJ.csv.clean($('#addRecto').value);
    const verso = FJ.csv.clean($('#addVerso').value);
    const emoji = FJ.csv.clean($('#addEmoji').value);
    if (!recto || !verso) return toast('Le recto et le verso sont obligatoires.');
    const pick = readCatPicker('addCat');
    if (pick.error) return toast(pick.error);
    const card = { id: FJ.csv.cardId(recto, verso), recto, verso };
    if (emoji) card.emoji = emoji;
    if (pick.cat) card.cat = pick.cat;
    const { added, duplicates } = store.addCards([card]);
    if (!added) { toast(duplicates ? 'Cette carte existe déjà.' : 'Carte non ajoutée.'); return; }
    // La catégorie reste sélectionnée pour enchaîner plusieurs cartes d'une même leçon. Une catégorie qu'on vient de
    // créer rejoint la sélection en cours (sinon la carte n'apparaîtrait jamais dans les révisions).
    const s = store.state.settings;
    s.addCat = pick.cat;
    if (pick.isNew) store.addCatToPools(pick.cat);
    persist();
    $('#addCatWrap').innerHTML = catPickerHtml('addCat', pick.cat);
    addedThisSession.unshift({ recto, verso, emoji });
    renderAddRecent();
    toast('Carte ajoutée ✓');
    FJ.ach.unlockId('author');
    $('#addRecto').value = '';
    $('#addVerso').value = '';
    $('#addEmoji').value = '';
    $('#addRecto').focus();
  }

  // ---------- Assistant d'import (exports d'autres sites : Anki, Quizlet, Excel…) ----------
  // Tout se passe dans le navigateur, rien n'est envoyé nulle part. Le fichier est lu, on devine séparateur,
  // encodage et en-tête, l'utilisateur choisit le rôle de chaque colonne sur un aperçu, puis les cartes passent par le
  // même import additif que d'habitude (runImport).
  const WIZ_ROLES = [['recto', 'Recto'], ['verso', 'Verso'], ['emoji', 'Emoji'], ['cat', 'Catégorie'], ['ignore', 'Ignorer']];
  const WIZ_DELIMS = [['\t', 'Tabulation'], [',', 'Virgule'], [';', 'Point-virgule'], ['|', 'Barre verticale |']];
  const WIZ_ENCODINGS = [['utf-8', 'UTF-8'], ['windows-1252', 'Windows (Excel européen)'], ['shift_jis', 'Shift-JIS (japonais)'], ['euc-jp', 'EUC-JP (japonais)']];
  let wiz = null;

  function decodeEntities(s) {
    const t = document.createElement('textarea'); // contenu non interprété : seules les entités (&amp;, &#39;…) sont décodées
    t.innerHTML = s.replace(/</g, '&lt;');
    return t.value;
  }

  // Nettoyage d'une cellule : balises HTML, [sound:…] d'Anki, entités, espaces
  function wizClean(s) {
    return decodeEntities(FJ.csv.clean(String(s || '').replace(/\[sound:[^\]]*\]/gi, ''))).trim();
  }

  const decodeBuf = (buf, enc) => new TextDecoder(enc).decode(buf);

  function guessEncoding(buf) {
    if (!decodeBuf(buf, 'utf-8').includes('�')) return 'utf-8';
    const sj = decodeBuf(buf, 'shift_jis');
    if (!sj.includes('�') && /[぀-ヿ一-鿿]/.test(sj)) return 'shift_jis';
    return 'windows-1252';
  }

  // Séparateur le plus régulier sur les 20 premières lignes (même nombre d'occurrences d'une ligne à l'autre)
  function detectDelim(lines) {
    const sample = lines.filter((l) => l.trim()).slice(0, 20);
    let best = ',';
    let bestScore = 0;
    for (const d of ['\t', ';', ',', '|']) {
      const counts = sample.map((l) => l.split(d).length - 1).sort((a, b) => a - b);
      const mode = counts[Math.floor(counts.length / 2)];
      if (!mode) continue;
      const score = counts.filter((n) => n === mode).length;
      if (score > bestScore) { best = d; bestScore = score; }
    }
    return best;
  }

  // Rôle deviné d'après le nom d'une colonne d'en-tête (null si inconnu)
  function wizRole(name) {
    const h = String(name || '').trim().toLowerCase();
    const H = FJ.csv.HEADERS;
    if (H.recto.includes(h) || ['term', 'terme', 'mot', 'word', 'français', 'francais', 'french'].includes(h)) return 'recto';
    if (H.verso.includes(h) || ['definition', 'définition', 'traduction', 'translation', 'japonais', 'japanese', 'meaning', 'sens'].includes(h)) return 'verso';
    if (['emoji', 'émoji'].includes(h)) return 'emoji';
    if (H.cat.includes(h)) return 'cat';
    return null;
  }

  const looksLikeHeader = (row) => row.some((h) => wizRole(h));

  // Ouvre l'assistant : sans argument = choix de la source ; avec un tampon (fichier) ou du texte collé = analyse.
  function wizSetSource(source, enc) {
    let raw;
    let buf = null;
    if (typeof source === 'string') raw = source;
    else if (source) { buf = source; enc = enc || guessEncoding(buf); raw = decodeBuf(buf, enc); }
    if (raw === undefined) { wiz = { stage: 'source' }; return renderWizard(); }

    // En-tête Anki : lignes "#separator:tab", "#html:true"… en tête de fichier
    const lines = raw.replace(/^﻿/, '').split(/\r?\n/);
    let i = 0;
    let sep = null;
    while (i < lines.length && lines[i].startsWith('#')) {
      const m = lines[i].match(/^#separator:(.+)$/i);
      if (m) sep = m[1].trim().toLowerCase();
      i++;
    }
    const named = { tab: '\t', comma: ',', semicolon: ';', pipe: '|' };
    const body = lines.slice(i).join('\n');
    wiz = { stage: 'map', buf, enc: enc || 'utf-8', delim: named[sep] || detectDelim(lines.slice(i)), body, swap: false };
    wizReparse(true);
    renderWizard();
  }

  function wizReparse(detectHeader) {
    wiz.rows = FJ.csv.parseRows(wiz.body, wiz.delim).filter((r) => r.some((v) => v.trim() !== ''));
    wiz.cols = wiz.rows.slice(0, 50).reduce((n, r) => Math.max(n, r.length), 0);
    if (detectHeader) wiz.header = wiz.rows.length > 0 && looksLikeHeader(wiz.rows[0]);
    wizAutoMap();
  }

  // Rôle de chaque colonne : d'après l'en-tête s'il est reconnu, sinon 1re colonne = recto, 2e = verso
  function wizAutoMap() {
    const head = wiz.header && wiz.rows[0] ? wiz.rows[0] : [];
    const map = Array.from({ length: wiz.cols }, (_, i) => (head[i] ? wizRole(head[i]) : null));
    if (!map.includes('recto') && !map.includes('verso')) {
      map.fill(null);
      if (wiz.cols >= 1) map[0] = 'recto';
      if (wiz.cols >= 2) map[1] = 'verso';
    } else {
      const free = () => map.findIndex((r) => !r);
      if (!map.includes('verso') && free() >= 0) map[free()] = 'verso';
      if (!map.includes('recto') && free() >= 0) map[free()] = 'recto';
    }
    wiz.map = map.map((r) => r || 'ignore');
  }

  // Cartes que produirait l'import avec les réglages actuels
  function wizBuild() {
    const data = wiz.header ? wiz.rows.slice(1) : wiz.rows;
    const ri = wiz.map.indexOf('recto');
    const vi = wiz.map.indexOf('verso');
    const ei = wiz.map.indexOf('emoji');
    const ci = wiz.map.indexOf('cat');
    const cards = [];
    const seen = new Set();
    let skipped = 0;
    let repeated = 0;
    for (const row of data) {
      if (ri < 0 || vi < 0) { skipped++; continue; }
      let a = wizClean(row[ri]);
      let b = wizClean(row[vi]);
      if (wiz.swap) [a, b] = [b, a];
      if (!a || !b) { skipped++; continue; }
      const id = FJ.csv.cardId(a, b);
      if (seen.has(id)) { repeated++; continue; }
      seen.add(id);
      const card = { id, recto: a, verso: b };
      const emoji = ei >= 0 ? FJ.csv.cleanEmoji(row[ei]) : '';
      if (emoji) card.emoji = emoji;
      // Étiquettes d'Anki : "genki::L08" -> "genki › L08" ; "_" -> espace
      const cat = ci >= 0 ? FJ.csv.cleanCategory(wizClean(row[ci]).replace(/::/g, ' › ').replace(/_/g, ' ')) : '';
      if (cat) card.cat = cat;
      cards.push(card);
    }
    const known = new Set(store.state.cards.map((c) => c.recto + '\u0001' + c.verso));
    const existing = cards.filter((c) => store.map.has(c.id) || known.has(c.recto + '\u0001' + c.verso)).length;
    return { cards, skipped, repeated, existing };
  }

  function renderWizard() {
    setView('import');
    if (!wiz || wiz.stage === 'source') {
      $('#app').innerHTML = `
        <section class="panel">
          <div class="words-head">
            <button class="btn ghost" data-action="home">← Accueil</button>
            <h2 style="margin:0">Importer depuis un autre site</h2>
          </div>
          <p class="muted small">Exportez vos cartes depuis Anki (« Notes en texte brut »), Quizlet (« Exporter »), Excel ou Google Sheets (CSV), puis ouvrez le fichier ici, ou collez son contenu. Rien n'est envoyé sur internet.</p>
          <div class="actions"><button class="btn primary" data-action="wiz-file">Choisir un fichier…</button></div>
          <div class="add-form" style="margin-top:14px">
            <label for="wizPaste">… ou collez le contenu</label>
            <textarea id="wizPaste" rows="6" placeholder="mot[Tab]traduction, un par ligne"></textarea>
            <button class="btn" data-action="wiz-paste">Analyser</button>
          </div>
        </section>`;
      return;
    }
    const opt = (list, cur) => list.map(([k, l]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
    $('#app').innerHTML = `
      <section class="panel">
        <div class="words-head">
          <button class="btn ghost" data-action="home">← Accueil</button>
          <h2 style="margin:0">Importer depuis un autre site</h2>
        </div>
        <div class="add-form">
          <label for="wizPreset">Format du fichier</label>
          <select id="wizPreset">
            <option value="auto">Détection automatique</option>
            <option value="anki">Anki : « Notes en texte brut »</option>
            <option value="quizlet">Quizlet : export texte</option>
            <option value="sheet">Excel / Google Sheets (CSV)</option>
          </select>
          <label for="wizDelim">Séparateur de colonnes</label>
          <select id="wizDelim">${opt(WIZ_DELIMS, wiz.delim)}</select>
          ${wiz.buf ? `<label for="wizEnc">Encodage du fichier</label><select id="wizEnc">${opt(WIZ_ENCODINGS, wiz.enc)}</select>` : ''}
          <label class="checkbox-row"><input type="checkbox" id="wizHeader"${wiz.header ? ' checked' : ''}> La première ligne est un en-tête</label>
          <label class="checkbox-row"><input type="checkbox" id="wizSwap"${wiz.swap ? ' checked' : ''}> Inverser recto et verso</label>
          <label for="wizCat">Catégorie des cartes du fichier qui n'en ont pas</label>
          ${catPickerHtml('wizCat', '')}
        </div>
        <div id="wizDyn"></div>
        <button class="btn ghost" data-action="wiz-open" style="margin-top:10px">Changer de fichier</button>
      </section>`;
    updateWizard();
  }

  // Colonnes + aperçu + bouton d'import (recalculés à chaque changement de réglage)
  function updateWizard() {
    const box = $('#wizDyn');
    if (!box || !wiz || wiz.stage !== 'map') return;
    const b = wizBuild();
    wiz.built = b;
    const first = (t) => t.split('\n')[0];
    const data = wiz.header ? wiz.rows.slice(1) : wiz.rows;
    const example = (i) => (data[0] && data[0][i] ? wizClean(data[0][i]).slice(0, 28) : '');
    box.innerHTML = `
      <h2>Colonnes</h2>
      <div class="wiz-cols">${wiz.map.map((role, i) => `
        <div class="wiz-col"><span class="muted small">Colonne ${i + 1}${example(i) ? ` · ${esc(example(i))}` : ''}</span>
          <select data-wizcol="${i}">${WIZ_ROLES.map(([k, l]) => `<option value="${k}"${k === role ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}
      </div>
      <h2 style="margin-top:14px">Aperçu</h2>
      ${b.cards.slice(0, 6).map((c) => `<div class="word"><div class="word-main" style="cursor:default"><div class="w-text">
          <div class="w-a" lang="${lang(first(c.recto))}">${c.emoji ? esc(c.emoji) + ' ' : ''}${esc(first(c.recto))}</div>
          <div class="w-b" lang="${lang(first(c.verso))}">${esc(first(c.verso))}${c.cat ? ` <span class="w-cat">· ${esc(c.cat)}</span>` : ''}</div>
        </div></div></div>`).join('') || '<p class="muted small">Aucune carte valide pour l\'instant : vérifiez qu\'une colonne est « Recto » et une autre « Verso ».</p>'}
      <p class="muted small">${plural(b.cards.length, 'carte prête', 'cartes prêtes')} · ${b.existing} déjà présente${b.existing > 1 ? 's' : ''} · ${plural(b.skipped, 'ligne incomplète', 'lignes incomplètes')}${b.repeated ? ` · ${b.repeated} répétée${b.repeated > 1 ? 's' : ''} dans le fichier` : ''}</p>
      <button class="btn primary big" data-action="wiz-import"${b.cards.length ? '' : ' disabled'}>Importer ${plural(b.cards.length, 'carte', 'cartes')}</button>`;
  }

  async function wizImport() {
    if (!wiz || !wiz.built || !wiz.built.cards.length) return;
    const pick = readCatPicker('wizCat');
    if (pick.error) return toast(pick.error);
    const cards = wiz.built.cards.map((c) => (pick.cat && !c.cat ? { ...c, cat: pick.cat } : c));
    if (pick.isNew) store.addCatToPools(pick.cat);
    const parts = await runImport(cards);
    toast(parts.join(' · '));
    wiz = null;
    renderHome();
  }

  function wizPickFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values';
    input.onchange = async () => { if (input.files[0]) wizSetSource(await input.files[0].arrayBuffer()); };
    input.click();
  }

  // Préréglages : simples raccourcis vers des réglages usuels
  function wizPreset(name) {
    if (name === 'anki' || name === 'quizlet') {
      wiz.delim = '\t';
      wiz.header = false;
      wizReparse(false);
      wiz.map = wiz.map.map((_, i) => (i === 0 ? 'recto' : i === 1 ? 'verso' : 'ignore'));
    } else {
      wiz.delim = detectDelim(wiz.body.split(/\r?\n/));
      wizReparse(true);
    }
    renderWizard();
    $('#wizPreset').value = name;
  }

  // Changements de réglages de l'assistant (délégués depuis l'écouteur "change" global)
  function wizChange(el) {
    if (!wiz || wiz.stage !== 'map') return false;
    if (el.dataset.wizcol !== undefined) {
      const i = Number(el.dataset.wizcol);
      if (el.value !== 'ignore') wiz.map = wiz.map.map((r, j) => (j !== i && r === el.value ? 'ignore' : r)); // un seul rôle par type
      wiz.map[i] = el.value;
      updateWizard();
      return true;
    }
    switch (el.id) {
      case 'wizPreset': wizPreset(el.value); return true;
      case 'wizDelim': wiz.delim = el.value; wizReparse(false); updateWizard(); return true;
      case 'wizEnc': wizSetSource(wiz.buf, el.value); return true;
      case 'wizHeader': wiz.header = el.checked; wizAutoMap(); renderWizard(); return true;
      case 'wizSwap': wiz.swap = el.checked; updateWizard(); return true;
      default: return false;
    }
  }

  // ---------- Modifier une carte ----------
  // La carte garde son identifiant : modifier le texte ne perd pas la progression, et réimporter le CSV d'origine
  // ne recrée ni l'ancienne ni la nouvelle version (voir la détection de doublons dans store.addCards).
  let edit = null; // { id, stage0 }

  function stageOptions(current, withMastered) {
    const opts = [['0', 'Nouvelle']];
    for (let s = 1; s < srs.VALIDATED; s++) opts.push([String(s), `Étape ${s} · ${srs.STEPS[s - 1].label}`]);
    opts.push([String(srs.VALIDATED), 'Validée']);
    if (withMastered) opts.push(['mastered', 'Masterisée']);
    return opts.map(([v, l]) => `<option value="${v}"${current === v ? ' selected' : ''}>${l}</option>`).join('');
  }

  const masteryOf = (card) => (card.state === 'mastered' ? 'mastered' : String(card.stage || 0));

  function renderEditCard(id) {
    const card = store.byId(id);
    if (!card) return renderWords();
    setView('edit');
    edit = { id, stage0: masteryOf(card) };
    $('#app').innerHTML = `
      <section class="panel">
        <div class="words-head">
          <button class="btn ghost" data-action="edit-cancel">← Retour</button>
          <h2 style="margin:0">Modifier la carte</h2>
        </div>
        <form id="editForm" class="add-form">
          <label for="edRecto">Recto (français)</label>
          <textarea id="edRecto" rows="2" lang="fr" autocomplete="off">${esc(card.recto)}</textarea>
          <label for="edVerso">Verso (japonais, notes sur les lignes suivantes)</label>
          <textarea id="edVerso" rows="3" lang="ja" autocomplete="off" spellcheck="false">${esc(card.verso)}</textarea>
          <label for="edEmoji">Emoji (facultatif)</label>
          <input id="edEmoji" type="text" autocomplete="off" maxlength="8" class="add-emoji" value="${esc(card.emoji || '')}">
          <label for="edCat">Catégorie</label>
          <div>${catPickerHtml('edCat', card.cat || '')}</div>
          <label for="edStage">Maîtrise</label>
          <select id="edStage">${stageOptions(edit.stage0, true)}</select>
          <p class="muted small">Corriger une maîtrise ne rend et ne retire aucun XP. Une carte remise à une étape en cours revient en révision tout de suite.</p>
          <button class="btn primary big" type="submit">Enregistrer</button>
        </form>
      </section>`;
    $('#edRecto').focus();
  }

  // Change l'étape d'une carte : correction d'un accident, sans XP.
  function applyMastery(card, value) {
    if (value === 'mastered') { card.state = 'mastered'; card.masterXp = true; return; }
    if (card.state === 'mastered') delete card.state; // on quitte l'état masterisé
    card.stage = Number(value);
    card.due = card.stage >= 1 && card.stage < srs.VALIDATED ? Date.now() : 0;
  }

  function submitEditCard(e) {
    e.preventDefault();
    const card = edit && store.byId(edit.id);
    if (!card) return renderWords();
    const recto = FJ.csv.clean($('#edRecto').value);
    const verso = FJ.csv.clean($('#edVerso').value);
    if (!recto || !verso) return toast('Le recto et le verso sont obligatoires.');
    if (store.state.cards.some((c) => c !== card && c.recto === recto && c.verso === verso)) return toast('Une autre carte a déjà ce recto et ce verso.');
    const pick = readCatPicker('edCat');
    if (pick.error) return toast(pick.error);

    card.recto = recto;
    card.verso = verso;
    const emoji = FJ.csv.clean($('#edEmoji').value);
    if (emoji) card.emoji = emoji; else delete card.emoji;
    if (pick.cat) card.cat = pick.cat; else delete card.cat;
    if (pick.isNew) store.addCatToPools(pick.cat);

    const stage = $('#edStage').value;
    if (stage !== edit.stage0) applyMastery(card, stage);

    persist();
    toast('Carte modifiée ✓');
    FJ.ach.unlockId('author');
    expandedId = card.id;
    edit = null;
    renderWords();
  }

  // ---------- Liste des mots ----------
  const FILTERS = [
    ['all', 'Tous'], ['fresh', 'Nouveaux'], ['learning', 'En cours'], ['validated', 'Validés'],
    ['prio', '★ Priorité'], ['kanji', '漢 Kanji'], ['mastered', '✓ Masterisés'], ['aside', 'De côté'], ['removed', 'Éliminés'],
  ];

  function matchesFilter(c) {
    if (wordsCat !== null && (c.cat || '') !== wordsCat) return false;
    if (['removed', 'aside', 'mastered'].includes(wordsFilter)) return c.state === wordsFilter;
    if (c.state === 'removed') return false;
    if (wordsFilter === 'kanji') return !!c.kj;
    if (c.kj) return false; // les kanji ont leur propre filtre : ils ne se mélangent pas aux cartes
    switch (wordsFilter) {
      case 'fresh': return !c.state && c.stage === 0;
      case 'learning': return !c.state && c.stage >= 1 && c.stage < srs.VALIDATED;
      case 'validated': return !c.state && c.stage >= srs.VALIDATED;
      case 'prio': return !!c.prio;
      default: return true;
    }
  }

  // Filtre par catégorie (affiché seulement si au moins une carte a une catégorie)
  function catFilterHtml() {
    const list = store.categoryList();
    if (!list.some((e) => e.key !== '')) return '';
    const opts = list.map((e) => `<option value="${esc(e.key)}"${wordsCat === e.key ? ' selected' : ''}>${esc(e.key || 'Sans catégorie')}</option>`).join('');
    return `<div class="cat-filter"><select id="wordsCat" aria-label="Catégorie"><option value="*">Toutes les catégories</option>${opts}</select></div>`;
  }

  function renderWords() {
    setView('words');
    const cards = store.state.cards;
    const count = (f) => (['aside', 'removed', 'mastered'].includes(f) ? cards.filter((c) => c.state === f).length : null);
    $('#app').innerHTML = `
      <section class="panel">
        <div class="words-head">
          <button class="btn ghost" data-action="home">← Accueil</button>
          <input type="search" id="wordsSearch" placeholder="Rechercher…" value="${esc(wordsQuery)}" autocomplete="off">
        </div>
        <div class="chips">
          ${FILTERS.map(([k, l]) => `<button class="chip" data-action="words-filter" data-val="${k}" aria-pressed="${wordsFilter === k}">${l}${count(k) ? ` (${count(k)})` : ''}</button>`).join('')}
        </div>
        ${catFilterHtml()}
        <div id="wordsList"></div>
      </section>`;
    renderWordsList();
  }

  function renderWordsList() {
    const now = Date.now();
    const q = wordsQuery.trim().toLowerCase();
    const rows = store.state.cards.filter((c) => matchesFilter(c) && (!q || c.recto.toLowerCase().includes(q) || c.verso.toLowerCase().includes(q)));
    const shown = rows.slice(0, 300);
    const first = (t) => t.split('\n')[0];

    const row = (c) => {
      const vmax = srs.validatedFor(c.kj ? 'kanji' : 'main');
      let pill = '<span class="pill">Nouveau</span>';
      if (c.stage >= vmax) pill = '<span class="pill done">Validé</span>';
      else if (c.stage >= 1) pill = `<span class="pill learning">Étape ${c.stage}/${vmax} · ${srs.fmtDue(c.due, now)}</span>`;
      if (c.state === 'aside') pill = '<span class="pill">De côté</span>';
      if (c.state === 'removed') pill = '<span class="pill">Éliminé</span>';
      if (c.state === 'mastered') pill = '<span class="pill done">✓ Masterisé</span>';
      const open = expandedId === c.id;
      const btn = (act, label, cls = '') => `<button class="btn ${cls}" data-action="${act}" data-id="${c.id}">${label}</button>`;
      let buttons;
      if (c.state === 'removed') buttons = btn('w-restore', '↩ Restaurer');
      else if (c.kj) { // un kanji ne se modifie pas et ne s'élimine pas : on le maîtrise ou on le met de côté
        buttons = c.state === 'mastered'
          ? btn('w-unmaster', '↩ Remettre en révision')
          : btn('w-master', '✓ Masterisé') + btn('w-aside', c.state === 'aside' ? '↩ Remettre dans le paquet' : '⏸ Mettre de côté');
      }
      else if (c.state === 'mastered') buttons = btn('w-edit', '✎ Modifier') + btn('w-unmaster', '↩ Remettre en révision') + btn('w-remove', '✕ Éliminer', 'danger');
      else {
        buttons = btn('w-edit', '✎ Modifier') +
          btn('w-prio', c.prio ? '★ Retirer la priorité' : '☆ Priorité') +
          btn('w-master', '✓ Masterisé') +
          btn('w-aside', c.state === 'aside' ? '↩ Remettre dans le paquet' : '⏸ Mettre de côté') +
          btn('w-remove', '✕ Éliminer', 'danger');
      }
      const actions = open ? `<div class="w-actions">${buttons}</div>` : '';
      return `<div class="word${open ? ' open' : ''}">
        <div class="word-main" data-action="w-toggle" data-id="${c.id}" role="button" tabindex="0">
          <div class="w-text">
            <div class="w-a" lang="${lang(first(c.recto))}">${c.prio ? '<span class="star">★</span> ' : ''}${c.emoji ? esc(c.emoji) + ' ' : ''}${esc(first(c.recto))}</div>
            <div class="w-b" lang="${lang(first(c.verso))}">${esc(first(c.verso))}${c.cat ? ` <span class="w-cat">· ${esc(c.cat)}</span>` : ''}</div>
          </div>${pill}
        </div>${actions}</div>`;
    };

    $('#wordsList').innerHTML = rows.length
      ? shown.map(row).join('') + (rows.length > shown.length ? `<p class="muted" style="text-align:center">${rows.length - shown.length} autres — affinez la recherche.</p>` : '')
      : '<p class="muted" style="text-align:center">Aucun mot.</p>';
  }

  function wordAction(id, fn, msg) {
    const c = store.byId(id);
    if (!c) return;
    fn(c);
    persist();
    if (msg) toast(msg);
    renderWordsList();
  }

  // ---------- Paquets de mises à jour ----------
  // Le propriétaire publie des paquets (CSV) ; chacun décide de les intégrer. Le choix (intégré / plus tard) est
  // gardé dans les réglages, donc synchronisé entre appareils. L'intégration passe par runImport : additive.
  const packDraft = { open: false, title: '', desc: '', csv: '', count: 0, info: '' };
  const packUi = { allOpen: false };
  const MAX_PACK_BYTES = 900000; // un document Firestore est limité à 1 Mo

  const packList = () => (FJ.packsUi && FJ.packsUi.items) || [];
  const packStatus = (id) => store.state.settings.packs[id] || '';
  function setPackStatus(id, v) {
    const p = Object.assign({}, store.state.settings.packs);
    if (v) p[id] = v; else delete p[id];
    store.state.settings.packs = p;
    persist();
  }
  const packsVisible = () => FJ.syncUi.phase === 'signedin' && !!FJ.packsUi && (FJ.packsUi.items.length > 0 || FJ.packsUi.admin);

  function packRow(p, pending) {
    const st = packStatus(p.id);
    const badge = st === 'done' ? '<span class="pill done">✓ Intégré</span>' : st === 'later' ? '<span class="pill">Plus tard</span>' : '';
    return `<div class="pack">
      <div class="pack-head"><b>📦 ${esc(p.title)}</b>${badge}</div>
      <p class="muted small" style="margin:2px 0 0">${plural(p.count, 'carte', 'cartes')} · ${agoText(p.createdAt)}</p>
      ${p.desc ? `<p class="pack-desc">${esc(p.desc)}</p>` : ''}
      <div class="actions">
        <button class="btn" data-action="pack-view" data-id="${esc(p.id)}">Voir le contenu</button>
        <button class="btn primary" data-action="pack-integrate" data-id="${esc(p.id)}">${st === 'done' ? 'Réintégrer' : 'Intégrer'}</button>
        ${pending ? `<button class="btn ghost" data-action="pack-later" data-id="${esc(p.id)}">Plus tard</button>` : ''}
        ${FJ.packsUi.admin ? `<button class="btn ghost danger" data-action="pack-delete" data-id="${esc(p.id)}">Retirer</button>` : ''}
      </div></div>`;
  }

  function packAdminHtml() {
    const d = packDraft;
    return `<details id="packAdmin"${d.open ? ' open' : ''}>
      <summary>🛠 Publier un paquet (administrateur)</summary>
      <div class="add-form">
        <label for="packFile">Fichier CSV (même format que les packs de base)</label>
        <input type="file" id="packFile" accept=".csv,text/csv">
        <label for="packTitle">Titre</label>
        <input type="text" id="packTitle" maxlength="60" value="${esc(d.title)}" placeholder="Ex. Leçon 9 — la santé">
        <label for="packDesc">Description (facultatif)</label>
        <input type="text" id="packDesc" maxlength="140" value="${esc(d.desc)}" placeholder="Une phrase pour présenter le paquet">
        ${d.csv ? `<p class="muted small">${esc(d.info)}</p>
        <div class="actions">
          <button class="btn" data-action="pack-view" data-id="__draft">Aperçu</button>
          <button class="btn primary" data-action="pack-publish">Envoyer à tous</button>
        </div>` : ''}
      </div>
    </details>`;
  }

  function packsInner() {
    const items = packList();
    const pending = items.filter((p) => !packStatus(p.id));
    const head = pending.length
      ? `<h2>📦 Nouveau paquet disponible</h2><p class="muted small" style="margin:0 0 8px">Souhaitez-vous l'intégrer ? Vous pouvez d'abord en voir le contenu. Rien n'est remplacé : seules les cartes que vous n'avez pas encore sont ajoutées.</p>${pending.map((p) => packRow(p, true)).join('')}`
      : '<h2>📦 Mises à jour</h2>';
    const all = items.length
      ? `<details id="packsAll"${packUi.allOpen ? ' open' : ''}><summary>Toutes les mises à jour (${items.length})</summary>${items.map((p) => packRow(p, false)).join('')}</details>`
      : '<p class="muted small" style="margin:0">Aucun paquet publié pour le moment.</p>';
    const members = FJ.communityUi && FJ.communityUi.members != null ? fmtN(FJ.communityUi.members) : '…';
    const adminInfo = FJ.packsUi.admin
      ? `<p class="muted small" style="margin:10px 0 0">👥 <b id="memberCount">${members}</b> comptes enregistrés <span title="Comptes ayant ouvert l'appli depuis l'ajout de ce compteur. Le total exact est dans Firebase, onglet Authentication.">(ⓘ)</span></p>`
      : '';
    return head + all + adminInfo + (FJ.packsUi.admin ? packAdminHtml() : '');
  }

  function refreshPacks() {
    const box = $('#packsBox');
    if (box) box.innerHTML = packsInner();
  }

  function packsChanged() {
    if (view !== 'home') return;
    if (!!$('#packsBox') !== packsVisible()) renderHome();
    else { refreshPacks(); refreshFeedback(); } // le profil administrateur reconnu : la boîte de réception des retours apparaît
  }

  function ownedKeys() {
    return { ids: store.map, content: new Set(store.state.cards.map((c) => c.recto + '\u0001' + c.verso)) };
  }
  const isOwned = (c, o) => o.ids.has(c.id) || o.content.has(c.recto + '\u0001' + c.verso);

  async function readPackFile(file) {
    const text = await readText(file);
    if (text.length > MAX_PACK_BYTES) return toast('Fichier trop volumineux pour un paquet (900 Ko max).');
    const res = FJ.csv.parseCards(text);
    if (res.needsMapping) return toast('Format inconnu : utilisez les colonnes recto_texte, verso_texte, emoji, categorie.');
    if (res.error) return toast(res.error);
    if (!res.cards.length) return toast('Aucune carte valide dans ce fichier.');
    const owned = ownedKeys();
    const fresh = res.cards.filter((c) => !isOwned(c, owned)).length;
    const cats = [...new Set(res.cards.map((c) => c.cat).filter(Boolean))];
    packDraft.csv = text;
    packDraft.count = res.cards.length;
    packDraft.open = true;
    if (!packDraft.title) packDraft.title = file.name.replace(/\.csv$/i, '');
    packDraft.info = `${plural(res.cards.length, 'carte', 'cartes')} (${fresh} nouvelle${fresh > 1 ? 's' : ''} pour vous)${cats.length ? ' · ' + cats.slice(0, 6).join(', ') + (cats.length > 6 ? '…' : '') : ''}${res.skipped ? ` · ${plural(res.skipped, 'ligne ignorée', 'lignes ignorées')}` : ''}`;
    refreshPacks();
  }

  async function publishPack() {
    const title = packDraft.title.trim();
    if (!title) return toast('Donnez un titre au paquet.');
    if (!packDraft.csv) return toast("Choisissez d'abord un fichier CSV.");
    const ok = await askConfirm({
      title: 'Envoyer à tous ?',
      text: `« ${title} » (${plural(packDraft.count, 'carte', 'cartes')}) sera proposé à tous les utilisateurs. Vous pourrez le retirer ensuite.`,
      ok: 'Envoyer',
    });
    if (!ok) return;
    const sent = await (FJ.sync && FJ.sync.publishPack({ title, desc: packDraft.desc.trim(), csv: packDraft.csv, count: packDraft.count }));
    if (!sent) return toast('Envoi impossible : vérifiez la connexion et les règles Firestore.');
    Object.assign(packDraft, { open: false, title: '', desc: '', csv: '', count: 0, info: '' });
    toast('Paquet publié !', true);
    refreshPacks();
  }

  function packById(id) {
    return id === '__draft' ? { id, title: packDraft.title.trim() || 'Aperçu', csv: packDraft.csv, draft: true } : packList().find((p) => p.id === id);
  }

  // Contenu d'un paquet en lecture seule, avec les cartes que l'on possède déjà
  function renderPackView(id) {
    const p = packById(id);
    if (!p) return renderHome();
    setView('pack');
    const cards = FJ.csv.parseCards(p.csv).cards || [];
    const o = ownedKeys();
    const fresh = cards.filter((c) => !isOwned(c, o)).length;
    const first = (t) => t.split('\n')[0];
    const shown = cards.slice(0, 400);
    $('#app').innerHTML = `
      <section class="panel">
        <div class="words-head">
          <button class="btn ghost" data-action="home">← Accueil</button>
          <h2 style="margin:0">📦 ${esc(p.title)}</h2>
        </div>
        <p class="muted small">${plural(cards.length, 'carte', 'cartes')} · ${fresh} nouvelle${fresh > 1 ? 's' : ''} pour vous, ${cards.length - fresh} déjà présente${cards.length - fresh > 1 ? 's' : ''}.</p>
        ${p.draft ? '' : `<div class="actions" style="margin-bottom:8px"><button class="btn primary" data-action="pack-integrate" data-id="${esc(p.id)}">Intégrer ce paquet</button></div>`}
        <div>${shown.map((c) => `<div class="word"><div class="word-main"><div class="w-text">
          <div class="w-a" lang="${lang(first(c.recto))}">${c.emoji ? esc(c.emoji) + ' ' : ''}${esc(first(c.recto))}</div>
          <div class="w-b" lang="${lang(first(c.verso))}">${esc(first(c.verso))}${c.cat ? ` <span class="w-cat">· ${esc(c.cat)}</span>` : ''}</div>
        </div>${isOwned(c, o) ? '<span class="pill">Déjà présente</span>' : '<span class="pill learning">Nouvelle</span>'}</div></div>`).join('')}
        ${cards.length > shown.length ? `<p class="muted" style="text-align:center">${cards.length - shown.length} autres cartes non affichées.</p>` : ''}</div>
      </section>`;
    window.scrollTo(0, 0);
  }

  async function integratePack(id) {
    const p = packById(id);
    if (!p || p.draft) return;
    const res = FJ.csv.parseCards(p.csv);
    if (res.error || !res.cards.length) return toast('Ce paquet est illisible.');
    const parts = await runImport(res.cards);
    setPackStatus(id, 'done');
    audio.play('pack');
    FJ.ach.unlockId('pack');
    toast(`${p.title} : ${parts.join(' · ')}`);
    renderHome();
  }

  // ---------- Import / export ----------
  async function readText(file) {
    return new TextDecoder('utf-8').decode(await file.arrayBuffer());
  }

  async function importCsv(file) {
    const buf = await file.arrayBuffer();
    const text = new TextDecoder('utf-8').decode(buf);
    const res = FJ.csv.parseCards(text);
    // Format inconnu (export d'un autre site) : au lieu d'une erreur, on ouvre l'assistant de choix des colonnes
    if (res.needsMapping) { toast('Format inconnu : choisissez les colonnes.'); return wizSetSource(buf); }
    if (text.includes('�')) toast('Attention : caractères illisibles. Enregistrez le CSV en UTF-8.');
    if (res.error) return toast(res.error);
    const parts = await runImport(res.cards);
    if (res.skipped) parts.push(plural(res.skipped, 'ligne incomplète ignorée', 'lignes incomplètes ignorées'));
    toast(parts.join(' · '));
    if (view === 'words') renderWords(); else renderHome();
  }

  // Import additif commun (CSV, packs de démarrage). Renvoie les morceaux du message récapitulatif.
  // Une carte déjà connue garde sa progression ; sa catégorie n'est complétée que si elle n'en avait pas. Si le fichier
  // en propose une autre, on demande avant de remplacer (par défaut : on garde celle de l'utilisateur).
  async function runImport(cards) {
    const r = store.addCards(cards);
    const parts = [plural(r.added, 'nouvelle carte ajoutée', 'nouvelles cartes ajoutées')];
    if (r.duplicates) parts.push(plural(r.duplicates, 'déjà présente', 'déjà présentes'));
    if (r.textFixed) parts.push(plural(r.textFixed, 'carte corrigée', 'cartes corrigées'));
    if (r.imagesUpdated) parts.push(plural(r.imagesUpdated, 'carte enrichie (emoji/image)', 'cartes enrichies (emoji/image)'));
    if (r.catFilled) parts.push(plural(r.catFilled, 'carte rangée dans sa catégorie', 'cartes rangées dans leur catégorie'));
    if (r.catConflicts.length) {
      const n = r.catConflicts.length;
      const replace = await askConfirm({
        title: 'Catégories différentes',
        text: `${plural(n, 'carte a', 'cartes ont')} déjà une autre catégorie que celle du fichier. Voulez-vous la remplacer par celle du fichier ? (Sinon, vos catégories actuelles sont conservées.)`,
        ok: 'Remplacer',
        cancel: 'Garder les miennes',
      });
      if (replace) parts.push(plural(store.applyCatChanges(r.catConflicts), 'catégorie remplacée', 'catégories remplacées'));
    }
    return parts;
  }

  // Pack de démarrage (starter/*.csv, dans le dépôt public) : même chemin que l'import CSV normal — additif,
  // jamais de remplacement. Le fichier reste dans le repo, pas besoin de le télécharger à part.
  async function importStarter(label, path) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) throw new Error('http ' + res.status);
      const text = await res.text();
      const parsed = FJ.csv.parseCards(text);
      if (parsed.error) return toast(`${label} : ${parsed.error}`);
      const parts = await runImport(parsed.cards);
      toast(`${label} : ${parts.join(' · ')}`);
      if (view === 'words') renderWords(); else renderHome();
    } catch (e) {
      toast(`${label} : chargement impossible pour le moment.`);
    }
  }

  function exportJson() {
    const blob = new Blob([store.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `flash-jap-sauvegarde-${store.dayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    FJ.ach.unlockId('export');
  }

  // L'état gardé juste avant l'arrivée des kanji : même format qu'une sauvegarde, donc restaurable avec « Restaurer une sauvegarde »
  function exportBackup() {
    const b = store.kanjiBackup();
    if (!b) return;
    const blob = new Blob([JSON.stringify(JSON.parse(b.text).state, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `flash-jap-avant-kanji-${new Date(b.at).toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importJson(file) {
    const online = FJ.syncUi.phase === 'signedin';
    if (!confirm('Remplacer toutes les données actuelles par cette sauvegarde' + (online ? ' (en ligne et sur vos autres appareils aussi)' : '') + ' ?')) return;
    try {
      store.importJson(await readText(file));
      if (FJ.sync) FJ.sync.replaceAll();
      applySound();
      updateHeader();
      renderHome();
      toast('Sauvegarde restaurée.');
    } catch (e) {
      toast(e.message || 'Sauvegarde illisible.');
    }
  }

  // ---------- Événements ----------
  const actions = {
    opts: (el) => renderOptions((el && el.dataset.track) || 'main', true),
    'opts-go': () => startSession(optTrack),
    'next-block': () => sess && startSession(sess.track, sess),
    'opt-new'(el) { store.setNewPerSession(optTrack, Number(el.dataset.val)); persist(); renderOptions(optTrack); },
    flip,
    ok: () => grade('ok'),
    ko: () => grade('ko'),
    'k-tile': (el) => kanjiTile(Number(el.dataset.i)),
    'k-slot': (el) => kanjiUntile(Number(el.dataset.i)),
    'k-next': kanjiNext,
    'k-replay'() {
      const item = sess && sess.queue[sess.idx];
      if (item) kanji.play($('#kface'), store.byId(item.id).recto);
    },
    skip: () => grade('skip'),
    speak: (el) => speakJapanese(el.dataset.text),
    aside: setAside,
    master: masterFromSession,
    prio: togglePrio,
    quit: quitSession,
    home() { sess = null; renderHome(); },
    words() { wordsFilter = 'all'; wordsQuery = ''; wordsCat = null; expandedId = null; renderWords(); },
    'words-filter'(el) { wordsFilter = el.dataset.val; expandedId = null; renderWords(); },
    'w-toggle'(el) { expandedId = expandedId === el.dataset.id ? null : el.dataset.id; renderWordsList(); },
    'w-prio': (el) => wordAction(el.dataset.id, (c) => { c.prio = !c.prio; }),
    'w-aside': (el) => wordAction(el.dataset.id, (c) => { c.state = c.state === 'aside' ? undefined : 'aside'; }, 'Carte déplacée'),
    async 'w-master'(el) {
      const c = store.byId(el.dataset.id);
      if (!c || !(await confirmMaster(c))) return;
      gainXp(applyMaster(c));
      persist();
      audio.play('master');
      FJ.fx.confetti({ count: 50 });
      toast(`« ${c.recto.split('\n')[0]} » masterisé`, true);
      renderWordsList();
    },
    'w-unmaster': (el) => wordAction(el.dataset.id, (c) => { c.state = undefined; }, 'Mot remis en révision'),
    'w-remove': (el) => wordAction(el.dataset.id, (c) => { c.state = 'removed'; }, 'Carte éliminée · récupérable dans « Éliminés »'),
    'w-restore': (el) => wordAction(el.dataset.id, (c) => { c.state = undefined; }, 'Carte restaurée'),
    'chart-metric'(el) { store.state.settings.chartMetric = el.dataset.val; persist(); refreshChart(); },
    'chart-range'(el) { store.state.settings.chartRange = Number(el.dataset.val); persist(); refreshChart(); },
    'set-reverse'(el) { store.state.settings.reverse = el.dataset.val === '1'; persist(); renderOptions('main'); },
    'add-card'() { addedThisSession = []; renderAddCard(); },
    'wiz-open': () => wizSetSource(),
    'wiz-file': wizPickFile,
    'wiz-paste'() {
      const text = $('#wizPaste').value;
      if (!text.trim()) return toast('Collez d\'abord le contenu à importer.');
      wizSetSource(text);
    },
    'wiz-import': wizImport,
    'w-edit': (el) => renderEditCard(el.dataset.id),
    'edit-cancel'() { expandedId = edit ? edit.id : expandedId; edit = null; renderWords(); },
    'cat-all'() { setPool(null); },
    'cat-toggle'(el) {
      const key = el.dataset.key;
      const pool = store.getPool(optTrack);
      setPool(!pool ? [key] : pool.includes(key) ? pool.filter((k) => k !== key) : [...pool, key]);
    },
    'starter-vocab': () => importStarter('Vocabulaire de base', 'starter/vocab-genki.csv'),
    'import-csv': () => $('#csvFile').click(),
    'import-json': () => $('#jsonFile').click(),
    'export-json': exportJson,
    'export-backup': exportBackup,
    'sync-signin': () => FJ.sync && FJ.sync.signIn(),
    'fb-mood'(el) {
      fbDraft.mood = fbDraft.mood === el.dataset.val ? null : el.dataset.val;
      document.querySelectorAll('[data-action="fb-mood"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.val === fbDraft.mood)));
    },
    'fb-delete': (el) => FJ.sync && FJ.sync.deleteFeedback(el.dataset.id),
    'news-close': closeNews,
    'ach-open': () => renderAchievements(),
    'conj-start': startConj,
    'conj-fiche': renderFiche,
    'conj-sheet': openSheet,
    'sheet-close': closeSheet,
    'conj-pick': (el) => conjPick(Number(el.dataset.i)),
    'conj-next': conjNext,
    'conj-hint': conjHint,
    'conj-quit': conjQuit,
    'pack-view': (el) => renderPackView(el.dataset.id),
    'pack-integrate': (el) => integratePack(el.dataset.id),
    'pack-later'(el) { setPackStatus(el.dataset.id, 'later'); refreshPacks(); },
    'pack-publish': publishPack,
    async 'pack-delete'(el) {
      const p = packById(el.dataset.id);
      const ok = await askConfirm({ title: 'Retirer ce paquet ?', text: `« ${p ? p.title : ''} » ne sera plus proposé. Les cartes déjà intégrées par les utilisateurs restent chez eux.`, ok: 'Retirer' });
      if (ok && FJ.sync) { if (!(await FJ.sync.deletePack(el.dataset.id))) toast('Suppression impossible.'); }
    },
    'sync-signout': () => FJ.sync && FJ.sync.signOut(),
    reset() {
      const online = FJ.syncUi.phase === 'signedin';
      if (!confirm('Effacer toutes les cartes et toute la progression' + (online ? ', y compris en ligne et sur vos autres appareils' : '') + ' ? Cette action est définitive.')) return;
      store.reset();
      if (FJ.sync) FJ.sync.replaceAll();
      updateHeader();
      renderHome();
    },
  };

  document.addEventListener('click', (e) => {
    if (e.target.id === 'news') return closeNews(); // clic sur le fond
    if (e.target.id === 'sheet') return closeSheet();
    const el = e.target.closest('[data-action]');
    if (el && actions[el.dataset.action]) actions[el.dataset.action](el);
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.catpicker) { // sélecteur de catégorie : "Nouvelle catégorie…" fait apparaître le champ de saisie
      const input = $('#' + el.dataset.catpicker);
      input.hidden = el.value !== '__new__';
      if (!input.hidden) input.focus();
    } else if (wizChange(el)) {
      // géré par l'assistant d'import
    } else if (el.id === 'wordsCat') {
      wordsCat = el.value === '*' ? null : el.value;
      renderWordsList();
    } else if (el.id === 'packFile') {
      const file = el.files && el.files[0];
      if (file) readPackFile(file);
    } else if (el.id === 'csvFile' || el.id === 'jsonFile') {
      const file = el.files && el.files[0];
      el.value = '';
      if (file) (el.id === 'csvFile' ? importCsv : importJson)(file);
    }
  });

  // L'événement "toggle" ne remonte pas : on l'écoute en phase de capture pour mémoriser l'état de "Petits mots"
  document.addEventListener('toggle', (e) => {
    if (e.target.id === 'fbDetails') fbDraft.open = e.target.open;
    else if (e.target.id === 'fbInbox') fbDraft.inbox = e.target.open;
    else if (e.target.id === 'packsAll') packUi.allOpen = e.target.open;
    else if (e.target.id === 'packAdmin') packDraft.open = e.target.open;
  }, true);

  document.addEventListener('submit', (e) => {
    if (e.target.id === 'addForm') submitAddCard(e);
    else if (e.target.id === 'fbForm') submitFeedback(e);
    else if (e.target.id === 'editForm') submitEditCard(e);
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'fbText') {
      fbDraft.text = e.target.value;
      const c = $('#fbCount');
      if (c) c.textContent = `${e.target.value.length} / ${FB_MAX}`;
    } else if (e.target.id === 'packTitle') {
      packDraft.title = e.target.value;
    } else if (e.target.id === 'packDesc') {
      packDraft.desc = e.target.value;
    } else if (e.target.id === 'wordsSearch') {
      wordsQuery = e.target.value;
      renderWordsList();
    }
  });

  $('#modalOk').addEventListener('click', () => closeModal(true));
  $('#modalCancel').addEventListener('click', () => closeModal(false));
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(false); });

  document.addEventListener('keydown', (e) => {
    if (newsOpen()) { if (e.key === 'Escape') closeNews(); return; }
    if (sheetOpen()) { if (e.key === 'Escape') closeSheet(); return; } // la fiche ouverte par-dessus une série
    if (modalOpen()) { // pendant une confirmation, seules Échap (annuler) et le focus sur les boutons comptent
      if (e.key === 'Escape') closeModal(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (view === 'words' && e.target.dataset && e.target.dataset.action === 'w-toggle' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return actions['w-toggle'](e.target);
    }
    if (view === 'conj' && cj) { // QCM de conjugaison : 1 à 5 pour répondre, Entrée / Espace pour la suite
      if (e.key >= '1' && e.key <= '5' && !cj.locked) conjPick(Number(e.key) - 1);
      else if ((e.key === 'Enter' || e.key === ' ') && cj.locked) { e.preventDefault(); conjNext(); }
      else if (e.key === 'Escape') conjQuit();
      return;
    }
    if (view === 'options') { if (e.key === 'Escape') actions.home(); return; }
    if (view !== 'session' || !sess) return;
    if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return; // laisse le bouton focalisé réagir
    const k = e.key;
    if (sess.hold) { // assemblage réussi : la carte attend « Continuer »
      if (k === ' ' || k === 'Enter' || k === 'ArrowRight') { e.preventDefault(); kanjiNext(); }
      else if (k === 'Escape') quitSession();
      return;
    }
    if (!sess.flipped) {
      if (k === ' ' || k === 'Enter') { e.preventDefault(); flip(); }
      else if (k === 'ArrowDown' || k === '2') { e.preventDefault(); grade('skip'); }
    } else if (k === 'ArrowLeft' || k === '1') grade('ko');
    else if (k === 'ArrowRight' || k === '3') grade('ok');
    else if (k === 'ArrowDown' || k === '2') { e.preventDefault(); grade('skip'); }
    if (k === 'Escape') quitSession();
  });

  // Le chronomètre de session s'arrête quand l'onglet est masqué (autre appli, écran verrouillé…).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (sess && view === 'session') sess.hiddenAt = Date.now();
      if (FJ.sync && FJ.sync.flushTally) FJ.sync.flushTally(); // l'appli passe en arrière-plan : on envoie ce qui reste
      return;
    }
    if (sess && sess.hiddenAt) {
      sess.cardStart += Date.now() - sess.hiddenAt;
      sess.hiddenAt = null;
    }
    if (view === 'home') renderHome(); // rafraîchit le nombre de cartes "à réviser"
  });

  // ---------- Mode sombre ----------
  // Sombre par défaut, quel que soit le réglage de l'appareil. L'interrupteur passe en clair ; le choix est retenu
  // sur cet appareil (le petit script de index.html l'applique avant le premier affichage).
  const THEME_KEY = 'flashjap.theme';
  function isDark() {
    return document.documentElement.dataset.theme !== 'light';
  }
  function syncThemeSwitch() {
    const sw = $('#themeSwitch');
    if (sw) sw.setAttribute('aria-checked', String(isDark()));
  }
  function setupTheme() {
    const sw = $('#themeSwitch');
    if (!sw) return;
    sw.addEventListener('click', () => {
      const next = isDark() ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      FJ.ach.bump('theme', ['theme']);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* facultatif : valable jusqu'à la fermeture */ }
      syncThemeSwitch();
    });
    syncThemeSwitch();
  }

  // ---------- Sons ----------
  // L'interrupteur 🔇/🔊 est en bas de l'accueil, à côté de celui du thème : réglage général de l'appli (synchronisé).
  function applySound() {
    audio.enabled = store.state.settings.sound;
    const sw = $('#soundSwitch');
    if (sw) sw.setAttribute('aria-checked', String(!!store.state.settings.sound));
  }
  function setupSound() {
    const sw = $('#soundSwitch');
    if (!sw) return;
    sw.addEventListener('click', () => {
      store.state.settings.sound = !store.state.settings.sound;
      persist();
      applySound();
      if (store.state.settings.sound) audio.play('flip'); // un petit bruit pour confirmer
    });
    applySound();
  }

  // ---------- Conjugaison (QCM à 5 réponses) ----------
  // Moteur et données : js/conj.js. Ici : le bloc de l'accueil, la fiche, la question, le bilan.
  // Une série = 15 questions (8 QCM et 7 phrases à compléter en alternance, ~3 minutes). Une réponse = un tap. Bonne réponse : on enchaîne. Mauvaise réponse : une seule
  // ligne de règle, puis « Suivant ». Les réussites / erreurs par compétence (terminaison × type de forme) sont gardées
  // dans les compteurs synchronisés (settings.cnt, clés « cj:… ») : elles servent à proposer plus souvent ce qui coince.
  const CONJ_XP = 8; // XP par bonne réponse (+1 par réponse juste d'affilée, jusqu'à +4) ; rien en cas d'erreur
  let cj = null;

  const INFO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/></svg>';

  const cjCnt = () => (store.state.settings.cnt = store.state.settings.cnt || {});
  // Nombre de réponses de conjugaison données depuis le début (réussies + ratées), pour « Ma progression »
  function cjDone() {
    return Object.entries(cjCnt()).reduce((n, [key, v]) => (key.startsWith('cj:') ? n + v : n), 0);
  }
  const cjStat = (fam, cls) => { const c = cjCnt(); return { o: c[`cj:${fam}:${cls}:o`] || 0, k: c[`cj:${fam}:${cls}:k`] || 0 }; };
  function cjRecord(fam, cls, ok) {
    const c = cjCnt();
    const key = `cj:${fam}:${cls}:${ok ? 'o' : 'k'}`;
    c[key] = (c[key] || 0) + 1;
  }

  function startConj() {
    if (!FJ.conj) return;
    sess = null;
    cj = { qs: FJ.conj.mixedSession(cjStat), i: 0, ok: 0, combo: 0, best: 0, xp: 0, wrong: {}, locked: false, t0: 0 };
    renderConjQuestion();
  }

  function renderConjQuestion() {
    setView('conj');
    const q = cj.qs[cj.i];
    cj.locked = false;
    cj.t0 = Date.now();
    const pct = Math.round((cj.i / cj.qs.length) * 100);
    $('#app').innerHTML = `
      <section class="panel conj">
        <div class="s-top">
          <button class="btn ghost" data-action="conj-quit">✕ Terminer</button>
          <span class="s-count">${cj.i + 1} / ${cj.qs.length} <span class="beta">BETA</span></span>
          <span class="combo" style="text-align:right">${cj.combo >= 2 ? '×' + cj.combo : ''}</span>
        </div>
        <div class="bar thin"><div class="fill" style="width:${pct}%"></div></div>
        ${q.kind === 'sent' ? `<div class="conj-card sent">
          <div class="conj-ask">Complète la phrase</div>
          <div class="conj-sentence" lang="ja">${esc(q.before)}<span class="conj-blank" id="conjBlank">＿＿＿</span>${esc(q.after)}</div>
          <div class="conj-verbline" lang="ja">（${esc(q.v.k)}）<button type="button" class="info-btn" data-action="conj-hint" aria-label="Voir le sens du verbe" title="Voir le sens du verbe">i</button></div>
          <div class="conj-tr" id="conjTr" hidden>${esc(q.v.fr)}</div>
        </div>` : `<div class="conj-card">
          <div class="conj-verb" lang="ja">${esc(q.v.k)}<button type="button" class="info-btn" data-action="conj-hint" aria-label="Voir la traduction" title="Voir la traduction">i</button></div>
          <div class="conj-tr" id="conjTr"${q.v.hint ? '' : ' hidden'}>${esc(q.v.fr)}</div>
          <div class="conj-ask">Forme demandée : <b>${esc(q.form.label)}</b></div>
        </div>`}
        <div class="conj-choices">
          ${q.choices.map((c, n) => `<button type="button" class="conj-choice" data-action="conj-pick" data-i="${n}" lang="ja"><span class="conj-num">${n + 1}</span>${esc(c.t)}</button>`).join('')}
        </div>
        <div class="conj-fb" id="conjFb" aria-live="polite"></div>
      </section>`;
  }

  function conjHint() {
    const t = $('#conjTr');
    if (t) t.hidden = !t.hidden;
  }

  function conjPick(n) {
    if (!cj || cj.locked) return;
    const q = cj.qs[cj.i];
    const ch = q.choices[n];
    if (!ch) return;
    cj.locked = true;
    addTime(Date.now() - cj.t0);
    document.querySelectorAll('.conj-choice').forEach((b, i) => {
      b.disabled = true;
      if (q.choices[i].right) b.classList.add('ok'); else if (i === n) b.classList.add('ko'); else b.classList.add('dim');
    });
    cjRecord(q.fam, q.cls, ch.right);
    // Un exercice de conjugaison compte comme une carte révisée : compteurs, graphique par jour et total communautaire
    store.state.stats.reviews++;
    store.today().reviews++;
    const sent = q.kind === 'sent';
    if (sent) { // la phrase se complète avec la bonne forme
      const blank = $('#conjBlank');
      if (blank) { blank.textContent = q.ans; blank.classList.add('filled'); }
    }
    const fb = $('#conjFb');
    // Phrase : la traduction française complète. Question sur un verbe seul : son groupe.
    const extra = sent
      ? `<div class="conj-fr">${esc(q.fr)}</div>`
      : `<div class="conj-group" lang="ja">${esc(q.v.k)} : <b>${esc(FJ.conj.groupLabel(q.v))}</b></div>`;
    const next = '<button type="button" class="btn primary" data-action="conj-next">Suivant</button>';
    if (ch.right) {
      cj.ok++;
      cj.combo++;
      cj.best = Math.max(cj.best, cj.combo);
      const xp = CONJ_XP + Math.min(cj.combo - 1, 4);
      cj.xp += xp;
      gainXp(xp);
      audio.play('ok');
      fb.innerHTML = `<span class="conj-good">✓ +${xp} XP</span>${extra}${next}`;
      persist();
      const nxt = fb.querySelector('button');
      if (nxt) nxt.focus();
    } else {
      cj.combo = 0;
      const key = `${q.fam}|${q.cls}`;
      cj.wrong[key] = (cj.wrong[key] || 0) + 1;
      audio.play('ko');
      // après une erreur, ⓘ ouvre la fiche par-dessus la série (on y retrouve la règle sans perdre sa place)
      fb.innerHTML = `<div class="conj-bad"><span>❌ ${esc(q.rule)}</span><button type="button" class="info-link sheet-btn" data-action="conj-sheet" aria-label="Voir la fiche de conjugaison" title="Voir la fiche de conjugaison">${INFO_SVG}</button></div>${extra}${next}`;
      persist();
      const nx = fb.querySelector('[data-action=conj-next]');
      if (nx) nx.focus();
    }
  }

  function conjNext() {
    if (!cj) return;
    cj.i++;
    if (cj.i >= cj.qs.length) return renderConjSummary();
    renderConjQuestion();
  }

  // « Terminer » : on garde les questions déjà répondues
  function conjQuit() {
    if (cj && (cj.i > 0 || cj.locked)) { cj.qs.length = cj.i + (cj.locked ? 1 : 0); return renderConjSummary(); }
    cj = null;
    renderHome();
  }

  function renderConjSummary() {
    setView('conjsum');
    const n = cj.qs.length;
    const rate = n ? Math.round((cj.ok / n) * 100) : 0;
    const headline = rate >= 90 ? 'Parfait !' : rate >= 60 ? 'Bien joué !' : 'Belle séance !';
    // les compétences les plus ratées pendant cette série (au plus deux)
    const weak = Object.entries(cj.wrong).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => {
      const [fam, cls] = k.split('|');
      return `${FJ.conj.famLabel(fam)}, ${FJ.conj.CLS_LABEL[cls]}`;
    });
    $('#app').innerHTML = `
      <section class="panel summary">
        <h1>${headline}</h1>
        <p class="muted">${plural(cj.ok, 'bonne réponse', 'bonnes réponses')} sur ${n}</p>
        <div class="tiles">
          <div class="tile gold"><b id="cjXp">+0</b><small>XP gagnés</small></div>
          <div class="tile"><b>${rate} %</b><small>réussite</small></div>
        </div>
        <p class="conj-weak">${weak.length ? 'À retravailler : ' + weak.map(esc).join(' · ') : 'Rien à signaler, bravo !'}</p>
        <div class="actions" style="justify-content:center">
          <button class="btn primary" data-action="home">Retour à l'accueil</button>
          <button class="btn" data-action="conj-start">Nouvelle série</button>
        </div>
      </section>`;
    audio.play('victory');
    FJ.fx.confetti({ count: rate >= 90 ? 110 : rate >= 60 ? 60 : 0 });
    FJ.fx.countUp($('#cjXp'), cj.xp, 900, '+');
    persist();
    if (FJ.sync && FJ.sync.flushTally) FJ.sync.flushTally(); // fin de série : le cumul part tout de suite (comme en fin de session de cartes)
    cj = null;
  }

  // La fiche : les transformations, sur un seul écran. (La forme en た n'est pas encore au programme : elle n'y figure pas.)
  // Le contenu sert deux fois : en page (icône ⓘ de l'accueil) et en feuille par-dessus la série (icône ⓘ après une erreur).
  function ficheInner() {
    // [fin, base de ます, base de ない, forme en て]
    const g1 = [['う', 'い', 'わ', 'って'], ['つ', 'ち', 'た', 'って'], ['る', 'り', 'ら', 'って'], ['む', 'み', 'ま', 'んで'], ['ぶ', 'び', 'ば', 'んで'], ['ぬ', 'に', 'な', 'んで'], ['く', 'き', 'か', 'いて'], ['ぐ', 'ぎ', 'が', 'いで'], ['す', 'し', 'さ', 'して']];
    return `<div class="fiche-grid"><div class="fiche-col">
        <h3 class="sub">1er groupe : verbes en う (on change la dernière syllabe)</h3>
        <table>
          <tr><th>Fin</th><th>ます</th><th>ない</th><th>て</th></tr>
          ${g1.map(([e, i, a, te]) => `<tr><td>${e}</td><td>${i}ます</td><td>${a}ない</td><td>${te}</td></tr>`).join('')}
        </table>
        <p class="muted small" lang="ja">Exception : いく → いって. Le négatif de ある est ない.</p>
        <p class="muted small">Attention aux « faux る » du 1er groupe : かえる, はいる, しる, はしる, わかる, のる, つくる, なる…</p>
        </div><div class="fiche-col">
        <h3 class="sub">2e groupe : verbes en る (on enlève る)</h3>
        <table>
          <tr><th></th><th>ます</th><th>ない</th><th>て</th></tr>
          <tr><td>たべる</td><td>たべます</td><td>たべない</td><td>たべて</td></tr>
        </table>
        <h3 class="sub">3e groupe : deux verbes irréguliers</h3>
        <table>
          <tr><th></th><th>ます</th><th>ない</th><th>て</th></tr>
          <tr><td>する</td><td>します</td><td>しない</td><td>して</td></tr>
          <tr><td>くる</td><td>きます</td><td>こない</td><td>きて</td></tr>
        </table>
        <p class="muted small">Les verbes en 〜する (べんきょうする…) se conjuguent comme する.</p>
        <h3 class="sub">Adjectifs</h3>
        <table>
          <tr><th></th><th>poli</th><th>ない</th><th>て</th></tr>
          <tr><td>たかい</td><td>たかいです</td><td>たかくない</td><td>たかくて</td></tr>
          <tr><td>いい</td><td>いいです</td><td>よくない</td><td>よくて</td></tr>
          <tr><td>しずか</td><td>しずかです</td><td>しずかじゃない</td><td>しずかで</td></tr>
        </table>
        <p class="muted small" lang="ja">い-adjectifs : い → くない. Exception : いい → よくない. Les な-adjectifs et les noms : じゃない. Poli : くないです / じゃないです.</p>
        <h3 class="sub">Pour tous</h3>
        <p class="fiche-all" lang="ja">ない → なかった<br>ます → ません · ました · ませんでした</p>
        </div></div>`;
  }

  function renderFiche() {
    setView('fiche');
    $('#app').innerHTML = `
      <section class="panel fiche">
        <div class="words-head">
          <button class="btn ghost" data-action="home">← Accueil</button>
          <h2 style="margin:0">Fiche de conjugaison</h2>
        </div>${ficheInner()}
      </section>`;
    window.scrollTo(0, 0);
  }

  const sheetOpen = () => !!$('#sheet');
  function closeSheet() {
    const el = $('#sheet');
    if (!el) return;
    el.remove();
    const nx = document.querySelector('[data-action=conj-next]');
    if (nx) nx.focus(); // on reprend la série là où on l'a laissée
  }
  function openSheet() {
    if (sheetOpen()) return;
    const el = document.createElement('div');
    el.id = 'sheet';
    el.className = 'modal sheet';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Fiche de conjugaison');
    el.innerHTML = `<div class="modal-box sheet-box fiche">
      <div class="sheet-head"><h2>Fiche de conjugaison</h2><button type="button" class="btn" data-action="sheet-close">Fermer</button></div>${ficheInner()}
    </div>`;
    document.body.appendChild(el);
    el.querySelector('.sheet-box').scrollTop = 0;
    el.querySelector('button').focus();
  }

  // ---------- Succès ----------
  // Moteur et liste : js/achievements.js. Ici : la bulle 🏆 de l'accueil, la liste des succès débloqués (les autres
  // restent cachés) et le moment des vérifications.
  const ACH_SEEN_KEY = 'flashjap.achSeen'; // nombre de succès déjà vus dans la liste, pour le point "nouveau"
  function achSeen() {
    try { return Number(localStorage.getItem(ACH_SEEN_KEY)) || 0; } catch (e) { return 0; }
  }

  function renderAchievements() {
    setView('ach');
    const list = FJ.ach.unlocked();
    try { localStorage.setItem(ACH_SEEN_KEY, String(list.length)); } catch (e) { /* facultatif */ }
    const fmt = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    $('#app').innerHTML = `
      <section class="panel">
        <div class="words-head">
          <button class="btn ghost" data-action="home">← Accueil</button>
          <h2 style="margin:0">🏆 Succès</h2>
        </div>
        ${list.map((a) => `<div class="ach-row"><span class="ach-ico" aria-hidden="true">${a.icon}</span><span class="ach-txt"><b>${esc(a.name)}</b><small>${esc(a.text)}</small>${a.how ? `<small class="ach-how">${esc(a.how)}</small>` : ''}</span><span class="ach-date">${fmt(a.at)}</span></div>`).join('')}
        <p class="ach-more">${list.length < FJ.ach.total() ? 'Il reste des mystères…' : 'Tout est dévoilé. Bravo !'}</p>
      </section>`;
    window.scrollTo(0, 0);
  }

  // Un succès vient d'être débloqué : la bulle apparaît (au premier) et reçoit son point "nouveau"
  function achChanged() {
    if (view === 'ach') return renderAchievements();
    const b = $('#achBubble');
    if (!b) return;
    b.hidden = !FJ.ach.count();
    const dot = $('#achDot');
    if (dot) dot.hidden = FJ.ach.count() <= achSeen();
  }

  // Vérification complète (rattrapage compris) : au chargement, quand des données arrivent d'un autre appareil, à la
  // fin d'une session. Regroupée pour ne pas la répéter quand plusieurs événements arrivent d'un coup.
  let achTimer = null;
  function scheduleAchCheck(delay = 2000) {
    clearTimeout(achTimer);
    achTimer = setTimeout(() => FJ.ach.check(), delay);
  }

  // ---------- Annonce de mise à jour (une seule fois par appareil) ----------
  // Contenu et déclenchement : js/release.js. La version déjà annoncée est retenue sur l'appareil.
  const NEWS_KEY = 'flashjap.newsSeen';
  const newsOpen = () => !!$('#news');

  function closeNews() {
    const el = $('#news');
    if (el) el.remove();
  }

  function showNews() {
    const r = FJ.release;
    if (!r || newsOpen()) return;
    const el = document.createElement('div');
    el.id = 'news';
    el.className = 'modal';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'newsTitle');
    el.innerHTML = `<div class="modal-box news-box">
      <span class="news-ver">Version ${esc(r.version)}</span>
      <h3 id="newsTitle">${esc(r.title || 'Quoi de neuf ?')}</h3>
      <ul>${r.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="modal-actions"><button class="btn primary" type="button" data-action="news-close">Compris</button></div>
    </div>`;
    document.body.appendChild(el);
    el.querySelector('button').focus();
  }

  function maybeAnnounce() {
    const r = FJ.release;
    if (!r) return;
    if (/[?&]news=1\b/.test(location.search)) return showNews(); // aperçu : ne retient rien
    if (!r.announce || !r.items || !r.items.length) return;
    let seen = null;
    try { seen = localStorage.getItem(NEWS_KEY); } catch (e) { return; } // sans stockage, on ne risquerait que de répéter l'annonce
    if (seen === r.version) return;
    try { localStorage.setItem(NEWS_KEY, r.version); } catch (e) { return; } // retenue dès l'affichage : elle ne revient pas
    showNews(); // les nouveaux utilisateurs la voient aussi : c'est leur première présentation de l'appli
  }

  // ---------- Bonhomme de neige du bas de page ----------
  // Un toucher l'écrase (squish) avec un « puff puff » et des éclaboussures de neige. Après 5 à 10 touchers (tirage au
  // hasard à chaque chargement), il éclate en poudre dans un grand « pouf » et laisse un tas de neige au sol.
  // Tas de neige touffu : une rangée de boules qui forment un dôme (une couche bleutée à l'arrière, une couche claire
  // dégradée devant), des petits grains sur le dessus, tirées au hasard à chaque éclatement pour qu'aucun tas ne se ressemble.
  function pileSvg() {
    const G = 78; // ligne du sol
    const rnd = (a, b) => a + Math.random() * (b - a);
    let back = '';
    let front = '';
    let grains = '';
    for (let x = 12; x <= 248; x += rnd(14, 21)) {
      const k = Math.max(0, 1 - Math.pow((x - 130) / 126, 2)); // 0 sur les bords, 1 au centre
      const h = 8 + 54 * k + rnd(-4, 5);
      const r = 10 + 14 * k + rnd(0, 5);
      back += `<circle cx="${(x + rnd(-3, 3)).toFixed(1)}" cy="${(G - h + r * 0.55).toFixed(1)}" r="${r.toFixed(1)}"/>`;
      const fr = r * rnd(0.7, 0.88);
      front += `<circle cx="${(x - 3 + rnd(-3, 3)).toFixed(1)}" cy="${(G - h + r * 0.3).toFixed(1)}" r="${fr.toFixed(1)}"/>`;
      if (k > 0.25) grains += `<circle cx="${(x + rnd(-8, 8)).toFixed(1)}" cy="${(G - h - r * 0.2 + rnd(-3, 4)).toFixed(1)}" r="${rnd(1.2, 2.6).toFixed(1)}"/>`;
    }
    return `<svg viewBox="0 0 260 84" aria-hidden="true"><defs>
      <radialGradient id="snowG" cx="38%" cy="22%" r="80%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dce7f5"/></radialGradient>
      <clipPath id="snowClip"><rect x="0" y="0" width="260" height="${G}"/></clipPath></defs>
      <ellipse cx="130" cy="${G - 1}" rx="122" ry="7" fill="rgba(80,110,160,.3)"/>
      <g clip-path="url(#snowClip)"><g fill="#c3d3e8">${back}</g><g fill="url(#snowG)">${front}</g><g fill="#ffffff">${grains}</g></g></svg>`;
  }

  function showSnowman() {
    const box = $('#snowman');
    if (!box) return;
    const limit = 5 + Math.floor(Math.random() * 6);
    let hits = 0;
    let gone = false;
    box.querySelector('img').src = 'assets/xmas/snowman.svg';
    box.hidden = false;
    const center = () => { const r = box.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.9, top: r.top + r.height * 0.4 }; };
    box.addEventListener('click', () => {
      if (gone) return;
      hits++;
      const p = center();
      if (hits >= limit) {
        gone = true;
        box.querySelector('.pile').innerHTML = pileSvg();
        audio.pouf();
        FJ.fx.poof(p.x, p.y);
        box.classList.add('burst');
        FJ.ach.unlockId('snowkill');
        return;
      }
      audio.puff();
      FJ.fx.splash(p.x, p.top);
      box.classList.remove('squish'); // rejouable à volonté : on relance l'animation à chaque toucher
      void box.offsetWidth;
      box.classList.add('squish');
    });
    box.addEventListener('animationend', (e) => { if (e.target === box) box.classList.remove('squish'); });
  }

  // ---------- Démarrage ----------
  store.load();
  store.migrateKanji(); // paquet Kanji : mise en place et reprise des anciennes données (sans effet une fois fait)
  applySound();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* facultatif */ }
  updateHeader();
  updateSyncBadge();
  renderHome();
  if (FJ.release) { const c = document.querySelector('.credits'); if (c) c.textContent += ' · v' + FJ.release.version; }
  setupTheme();
  setupSound();
  scheduleAchCheck(1500); // rattrapage : les succès déjà mérités se débloquent à ce premier chargement
  showSnowman();
  if (FJ.fx) FJ.fx.snowfall(); // pluie de neige au lancement (une fois par chargement)
  setTimeout(maybeAnnounce, 700);
})();
