(function () {
  const FJ = (globalThis.FJ = globalThis.FJ || {});

  const KEY = 'flashjap.v1';

  const fresh = () => ({
    version: 1,
    cards: [], // { id, recto, verso, stage, due, ok, ko, last, added }
    stats: { reviews: 0, sessions: 0, ms: 0, xp: 0 },
    daily: {}, // 'YYYY-MM-DD' -> { reviews, ms, xp }
    // catPool : sélection de catégories à réviser (null = toutes) ; addCat : dernière catégorie choisie à l'ajout d'une carte
    settings: { reverse: false, shuffle: true, newPerSession: 10, sound: true, chartMetric: 'reviews', chartRange: 7, catPool: null, addCat: '', packs: {}, ach: {}, cnt: {} },
    metaU: 0, // version (horodatage) des compteurs/réglages pour la synchro ; chaque carte porte la sienne dans `_u`
  });

  const store = { state: fresh(), onChange: null };

  // Point d'accès unique au stockage. La synchro (js/sync-core.js) s'y branche via `onChange`.
  function merge(raw) {
    const base = fresh();
    return {
      version: 1,
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      stats: Object.assign(base.stats, raw.stats),
      daily: raw.daily || {},
      settings: Object.assign(base.settings, raw.settings),
      metaU: raw.metaU || 0,
    };
  }

  store.load = function () {
    try {
      const raw = localStorage.getItem(KEY);
      store.state = raw ? merge(JSON.parse(raw)) : fresh();
    } catch (e) {
      store.state = fresh();
    }
    store.index();
  };

  // Écriture locale seule (utilisée aussi par la synchro pour ne pas se rappeler elle-même)
  store.saveLocal = function () {
    try {
      localStorage.setItem(KEY, JSON.stringify(store.state));
      return true;
    } catch (e) {
      return false;
    }
  };

  // Sauvegarde immédiate en local, puis prévient la synchro qu'il y a peut-être quelque chose à envoyer.
  store.save = function () {
    const ok = store.saveLocal();
    if (ok && store.onChange) store.onChange();
    return ok;
  };

  store.index = function () {
    store.map = new Map(store.state.cards.map((c) => [c.id, c]));
  };

  store.byId = (id) => store.map.get(id);

  store.dayKey = function (t) {
    const d = new Date(t || Date.now());
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  store.today = function () {
    const key = store.dayKey();
    return (store.state.daily[key] = store.state.daily[key] || { reviews: 0, ms: 0, xp: 0 });
  };

  // Ajoute les cartes inconnues (comme "nouvelles"). Une carte déjà connue n'est pas recréée (sa progression est
  // conservée) ; seuls ses images/emoji sont complétés si le CSV en apporte, et sa catégorie si elle n'en a pas encore.
  // Si une carte existante a DÉJÀ une autre catégorie, on ne la change pas : le conflit est renvoyé dans
  // `catConflicts`, à l'appelant de demander (voir store.applyCatChanges).
  store.addCards = function (parsed) {
    const now = Date.now();
    let added = 0;
    let duplicates = 0;
    let imagesUpdated = 0;
    let catFilled = 0;
    let textFixed = 0;
    const catConflicts = [];
    // Une carte modifiée garde son identifiant d'origine : on reconnaît donc aussi un doublon par son texte actuel
    // (recto + verso), pour qu'un import ne recrée ni l'ancienne ni la nouvelle version d'une carte corrigée.
    const byContent = new Map(store.state.cards.map((c) => [c.recto + '\u0001' + c.verso, c]));
    for (const c of parsed) {
      let existing = store.map.get(c.id) || byContent.get(c.recto + '\u0001' + c.verso);
      let fixed = false;
      // Correction d'un pack : la ligne donne l'ancien texte. Si la carte d'origine est là et n'a pas été modifiée par
      // l'utilisateur, on la corrige sur place (même identifiant, progression conservée), sans doublon. Si
      // l'utilisateur l'a modifiée lui-même, on garde sa version et on n'en ajoute pas une seconde.
      if (!existing && c.was) {
        const old = store.map.get(FJ.csv.cardId(c.was.recto, c.was.verso));
        if (old) {
          existing = old;
          if (old.recto === c.was.recto && old.verso === c.was.verso) {
            byContent.delete(old.recto + '\u0001' + old.verso);
            old.recto = c.recto;
            old.verso = c.verso;
            byContent.set(old.recto + '\u0001' + old.verso, old);
            fixed = true;
            textFixed++;
          }
        }
      }
      if (existing) {
        if (!fixed) duplicates++;
        let changed = false;
        for (const f of ['rimg', 'vimg', 'emoji']) {
          if (c[f] && existing[f] !== c[f]) { existing[f] = c[f]; changed = true; }
        }
        if (c.emojiClear && existing.emoji) { delete existing.emoji; changed = true; }
        if (changed) imagesUpdated++;
        if (c.cat) {
          if (!existing.cat) { existing.cat = c.cat; catFilled++; }
          else if (existing.cat !== c.cat) catConflicts.push({ id: existing.id, cat: c.cat });
        }
        continue;
      }
      const card = { id: c.id, recto: c.recto, verso: c.verso, stage: 0, due: 0, ok: 0, ko: 0, last: 0, added: now };
      if (c.rimg) card.rimg = c.rimg;
      if (c.vimg) card.vimg = c.vimg;
      if (c.emoji) card.emoji = c.emoji;
      if (c.cat) card.cat = c.cat;
      store.state.cards.push(card);
      store.map.set(card.id, card);
      byContent.set(card.recto + '\u0001' + card.verso, card);
      added++;
    }
    store.save();
    return { added, duplicates, imagesUpdated, catFilled, textFixed, catConflicts };
  };

  // Applique les changements de catégorie refusés par défaut par addCards (après confirmation de l'utilisateur).
  store.applyCatChanges = function (changes) {
    let n = 0;
    for (const ch of changes) {
      const c = store.map.get(ch.id);
      if (c && c.cat !== ch.cat) { c.cat = ch.cat; n++; }
    }
    if (n) store.save();
    return n;
  };

  // ---------- Catégories (une par carte, c.cat ; absente = "Sans catégorie", clé '') ----------
  // Liste triée (ordre naturel : "Genki L2" avant "Genki L10"), avec quelques compteurs pour l'affichage.
  // `track` : les compteurs sont ceux de la piste demandée ('main' = cartes, 'kanji' = le paquet Kanji, c.kj). Les deux
  // paquets ne se mélangent jamais : une leçon "0 à réviser" en Cartes peut avoir des kanji à revoir, et inversement.
  store.categoryList = function (now = Date.now(), track = 'main') {
    const m = new Map();
    for (const c of store.state.cards) {
      if (c.state === 'removed') continue;
      if (!!c.kj !== (track === 'kanji')) continue;
      const key = c.cat || '';
      let e = m.get(key);
      if (!e) m.set(key, (e = { key, total: 0, due: 0, fresh: 0 }));
      if (c.state) continue; // de côté / masterisée : la catégorie existe, mais ses cartes ne comptent pas
      const p = store.progress(c, track);
      e.total++;
      if (p.stage === 0) e.fresh++;
      else if (p.stage < FJ.srs.validatedFor(track) && p.due <= now) e.due++;
    }
    return [...m.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : a.key.localeCompare(b.key, 'fr', { numeric: true })));
  };

  // Réglages de session propres à chaque piste. Cartes : settings.catPool / newPerSession (noms historiques, que les
  // anciens appareils lisent toujours). Kanji : settings.kPool / kNew, absents tant que l'utilisateur n'y a pas touché :
  // toutes les leçons pour kPool, le même nombre de nouvelles que les Cartes pour kNew (aucune migration à faire).
  store.getPool = function (track) {
    const s = store.state.settings;
    return track === 'kanji' ? s.kPool || null : s.catPool;
  };
  store.setPool = function (track, pool) {
    if (track === 'kanji') store.state.settings.kPool = pool;
    else store.state.settings.catPool = pool;
  };
  // Une catégorie qu'on vient de créer rejoint les sélections en cours (sinon ses cartes n'apparaîtraient jamais).
  store.addCatToPools = function (cat) {
    for (const track of ['main', 'kanji']) {
      const pool = store.getPool(track);
      if (pool && !pool.includes(cat)) store.setPool(track, [...pool, cat]);
    }
  };
  // Nouvelles cartes demandées pour la série : 0, 5, 10, 20, 50 ou -1 (« Toutes »).
  store.newPerSession = function (track) {
    const s = store.state.settings;
    return track === 'kanji' && s.kNew !== undefined ? s.kNew : s.newPerSession;
  };
  // Combien de nouvelles cartes prendre parmi `available` disponibles
  store.newCount = (track, available) => {
    const n = store.newPerSession(track);
    return n < 0 ? available : Math.min(available, n);
  };
  store.setNewPerSession = function (track, n) {
    if (track === 'kanji') store.state.settings.kNew = n;
    else store.state.settings.newPerSession = n;
  };

  // La carte fait-elle partie de la sélection de catégories à réviser de cette piste ? (null = toutes)
  store.inPool = function (c, track = 'main') {
    const pool = store.getPool(track);
    return !pool || pool.includes(c.cat || '');
  };

  // Deux paquets indépendants (cartes classiques / kanji, c.kj) : la progression est sur la carte elle-même. Le paramètre
  // `track` est gardé pour que les appelants disent clairement de quel paquet ils parlent.
  store.progress = (c) => c;
  store.ensureProgress = (c) => c;

  // Une carte "de côté" ou "éliminée" (c.state) sort de toutes les sessions et de tous les compteurs.
  store.isActive = (c) => !c.state;

  // Compteurs pour le tableau de bord
  // poolOnly : ne compte que les cartes des catégories sélectionnées (utilisé pour les boutons de révision)
  store.counts = function (now, track = 'main', poolOnly = false) {
    const out = { total: 0, fresh: 0, learning: 0, validated: 0, due: 0, known: 0, nextDue: 0, aside: 0, removed: 0, mastered: 0, priority: 0 };
    for (const c of store.state.cards) {
      if (!!c.kj !== (track === 'kanji')) continue;
      if (c.state === 'aside') { out.aside++; continue; }
      if (c.state === 'removed') { out.removed++; continue; }
      if (poolOnly && !store.inPool(c, track)) continue;
      if (c.state === 'mastered') { // masterisé : compte comme validé et connu, ne revient plus en révision
        out.total++;
        out.validated++;
        out.known++;
        out.mastered++;
        continue;
      }
      const p = store.progress(c, track);
      out.total++;
      if (c.prio) out.priority++;
      if (p.stage === 0) out.fresh++;
      else if (p.stage >= FJ.srs.validatedFor(track)) out.validated++;
      else {
        out.learning++;
        if (p.due <= now) out.due++;
        else if (!out.nextDue || p.due < out.nextDue) out.nextDue = p.due;
      }
      if (p.ok > 0) out.known++;
    }
    return out;
  };

  store.periodTotals = function (days) {
    let reviews = 0;
    const now = Date.now();
    for (let i = 0; i < days; i++) {
      const d = store.state.daily[store.dayKey(now - i * 86400000)];
      if (d) reviews += d.reviews;
    }
    return reviews;
  };

  // ---------- Paquet Kanji : mise en place et reprise des anciennes données ----------
  // Appelée à chaque chargement (et après chaque réception de la synchro) ; sans effet une fois le travail fait.
  //  1. Les anciennes cartes Kanji (dérivées des mots : c.k, c.kprio, c.kanjiForce) disparaissent. L'XP, elle, reste.
  //  2. Les kanji du pack de base qui traînaient dans les Cartes (un caractère, 🈶, leçon Genki) deviennent des cartes
  //     Kanji, remises au départ (tout le monde repart en phase 1). Les caractères ajoutés à la main restent des cartes.
  //  3. Les cartes Kanji manquantes sont créées ; leur sens et leur leçon suivent la liste officielle.
  // Avant tout changement destructeur, l'état d'avant est gardé une fois pour toutes (voir kanjiBackup).
  const BACKUP = 'flashjap.v1.backup-pre-kanji';
  store.kanjiBackup = function () {
    try {
      const raw = localStorage.getItem(BACKUP);
      return raw ? { at: JSON.parse(raw).savedAt, text: raw } : null;
    } catch (e) { return null; }
  };

  store.migrateKanji = function () {
    const K = FJ.kanji;
    if (!K || !K.items.length) return false;
    const cards = store.state.cards;
    const kjByChar = new Map();
    const single = new Map(); // caractère -> carte classique à un seul caractère
    const legacy = [];
    for (const c of cards) {
      if (c.kj) { kjByChar.set(c.recto, c); continue; }
      if ('k' in c || 'kprio' in c || 'kanjiForce' in c) legacy.push(c);
      if ([...c.recto].length === 1 && !single.has(c.recto)) single.set(c.recto, c);
    }
    const toConvert = [];
    for (const it of K.items) {
      if (kjByChar.has(it.c)) continue;
      const old = single.get(it.c);
      if (old && old.emoji === '🈶' && /^Genki L\d+$/.test(old.cat || '')) toConvert.push([old, it]);
    }
    const converted = new Set(toConvert.map(([, it]) => it));
    const missing = K.items.filter((it) => !kjByChar.has(it.c) && !converted.has(it));

    if ((legacy.length || toConvert.length) && !localStorage.getItem(BACKUP)) {
      try { localStorage.setItem(BACKUP, JSON.stringify({ savedAt: Date.now(), state: store.state })); } catch (e) { /* trop gros : on continue */ }
    }

    const now = Date.now();
    let changed = false;
    for (const c of legacy) { delete c.k; delete c.kprio; delete c.kanjiForce; changed = true; }
    for (const [old, it] of toConvert) {
      Object.assign(old, { recto: it.c, verso: it.m, cat: it.g, kj: 1, stage: 0, due: 0, ok: 0, ko: 0, last: 0 });
      for (const f of ['state', 'prio', 'emoji', 'rimg', 'vimg', 'kanjiForce', 'k', 'kprio']) delete old[f];
      kjByChar.set(it.c, old);
      changed = true;
    }
    for (const it of missing) {
      const c = { id: 'kj-' + it.c, recto: it.c, verso: it.m, stage: 0, due: 0, ok: 0, ko: 0, last: 0, added: now, cat: it.g, kj: 1 };
      cards.push(c);
      kjByChar.set(it.c, c);
      changed = true;
    }
    // Sens et leçon : toujours ceux de la liste officielle ; une nouvelle leçon rejoint la sélection de leçons en cours
    const pool = store.getPool('kanji');
    for (const it of K.items) {
      const c = kjByChar.get(it.c);
      if (c.verso !== it.m) { c.verso = it.m; changed = true; }
      if (c.cat !== it.g) { c.cat = it.g; changed = true; }
      if (pool && !pool.includes(it.g)) { pool.push(it.g); changed = true; }
    }
    if (changed) { store.index(); store.save(); }
    return changed;
  };

  store.exportJson = () => JSON.stringify(store.state, null, 1);

  store.importJson = function (text) {
    const raw = JSON.parse(text);
    if (!raw || !Array.isArray(raw.cards)) throw new Error('Fichier de sauvegarde invalide.');
    store.state = merge(raw);
    store.index();
    store.migrateKanji(); // une sauvegarde d'avant les kanji est remise à jour au passage
    store.save();
  };

  store.reset = function () {
    store.state = fresh();
    store.index();
    store.migrateKanji();
    store.save();
  };

  FJ.store = store;
})();
