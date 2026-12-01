// Module Banque en démonstration (01.12.2026) : les mêmes gestes que les fonctions de la migration 206 et la fonction « banque », sur les
// données du navigateur. Les règles qui comptent sont reprises (droits, option, somme des parts, catégorie connue, relevé gardé) ; l'IA
// n'est pas appelée : « Rapprocher avec l'IA » range les propositions de départ de la démo. Un fichier importé en démo est remplacé par le
// relevé inventé du mois choisi (banque-demo.mjs), lu et contrôlé par le vrai code (banque-releve.mjs).
import { tr } from "./i18n.mjs";
import { lireReleve, controlerReleve, empreinteMouvement, bloquants, masquerCompte, resumeReleve, moisPrecedent } from "./banque-releve.mjs";
import { grilleDemo } from "./banque-demo.mjs";

export const TABLES_BANQUE = ["banque_comptes", "banque_imports", "banque_mouvements", "banque_rapprochements", "banque_questions", "banque_categories", "banque_depenses", "banque_contreparties"];

export function methodesBanque({ data, sauve, uid, droit, optionPrise, utilisateur }) {
  const peut = (entiteId, code) => optionPrise() && droit(entiteId, code);
  const exiger = (entiteId, code) => {
    if (!peut(entiteId, code)) throw new Error(tr("Droit « {droit} » manquant", { droit: code }));
  };
  const c2 = (x) => Math.round(Number(x) * 100);
  const maintenant = () => new Date().toISOString();
  const d = () => data();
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
    r.statut = "valide";
    r.decide_le = maintenant();
    r.decide_par = utilisateur().user_id;
    const a = r.apprendre || {};
    const cp = m.contrepartie || {};
    if (a.genre && (cp.compte || cp.nom)) {
      const cle = cp.compte ? (k) => k.compte === cp.compte && k.banque === (cp.banque || "") : (k) => !k.compte && k.nom_cle === String(cp.nom).toUpperCase();
      const k = d().banque_contreparties.find(cle);
      if (k) Object.assign(k, { genre: a.genre, categorie: a.categorie || "", vu_fois: k.vu_fois + 1, dernier_le: maintenant() });
      else d().banque_contreparties.push({ id: uid(), organisation_id: m.organisation_id, banque: cp.banque || "", compte: cp.compte || "", nom_cle: cp.compte ? "" : String(cp.nom).toUpperCase(), nom: cp.nom || "", genre: a.genre, client_id: a.client_id || null, partenaire_id: a.partenaire_id || null, categorie: a.categorie || "", libelle: a.libelle || "", vu_fois: 1, dernier_le: maintenant() });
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
      if (!ligne) continue;
      d().banque_rapprochements.push({ id: uid(), organisation_id: ligne.organisation_id, entite_id: ligne.entite_id, mouvement_id: ligne.id, lot: uid(), cible: "depense", cible_id: dep.id, montant: Math.min(Number(r.montant), Math.abs(ligne.montant)), categorie: dep.categorie, libelle: dep.libelle, apprendre: {}, origine: "regle", confiance: 90, raison: "Dépense du relevé remplacé, avec sa pièce ou sa note.", statut: "propose", propose_le: maintenant() });
      if (ligne.statut === "a_expliquer") ligne.statut = "propose";
    }
    for (const r of d().banque_rapprochements) if (ids.has(r.mouvement_id) && r.statut !== "refuse") r.statut = "refuse";
    for (const q of d().banque_questions) if (q.import_id === i.id && q.statut === "ouverte") q.statut = "close";
  };

  const RPC = {
    banque_valider({ p_lots }) {
      const lignes = d().banque_rapprochements.filter((r) => p_lots.includes(r.lot) && r.statut === "propose");
      for (const r of lignes) exiger(r.entite_id, "banque.rapprocher");
      for (const r of lignes) validerLigne(r);
      for (const id of new Set(lignes.map((r) => r.mouvement_id))) recalculer(id);
      return lignes.length;
    },
    banque_refuser({ p_lots }) {
      const lignes = d().banque_rapprochements.filter((r) => p_lots.includes(r.lot) && r.statut === "propose");
      for (const r of lignes) exiger(r.entite_id, "banque.rapprocher");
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
    banque_ignorer({ p_mouvement, p_note }) {
      const m = d().banque_mouvements.find((x) => x.id === p_mouvement);
      exiger(m.entite_id, "banque.rapprocher");
      m.statut = "ignore";
      m.note = p_note || "";
      for (const r of d().banque_rapprochements) if (r.mouvement_id === m.id && r.statut === "propose") r.statut = "refuse";
    },
    banque_rouvrir({ p_mouvement }) {
      const m = d().banque_mouvements.find((x) => x.id === p_mouvement);
      exiger(m.entite_id, "banque.rapprocher");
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
      Object.assign(q, { statut: "repondue", reponse: String(p_reponse).trim(), repondu_le: maintenant(), repondu_par: utilisateur().user_id });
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
    async banqueComptes() {
      return structuredClone(d().banque_comptes.filter((c) => peut(c.entite_id, "banque.voir")));
    },
    async banqueMois(compteId, periode) {
      const compte = d().banque_comptes.find((c) => c.id === compteId);
      if (!compte || !peut(compte.entite_id, "banque.voir")) return { imports: [], imp: null, mouvements: [], rapprochements: [], questions: [], depenses: [], categories: [] };
      const imports = d().banque_imports.filter((i) => i.compte_id === compteId).sort((a, b) => b.periode.localeCompare(a.periode));
      const imp = imports.find((i) => i.periode === periode && i.statut === "garde") || null;
      const mouvements = imp ? d().banque_mouvements.filter((m) => m.import_id === imp.id).sort((a, b) => a.rang - b.rang) : [];
      const ids = new Set(mouvements.map((m) => m.id));
      return structuredClone({
        imports,
        imp,
        mouvements,
        rapprochements: d().banque_rapprochements.filter((r) => ids.has(r.mouvement_id) && r.statut !== "refuse"),
        questions: imp ? d().banque_questions.filter((q) => q.import_id === imp.id) : [],
        depenses: d().banque_depenses.filter((x) => x.entite_id === compte.entite_id && x.date.slice(0, 7) === periode),
        categories: d().banque_categories.filter((c) => c.organisation_id === compte.organisation_id).sort((a, b) => a.ordre - b.ordre),
      });
    },
    async banqueRpc(nom, args) {
      if (!RPC[nom]) throw new Error("rpc");
      const r = RPC[nom](args);
      sauve();
      return r;
    },
    async banqueFonction(corps) {
      const compte = d().banque_comptes.find((c) => c.id === corps.compte_id);
      if (!compte) return { statut: 404, corps: { erreur: "compte_introuvable" } };
      const droitVoulu = corps.action === "mot_de_passe" ? "banque.regler" : "banque.rapprocher";
      if (!peut(compte.entite_id, droitVoulu)) return { statut: 403, corps: { erreur: "droit", manque: droitVoulu } };
      await new Promise((r) => setTimeout(r, 400));
      if (corps.action === "mot_de_passe") {
        compte.mot_de_passe_pose_le = corps.mot_de_passe === null ? null : maintenant();
        sauve();
        return { statut: 200, corps: { ok: true, pose: corps.mot_de_passe !== null } };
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
      const controles = controlerReleve(r, { compte, precedent: avant ? { periode: avant.periode, solde_fin: c2(avant.solde_fin) } : null, dejaImporte: meme ? { id: meme.id, importe_le: meme.importe_le } : null, connues, aujourdhui: new Date().toISOString().slice(0, 10) });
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
        // Comme banque_import_remplacer : l'ancien annulé avec ses dépenses (sauf pièce ou note, reproposées ici), puis marqué remplacé.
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
