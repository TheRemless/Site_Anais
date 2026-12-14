// Module Banque en démonstration (01.12.2026) : les mêmes gestes que les fonctions de la migration 206 et la fonction « banque », sur les
// données du navigateur. Les règles qui comptent sont reprises (droits, option, somme des parts, catégorie connue, relevé gardé) ; l'IA
// n'est pas appelée : « Rapprocher avec l'IA » range les propositions de départ de la démo. Un fichier importé en démo est remplacé par le
// relevé inventé du mois choisi (banque-demo.mjs), lu et contrôlé par le vrai code (banque-releve.mjs).
import { partDisparue } from "./compta-local.mjs";
import { tr } from "./i18n.mjs";
import { lireReleve, controlerReleve, lignesReprises, repriseAttendue, empreinteMouvement, bloquants, masquerCompte, resumeReleve, moisPrecedent } from "./banque-releve.mjs";
import { grilleDemo } from "./banque-demo.mjs";
import { phraseDemo } from "./banque-phrase-demo.mjs";
import { attenduFiche } from "./banque-fiches.mjs";

// La démo est publique : elle montre ce que l'outil fait en ligne. Les gestes pas encore en production (pièce par mouvement, phrase traduite,
// dossier du mois) ne paraissent qu'avec « maquette=1 » dans l'adresse.
const MAQUETTE = typeof location !== "undefined" && /[?&]maquette=1/.test(location.search || "");

export const TABLES_BANQUE = ["banque_comptes", "banque_imports", "banque_mouvements", "banque_rapprochements", "banque_questions", "banque_categories", "banque_depenses", "banque_contreparties", "banque_justificatifs"];

export function methodesBanque({ data, sauve, uid, droit, optionPrise, utilisateur }) {
  const peut = (entiteId, code) => optionPrise() && droit(entiteId, code);
  const exiger = (entiteId, code) => {
    if (!peut(entiteId, code)) throw new Error(tr("Droit « {droit} » manquant", { droit: code }));
  };
  const c2 = (x) => Math.round(Number(x) * 100);
  const maintenant = () => new Date().toISOString();
  const d = () => data();
  // Les salaires (mêmes règles que la migration 213) : les mouvements qui en sont, puis ce qui est masqué sans « salaires.voir ».
  const chiffres = (x) => String(x ?? "").replace(/\D/g, "");
  const nom = (x) => String(x ?? "").trim().toUpperCase();
  const partSalaire = (r) => r.cible === "salaire" || r.categorie === "salaires" || (r.cible === "depense" && d().banque_depenses.some((x) => x.id === r.cible_id && x.categorie === "salaires"));
  const mouvementsSalaire = () => {
    // Une fiche annulée marque encore la ligne tant qu'elle n'est pas entièrement expliquée autrement.
    const autrement = (id) => (d().banque_mouvements.find((m) => m.id === id) || {}).statut === "rapproche" && d().banque_rapprochements.some((r) => r.mouvement_id === id && (r.statut === "valide" || r.annulee));
    const directs = new Set((d().paie_fiches || []).filter((f) => f.statut === "emise" || !autrement(f.mouvement_bancaire_id)).map((f) => f.mouvement_bancaire_id).filter(Boolean));
    for (const m of d().banque_mouvements) {
      const parts = d().banque_rapprochements.filter((r) => r.mouvement_id === m.id);
      const sal = parts.filter(partSalaire);
      const expliquee = m.statut === "rapproche" && parts.some((r) => r.statut === "valide" || r.annulee);
      if (sal.length && (sal.some((r) => r.statut !== "refuse" || r.annulee) || !expliquee)) directs.add(m.id);
    }
    const de = (m) => ({ compte_id: m.compte_id, empreinte: m.empreinte, banque: (m.contrepartie || {}).banque || "", compte: chiffres((m.contrepartie || {}).compte), nom: nom((m.contrepartie || {}).nom) });
    const sources = d().banque_mouvements.filter((m) => directs.has(m.id) && m.montant < 0).map(de);
    const personnes = [...sources, ...d().banque_contreparties.filter((k) => k.categorie === "salaires").map((k) => ({ banque: k.banque || "", compte: k.compte || "", nom: nom(k.nom_cle || k.nom) }))];
    const memePersonne = (c) => personnes.some((s) => (c.compte && s.compte === c.compte && (!s.banque || !c.banque || s.banque === c.banque)) || (c.nom && s.nom === c.nom));
    // Le compte écrit sur la fiche d'un salarié, avant tout classement.
    const comptesSalaries = new Set((d().paie_employes || []).map((e) => chiffres(e.compte)).filter(Boolean));
    for (const m of d().banque_mouvements) {
      if (m.montant >= 0 || directs.has(m.id)) continue;
      const c = de(m);
      if (comptesSalaries.has(c.compte) || memePersonne(c) || sources.some((s) => s.compte_id === c.compte_id && s.empreinte === c.empreinte)) directs.add(m.id);
    }
    return directs;
  };
  const voitSalaires = (entiteId) => droit(entiteId, "salaires.voir");
  const masques = () => {
    if (d().entites.every((e) => voitSalaires(e.id))) return new Set();
    const salaires = mouvementsSalaire();
    return new Set(d().banque_mouvements.filter((m) => salaires.has(m.id) && !voitSalaires(m.entite_id)).map((m) => m.id));
  };
  const depensesMasquees = () => {
    if (d().entites.every((e) => voitSalaires(e.id))) return new Set();
    const salaires = mouvementsSalaire();
    const liees = new Set(d().banque_rapprochements.filter((r) => r.cible === "depense" && r.cible_id && salaires.has(r.mouvement_id)).map((r) => r.cible_id));
    return new Set(d().banque_depenses.filter((x) => !voitSalaires(x.entite_id) && (x.categorie === "salaires" || liees.has(x.id))).map((x) => x.id));
  };
  const refusSalaires = () => {
    throw new Error(tr("Droit « {droit} » manquant", { droit: "salaires.voir" }));
  };
  const exigerLigne = (mouvementId) => masques().has(mouvementId) && refusSalaires();
  const exigerPart = (entiteId, part) => (part.cible === "salaire" || part.categorie === "salaires") && !voitSalaires(entiteId) && refusSalaires();
  const recalculer = (mid) => {
    const m = d().banque_mouvements.find((x) => x.id === mid);
    if (!m) return;
    // Comme la base (R407-01) : le dépassement se contrôle même sur une ligne ignorée.
    const explique = d().banque_rapprochements.filter((r) => r.mouvement_id === mid && r.statut === "valide").reduce((t, r) => t + c2(r.montant), 0);
    if (explique > Math.abs(c2(m.montant))) throw new Error(tr("Les parts validées dépassent le montant du mouvement"));
    if (m.statut === "ignore") return;
    if (explique === Math.abs(c2(m.montant))) {
      m.statut = "rapproche";
      for (const r of d().banque_rapprochements) if (r.mouvement_id === mid && r.statut === "propose") r.statut = "refuse";
    } else m.statut = d().banque_rapprochements.some((r) => r.mouvement_id === mid && r.statut === "propose") ? "propose" : "a_expliquer";
  };
  const validerLigne = (r) => {
    const m = d().banque_mouvements.find((x) => x.id === r.mouvement_id);
    // Le sens et le plafond d'une fiche, comme banque_valider_ligne (migration 206) : coalesce(reçu, prévu) pour une commission ou un net.
    if ((["paiement", "commission", "apport", "rembourse_recu", "pret_recu"].includes(r.cible) && m.montant < 0) || (["net", "depense", "salaire", "rembourse_client", "retrait", "pret_rembourse"].includes(r.cible) && m.montant > 0)) throw new Error(tr("Cette sorte de rapprochement ne va pas dans le sens du mouvement"));
    if (["rembourse_client", "rembourse_recu"].includes(r.cible) && r.cible_id) {
      // Comme la migration 216 : un remboursement client vise un remboursement noté (montant négatif) et ne le dépasse pas ; un
      // remboursement reçu d'un partenaire vise un service, sans plafond.
      const fiche = r.cible === "rembourse_client" ? (d().paiements || []).find((x) => x.id === r.cible_id) : (d().reservations_nets || []).find((x) => x.id === r.cible_id);
      if (!fiche) throw new Error(tr(r.cible === "rembourse_client" ? "Paiement introuvable" : "Service introuvable"));
      if (r.cible === "rembourse_client") {
        if (Number(fiche.montant) >= 0) throw new Error(tr("Un remboursement client vise un remboursement noté dans le dossier"));
        const deja = d().banque_rapprochements.filter((x) => x.cible === r.cible && x.cible_id === r.cible_id && x.statut === "valide" && x.id !== r.id).reduce((t, x) => t + c2(x.montant), 0);
        if (deja + c2(r.montant) > Math.abs(c2(fiche.montant))) throw new Error(tr("Cette fiche est déjà rapprochée pour tout son montant"));
      }
      r.cible_entite_id = fiche.entite_id;
    }
    if (["paiement", "commission", "net"].includes(r.cible) && r.cible_id) {
      const val = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
      const n = r.cible === "paiement" ? null : (d().reservations_nets || []).find((x) => x.id === r.cible_id);
      const pai = r.cible === "paiement" ? (d().paiements || []).find((x) => x.id === r.cible_id) : null;
      const total = r.cible === "paiement" ? val((pai || {}).montant) : attenduFiche(r.cible, n);
      const deja = d().banque_rapprochements.filter((x) => x.cible === r.cible && x.cible_id === r.cible_id && x.statut === "valide" && x.id !== r.id).reduce((t, x) => t + c2(x.montant), 0);
      const e = r.cible === "paiement" ? ((d().paiements || []).find((x) => x.id === r.cible_id) || {}).entite_id : (n || {}).entite_id;
      // La devise, comme la base (migration 217) : celle du document du dossier pour un paiement, sinon celle de l'entreprise.
      const docs = pai ? (d().documents || []).filter((x) => x.dossier_id === pai.dossier_id) : [];
      const doc = docs.find((x) => x.type === "facture") || docs.find((x) => x.type === "devis");
      const fiche = String((doc && (doc.contenu || {}).devise) || ((d().reglages || {})[e] || {}).devise || "").toUpperCase();
      const duCompte = String((d().banque_comptes.find((c) => c.id === m.compte_id) || {}).devise || "").toUpperCase();
      if (fiche && duCompte && fiche !== duCompte) throw new Error(tr("Cette fiche est dans une autre devise que le compte"));
      if (total !== null && !deja && c2(r.montant) > Math.abs(c2(total))) throw new Error(tr("Ce montant dépasse celui de la fiche"));
      if (total !== null && deja + c2(r.montant) > Math.abs(c2(total))) throw new Error(tr("Cette fiche est déjà rapprochée pour tout son montant"));
      if (e) r.cible_entite_id = e;
    }
    if (r.cible === "depense" && r.cible_id) {
      // Une dépense existante ne s'explique pas au-delà de son montant, tous mouvements confondus (R407-03).
      const dep = d().banque_depenses.find((x) => x.id === r.cible_id && !x.annule_le);
      if (!dep) throw new Error(tr("Dépense introuvable"));
      const deja = d().banque_rapprochements.filter((x) => x.cible === "depense" && x.cible_id === dep.id && x.statut === "valide" && x.id !== r.id).reduce((t, x) => t + c2(x.montant), 0);
      if (deja + c2(r.montant) > c2(dep.montant)) throw new Error(tr("Cette fiche est déjà rapprochée pour tout son montant"));
    }
    if (r.cible === "depense" && !r.cible_id) {
      if (!d().banque_categories.some((c) => c.cle === r.categorie && c.actif)) throw new Error(tr("Catégorie inconnue"));
      const compte = d().banque_comptes.find((c) => c.id === m.compte_id);
      const dep = { id: uid(), cree_le: maintenant(), organisation_id: m.organisation_id, entite_id: m.entite_id, date: m.date, montant: Number(r.montant), devise: compte.devise, categorie: r.categorie, libelle: r.libelle || m.description, fournisseur: (m.contrepartie || {}).nom || "", note: "", moyen: "banque", piece: null, annule_le: null, rapprochement_id: r.id };
      d().banque_depenses.push(dep);
      r.cible_id = dep.id;
    }
    // Comme l'index banque_rapprochements_unique (migration 205), message brut compris : une fiche ne se lie qu'une fois au même mouvement.
    if (r.cible_id && d().banque_rapprochements.some((x) => x.id !== r.id && x.mouvement_id === r.mouvement_id && x.cible === r.cible && x.cible_id === r.cible_id && x.statut === "valide")) throw new Error('duplicate key value violates unique constraint "banque_rapprochements_unique"');
    r.statut = "valide";
    r.decide_le = maintenant();
    r.decide_par = utilisateur().user_id;
    const a = r.apprendre || {};
    const cp = m.contrepartie || {};
    if (a.genre && (cp.compte || cp.nom)) {
      const cle = cp.compte ? (k) => k.compte === cp.compte && k.banque === (cp.banque || "") : (k) => !k.compte && k.nom_cle === String(cp.nom).toUpperCase();
      const k = d().banque_contreparties.find(cle);
      // Comme en base : l'apprentissage d'une autre ligne n'écrase pas ce qu'on sait d'une personne salariée.
      // Ni n'apprend une personne « salaires » à la place de qui voit les salaires.
      if ((a.categorie === "salaires" || (k && k.categorie === "salaires")) && !voitSalaires(m.entite_id)) return;
      // Comme la migration 360 : qui, exactement, lu sur les fiches des parts validées quand elles désignent toutes la même personne.
      // Deux personnes différentes : personne (null efface ce qui était retenu) ; aucune : ce qui était reste.
      const client = a.genre === "client" ? a.client_id || seulDe(m.id, ["paiement", "rembourse_client"], (p) => clientDuPaiement(p.cible_id)) : null;
      const partenaire = a.genre === "partenaire" ? a.partenaire_id || seulDe(m.id, ["net", "commission", "rembourse_recu"], (p) => partenaireDuNet(p.cible_id)) : null;
      if (k) Object.assign(k, { genre: a.genre, client_id: client === false ? null : client || (k.genre === a.genre ? k.client_id : null), partenaire_id: partenaire === false ? null : partenaire || (k.genre === a.genre ? k.partenaire_id : null), categorie: a.categorie || "", vu_fois: k.vu_fois + 1, dernier_le: maintenant() });
      else d().banque_contreparties.push({ id: uid(), organisation_id: m.organisation_id, banque: cp.banque || "", compte: cp.compte || "", nom_cle: cp.compte ? "" : String(cp.nom).toUpperCase(), nom: cp.nom || "", genre: a.genre, client_id: client || null, partenaire_id: partenaire || null, categorie: a.categorie || "", libelle: a.libelle || "", vu_fois: 1, dernier_le: maintenant() });
    }
  };

  // Annuler un relevé, comme banque_import_annuler_interne (migration 206) : ses rapprochements refusés, ses questions closes, les dépenses
  // créées par ses validations annulées si aucun rapprochement valide d'un autre relevé ne les cite ; au remplacement (`nouveau`), une
  // dépense avec pièce ou note reste et se repropose sur la ligne de même empreinte du nouveau relevé.
  const annulerReleve = (i, nouveau) => {
    if (i.statut !== "garde") return;
    i.statut = "annule";
    const ids = new Set(d().banque_mouvements.filter((m) => m.import_id === i.id).map((m) => m.id));
    for (const dep of d().banque_depenses.filter((x) => !x.annule_le && x.rapprochement_id)) {
      const r = d().banque_rapprochements.find((x) => x.id === dep.rapprochement_id);
      if (!r || !ids.has(r.mouvement_id)) continue;
      if (d().banque_rapprochements.some((x) => x.cible === "depense" && x.cible_id === dep.id && x.statut === "valide" && !ids.has(x.mouvement_id))) continue;
      if (!nouveau || !(dep.piece || String(dep.note || "").trim())) {
        dep.annule_le = maintenant();
        continue;
      }
      const ancien = d().banque_mouvements.find((m) => m.id === r.mouvement_id);
      const ligne = d().banque_mouvements.filter((m) => m.import_id === nouveau.id && m.empreinte === ancien.empreinte && m.montant < 0).sort((a, b) => a.rang - b.rang)[0];
      // Comme la migration 360 : une ligne ignorée ou déjà expliquée ne reçoit plus de proposition.
      if (!ligne || ligne.statut === "ignore" || ligne.statut === "rapproche") continue;
      const explique = d().banque_rapprochements.filter((x) => x.mouvement_id === ligne.id && x.statut === "valide").reduce((t, x) => t + c2(x.montant), 0);
      if (Math.min(c2(r.montant), Math.abs(c2(ligne.montant))) > Math.abs(c2(ligne.montant)) - explique) continue;
      d().banque_rapprochements.push({ id: uid(), organisation_id: ligne.organisation_id, entite_id: ligne.entite_id, mouvement_id: ligne.id, lot: uid(), cible: "depense", cible_id: dep.id, montant: Math.min(Number(r.montant), Math.abs(ligne.montant)), categorie: dep.categorie, libelle: dep.libelle, apprendre: {}, origine: "regle", confiance: 90, raison: "Dépense du relevé remplacé, avec sa pièce ou sa note.", statut: "propose", propose_le: maintenant() });
      if (ligne.statut === "a_expliquer") ligne.statut = "propose";
    }
    // « annulee » : ce que la base marque dans la raison, pour qu'un relevé annulé garde ce qui était (masquage des salaires).
    for (const r of d().banque_rapprochements) if (ids.has(r.mouvement_id) && r.statut !== "refuse") Object.assign(r, { statut: "refuse", annulee: true });
    for (const q of d().banque_questions) if (q.import_id === i.id && q.statut === "ouverte") q.statut = "close";
  };

  const reprendre = (ancien, nouveau, lus) => {
    const vieilles = d().banque_mouvements.filter((m) => m.import_id === ancien.id);
    const parRang = new Map(d().banque_mouvements.filter((m) => m.import_id === nouveau.id).map((m) => [m.rang, m]));
    const salaires = mouvementsSalaire();
    const passe = new Map();
    for (const [id, rang] of lignesReprises(vieilles, lus)) {
      const v = vieilles.find((m) => m.id === id);
      const n = parRang.get(rang);
      passe.set(id, n.id);
      Object.assign(n, { statut: v.statut, note: v.note });
      for (const f of d().paie_fiches || []) if (f.mouvement_bancaire_id === id) f.mouvement_bancaire_id = n.id;
      for (const r of d().banque_rapprochements) {
        if (r.mouvement_id !== id) continue;
        if (r.statut === "refuse" && d().banque_depenses.some((x) => x.rapprochement_id === r.id)) continue;
        r.mouvement_id = n.id;
      }
      // L'ancienne ligne de salaire reste masquée.
      if (salaires.has(id)) d().banque_rapprochements.push({ id: uid(), organisation_id: v.organisation_id, entite_id: v.entite_id, mouvement_id: id, lot: uid(), cible: "salaire", cible_id: null, montant: Math.abs(v.montant), categorie: "", libelle: "", apprendre: {}, origine: "regle", raison: "Ligne reprise par le relevé qui remplace", statut: "refuse", annulee: true, propose_le: maintenant() });
    }
    for (const q of d().banque_questions) {
      if (q.import_id !== ancien.id || q.statut === "close" || !q.mouvements.every((x) => passe.has(x))) continue;
      Object.assign(q, { import_id: nouveau.id, mouvements: q.mouvements.map((x) => passe.get(x)) });
    }
  };

  const clientDuPaiement = (id) => {
    const p = (d().paiements || []).find((x) => x.id === id);
    return ((d().dossiers || []).find((x) => p && x.id === p.dossier_id) || {}).client_id || null;
  };
  const partenaireDuNet = (id) => {
    const n = (d().reservations_nets || []).find((x) => x.id === id);
    return ((d().reservations || []).find((x) => n && x.id === n.reservation_id) || {}).partenaire_id || null;
  };
  const seulDe = (mouvementId, cibles, qui) => {
    const vus = new Set(d().banque_rapprochements.filter((r) => r.mouvement_id === mouvementId && r.statut === "valide" && cibles.includes(r.cible)).map(qui).filter(Boolean));
    return vus.size === 1 ? [...vus][0] : vus.size ? false : null;
  };

  // Les fiches qui relient un document de Gestion aux parts des mouvements du mois.
  const contexteJustif = (ids) => {
    const parts = d().banque_rapprochements.filter((r) => ids.has(r.mouvement_id) && r.statut === "valide" && r.cible_id);
    const vise = new Set(parts.map((r) => r.cible_id));
    const nets = (d().reservations_nets || []).filter((n) => vise.has(n.id));
    const resa = new Set(nets.map((n) => n.reservation_id));
    const paiements = (d().paiements || []).filter((p) => vise.has(p.id));
    const dossiers = new Set(paiements.map((p) => p.dossier_id));
    return {
      nets,
      paiements,
      factures: (d().fiduciaire_factures || []).filter((f) => resa.has(f.reservation_id)),
      documents: (d().documents || []).filter((x) => dossiers.has(x.dossier_id)).map(({ id, dossier_id, type, numero }) => ({ id, dossier_id, type, numero })),
      fiches: (d().paie_fiches || []).filter((f) => ids.has(f.mouvement_bancaire_id)).map(({ id, numero, statut, mouvement_bancaire_id }) => ({ id, numero, statut, mouvement_bancaire_id })),
    };
  };

  const RPC = {
    banque_valider({ p_lots }) {
      const lignes = d().banque_rapprochements.filter((r) => p_lots.includes(r.lot) && r.statut === "propose");
      for (const r of lignes) exiger(r.entite_id, "banque.rapprocher");
      for (const r of lignes) (exigerPart(r.entite_id, r), exigerLigne(r.mouvement_id));
      for (const r of lignes) validerLigne(r);
      for (const id of new Set(lignes.map((r) => r.mouvement_id))) recalculer(id);
      return lignes.length;
    },
    banque_refuser({ p_lots }) {
      const lignes = d().banque_rapprochements.filter((r) => p_lots.includes(r.lot) && r.statut === "propose");
      for (const r of lignes) exiger(r.entite_id, "banque.rapprocher");
      for (const r of lignes) (exigerPart(r.entite_id, r), exigerLigne(r.mouvement_id));
      for (const r of lignes) r.statut = "refuse";
      for (const id of new Set(lignes.map((r) => r.mouvement_id))) recalculer(id);
      return lignes.length;
    },
    banque_classer({ p_mouvement, p_parts }) {
      const m = d().banque_mouvements.find((x) => x.id === p_mouvement);
      if (!m) throw new Error(tr("Mouvement introuvable"));
      exiger(m.entite_id, "banque.rapprocher");
      if ((d().banque_imports.find((i) => i.id === m.import_id) || {}).statut !== "garde") throw new Error(tr("Relevé annulé ou remplacé"));
      if (m.statut === "ignore") throw new Error(tr("Mouvement ignoré : le rouvrir avant de le classer"));
      exigerLigne(m.id);
      for (const p of p_parts) {
        // Comme la contrainte de la migration 205, message brut compris (l'écran le rend lisible : refusLisible).
        if (["paiement", "net", "commission"].includes(p.cible) && !p.cible_id) throw new Error('new row for relation "banque_rapprochements" violates check constraint "banque_rapprochements_check"');
        exigerPart(m.entite_id, p);
        if (p.cible === "depense" && p.cible_id && depensesMasquees().has(p.cible_id)) refusSalaires();
      }
      const lot = uid();
      const avant = d().banque_rapprochements.length;
      const total = p_parts.reduce((t, p) => t + c2(p.montant ?? (p_parts.length === 1 ? Math.abs(m.montant) : 0)), 0);
      const deja = d().banque_rapprochements.filter((r) => r.mouvement_id === m.id && r.statut === "valide").reduce((t, r) => t + c2(r.montant), 0);
      if (total + deja > Math.abs(c2(m.montant))) throw new Error(tr("Les parts validées dépassent le montant du mouvement"));
      for (const p of p_parts) {
        const r = { id: uid(), organisation_id: m.organisation_id, entite_id: m.entite_id, mouvement_id: m.id, lot, cible: p.cible, cible_id: p.cible_id || null, montant: Number(p.montant ?? Math.abs(m.montant)), categorie: p.categorie || "", libelle: p.libelle || "", apprendre: p.apprendre || {}, origine: "personne", confiance: null, raison: "", statut: "propose", propose_le: maintenant() };
        d().banque_rapprochements.push(r);
        try {
          validerLigne(r);
        } catch (e) {
          d().banque_rapprochements.length = avant;
          throw e;
        }
      }
      recalculer(m.id);
      return lot;
    },
    // Comme banque_redecouper (migration 261) : ce qui est libre d'abord, puis les parts sans fiche que la personne a vues ; les vraies parts ne bougent pas.
    banque_redecouper({ p_mouvement, p_vu, p_parts }) {
      const change = () => new Error("compta_change");
      const m = d().banque_mouvements.find((x) => x.id === p_mouvement);
      if (!m) throw new Error(tr("Mouvement introuvable"));
      exiger(m.entite_id, "banque.rapprocher");
      exigerLigne(m.id);
      const siennes = d().banque_rapprochements.filter((r) => r.mouvement_id === m.id && r.statut === "valide");
      if (m.statut === "ignore" || (d().banque_imports.find((i) => i.id === m.import_id) || {}).statut !== "garde" || siennes.length !== p_vu.length) throw change();
      const prises = p_vu.map((v) => {
        const r = siennes.find((x) => x.id === v.id);
        if (!r || c2(r.montant) !== c2(v.montant)) throw change();
        const pris = c2(v.prendre);
        if (pris && !((["autre", "rembourse_recu", "erreur"].includes(r.cible) && !r.cible_id) || partDisparue(d(), r))) throw new Error(tr("Cette part explique déjà une fiche : elle ne se redécoupe pas"));
        return [r, pris];
      });
      const besoin = p_parts.reduce((t, p) => t + c2(p.montant), 0);
      const libre = Math.abs(c2(m.montant)) - siennes.reduce((t, r) => t + c2(r.montant), 0);
      if (prises.reduce((t, [, p]) => t + p, 0) !== Math.max(0, besoin - libre)) throw change();
      for (const [r, pris] of prises) if (pris) pris === c2(r.montant) ? (r.statut = "refuse") : (r.montant = (c2(r.montant) - pris) / 100);
      const lot = uid();
      for (const p of p_parts) {
        const r = { id: uid(), organisation_id: m.organisation_id, entite_id: m.entite_id, mouvement_id: m.id, lot, cible: p.cible, cible_id: p.cible_id, montant: Number(p.montant), categorie: "", libelle: "", apprendre: {}, origine: "personne", statut: "propose", propose_le: maintenant() };
        d().banque_rapprochements.push(r);
        validerLigne(r);
      }
      recalculer(m.id);
      return lot;
    },
    banque_ignorer({ p_mouvement, p_note }) {
      const m = d().banque_mouvements.find((x) => x.id === p_mouvement);
      exiger(m.entite_id, "banque.rapprocher");
      if ((d().banque_imports.find((i) => i.id === m.import_id) || {}).statut !== "garde") throw new Error(tr("Relevé annulé ou remplacé"));
      exigerLigne(m.id);
      if (d().banque_rapprochements.some((r) => r.mouvement_id === m.id && r.statut === "valide")) throw new Error(tr("Mouvement déjà rapproché"));
      m.statut = "ignore";
      m.note = p_note || "";
      for (const r of d().banque_rapprochements) if (r.mouvement_id === m.id && r.statut === "propose") r.statut = "refuse";
    },
    banque_rouvrir({ p_mouvement }) {
      const m = d().banque_mouvements.find((x) => x.id === p_mouvement);
      exiger(m.entite_id, "banque.rapprocher");
      if ((d().banque_imports.find((i) => i.id === m.import_id) || {}).statut !== "garde") throw new Error(tr("Relevé annulé ou remplacé"));
      exigerLigne(m.id);
      for (const r of d().banque_rapprochements) if (r.mouvement_id === m.id && r.statut === "valide") r.statut = "refuse";
      m.statut = "a_expliquer";
      m.note = "";
      recalculer(m.id);
    },
    banque_repondre({ p_question, p_reponse }) {
      const q = d().banque_questions.find((x) => x.id === p_question);
      exiger(q.entite_id, "banque.rapprocher");
      if (!droit(q.entite_id, "finances.voir")) throw new Error(tr("Droit « {droit} » manquant", { droit: "finances.voir" }));
      if (q.statut !== "ouverte") throw new Error(tr("Question déjà répondue ou close"));
      q.mouvements.forEach(exigerLigne);
      Object.assign(q, { statut: "repondue", reponse: String(p_reponse).trim(), repondu_le: maintenant(), repondu_par: utilisateur().user_id });
    },
    banque_contrepartie_oublier({ p_id }) {
      const i = d().banque_contreparties.findIndex((k) => k.id === p_id);
      const k = d().banque_contreparties[i];
      const ent = k && d().entites.find((e) => e.organisation_id === k.organisation_id && peut(e.id, "banque.rapprocher"));
      if (!ent) exiger(null, "banque.rapprocher");
      if (k.categorie === "salaires" && !voitSalaires(ent.id)) refusSalaires();
      d().banque_contreparties.splice(i, 1);
    },
    banque_import_annuler({ p_import }) {
      const i = d().banque_imports.find((x) => x.id === p_import);
      exiger(i.entite_id, "banque.rapprocher");
      annulerReleve(i, null);
    },
    banque_depense_enregistrer({ p }) {
      const ancienne = p.id ? d().banque_depenses.find((x) => x.id === p.id) : null;
      const entite = ancienne ? ancienne.entite_id : p.entite_id;
      exiger(entite, "banque.rapprocher");
      if (ancienne && depensesMasquees().has(ancienne.id)) refusSalaires();
      exigerPart(entite, p);
      // Retirer la catégorie « salaires » démasquerait les lignes liées.
      if (ancienne && ancienne.categorie === "salaires" && p.categorie !== "salaires" && d().banque_rapprochements.some((r) => r.cible === "depense" && r.cible_id === ancienne.id && !voitSalaires((d().banque_mouvements.find((m) => m.id === r.mouvement_id) || {}).entite_id))) refusSalaires();
      const org = (d().entites.find((e) => e.id === entite) || {}).organisation_id;
      if (!d().banque_categories.some((c) => c.organisation_id === org && c.cle === p.categorie && c.actif)) throw new Error(tr("Catégorie inconnue"));
      const compte = d().banque_comptes.find((c) => c.entite_id === entite && c.actif);
      // Comme la base (R407-03) : une dépense qui explique un mouvement validé garde son montant et sa date.
      if (ancienne && (ancienne.date !== p.date || c2(ancienne.montant) !== c2(p.montant)) && d().banque_rapprochements.some((r) => r.cible === "depense" && r.cible_id === ancienne.id && r.statut === "valide")) {
        throw new Error(tr("Dépense rapprochée d'un mouvement : rouvrir le mouvement avant d'en changer le montant ou la date"));
      }
      const valeurs = { date: p.date, montant: Math.round(Number(p.montant) * 100) / 100, categorie: p.categorie, libelle: p.libelle || "", fournisseur: p.fournisseur || "", note: p.note || "", moyen: p.moyen || "especes", ...("piece" in p ? { piece: p.piece || null } : {}) };
      if (ancienne) Object.assign(ancienne, valeurs, { maj_le: maintenant() });
      else d().banque_depenses.push({ id: p.id_nouveau || uid(), cree_le: maintenant(), organisation_id: org, entite_id: entite, devise: p.devise || (compte && compte.devise) || "", piece: null, annule_le: null, ...valeurs });
      return ancienne ? ancienne.id : d().banque_depenses[d().banque_depenses.length - 1].id;
    },
    banque_depense_annuler({ p_id }) {
      const x = d().banque_depenses.find((y) => y.id === p_id);
      exiger(x.entite_id, "banque.rapprocher");
      if (depensesMasquees().has(x.id)) refusSalaires();
      x.annule_le = maintenant();
      for (const r of d().banque_rapprochements) if (r.cible === "depense" && r.cible_id === x.id && r.statut === "valide") {
        r.statut = "refuse";
        recalculer(r.mouvement_id);
      }
    },
    banque_compte_enregistrer({ p }) {
      exiger(p.entite_id, "banque.regler");
      const org = (d().entites.find((e) => e.id === p.entite_id) || {}).organisation_id;
      if (p.id) {
        const c = d().banque_comptes.find((x) => x.id === p.id);
        Object.assign(c, { banque: p.banque, libelle: p.libelle, titulaire: p.titulaire, actif: p.actif !== false });
        return c.id;
      }
      const c = { id: uid(), cree_le: maintenant(), organisation_id: org, entite_id: p.entite_id, format: p.format || "krungthai", banque: p.banque || "", libelle: p.libelle || "", numero: p.numero, devise: String(p.devise || "").toUpperCase(), titulaire: p.titulaire || "", actif: true, mot_de_passe_pose_le: null };
      d().banque_comptes.push(c);
      return c.id;
    },
  };

  const apercu = (r, source) => ({
    periode: r.periode,
    source,
    compte: { numero: masquerCompte(r.compte.numero), devise: r.compte.devise, type: r.compte.type },
    resume: Object.fromEntries(Object.entries(resumeReleve(r)).map(([k, v]) => [k, k.startsWith("montant") || k.startsWith("solde") ? v / 100 : v])),
    mouvements: r.mouvements.map((m) => ({ rang: m.rang, date: m.date, heure: m.heure, code: m.code, description: m.description, montant: m.montant / 100, solde: m.solde / 100 })),
  });

  return {
    redecouper: RPC.banque_redecouper,
    async banqueComptes() {
      return structuredClone(d().banque_comptes.filter((c) => peut(c.entite_id, "banque.voir")));
    },
    async banqueMois(compteId, periode, garde = null) {
      const compte = d().banque_comptes.find((c) => c.id === compteId);
      if (!compte || !peut(compte.entite_id, "banque.voir")) return { imports: [], imp: null, mouvements: [], rapprochements: [], questions: [], depenses: [], categories: [] };
      const imports = d().banque_imports.filter((i) => i.compte_id === compteId).sort((a, b) => b.periode.localeCompare(a.periode));
      const imp = imports.find((i) => i.periode === periode && i.statut === "garde") || null;
      const mouvements = imp ? d().banque_mouvements.filter((m) => m.import_id === imp.id).sort((a, b) => a.rang - b.rang) : [];
      const ids = new Set(mouvements.map((m) => m.id));
      const caches = masques();
      const depCachees = depensesMasquees();
      const cachee = (r) => caches.has(r.mouvement_id) || ((r.cible === "salaire" || r.categorie === "salaires") && !voitSalaires(r.entite_id)) || (r.cible === "depense" && depCachees.has(r.cible_id));
      const orga = compte.organisation_id;
      const contreparties = d().banque_contreparties
        .filter((k) => k.organisation_id === orga && !(k.categorie === "salaires" && !voitSalaires(compte.entite_id)))
        .filter((k) => !d().banque_mouvements.some((m) => caches.has(m.id) && (k.compte ? (m.contrepartie || {}).compte === k.compte : nom((m.contrepartie || {}).nom) === nom(k.nom_cle))))
        .map((k) => ({ ...k, clients: (d().clients || []).find((c) => c.id === k.client_id && droit(c.entite_id, "dossiers.lire")) || null, partenaires: (d().partenaires || []).find((x) => x.id === k.partenaire_id && droit(x.entite_id, "partenaires.lire")) || null }))
        .sort((a, b) => String(b.dernier_le).localeCompare(String(a.dernier_le)));
      return structuredClone({
        contreparties,
        imports,
        imp,
        mouvements: mouvements.map((m) => (caches.has(m.id) ? { ...m, masque: true, description: "", cheque: "", contrepartie: {}, empreinte: "", note: "" } : { ...m, masque: false })),
        rapprochements: d().banque_rapprochements.filter((r) => ids.has(r.mouvement_id) && r.statut !== "refuse").map((r) => (cachee(r) ? { ...r, cible_id: null, cible_entite_id: null, libelle: "", raison: "", apprendre: {}, libelle_masque: true } : r)),
        questions: imp ? d().banque_questions.filter((q) => q.import_id === imp.id && !q.mouvements.some((id) => caches.has(id))) : [],
        depenses: d().banque_depenses.filter((x) => x.entite_id === compte.entite_id && x.date.slice(0, 7) === periode).map((x) => (depCachees.has(x.id) ? { ...x, masque: true, libelle: "", fournisseur: "", note: "", piece: null } : { ...x, masque: false })),
        categories: d().banque_categories.filter((c) => c.organisation_id === compte.organisation_id).sort((a, b) => a.ordre - b.ordre),
        // Refonte du 02.12.2026 : les pièces déposées sur les mouvements du mois (jamais celles d'une ligne masquée) et ce qu'il faut
        // pour relier seuls les documents de Gestion (factures de commission, factures des dossiers, fiches de salaire).
        autresParts: !imp ? null : garde || d().banque_rapprochements.filter((r) => !ids.has(r.mouvement_id) && r.statut === "valide" && r.cible_id && !cachee(r)).map(({ id, mouvement_id, cible, cible_id, montant, statut }) => ({ id, mouvement_id, cible, cible_id, montant, statut, mouvement: (({ id: i, date, montant: mt }) => ({ id: i, date, montant: mt }))(d().banque_mouvements.find((m) => m.id === mouvement_id) || {}) })),
        paiementsVises: (d().paiements || []).filter((p) => d().banque_rapprochements.some((r) => r.statut === "propose" && r.cible_id === p.id && ids.has(r.mouvement_id))).map(({ id, entite_id, dossier_id, montant, date }) => ({ id, entite_id, dossier_id, montant, date })),
        capacites: { justificatifs: MAQUETTE, phrase: MAQUETTE },
        justificatifs: (d().banque_justificatifs || []).filter((j) => ids.has(j.mouvement_id) && !caches.has(j.mouvement_id) && !j.retire_le),
        contexte: contexteJustif(ids),
      });
    },
    async banqueAjouterJustificatif({ mouvement_id, fichier }) {
      const m = d().banque_mouvements.find((x) => x.id === mouvement_id);
      if (!m) throw new Error(tr("Mouvement introuvable"));
      exiger(m.entite_id, "banque.rapprocher");
      exigerLigne(m.id);
      if (fichier.size > 10 * 1024 * 1024) throw new Error(tr("Fichier trop gros : 10 Mo au plus."));
      // En démo, le fichier reste dans le navigateur (lien local) ; en ligne, il part dans le stockage privé.
      const j = { id: uid(), mouvement_id, entite_id: m.entite_id, nom: String(fichier.name || "piece").slice(0, 120), type: fichier.type || "", taille: fichier.size || 0, chemin: `${m.entite_id}/mouvements/${m.id}/${uid()}`, ajoute_le: maintenant(), ajoute_par: utilisateur().user_id, retire_le: null };
      d().banque_justificatifs = [...(d().banque_justificatifs || []), j];
      sauve();
      return structuredClone(j);
    },
    async banqueRetirerJustificatif(id) {
      const j = (d().banque_justificatifs || []).find((x) => x.id === id);
      if (!j) return;
      exiger(j.entite_id, "banque.rapprocher");
      j.retire_le = maintenant();
      sauve();
    },
    async modifierNetSi(id, patch, lu) {
      const n = (d().reservations_nets || []).find((x) => x.id === id);
      const r = n && (d().reservations || []).find((x) => x.id === n.reservation_id);
      const val = (x) => (x === null || x === undefined || x === "" ? null : x);
      if (!n || !r) throw new Error(tr("Service introuvable"));
      for (const droitVoulu of ["partenaires.nets", "dossiers.ecrire"]) if (!droit(r.entite_id, droitVoulu)) throw new Error(tr("Droit « {droit} » manquant", { droit: droitVoulu }));
      if (["commission_prevue", "commission_recue"].some((k) => (val(n[k]) === null ? null : c2(n[k])) !== (val(lu[k]) === null ? null : c2(lu[k]))) || val(n.commission_recue_le) !== val(lu.commission_recue_le)) throw Object.assign(new Error("corriger_commission:change"), { conflit: true });
      return this.modifier("reservations_nets", id, patch);
    },
    async banqueRpc(nom, args) {
      if (!RPC[nom]) throw new Error("rpc");
      // Comme une transaction de la base : un refus au milieu d'un lot n'en laisse rien.
      const avant = TABLES_BANQUE.filter((t) => d()[t]).map((t) => [t, d()[t].map((ligne) => [ligne, structuredClone(ligne)])]);
      try {
        const r = RPC[nom](args);
        sauve();
        return r;
      } catch (e) {
        for (const [t, lignes] of avant) {
          for (const [ligne, copie] of lignes) {
            for (const k of Object.keys(ligne)) if (!(k in copie)) delete ligne[k];
            Object.assign(ligne, copie);
          }
          d()[t].splice(0, d()[t].length, ...lignes.map(([ligne]) => ligne));
        }
        throw e;
      }
    },
    async banqueFonction(corps) {
      const compte = d().banque_comptes.find((c) => c.id === corps.compte_id);
      if (!compte) return { statut: 404, corps: { erreur: "compte_introuvable" } };
      const droitVoulu = corps.action === "mot_de_passe" ? "banque.regler" : "banque.rapprocher";
      if (!peut(compte.entite_id, droitVoulu)) return { statut: 403, corps: { erreur: "droit", manque: droitVoulu } };
      // Le relevé montre les salaires : le lire ou l'importer demande de les voir.
      if (["lire", "importer"].includes(corps.action) && !voitSalaires(compte.entite_id)) return { statut: 403, corps: { erreur: "droit", manque: "salaires.voir" } };
      await new Promise((r) => setTimeout(r, 400));
      if (corps.action === "mot_de_passe") {
        compte.mot_de_passe_pose_le = corps.mot_de_passe === null ? null : maintenant();
        sauve();
        return { statut: 200, corps: { ok: true, pose: corps.mot_de_passe !== null } };
      }
      if (corps.action === "traduire") {
        // En démo, des règles simples tiennent lieu de l'IA : la proposition rendue n'écrit rien, la personne la valide.
        const m = d().banque_mouvements.find((x) => x.id === corps.mouvement_id && x.compte_id === compte.id);
        if (!m) return { statut: 404, corps: { erreur: "mouvement_introuvable" } };
        return { statut: 200, corps: { ok: true, proposition: phraseDemo(String(corps.texte || "").slice(0, 600), m, d()) } };
      }
      if (corps.action === "rapprocher") {
        const imp = d().banque_imports.find((i) => i.id === corps.import_id);
        imp.rapproche_le = maintenant();
        sauve();
        return { statut: 200, corps: { ok: true, propositions: 0, ia: 0, questions: 0, statut_ia: "demo" } };
      }
      // lire / importer : le relevé inventé du mois demandé (ou du mois d'avant celui du jour).
      const periode = corps.periode_demo || moisPrecedent(new Date().toISOString().slice(0, 7));
      const r = lireReleve(grilleDemo(periode, { numero: compte.numero, devise: compte.devise }));
      const meme = d().banque_imports.find((i) => i.compte_id === compte.id && i.periode === periode && i.statut === "garde");
      const avant = d().banque_imports.find((i) => i.compte_id === compte.id && i.periode === moisPrecedent(periode) && i.statut === "garde");
      const connues = new Set(d().banque_mouvements.filter((m) => m.compte_id === compte.id && m.import_id !== (meme || {}).id).map((m) => m.empreinte));
      let dejaImporte = null;
      if (meme) {
        const anciennes = d().banque_mouvements.filter((m) => m.import_id === meme.id);
        const ids = new Set(anciennes.map((m) => m.id));
        const faites = new Set([...anciennes.filter((m) => m.statut === "rapproche" || m.statut === "ignore" || m.note).map((m) => m.id), ...d().banque_rapprochements.filter((x) => ids.has(x.mouvement_id) && x.statut === "valide").map((x) => x.mouvement_id)]);
        dejaImporte = { id: meme.id, importe_le: meme.importe_le, reprise: true, ...repriseAttendue(anciennes, faites, r.mouvements) };
      }
      const controles = controlerReleve(r, { compte, precedent: avant ? { periode: avant.periode, solde_fin: c2(avant.solde_fin) } : null, dejaImporte, connues, aujourdhui: new Date().toISOString().slice(0, 10) });
      const vue = { ...apercu(r, "xls"), controles };
      if (corps.action === "lire") return { statut: 200, corps: { ok: true, ...vue } };
      const bloque = bloquants(controles).filter((c) => !(c.code === "reimport" && corps.remplacer));
      if (bloque.length) return { statut: 409, corps: { erreur: "controles", ...vue } };
      const alertes = controles.filter((c) => c.etat === "alerte");
      if (alertes.length && !corps.confirmer_alertes) return { statut: 409, corps: { erreur: "alertes_a_confirmer", ...vue } };
      const res = resumeReleve(r);
      const imp = { id: uid(), importe_le: maintenant(), organisation_id: compte.organisation_id, entite_id: compte.entite_id, compte_id: compte.id, periode, source: "xls", fichier: corps.fichier_nom || "", empreinte: "0".repeat(64), demande_le: r.demande_le, solde_debut: r.solde_debut / 100, solde_fin: r.solde_fin / 100, entrees: res.entrees, montant_entrees: res.montant_entrees / 100, sorties: res.sorties, montant_sorties: res.montant_sorties / 100, controles, alertes_confirmees: alertes.length > 0, statut: "garde" };
      d().banque_imports.push(imp);
      const ids = new Map(r.mouvements.map((m) => [m.rang, uid()]));
      for (const m of r.mouvements) d().banque_mouvements.push({ id: ids.get(m.rang), import_id: imp.id, compte_id: compte.id, organisation_id: compte.organisation_id, entite_id: compte.entite_id, rang: m.rang, date: m.date, heure: m.heure, code: m.code, description: m.description, cheque: "", montant: m.montant / 100, taxe: 0, solde: m.solde / 100, canal: m.canal, contrepartie: m.contrepartie, empreinte: empreinteMouvement(m), frais_de: m.frais_de ? ids.get(m.frais_de) : null, statut: "a_expliquer", note: "" });
      if (meme && corps.remplacer) {
        // Comme banque_import_remplacer : ce qui a été fait passe sur les lignes qui se retrouvent (migration 360), le reste de l'ancien est
        // annulé avec ses dépenses (sauf pièce ou note, reproposées ici), puis l'ancien est marqué remplacé.
        reprendre(meme, imp, r.mouvements);
        meme.statut = "garde";
        annulerReleve(meme, imp);
        Object.assign(meme, { statut: "remplace", remplace_par: imp.id });
      }
      // Règle du code : les frais rattachés à leur virement.
      for (const m of d().banque_mouvements.filter((x) => x.import_id === imp.id && x.frais_de && x.statut === "a_expliquer")) {
        d().banque_rapprochements.push({ id: uid(), organisation_id: m.organisation_id, entite_id: m.entite_id, mouvement_id: m.id, lot: uid(), cible: "depense", cible_id: null, montant: Math.abs(m.montant), categorie: "frais_bancaires", libelle: "Frais de virement", apprendre: {}, origine: "regle", confiance: 100, raison: "Frais du virement de la même minute.", statut: "propose", propose_le: maintenant() });
        m.statut = "propose";
      }
      sauve();
      return { statut: 200, corps: { ok: true, import_id: imp.id, ...vue } };
    },
    async banqueDeposerPiece(entiteId, depenseId, fichier) {
      return { chemin: `${entiteId}/${depenseId}/${String(fichier.name || "piece").replace(/[^\w.-]+/g, "_")}`, nom: fichier.name || "piece", type: fichier.type || "" };
    },
    async banqueLienPiece() {
      return "about:blank";
    },
  };
}
