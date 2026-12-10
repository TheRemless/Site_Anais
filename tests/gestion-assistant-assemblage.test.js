// Les lots de l'Assistant assemblés (10.12.2026) : tous les outils arrivent au modèle, et les raccords entre lots tiennent (point corrigé sur la
// carte, aller et retour, carte retenue, relecture). Données inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { executer, outilsDuContexte } from "../supabase/functions/agent/outils.js";
import { controler, servicesDesFaits } from "../supabase/functions/agent/controles.js";
import { remplace } from "../supabase/functions/agent/retenue.js";
import { GENRES_RELUS, sourceDeLEchange } from "../supabase/functions/agent/relecture.js";

const ENT = "11111111-1111-4111-8111-111111111111";
const DROITS = ["dossiers.lire", "dossiers.ecrire", "clients.lire", "clients.ecrire", "clients.fusionner", "partenaires.lire", "partenaires.nets", "finances.voir", "reglages.ecrire", "reglages.gerer"];
const rien = async () => [];
const ctxComplet = () => ({
  entiteId: ENT, permissions: DROITS, reglages: { fonctionnement: "excursions" }, charger: rien,
  lecture: true, lireTable: rien, procedures: [], noterProbleme: async () => ({ ok: true }), simuler: async () => ({ services: [] }), controles: true, retenir: async () => null,
});

test("assemblage : les outils des quatre lots sont envoyés au modèle, une seule fois chacun", () => {
  const noms = outilsDuContexte(ctxComplet()).map((o) => o.name);
  for (const nom of ["simuler_creation", "proposer_dossier", "proposer_reservation", "proposer_modification", "proposer_correction", "proposer_rattachement", "proposer_fusion_clients", "lire_donnees", "consulter_procedure", "proposer_procedure", "noter_probleme", "retenir"])
    assert.ok(noms.includes(nom), `${nom} manque`);
  assert.equal(new Set(noms).size, noms.length, "aucun outil en double");
});

test("assemblage : aucun outil envoyé n'est refusé comme inconnu à l'exécution", async () => {
  const c = ctxComplet();
  for (const nom of ["simuler_creation", "proposer_correction", "proposer_rattachement", "proposer_fusion_clients", "lire_donnees", "consulter_procedure", "proposer_procedure", "noter_probleme"]) {
    const r = await executer(nom, {}, c, { prix: new Set(), heures: new Set(), tapes: new Set(), textes: [], prestataires: [], durees: new Set(), estimations: new Map() });
    assert.notEqual(r.contenu && r.contenu.erreur, "outil_inconnu", nom);
    assert.notEqual(r.contenu && r.contenu.erreur, "outil_non_permis", nom);
  }
});

const ligne = (o) => ({ index: 0, voucher: "transfert", sens: "aller_retour", papier: "voucher", lieu_pickup: "Villa Exemple", depose: "Hotel Plage Exemple", montant: 3000, heure_pickup: "09:00", reglement: "chez_nous", mode_fiche: "", partenaire_id: null, hors_catalogue: false, libelle: "Villa Exemple → Hotel Plage Exemple", entite_id: ENT, ...o });
const carteDossier = (services) => ({ genre: "dossier", donnees: { client: { nom: "" }, services } });
const retour = (lignes) => controler(carteDossier(lignes.map(() => ({ texte: "Private transfer" }))), { services: lignes }, { charger: rien, permissions: DROITS, entiteId: ENT }).then((f) => f.filter((x) => x.code === "retour_absent"));

test("assemblage : un aller-retour sans son retour est relevé, avec le service visé ; deux trajets ne le sont pas", async () => {
  const seul = await retour([ligne({})]);
  assert.equal(seul.length, 1);
  assert.deepEqual(servicesDesFaits(seul), { retour_absent: [0] });
  assert.equal((await retour([ligne({}), ligne({ index: 1, lieu_pickup: "Hotel Plage Exemple", depose: "Villa Exemple" })])).length, 0);
});

test("assemblage : le retour d'un même jour ne remplace jamais l'aller retenu", () => {
  const resa = (de, vers, o = {}) => ({ genre: "reservation", donnees: { dossier_id: "d1", service: { texte: "Private transfer", date: "2026-12-27", offre: { genre: "prestation", id: "p1" }, lieu_pickup: de, vers, sens: "aller_retour", ...o } } });
  assert.equal(remplace(resa("Hotel Plage Exemple", "Villa Exemple"), resa("Villa Exemple", "Hotel Plage Exemple")), false);
  assert.equal(remplace(resa("Villa Exemple", "Hotel Plage Exemple"), resa("Villa Exemple", "Hotel Plage Exemple")), true, "la correction du même trajet remplace toujours");
});

test("assemblage : les cartes de correction sont relues, et les données lues sont données à la relecture", () => {
  assert.ok(GENRES_RELUS.includes("correction"));
  const source = sourceDeLEchange([
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "lire_donnees" }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "pickup 08:30" }] },
    { role: "user", content: "mets la bonne heure" },
  ]);
  assert.match(source.texte, /pickup 08:30/);
});
