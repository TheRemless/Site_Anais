// La réservation des discussions de l'Assistant (relecture droits du 03.12.2026) : par OUTIL, AVANT la lecture, jamais d'après le résultat.
// Toute panne ferme, aucune n'ouvre. Données inventées. La base réelle : docs/gestion/verif-agent-discussions-reservees.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { DROITS_PAR_OUTIL, droitsAReserver, NOMS_OUTILS_BANQUE, NOMS_OUTILS_COMPTA, NOMS_OUTILS_ECRITURE, NOMS_OUTILS_ARGENT } from "../supabase/functions/agent/banque-lecture.js";
import { executer, memoDepuis, controlerReponse, montantsArgent, APPELS_ARGENT_MAX } from "../supabase/functions/agent/outils.js";
import { creerSourceBanque } from "../supabase/functions/agent/banque-source.js";
import { creerSourceCompta } from "../supabase/functions/agent/compta-source.js";
import { OUTILS_COMPTA, OUTILS_ECRITURE, borner } from "../supabase/functions/agent/compta-lecture.js";

const E1 = "aaaaaaaa-0000-4000-8000-000000000001";
const E2 = "bbbbbbbb-0000-4000-8000-000000000002";
const TOUS = [...new Set(Object.values(DROITS_PAR_OUTIL).flat())];
const entreprises = [{ id: E1, permissions: TOUS, voit_tout: true }, { id: E2, permissions: ["banque.voir", "dossiers.lire"], voit_tout: false }];

test("chaque outil d'argent déclare d'avance ses droits ; un outil sans déclaration fait échouer", () => {
  const outils = [...NOMS_OUTILS_BANQUE, ...NOMS_OUTILS_COMPTA, ...NOMS_OUTILS_ECRITURE];
  assert.deepEqual([...NOMS_OUTILS_ARGENT].sort(), [...outils].sort());
  assert.deepEqual(Object.keys(DROITS_PAR_OUTIL).sort(), [...outils].sort(), "une déclaration par outil, ni plus ni moins");
  assert.deepEqual(OUTILS_COMPTA.map((o) => o.name).sort(), [...NOMS_OUTILS_COMPTA].sort());
  assert.throws(() => droitsAReserver("compta_nouveau", entreprises), /sans déclaration/);
  assert.throws(() => droitsAReserver("constructor", entreprises), /sans déclaration/);
  for (const nom of NOMS_OUTILS_BANQUE) for (const c of ["banque.voir", "salaires.voir", "finances.voir", "partenaires.lire", "partenaires.nets", "dossiers.lire"]) assert.ok(DROITS_PAR_OUTIL[nom].includes(c), `${nom} : ${c}`);
});

test("chaque outil comptable déclare les droits des sorties en attente (nets_sorties_en_attente, migration 255)", () => {
  // La fonction demande « partenaires.nets », « dossiers.lire » et la portée (voit_tout ou ses dossiers), notée par droitsAReserver.
  for (const nom of NOMS_OUTILS_COMPTA) for (const c of ["partenaires.nets", "dossiers.lire"]) assert.ok(DROITS_PAR_OUTIL[nom].includes(c), `${nom} : ${c}`);
});

test("la liste : les droits déclarés que la personne tient, entreprise par entreprise, avec sa portée", () => {
  const l = droitsAReserver("banque_mouvements", entreprises);
  assert.ok(l.includes(`${E1}:salaires.voir`) && l.includes(`${E1}:voit_tout`) && !l.includes(`${E1}:portee`));
  assert.deepEqual(l.filter((x) => x.startsWith(E2)), [`${E2}:banque.voir`, `${E2}:dossiers.lire`, `${E2}:portee`]);
  assert.ok(!droitsAReserver("compta_fiduciaire", entreprises).some((x) => x.endsWith("salaires.voir")), "un outil qui ne rend aucun salaire ne le demande pas");
  assert.deepEqual(droitsAReserver("compta_dus", [{ id: E1, permissions: [], voit_tout: true }]), []);
});

// Des sources espionnes : la moindre lecture est notée.
function espions() {
  const lus = [];
  const lire = (nom) => async () => (lus.push(nom), { resultat: { total: 987654 } });
  const banque = { permis: true, organisation: "ORG" };
  for (const f of ["droits", "comptes", "imports", "mouvements", "rapprochements", "questions", "trouver", "fiches", "netsSortis", "peutBanque"]) banque[f] = lire(f);
  const compta = { permis: true, outils: [...OUTILS_COMPTA, ...OUTILS_ECRITURE], executer: lire("executer"), lies: lire("lies"), cartes: lire("cartes") };
  return { lus, banque, compta };
}
const ENTREE = { action: "noter", question: "Q-202611-aaaaaaa", rang: 1, vue: "", mois: "2026-11", partenaire: "", entreprise: "", recherche: "Bateaux", mouvement: "M-00000000", compte: "", du: "", au: "", montant: "200", sens: "", texte: "", statut: "", date: "", sorte: "", tous: false, nature: "autre", categorie: "" };
const entreeDe = (nom) => (nom === "compta_noter" ? { ...ENTREE, sorte: "net" } : ENTREE);
const pannes = {
  "lecture des droits en panne": { droitsStricts: async () => { throw new Error("permissions_dans : panne"); } },
  "aucun droit lu": { droitsStricts: async () => [] },
  "droits illisibles": { droitsStricts: async () => null },
  "réservation refusée": { reserver: async () => false },
  "réservation en panne": { reserver: async () => { throw new Error("réseau"); } },
  "réservation sans réponse": { reserver: async () => undefined },
  "second lot refusé": { droitsStricts: async () => Array.from({ length: 40 }, (_, i) => ({ id: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, permissions: TOUS, voit_tout: true })), reserver: (() => { let n = 0; return async () => ++n % 2 === 1; })() },
};

test("pour chaque outil d'argent, une panne à chaque étape ne lit rien et ne laisse sortir aucun chiffre", async () => {
  for (const nom of NOMS_OUTILS_ARGENT) {
    for (const [quoi, panne] of Object.entries(pannes)) {
      const { lus, banque, compta } = espions();
      const memo = memoDepuis([]);
      const r = await executer(nom, entreeDe(nom), { permissions: [], banque, compta, droitsStricts: async () => entreprises, reserver: async () => true, ...panne }, memo);
      assert.equal(r.contenu.erreur, "discussion_non_reservee", `${nom}, ${quoi}`);
      assert.deepEqual(lus, [], `${nom}, ${quoi} : rien n'est lu`);
      assert.doesNotMatch(JSON.stringify(r.contenu), /\d{3}/, `${nom}, ${quoi}`);
      assert.equal(memo.internes.size, 0);
    }
    // Et sans panne, la réservation précède la lecture.
    const { lus, banque, compta } = espions();
    await executer(nom, entreeDe(nom), { permissions: [], banque, compta, droitsStricts: async () => entreprises, reserver: async () => (lus.push("reserver"), true) }, memoDepuis([]));
    assert.equal(lus[0], "reserver", `${nom} : réservé avant toute lecture (${lus.slice(0, 3)})`);
  }
});

// Un « sb » où une lecture nommée tombe en panne.
function sbEnPanne(panne) {
  const reponse = (nom, data) => (panne === nom ? { data: null, error: { message: "panne" } } : { data, error: null });
  const table = (nom) => {
    const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, range: () => q, then: (ok) => ok(reponse(nom, nom === "entites" ? [{ id: E1, slug: "a", nom: "A" }] : [])) };
    return q;
  };
  return { from: table, rpc: (nom) => Promise.resolve(reponse(nom, nom === "permissions_dans" ? ["banque.voir"] : true)) };
}

test("sources : une panne des droits lève, elle ne rend jamais « aucun droit »", async () => {
  for (const panne of ["entites", "permissions_dans", "voit_tout"]) await assert.rejects(creerSourceBanque({ sb: sbEnPanne(panne), organisation: "ORG" }).droitsStricts(), new RegExp("panne"), panne);
  for (const panne of ["permissions_dans", "banque_peut"]) await assert.rejects(creerSourceBanque({ sb: sbEnPanne(panne), organisation: "ORG" }).droits(), /panne/, panne);
  for (const panne of ["entites", "permissions_dans", "voit_tout", "banque_peut"]) await assert.rejects(creerSourceCompta({ sb: sbEnPanne(panne), organisation: "ORG" }).entreprises(), /panne/, panne);
  for (const panne of ["banque_devises_cachees"]) await assert.rejects(creerSourceCompta({ sb: { rpc: async (n) => (n === "est_super_admin" ? { data: false, error: null } : { data: null, error: { message: "panne" } }) }, organisation: "ORG" }).devisesCachees(), /panne/, panne);
  assert.equal(await creerSourceCompta({ sb: { rpc: async (n) => (n === "est_super_admin" ? { data: false, error: null } : { data: null, error: { code: "PGRST202", message: "absente" } }) }, organisation: "ORG" }).devisesCachees(), null, "migration 261 pas appliquée : rien n'est vérifiable");
});

test("un résultat long ne perd jamais une entreprise ni un total ; la coupure se dit dans l'entreprise coupée", () => {
  const lignes = (n) => Array.from({ length: n }, (_, i) => ({ client: `Personne Exemple ${i}`, reste: 100 + i, lien: "#/dossier/x".repeat(6) }));
  const r = borner({ entreprises: ["A", "B", "C"].map((e, i) => ({ entreprise: e, clients: { totaux: [{ devise: "THB", reste: 5000 + i }, { devise: "CHF", reste: 1 }], lignes: lignes(i === 2 ? 2 : 60) } })), totaux_par_devise: [{ devise: "THB" }, { devise: "CHF" }], acces_limite: ["x", "y"] }, 6000);
  assert.ok(JSON.stringify(r).length <= 6000);
  assert.deepEqual(r.entreprises.map((e) => e.entreprise), ["A", "B", "C"]);
  assert.deepEqual(r.entreprises.map((e) => e.clients.totaux.length), [2, 2, 2]);
  assert.equal(r.totaux_par_devise.length, 2);
  assert.equal(r.acces_limite.length, 2);
  assert.match(r.entreprises[0].clients.liste_coupee, /Liste raccourcie ici/);
  assert.equal(r.entreprises[2].clients.liste_coupee, undefined, "l'entreprise non coupée ne dit pas l'être");
});

test("au message suivant, un net ou une commission lu plus tôt bloque toujours la réponse au client", () => {
  const historique = [
    { role: "user", content: [{ type: "text", text: "Commissions de novembre ?" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "compta_dus", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "relire avec l'outil" }] },
    { role: "assistant", content: [{ type: "text", text: "Commission 600 THB, net 1 400 THB." }] },
    { role: "user", content: [{ type: "text", text: "Écris au client." }] },
  ];
  const memo = memoDepuis(historique);
  assert.ok(memo.internes.has(600) && memo.internes.has(1400));
  assert.ok(controlerReponse("It is 600 THB and 1,400 THB", { internes: memo.internes }).avertissements.some((a) => a.startsWith("montant_interne")));
  // La lecture est sortie de l'historique chargé : la réservation de la discussion le dit encore.
  assert.ok(memoDepuis(historique.slice(3), { argentLu: true }).internes.has(1400));
  assert.ok(!memoDepuis(historique.slice(3)).internes.has(1400), "une discussion sans argent ne bloque rien de plus");
});

test("un prix de vente et un montant tapé par la personne ne bloquent pas ; le total des commissions, oui ; un résultat démesuré ne part pas", async () => {
  const historique = [
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "compta_dus", input: {} }] },
    { role: "assistant", content: [{ type: "text", text: "Prix 3 500 THB, commission 600 THB." }] },
    { role: "user", content: [{ type: "text", text: "Écris au client que c'est 3500 THB." }] },
  ];
  const memo = memoDepuis(historique);
  assert.ok(!memo.internes.has(3500) && memo.internes.has(600));
  const set = montantsArgent({ commission_total: 900, total_vente: 3500, paye_par_le_client: 480, versements: [{ montant: 480 }], ce_qui_manque: ["il manque 600 THB"], total: 12 }, new Set());
  assert.deepEqual([...set].sort((a, b) => a - b), [600, 900]);
  const gros = borner({ entreprises: Array.from({ length: 60 }, (_, i) => ({ entreprise: `E${i}`, clients: { totaux: Array.from({ length: 6 }, () => ({ devise: "THB", reste: 123456 })), lignes: [{ reste: 1 }] } })) }, 4000);
  assert.deepEqual([gros.erreur, gros.etat, JSON.stringify(gros).length < 400], ["resultat_trop_long", "pas_verifiable", true]);
  const { banque, compta } = espions();
  compta.executer = async () => ({ resultat: { x: "a".repeat(50000) } });
  const r = await executer("compta_dus", ENTREE, { permissions: [], banque, compta, droitsStricts: async () => entreprises, reserver: async () => true }, memoDepuis([]));
  assert.equal(r.contenu.erreur, "resultat_trop_long");
});

test("montants internes : les comptes et le prix de vente n'en sont pas, les montants écrits dans un constat si", () => {
  const set = montantsArgent({ nombre: 3, services: 42, prix_de_vente: 3000, commission_reste: 500, constats: [{ constat: "600 THB notés reçus", montant: 600 }], lignes: [{ solutions: [{ raison: "1 000 THB resteraient" }] }] }, new Set());
  assert.deepEqual([...set].sort((a, b) => a - b), [500, 600, 1000]);
});

test("après une conversation WhatsApp lue, l'argent est fermé dans le même message ; et les lectures par message sont plafonnées", async () => {
  const { lus, banque, compta } = espions();
  const ctx = { permissions: [], banque, compta, droitsStricts: async () => entreprises, reserver: async () => true };
  const memo = memoDepuis([]);
  memo.boiteLue = true;
  assert.equal((await executer("compta_dus", ENTREE, ctx, memo)).contenu.erreur, "argent_ferme_apres_whatsapp");
  assert.deepEqual(lus, []);
  const autre = memoDepuis([]);
  for (let i = 0; i < APPELS_ARGENT_MAX; i++) assert.ok(!(await executer("compta_dus", ENTREE, ctx, autre)).erreur);
  assert.equal((await executer("compta_dus", ENTREE, ctx, autre)).contenu.erreur, "trop_d_appels");
});
