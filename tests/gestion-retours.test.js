// tests/gestion-retours.test.js : lot « Signaler, retours et journal d'usage » (06.12.2026). La logique sans écran (retours-calc.mjs), la file locale
// (retours-file.mjs) et l'accès de la démo (retours-local.mjs), qui rejoue les règles des migrations 275 à 277 : qui voit quoi, ce que l'auteur peut
// faire, ce que l'éditeur seul peut faire, le journal éteint tant qu'il n'est pas accepté, la pause, l'effacement, les codes refusés hors liste.
// Données inventées : aucun vrai nom, montant ni numéro.
const test = require("node:test");
const assert = require("node:assert/strict");

const memoire = new Map();
globalThis.localStorage = { getItem: (k) => (memoire.has(k) ? memoire.get(k) : null), setItem: (k, v) => memoire.set(k, String(v)), removeItem: (k) => memoire.delete(k) };
const calc = () => import("../src/gestion/js/retours-calc.mjs");
const codes = () => import("../src/gestion/js/retours-codes.mjs");

test("écran d'une adresse : le code de la liste, « autre » sinon", async () => {
  const { ecranDe } = await calc();
  assert.equal(ecranDe(""), "tableau");
  assert.equal(ecranDe("#/"), "tableau");
  assert.equal(ecranDe("#/dossier/abc?x=1"), "dossier");
  assert.equal(ecranDe("#/dossiers/nouveau"), "nouveau");
  assert.equal(ecranDe("#/banque/2026-12"), "comptabilite");
  assert.equal(ecranDe("#/retours/notes"), "retours");
  assert.equal(ecranDe("#/ecran-inconnu"), "autre");
});

test("les listes de codes : sans doublon, et un code hors liste n'est pas connu", async () => {
  const c = await codes();
  for (const l of [c.ECRANS, c.GESTES, c.TACHES, c.GENRES, c.ISSUES_ASSISTANT]) assert.equal(new Set(l).size, l.length);
  assert.ok(c.codeConnu("ecran", "dossier") && c.codeConnu("geste", "bouton") && c.codeConnu("tache", "encaisser"));
  assert.ok(!c.codeConnu("geste", "Enregistrer le paiement de Dupont") && !c.codeConnu("ecran", "x"));
});

test("masquage : numéros, montants, courriels et noms connus, mais pas un petit nombre ni un mot ordinaire", async () => {
  const { motifMasque, nomsDepuis } = await calc();
  const noms = nomsDepuis([["Exemple Marie", "Hôtel Fictif"]]);
  const m = (t) => t.replace(motifMasque(noms), "#");
  assert.equal(m("Exemple Marie paie 1 500 ou 12 000,50"), "# paie # ou #");
  assert.equal(m("Écrire à marie@exemple.test ou +00 00 000 0000"), "Écrire à # ou #");
  assert.equal(m("Hôtel Fictif, chambre 12"), "#, chambre 12");
  assert.equal(m("les 3 boutons, 2 adultes"), "les 3 boutons, 2 adultes");
  // un mot qui en contient un autre n'est pas masqué
  assert.equal(m("Mariette arrive"), "Mariette arrive");
});

test("texte public d'un ticket : références, numéros, montants, adresses et noms retirés ; ses mots et l'image n'en font pas partie", async () => {
  const { nettoyer, reperer, corpsPublic } = await calc();
  const connus = [["client", "Exemple Marie"], ["hotel", "Hôtel Fictif"]];
  const t = nettoyer("Exemple Marie (EX-2026-0042) de l'Hôtel Fictif doit 1 500, tel +00 00 000 0000, a@b.test", connus);
  assert.ok(!/Marie|Fictif|0042|1 500|234|a@b/.test(t), t);
  assert.equal(reperer("Rien à cacher ici, 2 adultes", connus).length, 0);
  const retour = { passe: "Le bouton est coupé pour Exemple Marie", attendu: "Le voir en entier", gravite: "detail", contexte: { ecran: "dossier", mode: "m", appareil: "tel" }, etapes: [{ genre: "ecran", ecran: "dossier" }], mots: ["MOTS-BRUTS-SECRETS"], image_chemin: "u/x.jpg", titre: "t" };
  const p = corpsPublic(retour, connus);
  assert.ok(!/Marie|SECRETS|x\.jpg/.test(p), p);
  assert.match(p, /Fiche dossier|File page/);
});

test("résumé de secours : ses mots mis au propre, rien d'inventé, bloquant reconnu", async () => {
  const { resumeLocal, titreDe, decouper, questionsLocales, controlerRetour } = await calc();
  const r = resumeLocal({ mots: ["alors euh le bouton il est tout en bas je voudrais qu'il soit en haut"], ou: "Aujourd'hui" });
  assert.match(r.titre, /^Le bouton il est tout en bas/);
  assert.match(r.attendu, /voudrais/);
  assert.equal(r.gravite, "");
  assert.equal(resumeLocal({ mots: ["je ne peux plus envoyer le message"] }).gravite, "bloquant");
  assert.ok(titreDe("x".repeat(200)).length <= 65);
  assert.deepEqual(decouper("court"), { passe: "court", attendu: "" });
  // trois questions au plus, toutes courtes
  const q = questionsLocales("ça marche pas");
  assert.ok(q.length >= 1 && q.length <= 3);
  assert.ok(q.every((x) => x.id && x.q.length < 100));
  assert.equal(controlerRetour({ titre: "", passe: "x" }).champ, "titre");
  assert.equal(controlerRetour({ titre: "t", passe: "" }).champ, "passe");
  assert.equal(controlerRetour({ titre: "t".repeat(91), passe: "x" }).champ, "titre");
  assert.equal(controlerRetour({ titre: "t", passe: "x", gravite: "enorme" }).champ, "gravite");
  assert.equal(controlerRetour({ titre: "t", passe: "x", gravite: "genant" }), null);
});

test("contexte joint : des codes et des mesures, jamais le texte d'un champ ; un écran inconnu devient « autre »", async () => {
  const { contexteRetour } = await calc();
  const c = contexteRetour({ ecran: "nimporte", feuille: "x".repeat(200), entreprise: "Entreprise A", appareil: "bureau", largeur: 1440.4, hauteur: 900, langue: "en", dernierGeste: "pas-un-code" });
  assert.equal(c.ecran, "autre");
  assert.equal(c.feuille.length, 80);
  assert.equal(c.taille, "1440 × 900");
  assert.equal(c.geste, null);
  assert.equal(c.appareil, "bureau");
});

test("mesures du journal : durée habituelle, quart le plus rapide, abandons, minutes perdues", async () => {
  const { aggregerTaches, rangerTaches, minutesPerdues, mediane, quart, dureeCourte } = await calc();
  const t = (type, issue, secondes, touchers = 4, refus = 0) => ({ type, issue, secondes, touchers, refus });
  const g = aggregerTaches([t("encaisser", "fini", 40), t("encaisser", "fini", 20), t("encaisser", "fini", 60), t("encaisser", "abandon", 30, 2, 1), t("voucher", "fini", 10)]);
  const e = g.find((x) => x.type === "encaisser");
  assert.deepEqual([e.fois, e.mediane_s, e.p25_s, e.abandons, e.duree_abandons_s, e.refus], [4, 40, 20, 1, 30, 1]);
  assert.equal(minutesPerdues(e), ((40 - 20) * 4 + 1 * 30) / 60);
  assert.equal(rangerTaches(g, 28)[0].type, "encaisser");
  assert.equal(mediane([]), 0);
  assert.equal(quart([5]), 5);
  assert.equal(dureeCourte(75), "1 min 15");
});

test("file locale : un envoi rejoué ne double rien, cinq éléments au plus, un paquet de journal reste dans ses bornes", async () => {
  const { ajouterALaFile, retirerDeLaFile, decouperPaquets, MAX_FILE } = await calc();
  let f = [];
  for (let i = 0; i < 8; i++) f = ajouterALaFile(f, { id: `r${i}` });
  assert.equal(f.length, MAX_FILE);
  assert.equal(f[0].id, "r3");
  f = ajouterALaFile(f, { id: "r5", v: 2 });
  assert.equal(f.filter((x) => x.id === "r5").length, 1);
  assert.equal(retirerDeLaFile(f, "r5").length, MAX_FILE - 1);
  const e = Array.from({ length: 450 }, (_, i) => ({ i }));
  const paquets = decouperPaquets(e, [], []);
  assert.deepEqual(paquets.map((p) => p.evenements.length), [200, 200, 50]);
  assert.deepEqual(decouperPaquets([], [], []), []);
});

test("la file sur l'appareil : stockage refusé = faux, jamais d'exception ; l'accord gardé ne dit que oui ou non", async () => {
  const { fileRetours, fileJournal, accordLocal } = await import("../src/gestion/js/retours-file.mjs");
  assert.equal(fileRetours.ajouter("u1", { id: "a", retour: { titre: "t" }, image: null }), true);
  assert.equal(fileRetours.lire("u1").length, 1);
  assert.equal(fileRetours.lire("u2").length, 0, "une file par personne");
  fileRetours.retirer("u1", "a");
  assert.equal(fileRetours.lire("u1").length, 0);
  for (let i = 0; i < 60; i++) fileJournal.ajouter("u1", { id: `p${i}` });
  assert.equal(fileJournal.lire("u1").length, 50);
  accordLocal.ecrire("u1", { accepte_le: "2026-12-06", pause_depuis: null });
  const a = accordLocal.lire("u1");
  assert.deepEqual([a.accepte, a.pause], [true, false]);
  assert.deepEqual(Object.keys(a).sort(), ["accepte", "le", "pause"]);
  accordLocal.ecrire("u1", null);
  assert.equal(accordLocal.lire("u1"), null);
});

// ---- La démo : les règles de la base ----
// Chaque appel se fait « comme » la personne : l'état de l'outil est partagé, le wrapper le remet avant chaque geste.
async function acces(moi) {
  const { etat } = await import("../src/gestion/js/etat.mjs");
  const { creerAccesLocal } = await import("../src/gestion/js/retours-local.mjs");
  const reel = creerAccesLocal();
  const poser = () => {
    etat.session = { id: moi.id };
    etat.moi = { user_id: moi.id, nom: moi.nom, super_admin: !!moi.admin, plateforme: !!moi.editeur, actif: true, organisation_id: "org-1" };
    etat.entiteId = "ent-1";
  };
  return Object.fromEntries(Object.entries(reel).map(([k, f]) => [k, typeof f === "function" ? (...a) => (poser(), f(...a)) : f]));
}
const auteurA = { id: "u-a", nom: "Personne A" }, auteurB = { id: "u-b", nom: "Personne B" }, editeur = { id: "u-editeur", nom: "Editeur", editeur: true };
const retour = (id, extra = {}) => ({ id, entite_id: "ent-1", titre: "Titre", passe: "Ce qui se passe", attendu: "", gravite: "genant", ou: "", mots: ["ses mots"], contexte: { ecran: "dossier" }, etapes: [], sans_questions: false, ...extra });

test("démo : chacune ne voit que les siens, l'éditeur voit tout, et lui seul répond ou change l'état", async () => {
  const A = await acces(auteurA);
  const envoye = await A.envoyer(retour("11111111-1111-4111-8111-111111111111"), {});
  assert.ok(envoye.ok);
  assert.equal((await A.envoyer(retour("11111111-1111-4111-8111-111111111111"), {})).ok, true, "même identifiant : rien de plus");
  assert.equal((await A.mesRetours("u-a")).filter((r) => r.id.startsWith("11111111")).length, 1);
  const B = await acces(auteurB);
  assert.ok(!(await B.mesRetours("u-b")).some((r) => r.id.startsWith("11111111")), "la personne B ne voit rien des autres");
  assert.equal(await B.tousLesRetours(), null);
  assert.equal(await B.peutVoir(), false);
  assert.equal((await B.repondre("11111111-1111-4111-8111-111111111111", "x")).erreur, "droit");
  assert.equal((await B.etat("11111111-1111-4111-8111-111111111111", "fait")).erreur, "droit");
  assert.equal((await B.ticket({ retour_id: "11111111-1111-4111-8111-111111111111" })).erreur, "droit");
  // Une administratrice d'agence (administration générale, pas le compte plateforme) : ni les retours des autres, ni la liste des noms (décision du 06.12.2026).
  const admin = await acces({ id: "u-admin", nom: "Administratrice", admin: true });
  assert.equal(await admin.peutVoir(), false);
  assert.equal(await admin.tousLesRetours(), null);
  assert.ok(!(await admin.mesRetours("u-admin")).some((r) => r.id.startsWith("11111111")));
  assert.equal((await admin.noms({ retour_id: "11111111-1111-4111-8111-111111111111" })).erreur, "reserve_editeur");
  assert.equal((await admin.repondre("11111111-1111-4111-8111-111111111111", "x")).erreur, "droit");
  const E = await acces(editeur);
  assert.equal(await E.peutVoir(), true);
  assert.ok((await E.noms({ retour_id: "11111111-1111-4111-8111-111111111111" })).noms);
  assert.ok((await E.tousLesRetours()).some((r) => r.id.startsWith("11111111")));
  assert.ok((await E.repondre("11111111-1111-4111-8111-111111111111", "Corrigé", "fait")).ok);
  assert.equal((await E.repondre("11111111-1111-4111-8111-111111111111", "x".repeat(601))).erreur, "texte");
  const lu = (await A.mesRetours("u-a")).find((r) => r.id.startsWith("11111111"));
  assert.deepEqual([lu.etat, lu.lu_par_auteur, lu.fil.length], ["fait", false, 1]);
  // l'auteur ne retire plus un retour qui a eu une réponse, mais marque « réglé »
  assert.equal((await A.retirer(lu.id)).erreur, "etat");
  assert.ok((await A.regle(lu.id)).ok);
  assert.equal((await B.regle(lu.id)).erreur, "introuvable", "pas celui d'un autre");
  const ticket = await E.ticket({ retour_id: lu.id });
  assert.ok(ticket.ticket.numero > 0);
  // L'éditeur seul supprime un retour.
  assert.equal((await B.supprimer(lu.id)).erreur, "droit");
  assert.ok((await E.supprimer(lu.id)).ok);
  assert.ok(!(await A.mesRetours("u-a")).some((r) => r.id === lu.id));
});

test("démo : « toujours pareil » rouvre, retirer ne marche que sur un retour sans réponse, trop de retours en dix minutes sont refusés", async () => {
  const A = await acces({ id: "u-seul", nom: "Personne C" });
  await A.envoyer(retour("22222222-2222-4222-8222-222222222222"), {});
  assert.ok((await A.retirer("22222222-2222-4222-8222-222222222222")).ok);
  assert.ok(!(await A.mesRetours("u-seul")).some((r) => r.id.startsWith("22222222")));
  let dernier = null;
  for (let i = 0; i < 22; i++) dernier = await A.envoyer(retour(`33333333-3333-4333-8333-${String(i).padStart(12, "0")}`), {});
  assert.equal(dernier.erreur, "trop_de_retours");
});

test("démo : le journal est éteint tant qu'il n'est pas accepté ; pause, reprise et effacement ; un code hors liste refuse tout le paquet", async () => {
  const A = await acces({ id: "u-journal", nom: "Personne D" });
  const paquet = { evenements: [{ cree_le: new Date().toISOString(), ecran: "dossier", genre: "ecran", code: null, appareil: "tel" }], taches: [{ type: "encaisser", issue: "fini", secondes: 30, touchers: 3, refus: 0 }], propositions: [{ issue: "telle" }] };
  assert.deepEqual(await A.usageEnvoyer(paquet), { refuse: "pas_accepte" }, "éteint tant qu'elle n'a pas accepté");
  assert.equal((await A.usageEtat()).lignes.length, 0);
  assert.equal((await A.usagePause(true)).erreur, "pas_accepte");
  await A.usageAccepter();
  assert.equal((await A.usageEnvoyer(paquet)).ok, true);
  assert.equal((await A.usageEtat()).lignes.length, 1);
  await A.usagePause(true);
  assert.deepEqual(await A.usageEnvoyer(paquet), { refuse: "en_pause" });
  assert.ok((await A.usageEtat()).pause_depuis);
  await A.usagePause(false);
  const mauvais = { ...paquet, evenements: [...paquet.evenements, { cree_le: new Date().toISOString(), ecran: "dossier", genre: "geste", code: "Enregistrer le paiement de Dupont", appareil: "tel" }] };
  assert.equal((await A.usageEnvoyer(mauvais)).erreur, "code_inconnu");
  assert.equal((await A.usageEtat()).lignes.length, 1, "rien d'écrit d'un paquet refusé");
  assert.equal((await A.usageEnvoyer({ ...paquet, taches: [{ type: "tout-sauf-un-code", issue: "fini", secondes: 1 }] })).erreur, "code_inconnu");
  await A.usageEffacer();
  const e = await A.usageEtat();
  assert.deepEqual([e.lignes.length, !!e.efface_le, !!e.accepte_le], [0, true, true], "effacé, mais l'accord reste");
  // Éteindre : l'accord est retiré et tout est effacé ; le journal redevient éteint.
  await A.usageEnvoyer(paquet);
  await A.usageRetirer();
  const f = await A.usageEtat();
  assert.deepEqual([f.lignes.length, !!f.accepte_le], [0, false]);
  assert.deepEqual(await A.usageEnvoyer(paquet), { refuse: "pas_accepte" });
});

test("démo : l'éditeur lit la synthèse (pause visible) ; une autre personne n'y a pas droit", async () => {
  const A = await acces({ id: "u-obs", nom: "Personne E" });
  await A.usageAccepter();
  await A.usageEnvoyer({ evenements: [], taches: [{ type: "voucher", issue: "fini", secondes: 20, touchers: 2, refus: 0 }, { type: "voucher", issue: "abandon", secondes: 50, touchers: 4, refus: 1 }], propositions: [{ issue: "main" }] });
  await A.usagePause(true);
  assert.equal((await A.usageSynthese()).erreur, "droit");
  const E = await acces(editeur);
  const s = await E.usageSynthese();
  const v = s.taches.find((x) => x.type === "voucher");
  assert.ok(v && v.fois >= 2 && v.abandons >= 1);
  assert.ok(s.assistant.some((x) => x.issue === "main"));
  assert.ok(s.personnes.some((p) => p.prenom === "Personne" && p.pause_depuis), "la pause se voit chez l'éditeur");
});

// ---- Hors connexion : le retour attend sur l'appareil, repart au retour du réseau, une seule fois ----
test("hors connexion : le retour est gardé, repart au retour du réseau sans doublon ; un refus de la base ne reste pas dans la file", async () => {
  const { etat } = await import("../src/gestion/js/etat.mjs");
  const { envoyerRetour, viderLaFile, enAttente } = await import("../src/gestion/js/retours-envoi.mjs");
  const { fileRetours } = await import("../src/gestion/js/retours-file.mjs");
  const recus = [];
  let reseau = false;
  let refus = null;
  const faux = {
    mode: "supabase",
    retoursAcces: async () => ({
      envoyer: async (r) => {
        if (!reseau) return { erreur: "hors_ligne" };
        if (refus) return { erreur: refus };
        if (!recus.some((x) => x.id === r.id)) recus.push(r);
        return { ok: true, retour: { ...r, etat: "nouveau" } };
      },
    }),
  };
  etat.store = faux;
  etat.session = { id: "u-hors-ligne" };
  globalThis.navigator = { onLine: true };
  const r1 = { id: "r-1", titre: "Un", passe: "p" }, r2 = { id: "r-2", titre: "Deux", passe: "p" };
  assert.equal((await envoyerRetour(r1)).etat, "attente");
  assert.equal((await envoyerRetour(r2)).etat, "attente");
  assert.deepEqual(enAttente().map((x) => x.id), ["r-1", "r-2"]);
  assert.equal(enAttente()[0].etat, "attente");
  // pas encore de réseau : rien ne part, rien ne se perd
  assert.deepEqual((await viderLaFile()).partis, []);
  assert.equal(fileRetours.lire("u-hors-ligne").length, 2);
  reseau = true;
  const { partis } = await viderLaFile();
  assert.deepEqual(partis.map((x) => x.id), ["r-1", "r-2"]);
  assert.equal(fileRetours.lire("u-hors-ligne").length, 0);
  assert.equal((await viderLaFile()).partis.length, 0, "une file vide ne renvoie rien");
  // un envoi rejoué (même identifiant) ne crée rien de plus
  assert.equal((await envoyerRetour(r1)).etat, "envoye");
  assert.equal(recus.length, 2);
  // refus de la base (hors du réseau) : sorti de la file, dit à l'appelant
  reseau = false;
  await envoyerRetour({ id: "r-3", titre: "Trois", passe: "p" });
  reseau = true;
  refus = "trop_de_retours";
  const v = await viderLaFile();
  assert.deepEqual(v.refuses.map((x) => x.id), ["r-3"]);
  assert.equal(fileRetours.lire("u-hors-ligne").length, 0);
  delete globalThis.navigator;
});
