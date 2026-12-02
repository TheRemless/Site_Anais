// Vague 2 de l'écran WhatsApp (29.11.2026) : champ de saisie libre (WA-01), « Ignorer » annulable (WA-02), disposition du fil et panneau
// « Fiche » (WA-03, D1, D11, D12). Logique pure, démo et contrôles du code source.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as S from "../src/gestion/js/whatsapp-saisie-calc.mjs";
import { remplaceLocal, bulleLocale, fusionnerMessages, nouvelEnvoiId } from "../src/gestion/js/whatsapp-direct-calc.mjs";
import { lireEnvoi } from "../supabase/functions/whatsapp-envoi/calc.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// ---- WA-01 : identifiant d'envoi -------------------------------------------------------------------------------------------------------
test("WA-01 : un identifiant d'envoi UUID v4, même sans crypto.randomUUID (iOS avant 15.4)", () => {
  assert.match(nouvelEnvoiId(), UUID);
  assert.match(nouvelEnvoiId({ getRandomValues: (o) => o.fill(7) }), UUID);
  assert.match(nouvelEnvoiId(null), UUID);
  assert.notEqual(nouvelEnvoiId(), nouvelEnvoiId());
});

test("WA-01 : whatsapp-envoi lit l'identifiant d'envoi, ignore un identifiant invalide", () => {
  const C = "3f2a1b4c-0000-4000-8000-000000000001";
  const E = "11111111-1111-4111-8111-111111111111";
  assert.equal(lireEnvoi({ conversation_id: C, texte: "ok", envoi_id: E }).envoi_id, E);
  assert.equal(lireEnvoi({ conversation_id: C, texte: "ok", envoi_id: E.toUpperCase() }).envoi_id, E, "en minuscules");
  assert.equal(lireEnvoi({ conversation_id: C, texte: "ok", envoi_id: "x" }).envoi_id, null);
  assert.equal(lireEnvoi({ conversation_id: C, texte: "ok" }).envoi_id, null);
});

test("WA-01 : la bulle locale est remplacée par le message qui porte son identifiant, pas par un autre « ok »", () => {
  const t = Date.parse("2026-11-29T10:00:00Z");
  const a = bulleLocale({ conversationId: "c", texte: "ok", maintenant: t, n: 1, envoiId: "A" });
  const b = bulleLocale({ conversationId: "c", texte: "ok", maintenant: t + 1000, n: 2, envoiId: "B" });
  const reelA = { id: "m1", conversation_id: "c", sens: "sortant", origine: "gestion", texte: "ok", envoye_le: new Date(t).toISOString(), envoi_id: "A" };
  assert.equal(remplaceLocal(a, reelA), true);
  assert.equal(remplaceLocal(b, reelA), false, "même texte, autre identifiant : pas le même message");
  const restants = fusionnerMessages([a, b], { relus: [reelA], maintenant: t + 2000 });
  assert.deepEqual(restants.map((m) => m.id), ["m1", b.id], "la seconde bulle attend son propre message");
  // Avant la relecture : l'id rendu par la fonction rattache la bulle.
  assert.equal(remplaceLocal({ ...b, message_id: "m2" }, { id: "m2", sens: "sortant", origine: "gestion", texte: "ok", envoye_le: reelA.envoye_le }), true);
  // Base sans la migration 135 : le texte, comme avant.
  assert.equal(remplaceLocal({ ...a, envoi_id: null }, { ...reelA, envoi_id: undefined }), true);
});

test("WA-01 : migration 135 dans la plage, retour, vérification en CI, fonction rangée sous verrou", () => {
  const m = lire("docs/gestion/migration-135-whatsapp-envoi-id.sql");
  assert.match(m, /add column if not exists envoi_id uuid/);
  assert.match(m, /create unique index if not exists whatsapp_messages_envoi_unique on whatsapp_messages \(conversation_id, envoi_id\) where envoi_id is not null/);
  assert.match(m, /for update;[\s\S]*'deja_recu', true[\s\S]*r := whatsapp_ranger\(org, tel, null, m\);[\s\S]*update whatsapp_messages set envoi_id = envoi/);
  assert.match(m, /revoke all on function whatsapp_ranger_envoi\(uuid, text, jsonb, uuid\) from public, anon, authenticated;/);
  assert.match(lire("docs/gestion/retour-135-whatsapp-envoi-id.sql"), /drop function if exists whatsapp_ranger_envoi/);
  assert.match(lire(".github/workflows/ci.yml"), /verif-whatsapp-envoi-id[ ;]/);
  const f = lire("supabase/functions/whatsapp-envoi/index.ts");
  assert.match(f, /eq\("envoi_id", demande\.envoi_id\)[\s\S]{0,200}errC\.code === "42703"\) avecEnvoiId = false/, "base sans la migration : l'ancien garde-fou");
  assert.match(f, /return json\(\{ erreur: "deja_recu", message_id: connu\[0\]\.id \}, 409\);/);
  assert.match(f, /\} else if \(!avecEnvoiId\) \{\s+const \{ data: recent \}/, "« même texte dans la minute » seulement sans identifiant");
  assert.match(f, /admin\.rpc\("whatsapp_ranger_envoi", \{ org: conv\.organisation_id, tel: conv\.telephone, m: aRanger, envoi: demande\.envoi_id \}\)/);
  assert.match(f, /if \(!errR && range\?\.deja_recu\)/, "course entre deux demandes : rien ne repart");
  // Les mêmes gardes avant tout envoi, texte tapé ou préparé.
  for (const g of ['whatsapp_peut_ecrire', 'fenetre_fermee', "refusEnvoi(await contenuInterne(admin, conv, demande.texte"]) assert.ok(f.indexOf(g) > 0 && f.indexOf(g) < f.indexOf("whatsapp_ranger_envoi"), g);
});

// ---- WA-01 : fenêtre de 24 h, clavier, brouillons ---------------------------------------------------------------------------------------
test("WA-01 : fenêtre de 24 h pour le champ, temps restant sous 3 h, fermée sans message du client", () => {
  const t = Date.parse("2026-11-29T12:00:00Z");
  const m = (h) => [{ sens: "entrant", envoye_le: new Date(t - h * 3600000).toISOString() }];
  assert.deepEqual(S.etatFenetre([], t).ouverte, false);
  assert.equal(S.etatFenetre([], t).jamais, true);
  assert.equal(S.etatFenetre(m(1), t).bientot, false);
  const f = S.etatFenetre(m(22.5), t);
  assert.equal(f.ouverte, true);
  assert.equal(f.bientot, true);
  assert.equal(f.heures, 1);
  assert.equal(f.minutes, 30);
  assert.equal(S.etatFenetre(m(25), t).ouverte, false);
  assert.equal(S.prochainChangementFenetre(m(1), t), 20 * 3600000 + 50, "entrée sous 3 h");
  assert.equal(S.prochainChangementFenetre(m(25), t), null);
});

test("WA-01 : Entrée envoie au clavier, va à la ligne au toucher ; Maj+Entrée à la ligne ; Cmd ou Ctrl+Entrée envoie ; composition jamais", () => {
  assert.equal(S.toucheEnvoie({ key: "Enter" }), true);
  assert.equal(S.toucheEnvoie({ key: "Enter", shiftKey: true }), false);
  assert.equal(S.toucheEnvoie({ key: "Enter" }, { tactile: true }), false);
  assert.equal(S.toucheEnvoie({ key: "Enter", metaKey: true }, { tactile: true }), true);
  assert.equal(S.toucheEnvoie({ key: "Enter", ctrlKey: true }), true);
  assert.equal(S.toucheEnvoie({ key: "Enter", isComposing: true }), false);
  assert.equal(S.toucheEnvoie({ key: "Enter", keyCode: 229 }), false);
  assert.equal(S.toucheEnvoie({ key: "a" }), false);
  assert.equal(S.hauteurChamp(10), 44);
  assert.equal(S.hauteurChamp(500, { max: 200 }), 200);
  assert.equal(S.hauteurChamp(90.2), 91);
});

test("WA-01 : brouillon par conversation, gardé dans l'onglet ; même identifiant tant que le texte ne change pas", () => {
  const stock = new Map();
  const stockage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v), removeItem: (k) => stock.delete(k) };
  let n = 0;
  const b = S.brouillonsLibres({ stockage, tirer: () => `id-${++n}` });
  b.garder("c1", "Hello");
  b.garder("c2", "Autre");
  assert.equal(b.texte("c1"), "Hello");
  assert.equal(S.brouillonsLibres({ stockage }).texte("c1"), "Hello", "relu après un rechargement");
  const id1 = b.envoiPour("c1", "Hello");
  assert.equal(b.envoiPour("c1", "Hello"), id1, "renvoi du même texte : même identifiant");
  b.garder("c1", "Hello!");
  assert.notEqual(b.envoiPour("c1", "Hello!"), id1, "texte modifié : nouvel identifiant");
  b.vider("c1");
  assert.equal(b.texte("c1"), "");
  assert.equal(b.remettre("c1", "Hello", "id-x"), true);
  assert.equal(b.envoiPour("c1", "Hello"), "id-x", "remis après « Pas parti » : le même identifiant");
  assert.equal(b.remettre("c1", "Autre", "id-y"), false, "un brouillon en place n'est jamais écrasé");
  const casse = S.brouillonsLibres({ stockage: { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } } });
  casse.garder("c", "a");
  assert.equal(casse.texte("c"), "a", "stockage refusé : la mémoire suffit");
});

test("WA-01 : une seule zone d'écriture ; une réponse préparée ne remplace jamais un brouillon en cours", () => {
  const p = { id: "p1", statut: "a_faire", texte: "Hi!" };
  assert.deepEqual(S.modeSaisie({ proposition: p }), { mode: "preparee", prete: false });
  assert.deepEqual(S.modeSaisie({ proposition: p, brouillonLibre: "Je vérifie" }), { mode: "libre", prete: true });
  assert.deepEqual(S.modeSaisie({ proposition: p, brouillonLibre: "Je vérifie", choisie: "p1" }), { mode: "preparee", prete: false });
  assert.deepEqual(S.modeSaisie({ proposition: { ...p, statut: "en_cours" } }), { mode: "libre", prete: false });
  assert.deepEqual(S.modeSaisie({}), { mode: "libre", prete: false });
});

test("WA-01 : démo, l'envoi écrit un message et refuse un identifiant déjà rangé ; sans identifiant, rien comme avant", async () => {
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  const { creer } = await import(`../src/gestion/js/store-local.mjs?saisie=${Date.now()}`);
  const store = creer();
  const brut = await store.charger();
  const c = brut.whatsapp_conversations.find((x) => x.entite_id);
  assert.deepEqual(await store.whatsappEnvoyer({ conversation_id: c.id, texte: "Hi" }), { demo: true });
  // Un message du client : la fenêtre s'ouvre.
  await store.simulerMessageWhatsApp(c.id, { texte: "Hello?", photo: false });
  const E = "22222222-2222-4222-8222-222222222222";
  const r = await store.whatsappEnvoyer({ conversation_id: c.id, texte: "  ok  ", envoi_id: E });
  assert.equal(r.ok, true);
  const relus = await store.whatsappMessages(c.id);
  const m = relus.find((x) => x.id === r.message_id);
  assert.equal(m.texte, "ok");
  assert.equal(m.envoi_id, E);
  assert.equal(m.origine, "gestion");
  assert.deepEqual(await store.whatsappEnvoyer({ conversation_id: c.id, texte: "ok", envoi_id: E }), { erreur: "deja_recu", message_id: r.message_id });
  const r2 = await store.whatsappEnvoyer({ conversation_id: c.id, texte: "ok", envoi_id: nouvelEnvoiId() });
  assert.equal(r2.ok, true, "deux « ok » de suite partent");
  delete globalThis.localStorage;
});

test("WA-01 : le champ, posé sous le fil pour qui écrit, jamais refait, envoi par la même fonction avec identifiant", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /chargement \|\| \(lectureSeule && !propositionAFaire\(prop\)\) \? null : placeSaisie\(/);
  assert.match(vue, /if \(rendreSurPlace && s\.noeud\.isConnected\) \{\s+const repere = h\("div", \{ hidden: true, "data-cle": "saisie", "data-repere": "" \}\);\s+repere\.vivant = s\.noeud;/, "repère vers le champ affiché");
  assert.match(vue, /querySelectorAll\("\.wa-messages \[data-message\]\[hidden\], \[data-repere\]"\)\) if \(t\.vivant\) t\.replaceWith\(t\.vivant\)/);
  assert.match(vue, /: etat\.store\.whatsappEnvoyer\(\{ conversation_id: c\.id, texte, \.\.\.\(p \? \{ proposition_id: p\.id \} : \{\}\), envoi_id: envoiId/);
  assert.match(vue, /let locale = poserLocale\(c\.id, texte, envoiId, piece\);\s+if \(s\) s\.vider\(\);/, "bulle tout de suite, champ vidé");
  assert.match(vue, /const dejaRecu = !!r && r\.erreur === "deja_recu";/);
  assert.match(vue, /zone\.disabled = !lecture && ferme && s\.mode === "libre";/, "fenêtre fermée : champ visible mais éteint");
  assert.match(vue, /if \(issue && ouvrirLien\.parentNode !== ligne\) ligne\.append\(ouvrirLien\);/, "… et l'issue à côté : ouvrir l'app");
  assert.match(vue, /zone\.setAttribute\("enterkeyhint", tactile\(\) \? "enter" : "send"\);/);
  assert.match(vue, /reponsesDe\(conv\) !== "jamais"/, "Contact personnel : pas d'IA, l'écriture à la main reste");
  assert.match(vue, /if \(!parti && libre && libres\.remettre\(c\.id, libre\.texte, libre\.envoiId\)\)/, "« Pas parti » rend le message au champ");
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.wa-saisie-texte \{[^}]*font-size: var\(--texte-m\)/, "16 px : pas de zoom sur iPhone");
  assert.match(css, /html\.clavier \.wa-saisie \{ bottom: var\(--clavier, 0px\); \}/, "collé au clavier");
});

// ---- WA-02 ---------------------------------------------------------------------------------------------------------------------------
test("WA-02 : « Ignorer » confirmé seulement si le texte a été retouché, écriture différée et « Annuler »", () => {
  assert.equal(S.ignorerDemandeConfirmation("Hi!", "Hi!"), false);
  assert.equal(S.ignorerDemandeConfirmation(" Hi! ", "Hi!"), false);
  assert.equal(S.ignorerDemandeConfirmation("Hi there", "Hi!"), true);
  assert.ok(S.ANNULER_IGNORER_MS >= 5000 && S.ANNULER_IGNORER_MS <= 6000, "le temps du message avec action (6 s)");
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  const ig = vue.slice(vue.indexOf("async function ignorer("), vue.indexOf("// Les messages d'une conversation, lus avec"));
  assert.match(ig, /ignorerDemandeConfirmation\(texte, p\.texte\) && !\(await confirmer\(/);
  assert.match(ig, /ignoresEnAttente\.set\(p\.id, setTimeout\(ecrire, ANNULER_IGNORER_MS\)\);/);
  assert.match(ig, /action: tr\("Annuler"\)/);
  assert.match(ig, /clearTimeout\(ignoresEnAttente\.get\(p\.id\)\);[\s\S]*brouillons\.set\(p\.id, garde\)/, "Annuler rend le texte retouché");
  assert.ok(ig.indexOf('modifier("whatsapp_propositions", p.id, { statut: "ignoree" })') > ig.indexOf("const ecrire"), "rien n'est écrit avant la fin du délai");
  assert.match(vue, /preparerBouton\.hidden = !ctx\.preparable \|\| s\.mode !== "libre" \|\| !vide;/, "« Préparer une réponse » revient après Ignorer");
});

// ---- WA-03, D1, D6, D11, D12 ---------------------------------------------------------------------------------------------------------
test("WA-03 : en-tête de 64 px, fiche à côté du fil (colonne de 300 px dès 1280 px, tiroir ou feuille en dessous), rangées fixes", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  const tete = vue.slice(vue.indexOf("function enTete("), vue.indexOf("// ---- Panneau « Fiche »"));
  assert.match(tete, /boutonAssistantTete\(c, prop\),\s+(?:\/\/[^\n]*\n\s+h\("button", \{ class: "bouton-icone secondaire wa-loupe"[^\n]*\n\s+)?boutonFiche\(c\),/);
  assert.match(tete, /ficheConversation\(c, prop\)/);
  assert.doesNotMatch(tete, /blocFaits|blocResume|selecteurType/, "plus rien de la fiche au-dessus des messages");
  assert.match(vue, /const FICHE_LARGE = "\(min-width: 1280px\)";/);
  assert.match(vue, /if \(e\.key === "Escape" && !ficheLarge\(\) && ficheOuvertePetit/, "Échap ferme le tiroir");
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /grid-template-rows: auto auto minmax\(0, 1fr\) auto auto auto;/);
  assert.match(css, /\.wa-fil > \.wa-fil-tete \{ grid-row: 1; grid-column: 1; box-sizing: border-box; height: 64px;/);
  assert.match(css, /\.wa\.avec-fil \.wa-fil:not\(\.wa-fil-vide\):not\(\.fiche-fermee\) \{ grid-template-columns: minmax\(0, 1fr\) 300px; \}/);
  assert.match(css, /\.wa > \.wa-liste, \.wa > \.wa-fil \{ margin-bottom: 0; \}/, "D12 : plus de bande de 36 px sous la boîte");
});

test("WA-10 et WA-20 : reste à payer en premier, plus de « Demander à l'assistant » dans les faits, icônes distinctes", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const lignes = \[\.\.\.brutes\.filter\(\(l\) => l\.cle === "reste"\), \.\.\.brutes\.filter\(\(l\) => l\.cle !== "reste"\)\];/);
  const actions = vue.slice(vue.indexOf("function actionsDossier("), vue.indexOf("// Le résumé en trois lignes"));
  assert.doesNotMatch(actions, /boutonDemander/);
  assert.match(actions, /icone\("dossiers", 16\)/);
  assert.match(actions, /icone\("billet", 16\)/);
  const faits = vue.slice(vue.indexOf("function blocFaits("), vue.indexOf("// ---- Suivi (migrations 61 et 62)"));
  assert.doesNotMatch(faits, /boutonDemander/);
});

test("D11 : sans conversation ouverte, la file « À faire » dans la colonne de droite (sauf si la liste la montre déjà)", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const fileAFaire = filtre !== "a_faire" && aFaireBoite\.nombre > 0;/);
  assert.match(vue, /fileAFaire \? \[h\("h2", \{ class: "wa-vide-titre" \}, tr\("À faire"\)\), listeAFaire\(aFaireBoite, \{ entites: entitesWhatsApp\(\), idOuvert: "" \}\)\]/);
});

test("WA-03 : champ compact sur écran bas, outils en icônes dans une colonne étroite, issue « Ouvrir dans WhatsApp » à côté du champ fermé", () => {
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /@media \(max-height: 800px\) \{ \.wa-saisie \{ gap: 4px; padding-top: 8px; padding-bottom: 8px; \} \.wa-saisie-texte \{ max-height: clamp\(60px, 10vh, 200px\); \}/);
  assert.match(css, /@container \(max-width: 520px\)/);
  assert.match(css, /@media \(max-width: 479px\) \{ \.wa-assistant \{ padding: 0; justify-content: center; \} \.wa-assistant span \{ display: none; \} \}/);
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /"aria-label": tr\("Ouvrir dans WhatsApp"\), title: tr\("Ouvrir dans WhatsApp"\)/, "icône seule : le nom reste lu et en infobulle");
});

test("WA-12 : envoi du voucher dans la conversation, Annuler et Envoyer collés en bas de la fenêtre, aperçu de 220 px au plus", () => {
  const v = lire("src/gestion/js/views/voucher-whatsapp.mjs");
  assert.match(v, /h\("div", \{ class: "barre-modal" \}, h\("button", \{ class: "secondaire", type: "button", onclick: \(\) => fermer\(\) \}, tr\("Annuler"\)\), envoyer\)/);
  assert.match(lire("src/gestion/css/app.css"), /\.wa-voucher \.envoi-apercu img \{ max-height: min\(34vh, 220px\); \}/);
  assert.match(lire("src/gestion/css/app.css"), /\.barre-modal \{ position: sticky; bottom: 0;/);
});

test("WA-14 : carte « Vérifiez dans WhatsApp », les boutons passent à la ligne, rien ne déborde", () => {
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.wa-verifier \.wa-prop-actions \{ position: static; flex-wrap: wrap;/);
  assert.match(css, /\.wa-verifier \.wa-ouvrir \{ flex: 1 1 100%;/);
});

test("WA-06, WA-07, D5 : une rangée de filtres (Toutes, À faire, menu Filtrer), un sens par nombre, « Toutes » sans nombre", async () => {
  const W = await import("../src/gestion/js/whatsapp-calc.mjs");
  const f = [{ valeur: "toutes" }, { valeur: "a_faire" }, { valeur: "etape:nouvelle" }, { valeur: "a_trier" }, { valeur: "secret" }];
  const r = W.rangeeFiltres(f);
  assert.deepEqual(r.principales.map((x) => x.valeur), ["toutes", "a_faire"]);
  assert.deepEqual(r.autres.map((x) => x.valeur), ["etape:nouvelle", "a_trier", "secret"]);
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const nombreDe = \(f\) => \(f\.valeur === "toutes" \? null : nombres\[f\.valeur\] \|\| null\);/);
  // Lot L10 : les entreprises du numéro (clesDuNumero), plus une liste écrite.
  assert.match(vue, /for \(const m of clesDuNumero\(\)\) nombres\[m\] = (?:conversations|actives)\.filter\(\(c\) => dansEntreprise\(c, m\)\)\.length;/, "entreprise : ses conversations, comme une étape");
  assert.match(vue, /"aria-label": tr\("Filtrer par étape ou entreprise"\)/);
  assert.doesNotMatch(lire("src/gestion/css/app.css"), /\.wa-liste \.puces \{ flex-wrap: wrap; overflow: visible; \}/);
});

test("D11 : la colonne de droite reste après une mise à jour sur place sans conversation ouverte (filtre changé)", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  const branche = vue.slice(vue.indexOf("    filAffiche = null;\n"), vue.indexOf("  return racine;\n}\n\n// ---- Mise à jour sur place"));
  assert.ok(branche.indexOf("racine.append(") < branche.indexOf("if (surPlace) return racine;"), "colonne posée avant le retour de la mise à jour sur place");
});

test("WA-11, WA-17, WA-18, WA-22 : étapes entières, cibles de 44 px, bords à 3 pour 1 et survol, message supprimé sans contenu", () => {
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.barre-modal\.wa-choix-entreprise \{ position: static;/);
  assert.match(css, /\.wa-contact-puce, \.wa-nom-bouton, \.wa-lien-fiche, \.wa-fil \.lien, \.wa-fiche \.lien, \.wa-tache a, \.wa-apporteur a \{ min-height: var\(--cible\); \}/);
  assert.match(css, /\.wa-segment, \.wa-fil \.secondaire\.petit, \.wa-fil \.principal\.petit, \.wa-actions-dossier button \{ min-height: var\(--cible\); \}/);
  assert.match(css, /\.wa-fait \{ border-color: var\(--bord-champ\); \}/);
  assert.match(css, /@media \(hover: hover\) \{\n  \.wa \.puce:hover, \.wa-contact-puce:hover, \.wa-filtre-plus:hover \{ background-color: var\(--surface-2\); \}/);
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const medias = !supprime && Array\.isArray\(m\.medias\) \? m\.medias : \[\];/);
  assert.match(vue, /const texte = !supprime && m\.texte/);
  assert.match(lire("src/gestion/js/demo-whatsapp.mjs"), /message\(c, 0\.5, "entrant", null, \{ supprime_le: il_y_a\(0\.2\) \}\);/);
});

test("WA-15 : ouverte depuis une conversation, un seul envoi principal, le reste sous « Autres façons d'envoyer »", () => {
  const v = lire("src/gestion/js/views/voucher-envoi.mjs");
  assert.match(v, /export function envoyerVoucher\(x, \{ avantNavigation = null, depuisConversation = false \} = \{\}\)/);
  assert.match(v, /const unSeulEnvoi = depuisConversation && !!conversation && directOuvert;/);
  assert.match(v, /h\("details", \{ class: "envoi-autres" \}, h\("summary", null, tr\("Autres façons d'envoyer"\)\)/);
  assert.match(v, /libelle: unSeulEnvoi \? tr\("Envoyer dans la conversation"\) : tr\("Envoyer depuis Gestion \(WhatsApp\)"\)/);
  assert.match(lire("src/gestion/js/views/whatsapp.mjs"), /envoyerVoucher\(x, \{ depuisConversation: true \}\);/);
  assert.doesNotMatch(v.slice(v.indexOf("const poserActions")), /actions\.replaceChildren\(\s*boutonConversation\(\)/, "chaque chemin passe par poserActions");
});

test("WA-03 : à partir de 1280 px, le bouton Fermer de la fiche reste caché malgré la règle des liens du fil", () => {
  assert.match(lire("src/gestion/css/app.css"), /\.wa-fil \.wa-fiche \.wa-fiche-fermer \{ display: none; \}/);
});

test("WA-16 : « Noter un paiement » s'ouvre au-dessus de la conversation, montant proposé comme le dossier, mêmes contrôles", async () => {
  const { montantPropose } = await import("../src/gestion/js/views/whatsapp-paiement.mjs");
  assert.equal(montantPropose({ recu: 0, reste: 2400 }, 1000), 1000, "l'acompte qui manque d'abord");
  assert.equal(montantPropose({ recu: 1000, reste: 1400 }, 1000), 1400, "puis le reste");
  assert.equal(montantPropose({ recu: 2400, reste: 0 }, 1000), 0);
  assert.equal(montantPropose(null), 0);
  const p = lire("src/gestion/js/views/whatsapp-paiement.mjs");
  assert.match(p, /arrondi\(montant - Math\.max\(0, r\.reste\)\) > 0 && !\(await confirmer\(/, "au-delà du reste : confirmation");
  assert.match(p, /paiementEnDouble\(paiements, \{ date: dateP\.value, montant \}\)/, "second paiement identique : confirmation");
  assert.match(p, /type: typePaiement\(\{ montant, recu: r\.recu, total: r\.total \}\)/);
  assert.match(p, /acceptationAuPaiement\(d, dateP\.value, false\)/);
  assert.match(p, /modifier\("whatsapp_conversations", conversation\.id, \{ paiement_signale: null \}\)/);
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /onclick: \(\) => noterPaiementDepuis\(c, dossier, p\)/);
  assert.doesNotMatch(vue, /paiement=1/, "on ne quitte plus la conversation");
});

test("WA-23 : un vocal se lit dans la bulle, lien redemandé une fois, place réservée ; vocal fabriqué en démo", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /h\("audio", \{ controls: true, preload: "none", class: "wa-vocal", "aria-label": tr\("Message vocal"\) \}\)/);
  assert.match(vue, /if \(reessai\) return indispo\(tr\("Vocal indisponible"\)\);/);
  assert.match(lire("src/gestion/css/app.css"), /\.wa-vocal-boite \{ display: flex; align-items: center; width: min\(280px, 62vw\); min-height: 54px; \}/);
  assert.match(lire("src/gestion/js/store-local.mjs"), /if \(media && String\(media\.chemin \|\| ""\)\.startsWith\("demo-vocal:"\)\) return vocalDemo\(\);/);
  assert.match(lire("src/gestion/css/app.css"), /\.wa-fil \.wa-fil-tete \.wa-retour \{ display: none; \}/);
});
