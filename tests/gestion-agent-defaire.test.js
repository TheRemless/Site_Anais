// Défaire une carte de l'Assistant hors argent (refonte du 06.12.2026, migration 271) : ce que l'écran garde à la validation, quand il propose d'annuler, et la copie
// « démonstration » des deux fonctions de la base. La base la prouve sur Postgres (docs/gestion/verif-defaire-cartes.mjs). Données inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defairePourModification, defairePourDossier, peutDefaire, partiAuClient, FENETRE_DEFAIRE_MIN } from "../src/gestion/js/agent-defaire-calc.mjs";
import { agentNoterDefaireLocal, agentMarquerDefaitLocal } from "../src/gestion/js/agent-annulation-local.mjs";

const RES = "11111111-1111-4111-8111-111111111111";
const DOS = "22222222-2222-4222-8222-222222222222";
const il_y_a = (min) => new Date(Date.now() - min * 60000).toISOString();
const modif = (plus = {}) => ({ id: "k", genre: "modification", statut: "validee", donnees: { reservation_id: RES, champ: "heure_pickup", avant: "08:00", valeur: "09:30" }, resultat: { fait_le: il_y_a(5), defaire: { type: "modification", reservation_id: RES, champ: "heure_pickup", avant: "08:00", valeur: "09:30", version: "v2" } }, ...plus });
const dossier = (plus = {}) => ({ id: "k", genre: "dossier", statut: "validee", donnees: {}, resultat: { fait_le: il_y_a(5), defaire: { type: "dossier", dossiers: [{ id: DOS }] } }, ...plus });
const lu = (plus = {}) => ({ reservations: [{ id: RES, dossier_id: DOS, updated_at: "v2", details: {} }], dossiers: [{ id: DOS, ref: "EX-1" }], documents: [], paiements: [], ...plus });

test("défaire : ce que l'écran garde pour une modification, et ce qu'il ne garde pas", () => {
  assert.deepEqual(defairePourModification({ champ: "heure_pickup", avant: "08:00", valeur: "09:30" }, { id: RES, updated_at: "v2" }), { type: "modification", reservation_id: RES, champ: "heure_pickup", avant: "08:00", valeur: "09:30", version: "v2" });
  assert.equal(defairePourModification({ champ: "annulation", avant: "", valeur: "annule" }, { id: RES }), null, "une annulation d'un service se défait depuis la fiche");
  assert.equal(defairePourModification({ champ: "option", avant: "", valeur: "x" }, { id: RES }), null, "une option touche la facture");
  assert.equal(defairePourModification({ champ: "adultes", avant: "2", valeur: "2" }, { id: RES }), null, "rien n'a changé");
  assert.equal(defairePourModification({ champ: "adultes", avant: "2", valeur: "3" }, null), null);
  assert.deepEqual(defairePourDossier([{ id: DOS, ref: "EX-1", client: "ne part pas" }]), { type: "dossier", dossiers: [{ id: DOS }] }, "seulement des identifiants, jamais un nom");
  assert.equal(defairePourDossier([]), null);
  assert.equal(defairePourDossier([1, 2, 3, 4, 5].map((i) => ({ id: `d${i}` }))), null);
});

test("défaire : un champ qui s'ajoute ou se commande ne se défait pas d'un clic ; une facture envoyée depuis bloque", () => {
  for (const champ of ["note_interne", "remarque", "remarque_voucher", "sieges", "sieges_bebe", "sans_siege", "option", "annulation"]) {
    assert.equal(defairePourModification({ champ, avant: "", valeur: "x" }, { id: RES, updated_at: "v2" }), null, champ);
  }
  for (const champ of ["date", "heure_pickup", "lieu_pickup", "adultes", "enfants", "vol", "drop_off", "bagages"]) {
    assert.ok(defairePourModification({ champ, avant: "a", valeur: "b" }, { id: RES, updated_at: "v2" }), champ);
  }
  const envoyee = lu({ documents: [{ dossier_id: DOS, type: "facture", envoye_le: new Date().toISOString().slice(0, 10) }], reservations: [{ id: RES, dossier_id: DOS, updated_at: "v2", details: {} }] });
  assert.equal(peutDefaire(modif(), envoyee).raison, "envoye", "la facture est partie depuis la modification");
  const ancienne = lu({ documents: [{ dossier_id: DOS, type: "facture", envoye_le: "2020-01-01" }], reservations: [{ id: RES, dossier_id: DOS, updated_at: "v2", details: {} }] });
  assert.equal(peutDefaire(modif(), ancienne).ok, true, "une facture envoyée bien avant ne retient pas");
});

test("défaire : une modification se défait tant que la ligne est celle que la carte a écrite et que rien n'est parti", () => {
  assert.deepEqual(peutDefaire(modif(), lu()), { ok: true });
  assert.equal(peutDefaire(modif(), lu({ reservations: [{ id: RES, updated_at: "v3", details: {} }] })).raison, "change", "retouchée depuis");
  assert.equal(peutDefaire(modif(), lu({ reservations: [{ id: RES, updated_at: "v2", details: { pickup_annonce: { le: "x" } } }] })).raison, "envoye", "le rappel de la veille est parti");
  assert.equal(peutDefaire(modif(), lu({ reservations: [{ id: RES, updated_at: "v2", details: { envois: { client: { le: "x" } } } }] })).raison, "envoye", "le voucher est parti");
  assert.equal(peutDefaire(modif(), lu({ reservations: [{ id: RES, updated_at: "v2", details: { voucher_incertain: true } }] })).raison, "envoye", "un envoi incertain compte comme parti");
  assert.equal(peutDefaire(modif(), lu({ reservations: [] })).raison, "absent");
});

test("défaire : après une heure, déjà défaite, ou sans rien de gardé", () => {
  assert.equal(peutDefaire(modif({ resultat: { ...modif().resultat, fait_le: il_y_a(FENETRE_DEFAIRE_MIN + 1) } }), lu()).raison, "delai");
  assert.equal(peutDefaire(modif({ resultat: { ...modif().resultat, fait_le: il_y_a(FENETRE_DEFAIRE_MIN - 1) } }), lu()).ok, true);
  assert.equal(peutDefaire(modif({ resultat: { ...modif().resultat, defait_le: il_y_a(1) } }), lu()).raison, "fait");
  assert.equal(peutDefaire(modif({ resultat: null }), lu()).raison, "inconnu");
  assert.equal(peutDefaire({ id: "k", genre: "reponse", resultat: modif().resultat }, lu()).raison, "inconnu", "une réponse au client ne se défait pas");
  assert.equal(peutDefaire(modif({ genre: "dossier" }), lu()).raison, "inconnu", "le genre de la carte et celui de ce qui est gardé doivent être le même");
});

test("défaire : un dossier créé part à la corbeille tant qu'il n'a ni paiement, ni facture envoyée, ni message parti", () => {
  assert.deepEqual(peutDefaire(dossier(), lu()), { ok: true });
  assert.equal(peutDefaire(dossier(), lu({ dossiers: [] })).raison, "absent");
  assert.equal(peutDefaire(dossier(), lu({ paiements: [{ dossier_id: DOS, montant: 100 }] })).raison, "paiement");
  assert.equal(peutDefaire(dossier(), lu({ documents: [{ dossier_id: DOS, type: "facture", envoye_le: "2026-12-06" }] })).raison, "envoye");
  assert.equal(peutDefaire(dossier(), lu({ documents: [{ dossier_id: DOS, type: "devis", envoye_le: null }] })).ok, true, "un devis préparé et pas envoyé ne retient pas");
  assert.equal(peutDefaire(dossier(), lu({ reservations: [{ id: RES, dossier_id: DOS, details: { envois: { client: { le: "x" } } } }] })).raison, "envoye");
  assert.equal(peutDefaire(dossier(), lu({ reservations: [{ id: "autre", dossier_id: "ailleurs", details: { envois: { client: { le: "x" } } } }] })).ok, true, "le message d'un autre dossier ne retient pas");
  assert.equal(partiAuClient({ details: { pickup_annonce: { le: "x" } } }), true);
  assert.equal(partiAuClient({ details: {} }), false);
  assert.equal(partiAuClient(null), false);
});

test("démonstration : garder de quoi défaire, une fois, par la personne qui a validé, dans la bonne forme", async () => {
  const c = { id: "k", genre: "modification", statut: "validee", decide_par: "u1", decide_le: il_y_a(2), donnees: { reservation_id: RES }, resultat: null };
  const options = { carte: c, utilisateur: { user_id: "u1" }, sauve: () => {} };
  const bon = { type: "modification", reservation_id: RES, champ: "heure_pickup", avant: "08:00", valeur: "09:30", version: "v2" };
  for (const faux of [{ ...bon, type: "dossier" }, { ...bon, reservation_id: "autre-uuid-qui-n-en-est-pas-un-0000000000" }, { ...bon, extra: 1 }, { type: "modification", reservation_id: RES, champ: "x" }, { ...bon, avant: "x".repeat(25000) }]) {
    await assert.rejects(agentNoterDefaireLocal(options, faux), /Réponse invalide/);
  }
  assert.equal((await agentNoterDefaireLocal({ ...options, utilisateur: { user_id: "u2" } }, bon)).raison, "autre");
  assert.equal((await agentNoterDefaireLocal({ ...options, carte: { ...c, statut: "proposee" } }, bon)).raison, "decidee");
  const r = await agentNoterDefaireLocal(options, bon);
  assert.equal(r.ok, true);
  assert.equal((await agentNoterDefaireLocal(options, { ...bon, avant: "07:00" })).deja, true);
  assert.equal(c.resultat.defaire.avant, "08:00", "la première valeur reste");
  assert.equal((await agentMarquerDefaitLocal(options)).ok, true);
  assert.equal((await agentMarquerDefaitLocal(options)).deja, true);
  const vieille = { ...c, resultat: { fait_le: il_y_a(61), defaire: bon } };
  assert.equal((await agentMarquerDefaitLocal({ carte: vieille, sauve: () => {} })).raison, "delai");
  const rep = { id: "r", genre: "reponse", statut: "validee", resultat: null };
  assert.equal((await agentNoterDefaireLocal({ ...options, carte: rep }, { type: "reponse" })).raison, "introuvable");
});
