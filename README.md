# Flash Jap

Prototype local de flashcards (HTML/CSS/JS pur, sans build). Ouvrir `index.html` dans Chrome.
Les données (cartes + progression) sont stockées dans le `localStorage` du navigateur : rien n'est envoyé nulle part.

## Utilisation
1. **Importer un CSV** (colonnes `recto_texte` et `verso_texte` ; `,` `;` ou tabulation ; UTF-8).
   Les cartes déjà présentes (même recto + même verso) sont ignorées ; les autres sont ajoutées comme nouvelles.
   Fichiers d'exemple dans `data/`.
2. **Commencer la révision** : Espace = retourner, ← à revoir, → je savais, ↓ repasser à la fin.
3. Sauvegarde manuelle : Accueil > Données > Exporter / Restaurer.

## Fonctions
- **Kanji** : un paquet de **caractères** (181 : les kanji de Genki L03–L12 et un « Hors Genki »), séparé des Cartes (jamais mélangés), 4 phases par kanji. Voir la section « Paquet Kanji » plus bas.
- **Mettre de côté** (en session ou dans Mes mots) : la carte sort des sessions et des compteurs, récupérable à tout moment.
- **Éliminer** : idem mais rangé dans le filtre « Éliminés » (restaurable). Un CSV réimporté ne les fait pas réapparaître.
- **Priorité** ★ : la carte passe en tête des sessions et ignore la limite de nouvelles cartes.
- **Masterisé** ✓ (en session ou dans Mes mots, avec confirmation) : le mot sort de toutes les révisions et rapporte 100 XP (une seule fois par carte). Annulable depuis le filtre « Masterisés ».
- **Ajouter une carte** (Accueil → Cartes → ＋ Ajouter une carte) : formulaire recto/verso + emoji facultatif, pour compléter le CSV sans repasser par un fichier. Le champ verso porte `lang="ja"`, ce qui fait basculer automatiquement le clavier japonais sur mobile si l'utilisateur en a un installé (aucun effet garanti sur PC, qui n'a pas de clavier virtuel).
- **Emojis** : un emoji par carte quand il est pertinent, affiché sur la face réponse. Ils viennent d'une colonne `emoji` du CSV importé (réimporter un CSV met à jour les cartes existantes sans toucher à leur progression).
- **Progression par jour** : graphique (cartes / XP / temps, 7 ou 30 jours) sous les compteurs. Le temps ne compte que pendant une session (onglet masqué = en pause).
- **Images** : colonnes `recto_image` / `verso_image` du CSV (URL https ou chemin relatif, ex. `images/chien.jpg`). Réimporter un CSV met à jour les images des cartes existantes sans toucher à leur progression.
- **Fin de session** : fanfare, confettis, étoiles (selon la réussite), XP qui monte. Le combo tremble au-delà de 10.
- **Enregistrement** : à chaque carte (localStorage). Rien à sauvegarder à la main.

## Synchronisation (Firebase)
- Connexion Google + base Firestore (`users/{uid}/cards/{idCarte}` et `users/{uid}/meta/state`). Code : `js/sync.js` (Firebase), `js/sync-core.js` (logique de fusion, indépendante de Firebase), configuration publique dans `js/firebase-config.js`.
- « Local d'abord » : chaque action est enregistrée tout de suite sur l'appareil, puis envoyée en arrière-plan (cache hors-ligne : les révisions faites sans réseau partent au retour de la connexion).
- Conflit : le dernier écrit gagne, carte par carte. Réinitialiser ou restaurer une sauvegarde s'applique à tous les appareils.
- Les règles de sécurité Firestore se publient dans la console Firebase (*Firestore → Règles*) : chaque compte n'accède qu'à `users/{son uid}`, et le site étant public, seul le compte du propriétaire est accepté.
- Première utilisation : se connecter, puis importer le CSV **sur un seul appareil** ; les autres n'ont qu'à se connecter.

## Catégories (leçons) et sélection à réviser
- Une seule catégorie par carte (`card.cat`, ex. `Genki L03`). Colonne CSV `categorie` (aussi `catégorie`, `category`, `cat`, `lecon`, `leçon`, `lesson`, `deck`).
- Réimporter un CSV catégorisé range les cartes existantes sans toucher à leur progression : la catégorie n'est complétée que si la carte n'en avait pas ; si elle en a déjà une autre, l'appli demande avant de la remplacer (par défaut : on garde celle de l'utilisateur).
- **Écran d'options par révision** : un clic sur « Réviser » (Cartes ou Kanji) ouvre un écran dédié, puis « Commencer » lance la session. La rubrique « Leçons à réviser » (visible dès qu'une carte a une catégorie) a une sélection **par piste** : `settings.catPool` pour les Cartes, `settings.kPool` pour Kanji Only (`null` = toutes). Les compteurs de chaque leçon sont ceux de la piste affichée (une leçon peut avoir 0 carte à réviser et des kanji à revoir). Toucher une leçon depuis « Toutes » l'isole ; ensuite chaque touche ajoute ou retire une leçon (coche ✓ sur celles qui sont choisies) ; retirer la dernière ramène à « Toutes ». Une catégorie créée pendant une sélection en cours rejoint les sélections des deux pistes.

## Organisation de l'accueil
- Ordre : bulle **Réviser** à trois colonnes (Cartes, Kanji, Conjugaison ; Cartes et Kanji ouvrent leur écran d'options, Conjugaison se lance directement), **Ma progression** (mémoire, compteurs, graphique par jour), **Cartes**, puis la connexion / synchronisation tout en bas. Les interrupteurs ☀️/🌙 (thème) et 🔇/🔊 (sons, `settings.sound`) sont tout en bas de l'accueil.
- Options de chaque écran : Cartes = leçons, sens (Recto → Verso ou l'inverse), nouvelles cartes ; Kanji = leçons, nouvelles cartes (`settings.kNew`, repris de `newPerSession` tant qu'on n'y a pas touché). Le mélange est toujours actif. Nouvelles cartes : 0, 5, 10, 20, 50 ou Toutes (-1).
- **Blocs de 30** : au lancement, l'appli décide de tout ce qui sera révisé dans la série (le plan : les ★, puis les nouvelles cartes choisies, puis toutes les révisions en attente, les plus en retard d'abord) et le coupe en blocs de 30 cartes au plus ; le dernier bloc s'adapte à ce qui reste (ex. 51 cartes = 30 + 21). Le bilan propose « Bloc suivant · N cartes » tant qu'il reste du plan ; quitter un bloc en cours reporte ses cartes non vues sur le suivant. Pas de nouvelles cartes ajoutées en cours de série. Toute la série compte pour **une** session (compteur et succès « sessions ») et ses cartes se cumulent pour « Marathonien » et « Sans faute ».
- Ajout de carte : menu Catégorie (dernière utilisée mémorisée) + « Nouvelle catégorie… » (une catégorie créée pendant une sélection en cours rejoint cette sélection). Mes mots : filtre et affichage par catégorie.

## Modifier une carte
- Mes mots → toucher une carte → « ✎ Modifier » : recto, verso (notes sur les lignes suivantes), emoji, catégorie (avec création), et un menu de maîtrise (Nouvelle, Étapes 1–8, Validée, Masterisée). Les kanji ne se modifient pas (ils se masterisent ou se mettent de côté).
- La carte garde son identifiant : la progression est conservée. `store.addCards` reconnaît aussi un doublon par son texte actuel, donc réimporter le CSV d'origine (ou la version corrigée) ne recrée rien. Corriger une maîtrise ne donne ni ne retire d'XP ; passer en « Masterisée » marque `masterXp` pour éviter un double gain plus tard.

## Paquet Kanji (4 phases)
- **Des cartes comme les autres, dans un paquet à part** : un kanji est une vraie carte (`card.kj = 1`, recto = le caractère, verso = son sens, `cat` = sa leçon). Elle se synchronise et se range par leçon comme les autres, mais les pistes ne se mélangent jamais : une carte `kj` n'est proposée qu'en session Kanji, les autres qu'en session Cartes (`store.categoryList/counts`, `buildPlan`). Dans Mes mots, les kanji n'apparaissent que sous le filtre « 漢 Kanji » (et sous Masterisés / De côté / Éliminés).
- **Données** : `js/kanjidata.js` (généré, ne pas éditer à la main) : pour chaque kanji, sens, lecture (une seule : le kun, en hiragana), leçon, morceaux (élément, nom français, tracés SVG) et une courte histoire : l'**origine réelle** du caractère (section « Glyph origin » du Wiktionnaire anglais, reformulée en une phrase, avec la nuance quand un morceau ne donne que le son), ou à défaut un moyen mnémotechnique (六 外 会 帰 画 市 古 早) ; quelques kanji simples ont une explication très courte. `js/kanji.js` s'occupe du tracé animé, des cases « morceau + morceau = kanji », de l'histoire colorée et de l'exercice d'assemblage.
- **Phases** (jamais écrites au joueur, elles se déduisent de `card.stage`, voir `srs.kphase`) : 1 *assemblage* (le sens, 2 à 4 cases « ? », 6 morceaux dont des intrus, sans histoire ; une bonne réponse valide et révèle le tracé, les cases et l histoire ; une mauvaise secoue et recommence, sans pénalité) → 2 *nouvelle* (tracé animé par composants, cases composants, histoire) → 3 *en cours* (le kanji seul, la carte se retourne sur le tracé) → 4 *connue* (kanji, sens, lecture). Un kanji sans décomposition utile démarre en phase 2. Une erreur en phase 2 ou plus ramène à la phase 2 (on ne refait jamais l'assemblage), à revoir dans 10 min comme une carte ratée.
- **Planning** (`srs.reviewK`, `KSTEPS`) : 10 min → 1 j → 4 j → validé (4 étapes, `KVALIDATED`). Après l'assemblage, la phase 2 revient 10 min plus tard. Les kanji rapportent de l'XP comme les cartes ; le bouton « Masterisé » existe aussi (XP max, rangé dans « Masterisés »).
- **Lecture à voix haute** : 🔊 de l'appli (voix japonaise du navigateur), sur la lecture hiragana.
- **Reprise des anciennes données** (`store.migrateKanji`, à chaque chargement et après chaque réception de synchro, sans effet une fois fait) : les anciennes cartes Kanji dérivées des mots (`c.k`, `c.kprio`, `c.kanjiForce`) disparaissent et l'XP reste ; les kanji du pack de base (un caractère, 🈶, leçon Genki) deviennent des cartes `kj` remises au départ (phase 1) ; les kanji manquants sont créés (`id: kj-<caractère>`) ; une carte à un seul caractère ajoutée à la main reste une carte. Tout le monde repart donc à la phase 1.
- **Sauvegarde avant migration** : avant le premier changement, l'état d'avant est gardé dans le `localStorage` (`flashjap.v1.backup-pre-kanji`), téléchargeable depuis Accueil → Cartes → Données → « Sauvegarde d'avant les kanji » (même format qu'une sauvegarde : « Restaurer une sauvegarde » la remet). Connecté, une copie part aussi une seule fois dans Firestore (`users/{uid}/backups/pre-kanji` + `pre-kanji-0…n`, par morceaux de 200 000 caractères, `FJ.sync.saveBackup`). Pour faire marche arrière pour quelqu'un : relire ces documents, remettre `part` bout à bout (JSON `{savedAt, state}`) et l'importer.
- **Régénérer les données** : les tracés viennent de KanjiVG (SVG, un fichier par kanji) ; le script de génération n'est pas dans le dépôt.
- **Source des tracés** : [KanjiVG](https://kanjivg.tagaini.net), © Ulrich Apel, licence **CC BY-SA 3.0** : l'attribution est affichée dans l'écran d'options Kanji et en pied de page ; `js/kanjidata.js` en dérive et reste sous la même licence. Les origines viennent du [Wiktionnaire anglais](https://en.wiktionary.org) (CC BY-SA), crédité au même endroit.

## Importer depuis un autre site (assistant d'import)
- Accueil → Cartes → « Importer depuis un autre site… », ou automatiquement quand « Importer un CSV » reçoit un fichier dont les colonnes ne sont pas reconnues (`parseCards` renvoie `needsMapping`).
- Fichier ou texte collé ; entièrement local. Détection du séparateur (tabulation, virgule, point-virgule, barre verticale), de l'encodage (UTF-8, Windows-1252, Shift-JIS, EUC-JP, modifiable) et de l'en-tête ; lignes `#separator:` / `#html:` d'Anki lues ; HTML, `[sound:…]` et entités nettoyés.
- Rôle de chaque colonne au choix (Recto, Verso, Emoji, Catégorie, Ignorer), « Inverser recto/verso », catégorie par défaut, aperçu et compteurs (prêtes / déjà présentes / incomplètes), préréglages Anki, Quizlet, Excel/Sheets. Ensuite `runImport` : même import additif que partout ailleurs. Non géré : paquets Anki `.apkg`.

## Packs de démarrage
- `starter/vocab-genki.csv` (1000 mots) : fichier public, versionné avec le code (contrairement à `data/`, réservé à vos données personnelles). Le fichier `starter/kanji-genki.csv` n'est plus proposé : les kanji sont intégrés à l'appli (paquet Kanji).
- Le pack est **catégorisé par leçon de Genki** (colonne `categorie`) : vocabulaire `Genki L01`–`Genki L12` + `Hors Genki` (408 mots). Ré-importer un pack sur un compte qui a déjà ces cartes les range dans leur leçon sans rien recréer ni toucher à la progression (les textes sont identiques, donc mêmes cartes).
- **Corriger un pack déjà importé** (colonnes CSV optionnelles) : `ancien_recto` + `ancien_verso` donnent l'ancien texte d'une carte ; à l'import, si cette carte existe et n'a pas été modifiée par l'utilisateur, elle est corrigée **sur place** (même identifiant, progression conservée, pas de doublon) ; si l'utilisateur l'a modifiée lui-même, sa version est gardée. Un `-` dans la colonne `emoji` retire l'emoji des cartes déjà importées (une cellule vide ne change rien).
- Accessible via un bouton (accueil, état vide + section Cartes → « Packs de démarrage »), qui passe par le même chemin que l'import CSV classique : purement additif, jamais de remplacement.
- Une colonne `kanji_only` dans un ancien CSV est simplement ignorée.
- Pour mettre à jour ce fichier plus tard : même format CSV que d'habitude (`recto_texte,verso_texte,emoji,categorie`).

## Retour au créateur (anonyme)
- Remplace l'ancien mur de « petits mots » publics (collection `notes`, plus lue ni écrite par l'appli). Section « 💬 Faire un retour au créateur » en bas de l'accueil, visible une fois connecté : un message de **500 caractères au plus**, un smiley facultatif, un bouton « Envoyer ». Pas de pop-up : le formulaire est replié.
- **Anonyme** : le document envoyé ne contient que `text`, `mood` et `createdAt` (ni identifiant, ni nom, ni adresse). Un garde-fou côté appareil limite à 3 envois par jour (les règles Firestore bornent la taille, pas le nombre, puisqu'il n'y a pas d'identifiant).
- **Visible seulement sur le profil administrateur** : l'appli ne s'abonne à la collection `feedback` que si le compte est reconnu comme propriétaire (lecture de `config/admin`) ; les règles Firestore (`data/firestore.rules`) réservent de toute façon la lecture et la suppression au propriétaire. Une boîte « 📥 Retours reçus (N) » apparaît alors sous le formulaire, avec suppression individuelle.
- Les anciens documents de la collection `notes` restent dans Firebase : les supprimer depuis la console s'ils ne servent plus.

## Paquets de mises à jour
- Le propriétaire (compte reconnu par les règles Firestore, jamais par un e-mail dans le code) voit « 🛠 Publier un paquet » : il choisit un CSV (mêmes colonnes que les packs de base), un titre, une description, consulte l'aperçu (cartes nouvelles / déjà présentes) puis « Envoyer à tous ». Un paquet peut être retiré ensuite.
- Les autres comptes voient sur l'accueil « 📦 Nouveau paquet disponible : souhaitez-vous l'intégrer ? » avec **Voir le contenu** (lecture seule), **Intégrer** ou **Plus tard**. Intégration additive (même chemin que l'import CSV : dédoublonnage, progression intacte, catégories complétées). Pas de pop-up.
- « Toutes les mises à jour » garde tous les paquets (les nouveaux arrivants les retrouvent après le pack de base). Le choix intégré / plus tard est dans les réglages, donc synchronisé entre appareils.
- Firestore : collection `packs` (lecture pour les comptes admis, écriture propriétaire seul, 900 Ko max par paquet) et document sentinelle `config/admin` lisible par le seul propriétaire. Règles : `data/firestore.rules`.
## Combos
- Dès 10 réussites d'affilée, une grosse lueur de braise dont l'intensité varie lentement brûle derrière la carte, avec de rares braises qui montent et un arc de lumière fait lentement le tour de son contour (9 s par tour) ; au-delà de 10 le compteur tremble. Rien de tout cela si l'appareil demande de réduire les animations.
- Une série de 3 réussites ou plus qui s'achève (sur un échec, ou à la fin de la session) laisse un **point** sous le compteur, de la couleur de la chaleur atteinte (3, 5, 10, 20). Les repasses de fin de boucle n'interrompent pas la série.
- À la fin de la session, chaque point rapporte **1 XP bonus** : une fois la fanfare passée, les points apparaissent un à un, chacun avec un « ding » de cloche de plus en plus aigu (gamme pentatonique) et le compteur monte d'un cran (le total « XP gagnés » l'inclut).

## Annonce de mise à jour (« Quoi de neuf ? »)
- `js/release.js` porte le numéro de version (affiché en tout petit en bas de l'accueil) et le contenu de l'annonce. Fenêtre unique : affichée une seule fois par appareil et par version, jamais à un tout nouvel utilisateur, jamais pendant une session.
- Pour annoncer : augmenter `version`, réécrire `items`, passer `announce` à `true`, publier. Aperçu sans effet sur les autres : `?news=1` à la fin de l'adresse.
- Intégrer un paquet de mises à jour joue un petit son de cinq notes (`pack` dans `js/audio.js`).

## Règles
- Échelle de Leitner : 10 min → 1 j → 2 j → 3 j → 1 sem → 2 sem → 1 mois → 3 mois → **validée**.
  Un échec renvoie à l'étape 1 (10 min). Les intervalles en jours reviennent à 4 h du matin du jour cible.
- « À revoir » et « Repasser » remettent la carte en fin de boucle. Les repasses après un échec ne changent ni le planning ni le combo, mais en réussir une rapporte 4 XP (moins qu'une vraie révision, jamais 0).
- XP : 10 + 2 × étape (+5 première fois, +40 à la validation, + combo plafonné à +5). Un échec ne rapporte rien.
- Niveaux : 50 statuts, ~349 000 XP cumulés pour le niveau 50. Courbe réglable via `LEVEL_BASE` / `LEVEL_SCALE` (`js/levels.js`).
- Rangs : un tous les 5 niveaux (Pousse, Bambou, Bronze, Argent, Or, Jade, Saphir, Rubis, Améthyste, Dragon).

## Fichiers
- `js/csv.js` import CSV · `js/srs.js` Leitner + XP · `js/levels.js` niveaux · `js/store.js` stockage · `js/audio.js` sons · `js/conj.js` conjugaison · `js/release.js` version + annonce · `js/app.js` interface.
- `js/store.js` est le seul point d'accès aux données : c'est là que se branchera la synchro plus tard.

## Noël (édition de saison)
- **Bonnet de Noël** en biais sur le coin haut droit de la bulle « Réviser » (`assets/xmas/hat.svg`).
- **Neige au lancement** : une pluie de neige (flocons ronds et quelques flocons dessinés) tombe du haut de l'écran pendant quelques secondes, une seule fois par chargement (`FJ.fx.snowfall`).
- **Morceau de Noël** (`assets/xmas/noel.mp3`, 3 s) : joué doucement avec un écho (retard + retours, Web Audio) au **premier lancement d'une session** de chaque chargement (un navigateur refuse de jouer un son avant un geste de l'utilisateur). Respecte l'option « Sons ».
- **Bonhomme de neige** en bas de l'appli (à la place de la citrouille) : un toucher l'écrase (« squish »), avec un « puff puff » synthétisé et des éclaboussures de neige. Après 5 à 10 touchers (tirage au hasard à chaque chargement), il éclate en poudre dans un « pouf » qui s'étale sur le sol, et laisse un tas de neige touffu (SVG généré au hasard à chaque éclatement) jusqu'au rechargement, et débloque le succès **Tueur de Noël**.
- Les succès « Tripoteur » et « Dresseur de citrouille » (Halloween) sont conservés pour ceux qui les ont, mais ne se débloquent plus (liste `LEGACY` de `js/achievements.js`) et ne comptent pas dans « Il reste des mystères ».
- Retour en arrière après les fêtes : retirer le bonnet (`js/app.js`, `renderHome`), `showSnowman` et `snowfall` (démarrage), et `assets/xmas/`.

## Confettis
- Environ un confetti sur trois est un sprite de Noël (`assets/xmas/` : sucre d'orge, boule, gui, flocon), plus lent et plus léger. Quelques étincelles clignotent environ une seconde au centre (`js/fx.js`).
- Les confettis suivent le temps réel (`requestAnimationFrame` + `dt`) : même vitesse sur un écran 60 Hz et 144 Hz.

## Conjugaison (QCM et phrases à compléter) — BETA
- **Accueil** : une seule grande bulle « Réviser » à **trois colonnes** : Cartes, Kanji, Conjugaison (badge **BETA**, icône ⓘ vers la fiche), y compris sans aucune carte (la colonne Cartes propose alors le pack de base, la conjugaison est déjà disponible : elle est intégrée à l'appli, rien à importer). La barre de progression des kanji a disparu : « Ma progression » indique en texte « Kanji révisés : N / total » et « Conjugaisons révisées : N ».
- Une série = **15 questions** (8 QCM et 7 phrases à compléter, en alternance, sans verbe répété), environ 3 minutes, un tap par réponse.
- **Moteur** : `js/conj.js`. 71 verbes (lecture en kana, traduction, groupe) ; **toutes les formes sont calculées par des règles**. Groupes comme dans le manuel : 1er = verbes en う (godan, y compris les « faux る »), 2e = verbes en る (ichidan), 3e = する et くる. Classement vérifié sur cours-de-japonais.com et japaniste.fr.
- **Formes demandées** : négatif neutre (ない), passé négatif neutre (なかった), forme en て, et les quatre formes polies. Les polies ne font que 10 % du tirage des QCM. La forme en **た est cachée** tant qu'elle n'est pas au programme (`hidden` dans `FORMS`). L'énoncé ne donne pas la terminaison. Exceptions gérées : いく → いって, ある → ない.
- **QCM** : pas de kanji, traduction derrière l'icône **i** (d'office pour `かえる` et `いる`). Après chaque réponse, le **groupe du verbe** est indiqué. **Rien ne défile tout seul** : c'est toujours l'utilisateur qui touche « Suivant ». Mauvaises réponses réalistes (erreur de groupe, mauvaise base, forme voisine, terminaison voisine, forme du dictionnaire).
- **Phrases à compléter** : 49 phrases courtes **écrites à la main**, de la vie de tous les jours, aux structures et à la place des mots variées (`SENTENCES`). Chaque phrase contient un indice qui impose une seule forme : ください → て ; ぜんぜん / あまり / なにも → négatif ; mot de passé (きのう, おととい, せんしゅう…) + mot négatif → passé négatif. Pas de formes polies dans les phrases (sans repère de politesse, la réponse ne serait plus unique). Après la réponse, la phrase est complétée et sa **traduction française complète** s'affiche ; après une erreur, une ligne de règle en plus.
- **Suivi léger** : réussites / erreurs par compétence (terminaison × type de forme) dans les compteurs synchronisés (`settings.cnt`, clés `cj:famille:type:o|k`). Les compétences où l'on se trompe reviennent plus souvent ; le bilan dit « À retravailler : … ».
- **XP** : 8 par bonne réponse, +1 par réponse juste d'affilée (jusqu'à +4), rien en cas d'erreur. Chaque exercice (juste ou raté) compte comme une carte révisée : `stats.reviews`, graphique par jour et compteur communautaire.
- **Fiche** (deux versions : une colonne sur téléphone ; deux colonnes, plus grande, sur ordinateur dès 820 px) (ⓘ de l'accueil, ou ⓘ affiché après une erreur : elle s'ouvre alors en feuille par-dessus la série, qu'on retrouve intacte) : ます, ない, て par groupe (la forme en た n'y figure pas), les « faux る » sous le 1er groupe, et une section adjectifs.
- Touches : 1 à 5 pour répondre, Entrée / Espace pour la suite, Échap pour terminer.
- À venir (une étape à la fois) : adjectifs dans le jeu, succès dédiés.

## Mode sombre
- **Sombre par défaut**, quel que soit le réglage de l'appareil. L'interrupteur ☀️/🌙 (tout en bas de l'**accueil** uniquement) passe en clair ; seul ce choix « clair » est retenu sur l'appareil (`localStorage`, clé `flashjap.theme`). Un petit script de `index.html` pose `data-theme` sur `<html>` avant le premier affichage, donc sans flash.
- Les couleurs sont des variables CSS : le clair est le thème de base, le sombre vit sous `:root[data-theme="dark"]`. L'écran affiché est publié sur `<body data-view>` (voir `setView` dans `js/app.js`), ce qui permet au CSS de ne montrer l'interrupteur que sur l'accueil.

## Compteurs de la communauté
- **Bulle publique** (accueil, connecté) : un seul grand chiffre, « Nombre de cartes cumulées depuis le début », somme des cartes révisées par tous les comptes. Chaque compte publie son propre cumul (`stats.reviews`, un nombre qui ne fait que monter) dans `tally/{uid}` : au plus **un envoi par jour et par compte** (première fin de séance ou passage en arrière-plan de la journée où le cumul a augmenté ; c'est le cumul qui part, donc rien n'est perdu : le reste de la journée est repris le lendemain). Le total est une **agrégation `sum` calculée par Firestore** : le navigateur ne télécharge aucun document, et c'est facturé 1 lecture par tranche de 1000 comptes. Relu au chargement de l'accueil, au plus une fois toutes les 2 minutes. Pas de temps réel (un écouteur serait relancé à chaque révision de chaque utilisateur).
- **Nombre de comptes** (administrateur seulement, dans la bulle « Mises à jour ») : un marqueur `members/{uid}` (une date, rien de personnel) créé une fois par compte à son premier lancement de cette version ; seul le propriétaire peut lister la collection (règles Firestore, `data/firestore.rules`). Il ne compte donc que les comptes qui ont ouvert l'appli depuis cette version : le total exact depuis le lancement est dans Firebase, onglet Authentication.
- Aucune donnée personnelle dans ces deux collections : un identifiant opaque et un nombre (ou une date).

## Succès
- Une liste de ~50 succès cachés (`js/achievements.js`) : chaque succès a une icône, un nom, une phrase et un test calculé à partir de données déjà présentes (cartes révisées, historique par jour pour les séries, temps, sessions, mots connus, niveau, kanji, `ko` par carte). Seuls les succès **débloqués** sont affichés ; la liste complète n'apparaît nulle part.
- **Notification** en bas à droite (icône, nom, phrase, ~5 s, une à la fois, clic = ouvrir la liste), avec un son de dix notes (`ach` dans `js/audio.js`). Plusieurs succès d'un coup (rattrapage) = une seule notification groupée.
- **Bulle 🏆** à droite de la bulle du compte, visible dès le premier succès, avec un point « nouveau » ; elle ouvre la liste.
- **Rattrapage** : au chargement de la nouvelle version (puis quand des données arrivent d'un autre appareil, ou en fin de session), tout ce qui est déjà mérité se débloque.
- **Stockage et synchro** : `settings.ach` (id → date) et `settings.cnt` (touchers de citrouille hérités d'Halloween, bascules de thème) dans le document de réglages ; fusion par **union** entre appareils (`js/sync-core.js`), sauf après une réinitialisation / restauration volontaire (même règle d'époque que les compteurs).
- Ajouter un succès = une ligne dans la liste `A` de `js/achievements.js` (avec un test, ou sans test et un appel `FJ.ach.unlockId('id')` à l'endroit de l'événement).

## Version 1.2.0 « Édition de Noël »
- Annonce armée (`js/release.js`, `announce: true`) : mode Noël, succès, compteur communautaire, nouveau mode Conjugaison. Une seule fois par appareil, y compris pour un nouvel utilisateur.
