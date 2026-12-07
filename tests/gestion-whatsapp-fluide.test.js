// tests/gestion-whatsapp-fluide.test.js : écran WhatsApp fluide et à jour en temps réel (Jérémy, 29.11.2026 : « pas fluide du tout »).
// Causes mesurées en démonstration (300 conversations, une de 500 messages) : chaque événement refaisait tout l'écran (7 200 nœuds retirés puis
// recréés, zone des messages remplacée) et relisait les 500 messages ; curseur dans la réponse préparée, un message reçu n'apparaissait pas du
// tout. Ici : ce qu'un lot d'événements fait relire, la fusion des messages, la bulle « envoi… » sans doublon, la fenêtre des longs fils, et la
// mise à jour sur place (nœuds gardés, focus jamais déplacé, aucun bloc doublé) sur le DOM minimal de tests/aides-dom.mjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RACINE = path.join(__dirname, "..");
const source = (f) => fs.readFileSync(path.join(RACINE, f), "utf8");
const D = () => import("../src/gestion/js/whatsapp-direct-calc.mjs");
const P = async () => {
  const { installerDom } = await import("./aides-dom.mjs");
  installerDom();
  return import("../src/gestion/js/views/whatsapp-sur-place.mjs");
};

const msg = (id, minutes, o = {}) => ({ id, conversation_id: "c1", sens: "entrant", origine: "client", texte: `t${id}`, envoye_le: new Date(Date.UTC(2026, 10, 29, 8, minutes)).toISOString(), ...o });

// ---- Ce qu'un événement fait relire ---------------------------------------------------------------------------------------------------
test("événement Realtime : seul l'identifiant et la conversation sont lus de la charge utile", async () => {
  const { lireEvenement } = await D();
  assert.deepEqual(lireEvenement("whatsapp_messages", { eventType: "INSERT", new: { id: "m1", conversation_id: "c1", texte: "secret" } }), { table: "whatsapp_messages", message: "m1", conversation: "c1", retire: false });
  assert.deepEqual(lireEvenement("whatsapp_messages", { eventType: "DELETE", old: { id: "m1" } }), { table: "whatsapp_messages", message: "m1", conversation: null, retire: true });
  assert.deepEqual(lireEvenement("whatsapp_conversations", { new: { id: "c1" } }), { table: "whatsapp_conversations", conversation: "c1" });
  // Démonstration : aucune charge utile.
  assert.deepEqual(lireEvenement("whatsapp_messages", undefined), { table: "whatsapp_messages", message: null, conversation: null, retire: false });
});

test("plan : seulement les messages de la conversation ouverte ; un message de conversation inconnue fait tout relire", async () => {
  const { lireEvenement, planMessages } = await D();
  const ev = (id, conv, type = "INSERT") => lireEvenement("whatsapp_messages", { eventType: type, new: type === "DELETE" ? {} : { id, conversation_id: conv }, old: { id } });
  assert.deepEqual(planMessages([ev("m1", "c1"), ev("m2", "c2"), ev("m1", "c1")], "c1"), { tout: false, ids: ["m1"], retires: [] }, "un statut puis un autre du même message : une lecture");
  assert.deepEqual(planMessages([ev("m2", "c2")], "c1"), { tout: false, ids: [], retires: [] }, "message d'une autre conversation : rien à relire dans le fil");
  assert.deepEqual(planMessages([ev("m1", null, "DELETE")], "c1"), { tout: true, ids: [], retires: [] }, "suppression sans la conversation : tout le fil");
  assert.deepEqual(planMessages([lireEvenement("whatsapp_messages", undefined)], "c1"), { tout: true, ids: [], retires: [] }, "démonstration");
  assert.deepEqual(planMessages([lireEvenement("whatsapp_conversations", { new: { id: "c1" } })], "c1"), { tout: false, ids: [], retires: [] }, "la ligne de la conversation : la boîte seulement");
  assert.deepEqual(planMessages([ev("m1", "c1")], ""), { tout: false, ids: [], retires: [] }, "aucune conversation ouverte");
});

// ---- Fusion des messages et bulle « envoi… » --------------------------------------------------------------------------------------------
test("fusion : un statut relu remplace le message sur place, un nouveau s'ajoute dans l'ordre, une suppression sort", async () => {
  const { fusionnerMessages } = await D();
  const affiches = [msg("a", 1), msg("b", 2, { sens: "sortant", origine: "app", statut_envoi: "remis" })];
  const r = fusionnerMessages(affiches, { relus: [msg("b", 2, { sens: "sortant", origine: "app", statut_envoi: "lu" }), msg("c", 3)] });
  assert.deepEqual(r.map((m) => m.id), ["a", "b", "c"]);
  assert.equal(r[1].statut_envoi, "lu");
  assert.deepEqual(fusionnerMessages(r, { retires: ["a"] }).map((m) => m.id), ["b", "c"]);
  // Relecture complète : la liste relue fait foi.
  assert.deepEqual(fusionnerMessages(r, { relus: [msg("c", 3)], tout: true }).map((m) => m.id), ["c"]);
  // Relecture arrêtée aux 500 derniers : les plus anciens déjà affichés (fil agrandi, message cité) restent.
  assert.deepEqual(fusionnerMessages(r, { relus: [msg("c", 3)], tout: true, tronque: true }).map((m) => m.id), ["a", "b", "c"]);
});

test("bulle « envoi… » : visible tout de suite, remplacée par le vrai message, jamais deux fois ; une bulle oubliée part après deux minutes", async () => {
  const { fusionnerMessages, bulleLocale, estLocal, VIE_LOCALE_MS } = await D();
  const maintenant = Date.UTC(2026, 10, 29, 8, 10);
  const locale = bulleLocale({ conversationId: "c1", texte: "Hello  there", maintenant, n: 1 });
  assert.ok(estLocal(locale));
  assert.equal(locale.statut_envoi, "envoi");
  assert.equal(locale.origine, "gestion");
  let fil = fusionnerMessages([msg("a", 1)], { relus: [locale] });
  assert.deepEqual(fil.map((m) => m.id), ["a", locale.id]);
  // Relecture complète pendant l'envoi : la bulle reste (la fonction n'a pas encore rangé le message).
  fil = fusionnerMessages(fil, { relus: [msg("a", 1)], tout: true, maintenant: maintenant + 3000 });
  assert.deepEqual(fil.map((m) => m.id), ["a", locale.id]);
  // Le vrai message arrive (espaces près) : la bulle part, un seul message.
  const vrai = { id: "v1", conversation_id: "c1", sens: "sortant", origine: "gestion", texte: "Hello there", envoye_le: new Date(maintenant + 500).toISOString(), statut_envoi: "envoye" };
  fil = fusionnerMessages(fil, { relus: [vrai] });
  assert.deepEqual(fil.map((m) => m.id), ["a", "v1"]);
  // Le même texte envoyé depuis l'app ne remplace pas la bulle de Gestion.
  const app = { ...vrai, id: "v2", origine: "app" };
  assert.equal(fusionnerMessages([locale], { relus: [app] }).filter(estLocal).length, 1);
  // Une bulle dont aucun message n'est jamais venu (onglet endormi pendant l'envoi) part à la relecture suivante après deux minutes.
  assert.deepEqual(fusionnerMessages([locale], { relus: [], tout: true, maintenant: maintenant + VIE_LOCALE_MS + 1 }), []);
});

test("fils gardés en mémoire : 15 au plus, sans bulle « envoi… », le plus ancien part d'abord", async () => {
  const { cacheFils, bulleLocale } = await D();
  const c = cacheFils({ max: 3 });
  c.garder("a", [msg("1", 1), bulleLocale({ conversationId: "a", texte: "x" })]);
  assert.deepEqual(c.lire("a").map((m) => m.id), ["1"]);
  c.garder("b", []);
  c.garder("c", []);
  c.lire("a");
  c.garder("d", []);
  assert.equal(c.lire("a"), null, "le plus ancien gardé part");
  assert.equal(c.taille(), 3);
});

test("longue conversation : les 150 derniers messages, ancrés (un message reçu ne fait rien sortir en haut), le message cité toujours dedans", async () => {
  const { fenetreMessages, FENETRE_MESSAGES } = await D();
  const liste = Array.from({ length: 500 }, (_, i) => msg(`m${i}`, i));
  assert.equal(FENETRE_MESSAGES, 150);
  const f = fenetreMessages(liste);
  assert.deepEqual([f.debut, f.caches, f.depuis], [350, 350, liste[350].envoye_le]);
  assert.equal(fenetreMessages(liste, { taille: 300 }).debut, 200);
  assert.equal(fenetreMessages(liste, { cible: "m40" }).debut, 30, "le lien de l'Assistant vers un vieux message l'ouvre");
  assert.equal(fenetreMessages(liste.slice(0, 20)).debut, 0);
  // Ancrée : un message de plus en bas, le premier montré reste le même (mesuré : sans ancre, le fil raccourcissait par le haut, CLS 0,24).
  const plus = [...liste, msg("m500", 500)];
  assert.equal(fenetreMessages(plus, { depuis: f.depuis }).debut, 350);
  assert.equal(fenetreMessages(plus, { depuis: liste[100].envoye_le }).debut, 100, "fil agrandi vers le haut");
});

test("sur place seulement pour la même conversation", async () => {
  const { surPlacePossible } = await D();
  assert.ok(surPlacePossible({ affichee: "c1", voulue: "c1" }));
  assert.ok(surPlacePossible({ affichee: "", voulue: "" }));
  assert.ok(!surPlacePossible({ affichee: "c1", voulue: "c2" }));
  assert.ok(!surPlacePossible({ affichee: "", voulue: "c1" }));
});

// ---- Mise à jour sur place (DOM) --------------------------------------------------------------------------------------------------------
function el(tag, attrs = {}, ...enfants) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    e.setAttribute(k, v);
    if (k.startsWith("data-")) e.dataset[k.slice(5)] = v;
  }
  e.append(...enfants);
  return e;
}

test("morceau inchangé : le même nœud reste ; changé : remplacé ; nouveau : ajouté à sa place", async () => {
  const { transposer } = await P();
  const vieux = el("ul", {}, el("li", { "data-conv": "a" }, "A"), el("li", { "data-conv": "b" }, "B"));
  document.body.append(vieux);
  const [a, b] = vieux.children;
  // Neuf : b a changé et remonte en tête, c arrive, a ne change pas.
  const neuf = el("ul", {}, el("li", { "data-conv": "b" }, "B2"), el("li", { "data-conv": "c" }, "C"), el("li", { "data-conv": "a" }, "A"));
  const bilan = transposer(vieux, neuf);
  assert.deepEqual(vieux.children.map((x) => x.textContent), ["B2", "C", "A"]);
  assert.equal(vieux.children[2], a, "ligne inchangée : même nœud, juste déplacée");
  assert.notEqual(vieux.children[0], b);
  assert.equal(bilan.remplaces, 2);
  vieux.remove();
});

test("le morceau qui a le focus n'est ni remplacé ni déplacé ; il est signalé pour plus tard ; aucun doublon quand sa forme change", async () => {
  const { transposer } = await P();
  const zone = el("textarea", { id: "wa-reponse" });
  const carte = el("section", { class: "wa-prop repliee", "data-cle": "proposition" }, zone);
  const fil = el("section", { class: "wa-fil" }, el("div", { class: "wa-messages" }, el("div", { "data-message": "m1" }, "1")), carte);
  document.body.append(fil);
  zone.focus();
  // Le neuf : un message de plus, et la réponse a changé de forme (dépliée) : la classe change, la clé fixe reste.
  const neuf = el("section", { class: "wa-fil" }, el("div", { class: "wa-messages" }, el("div", { "data-message": "m1" }, "1"), el("div", { "data-message": "m2" }, "2")), el("section", { class: "wa-prop", "data-cle": "proposition" }, el("textarea", { id: "wa-reponse" })));
  const bilan = transposer(fil, neuf, { recursifs: (a) => a.matches(".wa-messages") });
  assert.equal(fil.querySelectorAll("textarea").length, 1, "une seule réponse à l'écran");
  assert.equal(fil.querySelector("textarea"), zone, "le champ en cours de frappe est le même");
  assert.equal(document.activeElement, zone);
  assert.deepEqual(bilan.differes, [carte]);
  assert.deepEqual(fil.querySelector(".wa-messages").children.map((x) => x.textContent), ["1", "2"], "le message arrivé est là quand même");
  zone.blur();
  fil.remove();
});

test("sans clé fixe, seule la première classe compte : un état (« repliee ») ne fait pas d'un bloc un autre bloc", async () => {
  const { cles } = await P();
  assert.deepEqual(cles([el("section", { class: "wa-prop repliee" }), el("p", { class: "aide" })]), cles([el("section", { class: "wa-prop" }), el("p", { class: "aide" })]));
  assert.deepEqual(cles([el("div", { "data-message": "m1" }), el("p", { "data-message": "m2" })]), ["id:m1", "id:m2"]);
});

test("ranger autour du focus : les autres se placent avant et après, le champ ne bouge pas", async () => {
  const { ranger } = await P();
  const parent = el("div");
  const a = el("p", {}, "a");
  const f = el("input");
  const b = el("p", {}, "b");
  parent.append(b, f, a);
  document.body.append(parent);
  f.focus();
  let deplace = false;
  const remove = f.remove.bind(f);
  f.remove = () => ((deplace = true), remove());
  ranger(parent, [a, f, b]);
  assert.deepEqual(parent.childNodes, [a, f, b]);
  assert.ok(!deplace, "le champ qui a le focus n'a jamais quitté la page");
  f.blur();
  parent.remove();
});

test("bulle reprise : le repère de l'écran neuf laisse la bulle affichée à sa place, rien de retiré puis remis", async () => {
  const { transposer } = await P();
  const b1 = el("div", { "data-message": "m1", class: "wa-bulle" }, "1");
  const jour = el("div", { class: "wa-jour", "data-jour": "2026-11-29" }, b1);
  const zone = el("div", { class: "wa-messages" }, jour);
  document.body.append(zone);
  const tenant = el("div", { "data-message": "m1", hidden: "" });
  tenant.vivant = b1;
  const neuf = el("div", { class: "wa-messages" }, el("div", { class: "wa-jour", "data-jour": "2026-11-29" }, tenant, el("div", { "data-message": "m2", class: "wa-bulle" }, "2")));
  let retiree = false;
  const remove = b1.remove.bind(b1);
  b1.remove = () => ((retiree = true), remove());
  transposer(zone, neuf, { recursifs: (a) => a.matches(".wa-jour") });
  assert.equal(zone.querySelector(".wa-jour"), jour);
  assert.deepEqual(jour.children, [jour.children[0], jour.children[1]]);
  assert.equal(jour.children[0], b1);
  assert.equal(jour.children[1].textContent, "2");
  assert.ok(!retiree);
  zone.remove();
});

test("retour bref (« Copié ») : le bouton n'est pas remplacé avant la fin ; le bouton « Nouveaux messages » reste toujours", async () => {
  const { transposer } = await P();
  const bouton = el("button", { class: "wa-copier fait", "data-ephemere": "" }, "Copié");
  const carte = el("section", { class: "wa-prop" }, bouton);
  const nouveaux = el("button", { class: "wa-nouveaux" });
  const zone = el("div", {}, carte, nouveaux);
  const neuf = el("div", {}, el("section", { class: "wa-prop" }, el("button", { class: "wa-copier" }, "Copier")));
  const bilan = transposer(zone, neuf, { garderToujours: (a) => a.classList.contains("wa-nouveaux") });
  assert.equal(zone.children[0], carte);
  assert.equal(zone.children[1], nouveaux);
  assert.deepEqual(bilan.differes, [carte]);
});

test("signature : la hauteur d'un champ, un bloc déplié et la ligne touchée ne comptent pas", async () => {
  const { signature } = await P();
  const a = el("section", {}, el("textarea", { style: "height: 80px" }), el("details", { open: "" }), el("a", { class: "wa-conv en-ouverture" }));
  const b = el("section", {}, el("textarea"), el("details"), el("a", { class: "wa-conv" }));
  assert.equal(signature(a), signature(b));
  assert.notEqual(signature(el("p", {}, "1")), signature(el("p", {}, "2")));
  // Rangée de puces suivie par indicesDefilement, action grisée hors connexion : le même morceau.
  assert.equal(signature(el("div", { class: "puces suite-droite", "data-indice": "1" })), signature(el("div", { class: "puces" })));
  assert.equal(signature(el("button", { "data-hors-ligne": "-", "aria-disabled": "true", title: "Hors connexion" })), signature(el("button")));
  assert.equal(signature(el("button", { "data-hors-ligne": "Copier", "aria-disabled": "true", title: "Hors connexion" })), signature(el("button", { title: "Copier" })));
});

// ---- Branchements dans l'écran et la synchro --------------------------------------------------------------------------------------------
test("app.mjs : un événement WhatsApp met l'écran à jour sur place, sans redessin complet ni attente de la fin d'une saisie", () => {
  const app = source("src/gestion/js/app.mjs");
  assert.match(app, /const changementWhatsApp = \(table, charge\) => \{\n    evenementsWhatsApp\.push\(lireEvenement\(table, charge\)\);/);
  assert.match(app, /const plan = redessiner \? \{ tout: !!ouverte, ids: \[\], retires: \[\] \} : \{ \.\.\.planMessages\(evenements, ouverte\), recents: recents && !!ouverte \};/);
  // La synchronisation complète et le redessin retenu passent aussi par la mise à jour sur place.
  assert.match(app, /if \(aRedessiner && etat\.session && \(await actualiserEcran\("synchro"\)\)\) \{/);
  assert.match(app, /if \(await actualiserEcran\("synchro"\)\) return void \(retenir\(false\), \(annoncer = false\)\);/);
  // Repli (canal coupé) : les 50 derniers messages du fil ouvert sont relus aussi, pour les statuts, sans relire tout le fil.
  assert.match(app, /relireWhatsApp\(\{ recents: surWhatsApp\(\) \}\), ms\)/);
  assert.match(source("src/gestion/js/views/whatsapp.mjs"), /await lire\(etat\.store\.whatsappMessages\(idOuvert, \{ limite: 50 \}\)\);/);
  assert.match(source("src/gestion/js/store-supabase.mjs"), /const max = Math\.min\(500, Math\.max\(1, Number\(limite\) \|\| 500\)\);/);
  // Une demande du site arrivée reste annoncée sur l'écran WhatsApp.
  assert.match(app, /annoncer = false;\n      if \(arrivees\) annoncerArrivees\(arrivees\);/);
  assert.match(app, /if \(await actualiserEcran\(redessiner \? "retour" : "direct", plan\)\) retenir\(false\);/);
  // Rafale : le lot ne se repousse pas.
  assert.match(app, /if \(attenteWhatsApp\) return;/);
});

test("store : la charge utile Realtime suit le nom de la table ; lecture de quelques messages par identifiant, droits compris", async () => {
  const sb = source("src/gestion/js/store-supabase.mjs");
  assert.match(sb, /\(charge\) => rappel\(t, charge\)\);/);
  assert.match(sb, /async whatsappMessagesIds\(conversationId, ids\) \{/);
  assert.match(sb, /\.eq\("conversation_id", conversationId\)\.in\("id", liste\);/, "toujours bornée à la conversation, lue avec la session (RLS)");
  const local = source("src/gestion/js/store-local.mjs");
  assert.match(local, /async whatsappMessagesIds\(conversationId, ids\) \{\n      if \(!conversationLue\(conversationId\)\) return \[\];/);
});

test("écran : bulle « envoi… » posée avant l'appel, retirée si rien n'est parti, fil relu sinon ; ouvrir n'attend plus l'écriture « lu »", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  const envoi = vue.slice(vue.indexOf("async function envoyer("), vue.indexOf("const TRAITEE_PAR"));
  assert.ok(envoi.indexOf("poserLocale(c.id, zone.value)") < envoi.indexOf("etat.store.whatsappEnvoyer("), "la bulle avant l'appel");
  assert.match(envoi, /\/\/ Refus sûr : rien n'est parti, la bulle sort du fil[^\n]*\n    sansLocale\(\);/);
  assert.match(envoi, /return relireSansLocale\(\);\n\}/, "succès : fil relu, puis la bulle part si rien ne l'a remplacée");
  assert.match(envoi, /actualiserWhatsApp\(\{ tout: true \}\)\.then\(\(fait\) => \{\n      sansLocale\(\);/, "relu d'abord, bulle retirée ensuite : pas d'instant sans message");
  assert.match(vue, /if \(idOuvert\) void marquerLue\(idOuvert\);/);
  assert.match(vue, /const avant = c\.non_lus;\n  c\.non_lus = 0;/);
  // Les seuils 30 s et 5 min ne voient jamais la bulle locale.
  assert.match(vue, /const enBase = messages\.filter\(\(m\) => !estLocal\(m\)\);\n  const doute = envoiEnDoute\(enBase\);/);
});

test("textes neufs en français et en anglais", async () => {
  const { EN } = await import("../src/gestion/js/i18n-en.mjs");

  for (const t of ["Messages plus anciens"]) assert.ok(EN[t], t);
});

test("un geste qui finit après une navigation ne redessine pas l'écran suivant", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const redessinerSiWhatsApp = \(\) => \/\^#\\\/whatsapp\/\.test\(location\.hash\) && window\.dispatchEvent/);
  assert.doesNotMatch(vue.slice(vue.indexOf("const rafraichir")), /fait \|\| window\.dispatchEvent/);
});

test("mémoire de l'écran : une autre personne connectée dans le même onglet repart de zéro (fils, brouillons, envois)", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  const g = vue.slice(vue.indexOf("function garderSession()"), vue.indexOf("function garderSession()") + 1000);
  for (const x of ["fils.vider()", "filAffiche = null", "brouillons.clear()", "textesEnvoyes.clear()", "envoisIncertains.clear()", "aRetirer.clear()", "ancresFenetre.clear()", "debutAtteint.clear()"]) assert.ok(g.includes(x), x);
  assert.match(vue, /  garderSession\(\);\n  poserClavier\(\);\n  const \{ conversation: idOuvert \} = lireAdresse\(location\.hash\);/);
  assert.match(vue, /if \(\(etat\.session \? etat\.session\.id : null\) !== sessionVue\) return false;\n  const adresse = lireAdresse/, "naviguer non plus");
  assert.match(vue, /if \(\(etat\.session \? etat\.session\.id : null\) !== sessionVue\) return false;/, "pas de mise à jour sur place pour une autre session");
});

// ---- Contrat de routeur (complément de l'orchestration, 29.11.2026) ---------------------------------------------------------------------
test("routeur : naviguer et actualiser seulement si l'écran monté les définit ; les autres écrans sont rendus exactement comme avant", () => {
  const app = source("src/gestion/js/app.mjs");
  const aff = app.slice(app.indexOf("async function afficher()"), app.indexOf("// Badges du menu"));
  // naviguer : seulement pour la même route, sur l'écran encore monté, et seulement si la méthode rend exactement true.
  assert.match(aff, /if \(monte && monte\.dataset && monte\.dataset\.route === cleRoute && typeof monte\.naviguer === "function"\) \{/);
  assert.match(aff, /pris = monte\.naviguer\(hash\) === true;/);
  assert.match(aff, /if \(pris\) \{\n      \/\/ [^\n]+\n      \+\+rendu;\n      return void finirAffichage\(principal, monte, cleRoute, hash\);/);
  // Rendu complet inchangé pour tous : squelette, remplacement, route notée, puis la même fin d'affichage qu'avant.
  // Squelette temporisé par les jetons (lot Coque, MV-06) : même condition, même garde de rendu, durées lues dans la feuille.
  assert.match(aff, /const attente = hash !== derniereVue \? setTimeout\(\(\) => moi === rendu && \(principal\.replaceChildren\(squelette\(4\)\), \(montreA = performance\.now\(\)\)\), delai\) : null;/);
  assert.match(aff, /  principal\.replaceChildren\(noeud\);\n[^\n]+\n  if \(noeud\.dataset\) noeud\.dataset\.route = cleRoute;/);
  const fin = app.slice(app.indexOf("function finirAffichage("), app.indexOf("// Badges du menu"));
  for (const x of ["nouvelEcran();", "document.title =", "restaurerDefilement(hash);", 'if (typeof noeud.apresInsertion === "function") noeud.apresInsertion();', "indicesDefilement(principal);", "derniereVue = hash;", "majBadges();"]) assert.ok(fin.includes(x), x);
  // actualiser : appelé à la place du hashchange synthétique, seulement s'il existe et rend true.
  const act = app.slice(app.indexOf("async function actualiserEcran("), app.indexOf("function surveillerDonnees()"));
  assert.match(act, /if \(!vue \|\| typeof vue\.actualiser !== "function"\) return false;/);
  assert.match(act, /return \(await vue\.actualiser\(\{ \.\.\.plan, raison \}\)\) === true;/);
  // Aucun autre écran que WhatsApp ne définit ces méthodes (l'Assistant les ajoute de son côté). Les Réglages et l'Administration font
  // exception pour « naviguer » (07.12.2026) : la palette « / » y change de rubrique sans redessiner, pour ne pas perdre une saisie.
  const vues = fs.readdirSync(path.join(RACINE, "src/gestion/js/views")).filter((f) => f.endsWith(".mjs") && !/^whatsapp|^agent|^reglages\.mjs$|^admin\.mjs$/.test(f));
  const reglages = source("src/gestion/js/views/reglages.mjs");
  assert.match(reglages, /racine\.naviguer = \(hash\) => \(viser\(hash\) \? \(poserGarde\(garde\), true\) : false\);/);
  assert.doesNotMatch(reglages, /\.actualiser = /);
  const admin = source("src/gestion/js/views/admin.mjs");
  assert.match(admin, /racine\.naviguer = viser;/);
  assert.doesNotMatch(admin, /\.actualiser = /);
  for (const f of vues) assert.doesNotMatch(source(`src/gestion/js/views/${f}`), /\.naviguer = |\.actualiser = /, f);
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /vue\.actualiser = \(o = \{\}\) => actualiserWhatsApp\(o\);\n  vue\.naviguer = \(\) => naviguerWhatsApp\(vue\);/);
});

test("naviguer : liste gardée, fil changé ; jamais lu : en-tête et squelette tout de suite, puis relecture ; introuvable : rendu complet", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  const nav = vue.slice(vue.indexOf("function naviguerWhatsApp("), vue.indexOf("// Les lignes de la liste affichée"));
  assert.match(nav, /if \(id && !existe\) return false;/);
  assert.match(nav, /if \(cible && !\(enMemoire \|\| \[\]\)\.some\(\(m\) => m\.id === cible\)\) return false;/, "message cité hors mémoire : rendu complet qui le charge");
  assert.match(nav, /const chargement = !!id && !enMemoire;/);
  assert.match(nav, /setTimeout\(\(\) => actualiserWhatsApp\(\{ tout: true \}\), 0\);/);
  assert.match(vue, /chargement \? h\("div", \{ class: "wa-squelette", "data-cle": "chargement" \}, squelette\(5, \{ cartes: false \}\)\) : null,/);
  assert.match(vue, /if \(!erreur && !chargement\) fils\.garder\(ouverte\.id, messages\);/, "un fil en chargement n'est jamais gardé vide");
  // La route posée par app.mjs survit à l'intégration (sinon le changement suivant referait l'écran).
  assert.match(vue, /const route = live\.dataset\.route;\n  copierAttributs\(live, vue\);\n  if \(route\) live\.dataset\.route = route;/);
});

test("statut sur place : « remis » puis « lu » changent la ligne de l'heure, la bulle (et sa photo) reste ; l'état « envoi… » suit l'heure", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /base: `\$\{langue\}\|\$\{empreinteMessage\(\{ \.\.\.m, statut_envoi: null, statut_le: null, erreur_envoi: null \}\)\}`/);
  assert.match(vue, /vivante\.empreinteBase === base && !estNonTransmis\(m\) && majStatutSurPlace\(vivante, m, empreinte\)/);
  assert.match(vue, /const empreinte = m\.origine === "gestion" \? `\$\{fixe\}\|\$\{envoiAVerifier\(m\) \|\| ""\}` : fixe;/, "30 s plus tard, « envoi… » devient « envoi non confirmé » sur la bulle");
  const maj = vue.slice(vue.indexOf("function majStatutSurPlace("), vue.indexOf("function bulleMessage("));
  assert.match(maj, /metaV\.replaceWith\(metaN\);/);
  assert.doesNotMatch(maj, /blocMedia|wa-image/, "les photos ne sont jamais refaites");
});

test("long fil revenu en bas : la fenêtre revient aux 150 derniers ; page précédente lue à la base par curseur", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  const r = vue.slice(vue.indexOf("function reduireFenetre("), vue.indexOf("// Conversations dont le tout premier"));
  assert.match(r, /if \(messages\.length - debut <= 2 \* FENETRE_MESSAGES\) return false;/);
  assert.match(vue, /if \(idOuvert && colle\) reduireFenetre\(idOuvert, messages\);/);
  assert.match(vue, /await etat\.store\.whatsappMessages\(c\.id, \{ avant: curseurDe\(plusAncien\), limite: FENETRE_MESSAGES \}\)/);
  const sb = source("src/gestion/js/store-supabase.mjs");
  // R371-03 : curseur composé (date, id), voir gestion-whatsapp-relecture-371.
  assert.match(sb, /return avantLe \? q\.or\(filtreAvant\(avantLe\)\) : q;/);
});

test("bouchon du canal en démonstration : charge utile comme Supabase, événement perdu quand le canal est coupé, état suivi par l'écran", async () => {
  const local = source("src/gestion/js/store-local.mjs");
  assert.match(local, /simulerEvenementWhatsApp\(table, charge\) \{\n      if \(!canalDemo \|\| canalDemo\.etat !== "abonne"\) return false;/);
  assert.match(local, /etatDirect: \(\) => \(\{ direct: "abonne", whatsapp: canalDemo \? canalDemo\.etat : "abonne" \}\),/);
  assert.match(local, /this\.simulerEvenementWhatsApp\("whatsapp_messages", \{ eventType: "INSERT", new: \{ id: m\.id, conversation_id: c\.id \} \}\);/);
});

test("défauts vus aux captures : retour du canal sans conversation ouverte, lecture qui ne répond pas, première ouverture figée", () => {
  const app = source("src/gestion/js/app.mjs");
  // Canal rétabli sur la liste (aucune conversation ouverte) : le plan a toujours ses listes (avant : exception « reading 'length' »).
  assert.match(app, /redessiner \? \{ tout: !!ouverte, ids: \[\], retires: \[\] \}/);
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  // Une lecture ne retient jamais la file des mises à jour : 12 s au plus, abandonnée en changeant de conversation.
  assert.match(vue, /export const DELAI_LECTURE_MS = 12000;/);
  assert.match(vue, /return Promise\.race\(\[promesse, abandon, delai\]\)\.finally\(\(\) => clearTimeout\(minuterie\)\);/);
  for (const appel of ["lire(etat.store.whatsappMessages(idOuvert))", "lire(etat.store.whatsappMessagesIds(idOuvert, plan.ids))"]) assert.ok(vue.includes(appel), appel);
  assert.match(vue, /\/\/ Une lecture encore en route pour la conversation d'avant ne retient plus rien\.\n  abandonner\(\);/);
  // Première ouverture : l'écran ne fait plus attendre la lecture (sauf message cité, borné à 12 s).
  assert.match(vue, /else \(chargement = true\), \(depuisCache = true\);/);
  assert.match(vue, /else if \(cible\) lu = await Promise\.race\(\[lireMessages\(idOuvert\), new Promise\(\(ok\) => setTimeout\(/);
  // Lecture ratée : message et « Réessayer ».
  assert.match(vue, /tr\("Réessayer"\)\)\) : null,/);
  // Une rafale s'affiche au fil de l'eau (le lot ne se repousse pas).
  assert.match(app, /if \(attenteWhatsApp\) return;/);
});

test("téléphone : la pastille « Mise à jour toutes les 5 s » est aussi dans l'en-tête du fil ; le bandeau hors connexion ne couvre pas la barre d'action", () => {
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /h\("span", \{ class: "wa-direct wa-direct-fil", role: "status"/);
  const css = source("src/gestion/css/app.css");
  assert.match(css, /\.wa-direct-fil:not\(\[hidden\]\) \+ \.wa-numero \{ display: none; \}/);
  assert.match(css, /html\.synchro-visible:not\(\.clavier\) \.wa-prop-actions, html\.synchro-visible:not\(\.clavier\) \.wa-sans-reponse\.avec-bouton \{ bottom: calc\(var\(--barre-basse\) \+ var\(--haut-synchro, 32px\)\); \}/);
  assert.doesNotMatch(css.slice(css.indexOf(".wa-direct[hidden]"), css.indexOf(".wa-direct[hidden]") + 900), /:has\(/, "pas de :has() (iOS 15.0 à 15.3)");
});

// ---- Fil de l'Assistant au-delà de 400 messages (demande de la session Assistant, défaut B4) ---------------------------------------------
test("agentFil : les 400 derniers messages (et non plus les 400 premiers), page précédente par « avant », plusAnciens", async () => {
  const sb = source("src/gestion/js/store-supabase.mjs");
  const f = sb.slice(sb.indexOf("async agentFil(id, { avant = null } = {})"), sb.indexOf("async agentMajConversation("));
  assert.match(f, /\.order\("id", \{ ascending: false \}\)\.limit\(PAGE \+ 1\)/);
  assert.match(f, /q\.lt\("id", avant\)/);
  assert.match(f, /return \{ messages: lus\.slice\(0, PAGE\)\.reverse\(\), cartes: c\.data \|\| \[\], plusAnciens: lus\.length > PAGE \};/);
  assert.match(f, /if \(colonneAbsente\(m\.error, "auteur_id"\)\)/, "replis gardés");
  assert.match(f, /if \(avecCartes && colonneAbsente\(c\.error, "decide_par"\)\)/);
  // Démonstration : même contrat, vérifié sur 450 messages.
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  const { creer } = await import(`../src/gestion/js/store-local.mjs?agentfil=${Date.now()}`);
  const store = creer();
  const d = await store.charger();
  const admin = d.profils.find((p) => p.super_admin && p.email === "admin@demo.local");
  const ent = d.entites[0].id;
  await store.enregistrerReglages(ent, { ...d.reglages[ent], agent_ia: true });
  store.changerUtilisateurDemo(admin.user_id);
  const ev = [];
  await store.agentEnvoyer({ entite_id: ent, texte: "Test de fil long", conversation_id: null }, (x) => ev.push(x));
  const convId = ev.find((x) => x.t === "conversation").id;
  const brut = JSON.parse([...stockage.values()].find((v) => v.includes('"agent_messages"')));
  const base = brut.agent_messages.length;
  for (let i = 0; i < 450; i++) brut.agent_messages.push({ id: base + 1 + i, conversation_id: convId, role: i % 2 ? "assistant" : "user", contenu: [{ type: "text", text: `m${i}` }], cree_le: new Date().toISOString() });
  for (const [k, v] of stockage) if (v.includes('"agent_messages"')) stockage.set(k, JSON.stringify(brut));
  const store2 = creer();
  await store2.charger();
  store2.changerUtilisateurDemo(admin.user_id);
  const fil = await store2.agentFil(convId);
  assert.equal(fil.messages.length, 400);
  assert.equal(fil.messages[fil.messages.length - 1].contenu[0].text, "m449", "la dernière réponse est là");
  assert.equal(fil.plusAnciens, true);
  const page = await store2.agentFil(convId, { avant: fil.messages[0].id });
  assert.ok(page.messages.length > 0 && page.messages.every((m) => m.id < fil.messages[0].id));
  assert.deepEqual(page.cartes, []);
  assert.equal(page.plusAnciens, false);
});

test("démonstration : les identifiants des messages de l'Assistant restent uniques après une suppression (tri de agentFil stable)", () => {
  const local = source("src/gestion/js/store-local.mjs");
  assert.match(local, /id: data\.agent_messages\.reduce\(\(max, m\) => Math\.max\(max, Number\(m\.id\) \|\| 0\), 0\) \+ 1,/);
  assert.doesNotMatch(local, /id: data\.agent_messages\.length \+ 1/);
});

// ---- Répondre de n'importe où (Jérémy, 29.11.2026 : « ce serait bien qu'on puisse répondre de n'importe où ») ------------------------------
test("répondre de n'importe où : ouvrir une conversation ne change plus d'entreprise ; voucher et paiement passent dans la bonne", async () => {
  const W = await import("../src/gestion/js/whatsapp-calc.mjs");
  assert.equal(W.adresseDansBoite({ id: "c1", entite_id: "taxi" }), "#/whatsapp?c=c1", "sans « entite » : pas de bascule");
  assert.equal(W.adresseConversation({ id: "c1", entite_id: "taxi" }), "#/whatsapp?c=c1&entite=taxi", "notifications et Assistant : inchangé");
  const vue = source("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /\{ href: adresseDansBoite\(c\), class: `wa-conv/);
  assert.doesNotMatch(vue, /adresseConversation\(/, "aucun lien de l'écran ne fait changer d'entreprise");
  // Les actions de dossier restent proposées pour une conversation de l'autre entreprise de la boîte.
  assert.match(vue, /const ici = commun \|\| !c\.entite_id \|\| boiteDe\(c\.entite_id\);/);
  assert.match(vue, /const voucherDe = dossier && boiteDe\(dossier\.entite_id\) \? dossier : null;/);
  assert.match(vue, /if \(d\) passerDans\(d\.entite_id\);\n  const x = courseDuDossier\(dossierId\);/, "le voucher se fait dans l'entreprise du dossier");
  // Lot L10 : le métier de l'entreprise (réglage « fonctionnement », estTaxi), plus son slug.
  assert.match(vue, /const peutNoter = !!dossier && droits\.includes\("paiements\.ecrire"\) && droits\.includes\("finances\.voir"\) && !estTaxi\(reglagesDe\(c\.entite_id\)\);/);
  // Le reste à payer d'un dossier de l'autre entreprise, avec les droits de cette entreprise.
  assert.match(vue, /const r = dossier \? resumeDossierDans\(dossier\.id\) : null;/);
  const etatSrc = source("src/gestion/js/etat.mjs");
  assert.match(etatSrc, /if \(!permissionsDans\(contexte\(\), d\.entite_id\)\.includes\("finances\.voir"\)\) return null;/);
  // Répondre (copier, ouvrir dans WhatsApp, envoyer, préparer) ne dépend que du droit d'écrire dans la conversation, pas de l'entreprise affichée.
  assert.match(vue, /const peutEcrire = \(c\) => ecritConversation\(c, entitesRepondre\(\)\.map\(\(e\) => e\.id\)\);/);
});

test("retour bref : gardé si le bloc reste du même type ; la réponse préparée qui remplace « Préparer une réponse » passe tout de suite", async () => {
  const { transposer } = await P();
  const bouton = el("button", { class: "principal wa-preparer", "data-ephemere": "" }, "Préparation demandée…");
  const sans = el("div", { class: "wa-sans-reponse avec-bouton", "data-cle": "proposition" }, bouton);
  const fil = el("section", {}, sans);
  const neuf = el("section", {}, el("section", { class: "wa-prop", "data-cle": "proposition" }, el("textarea")));
  const bilan = transposer(fil, neuf);
  assert.equal(fil.children[0].getAttribute("class"), "wa-prop", "la réponse préparée est là tout de suite");
  assert.deepEqual(bilan.differes, []);
});
