// Vague 2 de l'Assistant (29.11.2026) : un essai par fiche de l'audit produit corrigée (AS-01 à AS-14, design D2 à D10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---- AS-01 : demandes d'amélioration réservées à l'organisation éditrice ----------------------------------------------------------
test("AS-01 : l'organisation éditrice suit la règle de organisation_editrice() (compte éditeur, sinon la plus ancienne)", async () => {
  const { organisationEditrice, estEditrice } = await import("../supabase/functions/agent/editrice.js");
  const organisations = [
    { id: "org-b", created_at: "2026-05-01" },
    { id: "org-a", created_at: "2026-01-01" },
  ];
  assert.equal(organisationEditrice({ profils: [], organisations }), "org-a");
  const profils = [{ user_id: "u1", organisation_id: "org-b", plateforme: true, actif: true, created_at: "2026-06-01" }];
  assert.equal(organisationEditrice({ profils, organisations }), "org-b");
  // Un compte éditeur sans organisation ou inactif ne compte pas.
  assert.equal(organisationEditrice({ profils: [{ ...profils[0], actif: false }], organisations }), "org-a");
  assert.equal(organisationEditrice({ profils: [{ ...profils[0], organisation_id: null }], organisations }), "org-a");
  assert.equal(estEditrice("org-b", { profils, organisations }), true);
  assert.equal(estEditrice("org-a", { profils, organisations }), false);
  // Lecture impossible ou organisation inconnue : non, rien de public ne part.
  assert.equal(estEditrice("org-b", null), false);
  assert.equal(estEditrice(null, { profils, organisations }), false);
});

function fauxClaude(reponses) {
  const vus = [];
  return {
    vus,
    beta: {
      messages: {
        stream(p) {
          vus.push(p.tools.map((t) => t.name));
          const r = reponses.shift();
          return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => r };
        },
      },
    },
  };
}

// Refonte du 06.12.2026 : la carte « Amélioration de l'outil » disparaît au profit de Signaler, aussi dans l'organisation éditrice.
test("AS-01 : proposer_amelioration n'est plus envoyé à Claude, éditrice comprise, et un appel est refusé", async () => {
  const { tourner } = await import("../supabase/functions/agent/boucle.js");
  const appel = { type: "tool_use", id: "t1", name: "proposer_amelioration", input: { titre: "x", besoin: "y", changements: ["z"] } };
  const fin = { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: {}, model: "m" };
  for (const editrice of [false, true]) {
    const anthropic = fauxClaude([{ content: [appel], stop_reason: "tool_use", usage: {}, model: "m" }, fin]);
    const gardes = [];
    await tourner({
      anthropic,
      systeme: "s",
      contexte: "",
      messages: [],
      ctx: { editrice, permissions: ["reglages.ecrire", "dossiers.lire"], historique: [], fichiers: [], reglages: {}, charger: async () => [] },
      memo: {},
      garder: async (role, contenu) => gardes.push({ role, contenu }),
      garderCarte: async (c) => ({ id: "c1", ...c }),
      envoyer: async () => {},
      appels: [],
    });
    assert.equal(anthropic.vus[0].includes("proposer_amelioration"), false, `outil envoyé quand editrice=${editrice}`);
    const resultat = gardes.find((g) => g.role === "user").contenu[0];
    assert.match(resultat.content, /outil_non_permis/);
  }
});

test("R372-12 : l'organisation éditrice se lit en une fois (organisation_editrice, migration 156), repli sur les listes sans la 156", async () => {
  const { lireOrganisationEditrice, estEditriceLue } = await import("../supabase/functions/agent/editrice.js");
  const lectures = [];
  const faux = (rpc, listes = {}) => ({
    rpc: async (nom) => (lectures.push(nom), rpc),
    from: (t) => ({ select: () => { lectures.push(t); const r = listes[t] || { data: [], error: null }; return Object.assign(Promise.resolve(r), { eq: () => Promise.resolve(r) }); } }),
  });
  const lue = await lireOrganisationEditrice(faux({ data: "org-b", error: null }));
  assert.deepEqual(lue, { ok: true, organisation: "org-b" });
  assert.deepEqual(lectures, ["organisation_editrice"], "une seule lecture, aucune liste");
  assert.equal(estEditriceLue("org-b", lue), true);
  assert.equal(estEditriceLue("org-a", lue), false);
  lectures.length = 0;
  const repli = await lireOrganisationEditrice(faux({ data: null, error: { code: "PGRST202", message: "absente" } }, { profils: { data: [{ user_id: "u", organisation_id: "org-b", plateforme: true, actif: true, created_at: "2026-01-02" }], error: null }, organisations: { data: [{ id: "org-a", created_at: "2026-01-01" }, { id: "org-b", created_at: "2026-01-02" }], error: null } }));
  assert.deepEqual(repli, { ok: true, organisation: "org-b" }, "sans la 156 : même règle sur les listes");
  assert.deepEqual(lectures, ["organisation_editrice", "profils", "organisations"]);
  const panne = await lireOrganisationEditrice(faux({ data: null, error: { code: "57014", message: "délai" } }));
  assert.equal(panne.ok, false);
  assert.equal(estEditriceLue("org-b", panne), false, "une lecture en échec ne rend jamais éditrice");
  assert.equal(estEditriceLue(null, lue), false);
  for (const f of ["supabase/functions/agent/index.ts", "supabase/functions/ameliorations/index.ts"]) {
    const t = lire(f);
    assert.match(t, /lireOrganisationEditrice\(admin\),/, f);
    assert.doesNotMatch(t, /admin\.from\("organisations"\)\.select\("id, created_at"\)/, `${f} : plus de lecture de toutes les organisations`);
  }
});

test("AS-01 : la fonction « ameliorations » refuse hors de l'organisation éditrice, l'écran le dit, sans prénom dans les statuts", () => {
  const f = lire("supabase/functions/ameliorations/index.ts");
  assert.match(f, /if \(!estEditriceLue\(/);
  assert.match(f, /reserve_editrice/);
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /reserve_editrice: N_\(/);
  assert.doesNotMatch(a, /N_\("Prête, Jérémy relit"\)|N_\("En attente de Jérémy"\)/);
  const i = lire("supabase/functions/agent/index.ts");
  assert.match(i, /const ctx = \{ itineraire, editrice,/);
});

// ---- AS-04 : le choix de fichier caché n'élargit plus la page -------------------------------------------------------------------
test("AS-04 : un champ .visuellement-cache garde 1 px malgré la règle des champs (page de 390 px pour 375 sans la règle)", () => {
  const css = lire("src/gestion/css/app.css");
  const regle = css.match(/input\.visuellement-cache:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)[^{]*\{([^}]*)\}/);
  assert.ok(regle, "règle au moins aussi précise que celle des champs");
  for (const d of ["width: 1px", "min-height: 0", "padding: 0"]) assert.ok(regle[1].includes(d), d);
  // Elle vient après la règle des champs (même spécificité ou plus).
  assert.ok(css.indexOf("input.visuellement-cache:not(") > css.indexOf('input:not([type="checkbox"]):not([type="radio"]), select, textarea {'));
  assert.match(lire("src/gestion/js/views/agent-pieces.mjs"), /type: "file"[^}]*class: "visuellement-cache"/);
});

// ---- AS-03 : chaque exemple de la conversation vide aboutit en démonstration -------------------------------------------------------
test("AS-03 : « pickup at X » se lit X (et non « t X »), un lieu en deux morceaux et « une heure d'attente » sont compris", async () => {
  const { lireCourse } = await import("../src/gestion/js/agent-demo.mjs");
  assert.equal(lireCourse("pickup at Lanta Sand Resort, appointment at City Clinic at 4:00", "2026-11-29").pickup, "Lanta Sand Resort");
  const c = lireCourse("Course samedi : pickup à Hotel Sunset, Klong Dao, rendez-vous à Koh Lanta Hospital à 16:00, une heure d'attente, puis Krabi Airport.", "2026-11-29");
  assert.deepEqual([c.pickup, c.rdv, c.heureRdv, c.attente, c.aeroport], ["Hotel Sunset, Klong Dao", "Koh Lanta Hospital", "16:00", 60, "Krabi International Airport"]);
  // Un rendez-vous nommé sans hôpital : le lieu avant l'heure.
  assert.equal(lireCourse("pickup à Jai Tiki, rendez-vous à Saladan Pier à 10:00", "2026-11-29").rdv, "Saladan Pier");
});

test("AS-03 : les trois exemples de la conversation vide (lieux de la démo) aboutissent : planning, puis une carte de réponse", async () => {
  const { repondreDemo } = await import("../src/gestion/js/agent-demo.mjs");
  const { exempleDe, noterExemples } = await import("../src/gestion/js/exemples.mjs");
  const { REPRISE_ZWALD } = await import("../src/gestion/js/demo-anais.mjs");
  // Lot L3 : l'organisation de démo a les exemples de l'île par ses réglages (reprise), comme etat.mjs les note à l'ouverture.
  noterExemples("demo-organisation", REPRISE_ZWALD.exemples);
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /rendez-vous à \{lieu\} à 16:00[^"]*", \{ hotel: exemple\("hotel"\), lieu: exemple\("rendez_vous"\)/);
  const org = "demo-organisation";
  const course = `Course samedi : pickup à ${exempleDe("hotel", org)}, rendez-vous à ${exempleDe("rendez_vous", org)} à 16:00, une heure d'attente, puis ${exempleDe("aeroport", org)}.`;
  const un = await repondreDemo(course, { aujourdhui: "2026-11-29" });
  assert.ok(un.evenements.some((e) => e.t === "planning"), "la course se calcule");
  const deux = await repondreDemo("vol à 22h30, 2 personnes, 2 valises", { aujourdhui: "2026-11-29", etat: un.etat });
  assert.deepEqual(deux.evenements.filter((e) => e.t === "carte").map((e) => e.carte.genre), ["dossier", "reponse"]);
  const iti = await repondreDemo("Le client demande les horaires et les prix de ses trajets entre ses hôtels : je colle son message.", { aujourdhui: "2026-11-29" });
  const carteIti = iti.evenements.find((e) => e.t === "carte").carte;
  assert.equal(carteIti.genre, "reponse");
  assert.doesNotMatch(carteIti.donnees.message, /\d+\s*(THB|USD|\$)/, "aucun prix inventé");
  const dec = await repondreDemo("Retrouve le dossier de ce client et propose de décaler son pickup.", { aujourdhui: "2026-11-29" });
  const carteDec = dec.evenements.find((e) => e.t === "carte").carte;
  assert.match(carteDec.donnees.message, /is now at 15:00 instead of 15:30/, "plus tôt par défaut");
  // Après une course lue, le décalage part de cette course, plus tard si demandé.
  const dec2 = await repondreDemo("décale le pickup de 15 min plus tard", { aujourdhui: "2026-11-29", etat: un.etat });
  assert.match(dec2.evenements.find((e) => e.t === "carte").carte.donnees.message, /now at 15:45 instead of 15:30/);
});

// ---- AS-11 : la démo répond dans la langue de la personne ----------------------------------------------------------------------
test("AS-11 : en anglais, les phrases, étapes et titres de cartes de la démo sont en anglais ; le message au client aussi", async () => {
  const i18n = await import("../src/gestion/js/i18n.mjs");
  const { repondreDemo } = await import("../src/gestion/js/agent-demo.mjs");
  i18n.forcerLangue("en");
  await i18n.pretLangue();
  try {
    const un = await repondreDemo("Course samedi : pickup à Hotel Sunset, Klong Dao, rendez-vous à Koh Lanta Hospital à 16:00, une heure d'attente, puis Krabi Airport.", { aujourdhui: "2026-11-29" });
    const texte = un.evenements.filter((e) => e.t === "texte").map((e) => e.delta).join("\n");
    assert.match(texte, /To be at Koh Lanta Hospital at 16:00 on Saturday 5 December, pickup at 15:30/);
    assert.match(texte, /To finish, I need the flight time, the number of people and the luggage\./);
    assert.doesNotMatch(texte, /Pour |Arrivée|démonstration/);
    const deux = await repondreDemo("flight at 22:30, 2 people, 2 bags", { aujourdhui: "2026-11-29", etat: un.etat });
    const titres = deux.evenements.filter((e) => e.t === "carte").map((e) => e.carte.titre);
    assert.deepEqual(titres, ["Ride on Saturday 5 December", "Ride plan, price to follow"]);
    assert.ok(deux.evenements.filter((e) => e.t === "etape").every((e) => !/Je /.test(e.texte)));
  } finally {
    i18n.forcerLangue("fr");
  }
});

// ---- AS-08 : la carte dit ce qui manque avant le clic --------------------------------------------------------------------------
test("AS-08 : nom du client et prix hors catalogue manquants sont relevés ; un client connu ou un prix du catalogue ne manquent pas", async () => {
  const { manquesDossier } = await import("../src/gestion/js/agent-calc.mjs");
  const libre = { offre: null, origine_prix: "a_fixer", prix: null, libelle: "A → B" };
  assert.deepEqual(manquesDossier({ client: { nom: "" }, services: [libre, { offre: { id: "p" }, origine_prix: "catalogue", prix: 100 }] }), [{ champ: "nom" }, { champ: "prix", i: 0 }]);
  assert.deepEqual(manquesDossier({ client: { nom: "Client Exemple" }, services: [{ ...libre, prix: 0 }] }), [], "0 est un prix (offert)");
  assert.deepEqual(manquesDossier({ client_id: "c1", client: { nom: "" }, services: [] }), []);
  assert.deepEqual(manquesDossier({ client: { nom: "Client Exemple" }, services: [{ offre: { id: "p" }, origine_prix: "a_fixer", prix: null }] }), [], "une offre du catalogue se chiffre dans la fiche");
});

test("AS-08 : « Compléter » ouvre la fiche sur le champ, la carte sort du compte de « Tout valider », qui confirme avec la liste", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /action = \{ libelle: tr\("Compléter"\), faire: \(\) => ouvrirDossier\(c, \{ champ: manques\[0\] \}\), puis: null \};/);
  assert.match(a, /VALIDABLES\.includes\(c\.genre\) && !aCompleter\(c\)/);
  assert.match(a, /await confirmer\(tr\("Valider ces \{n\} propositions \? \{liste\}\.", /);
  assert.match(a, /getElementById\("dem-nom"\)/);
  assert.match(lire("src/gestion/js/views/demande.mjs"), /id: `dem-\$\{cle\}`/, "le champ du nom garde son identifiant dem-nom");
});

// ---- Brouillon partagé entre appareils (migration 142) -------------------------------------------------------------------------
function stockageMemoire() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
// Une base fictive : l'heure du serveur avance d'une seconde à chaque écriture, l'horloge des postes n'y entre jamais.
function baseFictive() {
  let t = Date.parse("2026-11-29T10:00:00Z");
  const lignes = new Map();
  let hors = false;
  return {
    lignes,
    coupe: (v) => (hors = v),
    depot: {
      async lire() {
        if (hors) throw new Error("hors connexion");
        return [...lignes.values()].map((l) => ({ ...l }));
      },
      async garder({ conversation_id, texte, pieces }) {
        if (hors) throw new Error("hors connexion");
        t += 1000;
        const maj_le = new Date(t).toISOString();
        if (!texte.trim()) lignes.delete(conversation_id || "nouvelle");
        else lignes.set(conversation_id || "nouvelle", { conversation_id, texte, pieces, maj_le });
        return { ok: true, maj_le };
      },
    },
    envoyer: (conv) => lignes.delete(conv), // la prise de l'envoi vide la ligne (même transaction)
  };
}
const appareil = async (base, { horloge }) => {
  const { creerSynchro } = await import("../src/gestion/js/agent-brouillon.mjs");
  const minuteries = [];
  const stockage = stockageMemoire();
  const s = creerSynchro({ depot: base.depot, entiteId: "e1", stockage, maintenant: () => horloge.t, minuteur: (f) => (minuteries.push(f), minuteries.length), annuler: () => {} });
  return { s, stockage, ecouler: async () => { while (minuteries.length) await minuteries.shift()(); } };
};

test("brouillon : la règle de réconciliation (frappe, hors connexion, envoyé ailleurs, plus récent par l'heure du serveur)", async () => {
  const { reconcilier } = await import("../src/gestion/js/agent-brouillon.mjs");
  const d = { texte: "B", maj_le: "2026-11-29T10:00:05.000001+00:00", pieces: 2 };
  assert.equal(reconcilier({ local: "A", enFrappe: true, majServeur: null, distant: d }).action, "ecrire", "la personne écrit : son texte gagne");
  assert.equal(reconcilier({ local: "A", sale: true, distant: d }).action, "ecrire", "modifié hors connexion : écrit");
  assert.deepEqual(reconcilier({ local: "A", majServeur: "2026-11-29T10:00:05+00:00", distant: d }), { action: "prendre", texte: "B", majServeur: d.maj_le, pieces: 2 }, "plus récent à la microseconde");
  assert.equal(reconcilier({ local: "A", majServeur: "2026-11-29T10:00:06+00:00", distant: d }).action, "ecrire", "plus ancien que ma dernière écriture : je réécris");
  assert.equal(reconcilier({ local: "A", majServeur: "2026-11-29T10:00:06+00:00", distant: null }).action, "vider", "disparu de la base après mon écriture : envoyé ailleurs");
  assert.equal(reconcilier({ local: "A", majServeur: null, distant: null }).action, "ecrire", "jamais écrit : à écrire");
  assert.equal(reconcilier({ local: "", distant: null }).action, "garder");
});

test("brouillon : A tape, B l'ouvre ; jamais à chaque touche ; B tape pendant que A écrit ; envoi sur A ; hors connexion ; collègue étanche", async () => {
  const base = baseFictive();
  const horloge = { t: 0 };
  const A = await appareil(base, { horloge });
  const B = await appareil(base, { horloge });
  for (const t of ["C", "Co", "Course samedi"]) A.s.taper("conv1", t, { pieces: 1 });
  assert.equal(base.lignes.size, 0, "rien en base pendant la frappe");
  await A.ecouler();
  assert.equal(base.lignes.get("conv1").texte, "Course samedi", "une écriture après la dernière frappe");
  horloge.t = 10_000;
  const pris = await B.s.relire({ cles: ["conv1"] });
  assert.deepEqual(pris, [{ cle: "conv1", texte: "Course samedi", pieces: 1 }], "B trouve le brouillon de A, avec le nombre de pièces restées sur A");
  // A et B en même temps : B tape, A écrit encore ; la relecture de B ne remplace pas ce qu'il tape.
  B.s.taper("conv1", "Course samedi 16h");
  A.s.taper("conv1", "Course samedi, 2 pers.");
  await A.ecouler();
  assert.deepEqual(await B.s.relire({ enFrappe: () => true, cles: ["conv1"] }), [], "texte en frappe jamais remplacé");
  await B.ecouler();
  assert.equal(base.lignes.get("conv1").texte, "Course samedi 16h", "la dernière écriture gagne en base");
  horloge.t = 30_000;
  assert.equal((await A.s.relire({ cles: ["conv1"] }))[0].texte, "Course samedi 16h", "A reprend la version plus récente au retour");
  // Envoi sur A : la base vide le brouillon ; B, qui l'affichait, le perd au retour.
  A.s.envoye("conv1");
  base.envoyer("conv1");
  horloge.t = 60_000;
  assert.deepEqual(await B.s.relire({ cles: ["conv1"] }), [{ cle: "conv1", texte: "", pieces: 0 }], "B ne garde pas un texte parti");
  // Hors connexion sur A : gardé sur l'appareil, écrit au retour du réseau.
  base.coupe(true);
  A.s.taper("conv2", "Demande hors ligne");
  await A.ecouler();
  assert.equal(base.lignes.has("conv2"), false);
  base.coupe(false);
  horloge.t = 90_000;
  await A.s.relire({ cles: ["conv2"] });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(base.lignes.get("conv2").texte, "Demande hors ligne", "écrit au retour");
  // Sans dépôt (démo, magasin d'avant) : tout reste local, comme avant.
  const { creerSynchro } = await import("../src/gestion/js/agent-brouillon.mjs");
  const local = creerSynchro({ depot: null, entiteId: "e1", stockage: stockageMemoire() });
  local.taper("x", "texte");
  assert.deepEqual(await local.relire(), []);
});

test("brouillon : l'écran l'écrit en différé, le vide à l'envoi, le relit au retour et ne le remplace pas sous le curseur", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /champ\.addEventListener\("input", \(\) => \(synchro\.taper\(cleConv\(\), champ\.value/);
  assert.match(a, /synchro\.envoye\(cle\)/);
  assert.match(a, /document\.visibilityState === "hidden"\) return void synchro\.viderTout\(\)/);
  assert.match(a, /enFrappe: \(cle\) => cle === cleConv\(\) && document\.activeElement === champ/);
  assert.match(a, /if \(!ici \|\| document\.activeElement === champ \|\| !racine\.isConnected\) return;/);
  const m = lire("docs/gestion/migration-142-agent-brouillons.sql");
  assert.match(m, /create policy "brouillon a soi" on agent_brouillons for select to authenticated using \(user_id = auth\.uid\(\)\)/);
  assert.match(m, /perform agent_brouillon_parti\(p_conversation\);/, "l'envoi laisse une trace à son heure (migration 142)");
});

// ---- Fin de réponse : pastille et point de passage unique (migration 143) -------------------------------------------------------
test("pastille : une réponse finie sans écran compte, l'ouverture la fait tomber ; la base ajoute celles d'un autre appareil", async () => {
  const E = await import("../src/gestion/js/agent-envois.mjs");
  E._viderEnvois();
  const vus = [];
  const stop = E.ecouterPastille((n) => vus.push(n));
  const envoi = E.lancerEnvoi({ cle: "conv-p", executer: async () => ({ ok: true }) });
  await envoi.promesse;
  assert.equal(E.pastilleAssistant(), 1);
  assert.equal(E.pastilleAssistant([{ conversation_id: "conv-p" }, { conversation_id: "autre" }]), 2, "même conversation comptée une fois");
  E.oublierEnvoi(envoi);
  assert.equal(E.pastilleAssistant(), 0);
  assert.deepEqual(vus, [1, 0]);
  stop();
});

test("fin de réponse : un seul appel à assistant_signaler_fin, à la fin de l'échange et à la limite de durée, résultat borné", async () => {
  const { resultatFin } = await import("../supabase/functions/agent/reprise.js");
  assert.deepEqual(["ok", "arret", "trop_long", "refus", "credit_epuise", "erreur_api500", undefined].map(resultatFin), ["ok", "arret", "trop_long", "echec", "echec", "echec", "echec"]);
  const { donneesFin } = await import("../supabase/functions/agent/reprise.js");
  const d = donneesFin({ conversationId: "c1", entiteId: "e1", resultat: "ok" });
  assert.deepEqual([d.lien, d.entite, d.resultat, Object.keys(d.textes).sort().join()], ["#/agent/c1", "e1", "ok", "en,fr,th"]); // th = en (lot L16, R421-04)
  const i = lire("supabase/functions/agent/index.ts");
  assert.equal((i.match(/admin\.rpc\("assistant_signaler_fin"/g) || []).length, 1, "un seul point de passage pour la pastille, clé de service (R372-04)");
  assert.equal((i.match(/admin\.rpc\("notifier"/g) || []).length, 1, "la notification par le socle (PR 382)");
  assert.match(i, /p_type: "assistant\.reponse_terminee", p_cible: \{ personnes: \[userId\] \}/);
  assert.match(i, /if \(finSignalee \|\| !conv\) return Promise\.resolve\(\);/);
  assert.match(i, /await liberer\(\);\n\s+statutFin = statut;\n\s+await signalerFin\(statutFin\);/);
  assert.match(i, /liberer\(\), signalerFin\("trop_long"\)/);
  assert.doesNotMatch(i, /webpush|web-push|sendNotification|pushManager/i, "aucun push direct");
  const m = lire("docs/gestion/migration-143-agent-fin-reponse.sql");
  assert.match(m, /revoke all on function assistant_signaler_fin\(uuid, uuid, text\) from public, anon, authenticated;/);
  assert.doesNotMatch(m, /insert into notifications_evenements/, "plus de seconde boîte d'envoi");
});

// ---- AS-05 : Arrêter, Copier -------------------------------------------------------------------------------------------------
test("AS-05 : la boucle s'arrête dès que l'arrêt est lu, sans rien garder de partiel, et le dit", async () => {
  const { tourner } = await import("../supabase/functions/agent/boucle.js");
  let lus = 0;
  let abandonne = false;
  const anthropic = {
    beta: {
      messages: {
        stream() {
          return {
            async *[Symbol.asyncIterator]() {
              for (const t of ["Je ", "calcule ", "la ", "course"]) yield { type: "content_block_delta", delta: { type: "text_delta", text: t } };
            },
            abort: () => (abandonne = true),
            finalMessage: async () => ({ content: [{ type: "text", text: "Je calcule la course" }], stop_reason: "end_turn", usage: {}, model: "m" }),
          };
        },
      },
    },
  };
  const evs = [];
  const gardes = [];
  const r = await tourner({ anthropic, systeme: "s", contexte: "", messages: [], ctx: { permissions: [] }, memo: {}, garder: async (role) => gardes.push(role), garderCarte: async () => null, envoyer: async (e) => evs.push(e), appels: [], arret: async () => ++lus >= 3 });
  assert.equal(r.statut, "arret");
  assert.ok(abandonne, "le flux d'Anthropic est coupé");
  assert.deepEqual(gardes, [], "rien de partiel n'est gardé : « Relancer » repart du message");
  assert.deepEqual(evs.filter((e) => e.t === "erreur"), [{ t: "erreur", erreur: "arret" }]);
});

test("AS-05 : « Arrêter » remplace Envoyer pendant la réponse de cet onglet (base réelle), la fonction pose l'arrêt sans plafond", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /const arretPossible = !!local && local\.conversationId && etat\.store\.mode === "supabase" && !preparation;/);
  assert.match(a, /envoyerBouton\.dataset\.arret \? arreter\(\) : envoyer\(\)/);
  assert.match(a, /arreter: true \}, \(ev\) => ev && ev\.t === "arret" && \(rep = ev\)\)/, "la raison d'un refus est dite");
  assert.match(a, /arret: N_\("Réponse arrêtée\."\)/);
  assert.match(a, /h\("div", \{ class: "agent-gestes" \}, boutonCopier\(texte\), boutonPasBien\(/);
  const i = lire("supabase/functions/agent/index.ts");
  const arret = i.indexOf("if (demande.arreter === true)");
  assert.ok(arret > 0 && arret < i.indexOf("controlerAcces({"), "l'arrêt passe avant le plafond et les limites");
  assert.match(i, /sb\.from\("agent_arrets"\)\.select\("jeton"\)\.eq\("jeton", verrou\.jeton\)/, "sur le jeton de cette réponse seulement");
});

// ---- AS-07, AS-09, AS-10, AS-12, AS-14 ----------------------------------------------------------------------------------------
test("AS-09 : Envoyer grisé sans texte ni fichier ; AS-10 : curseur dans le champ à l'ouverture sur ordinateur", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /envoyerBouton\.disabled = arretPossible \? arretEnVol : occupe \|\| !\(champ\.value\.trim\(\) \|\| pieces\.fichiers\(\)\.length \|\| questionWa\);/);
  assert.match(a, /champ\.addEventListener\("input", \(\) => majEtape\(\)\);/);
  assert.match(a, /piecesSaisie\(\{ change: \(\) => setTimeout\(\(\) => \(majOccupe\(\), majEtape\(\)\), 0\) \}\)/);
  assert.match(a, /matchMedia\("\(hover: hover\) and \(pointer: fine\)"\)\.matches\) requestAnimationFrame\(placerCurseur\);/);
  assert.match(a, /if \(!document\.querySelector\("\.modal-fond, dialog\[open\]"\)\) champ\.focus\(\{ preventScroll: true \}\);/);
  assert.match(a, /racine\.apresInsertion = \(\) => \{\n\s+if \(curseurEnAttente\) placerCurseur\(\);/, "premier affichage : à l'insertion");
});

test("AS-07, AS-12, AS-14 : exemples avec 10 px de marge, pouce de 44 px nommé « Pas bien », croix et « Choisir dans la base » à 44 px, jetons de design", () => {
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.agent-suggestions button \{[^}]*padding: 12px 16px; line-height: 1\.35;/); // pas de 4 px du lot L12 (10 et 14 px ramenés à 12 et 16)
  assert.match(css, /\.agent-joint \.bouton-icone \{ width: var\(--cible\); height: var\(--cible\);/);
  assert.match(css, /\.dsv-titre \.lien \{ min-height: var\(--cible\); \}/);
  assert.match(css, /\.agent-geste \{ width: var\(--cible\); height: var\(--cible\);[^}]*border-radius: var\(--rayon-controle\);/);
  assert.equal((css.match(/--cible:/g) || []).length, 1, "aucun jeton redéclaré");
  const r = lire("src/gestion/js/views/agent-retour.mjs");
  assert.match(r, /"aria-label": tr\("Pas bien"\), title: tr\("Pas bien"\), onclick: \(\) => ouvrir\(\) \}, svgDe\(POUCE_BAS\)\)/);
  assert.doesNotMatch(r, /\}, tr\("Pas bien"\)\);/, "plus de lien texte « Pas bien »");
});

// ---- AS-06 : recherche dans les messages et les cartes ------------------------------------------------------------------------
test("AS-06 : l'extrait marque le mot cherché (casse, accents), comme la recherche de WhatsApp, la liste ajoute les conversations trouvées en base", async () => {
  const { morceauxSurlignes } = await import("../src/gestion/js/whatsapp-relie-calc.mjs");
  assert.deepEqual(morceauxSurlignes("😊 vers l’Aéroport, aéroport", "aeroport").filter((m) => m.trouve).map((m) => m.texte), ["Aéroport", "aéroport"]);
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /morceauxSurlignes\(extrait, q\)\.map\(\(m\) => \(m\.trouve \? h\("mark", null, m\.texte\) : m\.texte\)\)/);
  assert.match(a, /if \(etat\.store\.mode !== "supabase" \|\| q\.length < 3\) return/);
  assert.match(a, /agentEnvoyer\(\{ entite_id: id, chercher: q \}/);
  assert.match(a, /if \(moiAussi !== rechercheServeur \|\| champRecherche\.value\.trim\(\) !== q\) return;/, "une réponse plus ancienne que la frappe est ignorée");
  assert.match(a, /conversations\.length \+ conversationsAutre\.length > 0;/, "le champ dès une conversation");
  const i = lire("supabase/functions/agent/index.ts");
  const c = i.indexOf('if (typeof demande.chercher === "string")');
  assert.ok(c > 0 && c < i.indexOf("controlerAcces({"), "sans plafond ni appel à Claude");
  assert.match(lire("docs/gestion/migration-145-agent-recherche.sql"), /where a\.entite_id = p_entite and b ->> 'type' = 'text'/, "les textes visibles seulement");
});

test("AS-13 : remarques d'un service sans « rien » vide, « Calculer le devis » en lien dans la carte", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /voucher \? h\("p", null, h\("strong", null, tr\("Sur le voucher"\)\), " ", voucher\) : null, interne \? h\("p"/);
  assert.doesNotMatch(a, /interne \|\| tr\("rien"\)/);
  assert.match(lire("src/gestion/css/app.css"), /\.agent-carte \.devis-carte > button \{[^}]*text-decoration: underline;/);
});

test("AS-11 : la langue de l'écran part avec la demande et devient une ligne du contexte (anglais seulement)", async () => {
  const { ligneLangue } = await import("../supabase/functions/agent/reprise.js");
  assert.equal(ligneLangue("fr"), "");
  assert.equal(ligneLangue(undefined), "");
  assert.match(ligneLangue("en"), /Réponds dans la langue de son dernier message .*Titres des cartes compris ; un message au client garde sa règle de langue\./);
  assert.match(lire("src/gestion/js/views/agent.mjs"), /if \(langueActive\(\) === "en"\) corps\.langue = "en";/);
  assert.match(lire("supabase/functions/agent/index.ts"), /const contexteEcran = contexte \+ ligneLangue\(demande\.langue\) \+ \(editrice \? AMELIORATION_PAR_SIGNALER : SANS_AMELIORATION\);[\s\S]*contexte: contexteEcran,/);
});

// ---- Finition : D2, D3, D4, D8, D10 --------------------------------------------------------------------------------------------
test("D2 à D4 : les règles de l'Assistant n'ont plus que les cinq tailles, les trois rayons et la cible de la PR 371", () => {
  const css = lire("src/gestion/css/app.css");
  const regles = css.split("\n").map((l) => /^\s*([^{}@/][^{]*)\{(.*)\}\s*$/.exec(l)).filter((m) => m && m[1].split(",").every((x) => x.includes(".agent")));
  const tailles = new Set(regles.flatMap((m) => [...m[2].matchAll(/font-size: ([^;]+)/g)].map((x) => x[1])));
  const rayons = new Set(regles.flatMap((m) => [...m[2].matchAll(/border-radius: ([^;]+)/g)].map((x) => x[1])));
  assert.deepEqual([...tailles].filter((t) => !/^var\(--texte-(xs|s|m|l|xl)\)$/.test(t)), [], "tailles hors jetons");
  assert.deepEqual([...rayons].filter((r) => !/^(var\(--rayon-(controle|carte|puce)\)|var\(--rayon-carte\) var\(--rayon-carte\) (4px var\(--rayon-carte\)|var\(--rayon-carte\) 4px)|2px)$/.test(r)), [], "rayons hors jetons (la pointe d'une bulle et le surlignage exceptés)");
  for (const sel of [".agent-hypotheses summary", ".agent-fil-liens a", ".agent-whatsapp summary", ".agent-suite-liens a", ".agent-wa-nouvelle"]) assert.match(css, new RegExp(`${sel.replace(/[.*]/g, "\\$&")} \\{[^}]*min-height: var\\(--cible\\)`), sel);
});

test("D8 : menu « … » ancré dès 900 px à la souris, feuille ailleurs ; D10 : l'explication de la conversation vide passe en infobulle", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /bouton && menuAncrePossible\(\) \? menuAncre\(bouton, titre, contenu\) : modal\(titre, contenu, opts\)/);
  assert.match(lire("src/gestion/js/views/agent-menu.mjs"), /matchMedia\("\(min-width: 900px\) and \(hover: hover\) and \(pointer: fine\)"\)/);
  assert.match(a, /explication\("agent-vide", tr\("Une conversation par client\./);
});

// ---- Limite de durée (offre gratuite, 150 s) et WA-05 dans l'Assistant --------------------------------------------------------
test("limite de durée : un appel lent est coupé pendant qu'il coule, sans rien garder de partiel ; 135 s par défaut", async () => {
  const { tourner } = await import("../supabase/functions/agent/boucle.js");
  let t = 0;
  const anthropic = { beta: { messages: { stream: () => ({ async *[Symbol.asyncIterator]() { for (let i = 0; i < 5; i++) ((t += 40_000), yield { type: "content_block_delta", delta: { type: "text_delta", text: "x" } }); }, abort() {}, finalMessage: async () => ({ content: [], stop_reason: "end_turn", usage: {}, model: "m" }) }) } } };
  const evs = [];
  const gardes = [];
  const r = await tourner({ anthropic, systeme: "s", contexte: "", messages: [], ctx: { permissions: [] }, memo: {}, garder: async (x) => gardes.push(x), garderCarte: async () => null, envoyer: async (e) => evs.push(e), appels: [], debut: 0, maintenant: () => t, limiteMur: 135_000 });
  assert.equal(r.statut, "trop_long");
  assert.ok(t < 200_000, "coupé avant la fin du flux");
  assert.deepEqual(gardes, []);
  assert.ok(evs.some((e) => e.t === "erreur" && e.erreur === "trop_long"));
  assert.match(lire("supabase/functions/agent/index.ts"), /Number\(Deno\.env\.get\("AGENT_LIMITE_MUR_MS"\)\) \|\| 135_000/);
});

test("WA-05 : les avertissements de prix de l'Assistant parlent du rôle, plus d'un prénom", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  const textes = [...a.matchAll(/N_\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual(textes.filter((t) => /\bNani\b/.test(t)), []);
});

test("question venue de WhatsApp : gardée pour la visite (deux minutes) et rendue par l'historique, oubliée par « Nouvelle » et à l'envoi", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /if \(!questionWa && gardee && Date\.now\(\) - gardee\.le < 120_000\) questionWa = gardee\.question;/);
  assert.match(a, /questionWa = question \|\| \(mq\.questionWa && Date\.now\(\) - mq\.questionWa\.le < 120_000 \? mq\.questionWa\.question : null\);/);
  assert.match(a, /onclick: \(\) => \(\(nouvelleDemandee = true\), ouvrir\(""\)\)/);
  assert.match(a, /questionWa = null;\n\s+delete memoire\(cle\)\.questionWa;/);
  assert.match(a, /sessionStorage\.removeItem\(CLE_DEMANDE_AGENT\);/, "la demande du stockage reste lue une seule fois");
});

// ---- Magasins et badge (autorisés par l'orchestration le 29.11.2026, périmètre strict) ----------------------------------------
test("magasins : mêmes quatre méthodes et même forme dans la base et la démo, deux tables de plus dans le direct de l'Assistant", () => {
  for (const f of ["src/gestion/js/store-supabase.mjs", "src/gestion/js/store-local.mjs"]) {
    const s = lire(f);
    for (const m of ["agentBrouillons(entiteId)", "agentGarderBrouillon({ entite_id, conversation_id = null, texte = \"\", pieces = 0, frappe_il_y_a_ms = 0 })", "agentReponsesNonVues()", "agentReponseVue("]) assert.ok(s.includes(`async ${m}`), `${f} : ${m}`);
    assert.match(s, /\["agent_conversations", "agent_cartes", "agent_brouillons", "agent_reponses_non_vues"\]/, f);
  }
  const l = lire("src/gestion/js/store-local.mjs");
  assert.match(l, /b\.entite_id === entiteId && b\.user_id === utilisateur\.user_id/, "démo : le brouillon de la personne seulement");
  assert.match(l, /if \(data\.agent_brouillons && !corps\.reprendre\) \{/, "démo : le brouillon part avec l'envoi, comme la base");
  assert.match(l, /if \(!AGENCE && !data\.demo_assistant_v2\) \(semerAssistantV2\(\), \(data\.demo_assistant_v2 = true\)\);/);
});

test("démo : la conversation semée a son échange et l'Assistant est allumé ; app : badge de l'onglet Assistant", async () => {
  const l = lire("src/gestion/js/store-local.mjs");
  assert.match(l, /for \(const e of data\.entites\) if \(data\.reglages && data\.reglages\[e\.id\]\) data\.reglages\[e\.id\]\.agent_ia = true;/);
  assert.match(l, /x\.titre === "Transfert aéroport de Krabi" && !data\.agent_messages\.some/);
  const app = lire("src/gestion/js/app.mjs");
  assert.match(app, /cle: "agent", icone: "assistant", badge: pastilleAssistant\(undefined, \{ entites: entitesPastille\(\) \}\), badgeLibelle: tr\("\{badge\} réponses à lire"/);
  assert.match(app, /ecouterPastille\(\(\) => document\.querySelector\("\.coque"\) && majBadges\(\)\);/);
  const E = await import("../src/gestion/js/agent-envois.mjs");
  E._viderEnvois();
  await E.chargerPastille({ agentReponsesNonVues: async () => [{ conversation_id: "a" }, { conversation_id: "b" }] });
  assert.equal(E.pastilleAssistant(), 2);
  E.pastilleVue("a");
  assert.equal(E.pastilleAssistant(), 1);
  E.pastilleVue("b");
});

// ---- Relecture indépendante de la vague 2 (constats corrigés) ----------------------------------------------------------------
test("relecture 1 : « chercher » et « arreter » passent le contrôle du message (ni texte ni fichier) et arrivent à leur branche", () => {
  const i = lire("supabase/functions/agent/index.ts");
  assert.match(i, /const demandeCourte = typeof demande\.chercher === "string" \|\| demande\.arreter === true;/);
  assert.match(i, /&& !waId && !demandeCourte\) return json\(\{ erreur: "message_invalide" \}, 400\);/);
  assert.ok(i.indexOf("const demandeCourte") < i.indexOf('"message_invalide" }, 400);\n  const conversationId'));
});

test("relecture 2 : une écriture du brouillon partie avant l'envoi n'est pas suivie d'un effacement « maintenant » (la trace de la base la refuse)", async () => {
  const { creerSynchro } = await import("../src/gestion/js/agent-brouillon.mjs");
  const ecrits = [];
  let lacher;
  const depot = { lire: async () => [], garder: (x) => (ecrits.push(x.texte), x.texte ? new Promise((r) => (lacher = () => r({ ok: true, maj_le: "2026-11-29T10:00:00Z" }))) : Promise.resolve({ ok: true, maj_le: "2026-11-29T10:00:01Z" })) };
  const m = new Map();
  const stockage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  const s = creerSynchro({ depot, entiteId: "e", stockage, minuteur: (f) => (f(), 1), annuler: () => {} });
  s.taper("c", "texte envoyé");
  s.envoye("c");
  lacher();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(ecrits, ["texte envoyé"], "aucun effacement derrière : il écraserait un texte tapé depuis sur un autre appareil");
  assert.equal(s._etat("c").sale, false);
});

test("relecture 3 à 9 : hors éditrice une ligne du contexte retire les améliorations ; usage d'un appel coupé compté ; « Tout valider » s'en tient à la liste ; menu fermé au second appui ; recherche sans mélange ; 143 robuste au retour de la 147", async () => {
  const { SANS_AMELIORATION } = await import("../supabase/functions/agent/editrice.js");
  assert.match(SANS_AMELIORATION, /passer par le support, sans entretien ni mention d'un dépôt public/);
  assert.match(lire("supabase/functions/agent/boucle.js"), /if \(partiel && partiel\.usage\) appels\.push\(\{ usage: partiel\.usage, modele: partiel\.model \}\);/);
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /for \(const c of listees\.filter\(\(x\) => encore\.has\(x\.id\)\)\)/);
  assert.match(a, /bouton\.getAttribute\("aria-expanded"\) === "true" && fermerMenu\) return void/);
  assert.match(a, /if \(champRecherche\.value\.trim\(\) !== recherche\.trim\(\)\) trouves = new Map\(\);/);
  assert.match(a, /queueMicrotask\(\(\) => racine\.isConnected && majEtape\(\)\);/, "le champ rempli par le code rallume Envoyer");
});

// ---- « Réessayer » (décision de Jérémy du 29.11.2026 : la nouvelle réponse remplace l'ancienne) ------------------------------------
test("Réessayer : sous la dernière réponse finie (base réelle), refait la réponse comme une reprise après avoir retiré l'ancienne", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /if \(!conv \|\| etat\.store\.mode !== "supabase" \|\| questionWa \|\| !dernier \|\| dernier\.role !== "assistant" \|\| reponseEnCours\(conv\) \|\| !aMoi\(conv, moi\)\) return \[\];/, "seulement dans ses propres conversations (R372-11)");
  assert.match(a, /onclick: \(\) => envoyer\(\{ reprendre: true, reessayer: true \}\)/);
  assert.match(a, /reprendre: true, \.\.\.\(reessayer \? \{ reessayer: true \} : \{\}\)/);
  assert.match(a, /carte_validee: N_\(/);
  const i = lire("supabase/functions/agent/index.ts");
  const r = i.indexOf('if (reprise && demande.reessayer === true)');
  assert.ok(r > i.indexOf("controlerAcces({") && r > i.indexOf("if (prise.jeton) verrou = "), "après les contrôles d'accès et de plafond, et sous la prise (R372-03)");
  assert.match(i, /sb\.rpc\("reessayer_agent_reponse", \{ p_conversation: conv!\.id, p_jeton: verrou\.jeton \}\)/);
  assert.match(i, /if \(remplace \|\| !verrou\) return abandonner\(\{ erreur: "rien_a_reessayer" \}, 409\);/);
  assert.match(lire("docs/gestion/migration-144-agent-arret.sql"), /update agent_cartes set statut = 'ecartee' where conversation_id = p_conversation and cree_le >= m\.cree_le and statut = 'proposee';/);
});

// ---- Relecture de la PR 372 (R372-01 à R372-05) -------------------------------------------------------------------------------
test("R372-01 et 02 : une réponse lue à l'écran ne laisse pas de pastille ; la pastille ne compte que les entreprises affichées", async () => {
  const E = await import("../src/gestion/js/agent-envois.mjs");
  E._viderEnvois();
  await E.chargerPastille({ agentReponsesNonVues: async () => [{ conversation_id: "x", entite_id: "taxi", fini_le: "2026-11-29T10:00:00Z" }, { conversation_id: "y", entite_id: "ztp", fini_le: "2026-11-29T10:00:00Z" }] });
  assert.equal(E.pastilleAssistant(undefined, { entites: ["ztp"] }), 1, "une réponse finie chez Taxi ne compte pas sur l'Assistant de ZTP");
  assert.equal(E.pastilleAssistant(undefined, { entites: ["taxi", "secret"] }), 1);
  E.pastilleVue("x");
  const avant = new Date(Date.now() - 1000).toISOString();
  await E.chargerPastille({ agentReponsesNonVues: async () => [{ conversation_id: "x", entite_id: "taxi", fini_le: avant }] });
  assert.equal(E.pastilleAssistant(), 0, "une relecture partie avant l'effacement en base ne la remet pas");
  const apres = new Date(Date.now() + 1000).toISOString();
  await E.chargerPastille({ agentReponsesNonVues: async () => [{ conversation_id: "x", entite_id: "taxi", fini_le: apres }] });
  assert.equal(E.pastilleAssistant(), 1, "une nouvelle réponse finie après la lecture compte de nouveau");
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /if \(envoi\.conversationId && envoi\.conversationId === \(conv && conv\.id\)\) marquerVue\(envoi\.conversationId\);/);
  assert.match(a, /if \(!id \|\| !racine\.isConnected \|\| document\.visibilityState !== "visible"\) return;/);
  assert.match(a, /if \(dansPastille\(id\)\) marquerVue\(id\);/);
});

test("R372-05 : la conversation neuve porte l'identifiant d'envoi ; un doublon suit la conversation déjà créée", () => {
  const i = lire("supabase/functions/agent/index.ts");
  assert.match(i, /insert\(\{ \.\.\.ligneConv, \.\.\.\(envoiId \? \{ envoi_id: envoiId \} : \{\}\) \}\)/);
  assert.match(i, /if \(c\.error && envoiId && c\.error\.code === "23505"\)/);
  assert.match(lire("docs/gestion/migration-141-agent-envoi-unique.sql"), /create unique index if not exists agent_conversations_envoi_unique on agent_conversations \(user_id, envoi_id\) where envoi_id is not null;/);
});

test("R372-06 et 10 : la limite coupe aussi un flux muet (minuterie) et l'appel arrêté est journalisé ; bouton « … » de 44 px", async () => {
  const { tourner } = await import("../supabase/functions/agent/boucle.js");
  let abandonne = false;
  const anthropic = { beta: { messages: { stream: () => { let reveil; const fin = new Promise((r) => (reveil = r)); return { async *[Symbol.asyncIterator]() { await fin; throw new Error("aborted"); }, abort() { abandonne = true; reveil(); }, finalMessage: async () => ({}) }; } } } };
  const evs = [];
  const r = await tourner({ anthropic, systeme: "s", contexte: "", messages: [], ctx: { permissions: [] }, memo: {}, garder: async () => {}, garderCarte: async () => null, envoyer: async (e) => evs.push(e), appels: [], debut: Date.now(), limiteMur: 30 });
  assert.equal(r.statut, "trop_long");
  assert.ok(abandonne, "le flux muet est coupé par la minuterie");
  assert.ok(evs.some((e) => e.erreur === "trop_long"));
  assert.match(lire("supabase/functions/agent/index.ts"), /signalerFin\("trop_long"\), admin\.from\("assistant_journal"\)\.insert\(ligneArret\)/);
  assert.match(lire("src/gestion/css/app.css"), /\.agent-fil-tete \.bouton-icone \{ min-width: var\(--cible\); min-height: var\(--cible\); \}/);
});

test("brouillon, même règle que WhatsApp (R371-10) : l'âge de la frappe part, jamais l'heure de l'appareil ; une version tapée avant celle de la base ne l'écrase pas", async () => {
  const { creerSynchro, ageFrappe } = await import("../src/gestion/js/agent-brouillon.mjs");
  const m = new Map();
  const stockage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  // Heure réelle (celle de la base) et horloge de l'appareil, en avance de 10 minutes.
  let reel = Date.parse("2026-11-01T10:01:00Z");
  const appareil = () => reel + 10 * 60_000;
  const base = { texte: "tapé ailleurs à 10:05", frappe: Date.parse("2026-11-01T10:05:00Z") };
  const envoyes = [];
  const depot = { lire: async () => [], garder: async (x) => (envoyes.push(x.frappe_il_y_a_ms), reel - x.frappe_il_y_a_ms < base.frappe ? { ok: false, refuse: "plus_recent", texte: base.texte, pieces: 0, maj_le: "2026-11-01T10:05:01Z" } : { ok: true, maj_le: "x" }) };
  const conflits = [];
  // Hors connexion : la minuterie ne part pas.
  const s = creerSynchro({ depot, entiteId: "e", stockage, maintenant: appareil, minuteur: () => 1, annuler: () => {}, surConflit: (cle, c) => conflits.push([cle, c]) });
  s.taper("c", "tapé ici hors connexion à 10:01");
  const tape = appareil();
  reel = Date.parse("2026-11-01T10:06:00Z");
  await s.vider("c");
  assert.deepEqual(envoyes, [5 * 60_000], "l'âge de la frappe (5 minutes) part, pas l'heure de l'appareil (10:11, qui aurait gagné)");
  assert.deepEqual(conflits, [["c", { texteIci: "tapé ici hors connexion à 10:01", texteBase: "tapé ailleurs à 10:05", pieces: 0 }]]);
  assert.equal(stockage.getItem("gestion-agent-brouillon:c"), "tapé ailleurs à 10:05", "la version la plus récente prend la place ici");
  assert.equal(JSON.parse(stockage.getItem("gestion-agent-brouillon-meta:c")).frappe, tape, "l'heure de frappe survit au rechargement");
  assert.equal(ageFrappe(0, 123), 0, "sans heure de frappe connue : âge nul");
  assert.equal(ageFrappe(200, 100), 0, "un âge négatif compte pour zéro");
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /tr\("Remettre le texte de cet appareil"\)/);
  assert.match(a, /tr\("Ce brouillon a été envoyé ou vidé sur un autre appareil\."\)/);
  assert.match(a, /if \(cle !== cleConv\(\) \|\| !racine\.isConnected \|\| document\.activeElement === champ/);
  const l = lire("src/gestion/js/store-local.mjs");
  assert.match(l, /if \(avant && avant\.frappe_le && avant\.frappe_le > frappe\) return \{ ok: false, refuse: "plus_recent"/);
  assert.match(l, /const frappe = new Date\(Date\.parse\(maj_le\) - Math\.max\(0, Number\(frappe_il_y_a_ms\) \|\| 0\)\)\.toISOString\(\);/);
  const sb = lire("src/gestion/js/store-supabase.mjs");
  assert.match(sb, /p_pieces: pieces, p_frappe_il_y_a_ms: frappe_il_y_a_ms \}/);
  assert.match(sb, /\.eq\("entite_id", entiteId\)\.neq\("texte", ""\);/, "une trace n'est jamais montrée");
  const mg = lire("docs/gestion/migration-142-agent-brouillons.sql");
  assert.match(mg, /frappe timestamptz := clock_timestamp\(\) - make_interval\(secs => greatest\(coalesce\(p_frappe_il_y_a_ms, 0\), 0\) \/ 1000\.0\);/, "même calcul que whatsapp_garder_brouillon (136)");
});
