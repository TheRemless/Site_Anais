// Module « Salaires » en démonstration (?demo, store-local.mjs) : mêmes données et mêmes règles que les migrations 211 et 212 (droits,
// numérotation, copies figées, une fiche active par mouvement, annulation avec motif). Tout reste dans le navigateur. Données inventées.
import { BORNES_EMPLOYE, BORNES_FICHE, BORNES_MODELE, MOYENS, employeurDe, premierDuMois, moisSuivant, reglagesSalaires, prefixeValide, salarieFige } from "./salaires-calc.mjs";

const refus = (code, detail = "") => Object.assign(new Error(`paie_refus:${code}`), { detail });
const t = (v) => String(v ?? "").trim();

// `data` : les tables de la démo ; `permsDe(entiteId)` ; `reglagesDe(entiteId)` ; `organisationDe(entiteId)` ; `userId()` ; `uid()` ;
// `aujourdhui()` : AAAA-MM-JJ ; `maintenant()` : date ISO.
export function salairesLocaux({ data, permsDe, reglagesDe, organisationDe = () => null, userId, uid, aujourdhui, maintenant = () => new Date().toISOString() }) {
  data.paie_employes = data.paie_employes || [];
  data.paie_fiches = data.paie_fiches || [];
  const voit = (e) => permsDe(e).includes("salaires.voir");
  const gere = (e) => voit(e) && permsDe(e).includes("salaires.gerer");
  const exiger = (e) => {
    if (!gere(e)) throw refus("droit");
  };
  return {
    employes(entiteId) {
      if (!voit(entiteId)) return [];
      return structuredClone(data.paie_employes.filter((x) => x.entite_id === entiteId)).sort((a, b) => a.nom.localeCompare(b.nom));
    },
    enregistrerEmploye(valeurs) {
      const ancien = valeurs.id ? data.paie_employes.find((x) => x.id === valeurs.id) : null;
      const entiteId = ancien ? ancien.entite_id : valeurs.entite_id;
      exiger(entiteId);
      if (valeurs.id && !ancien) throw refus("droit");
      const ligne = ancien ? { ...ancien } : { id: uid(), entite_id: entiteId, created_at: maintenant(), actif: true, date_entree: null };
      for (const [cle, max] of Object.entries(BORNES_EMPLOYE)) {
        const v = cle in valeurs ? t(valeurs[cle]) : ligne[cle] || "";
        if (v.length > max) throw refus("trop_long", cle);
        ligne[cle] = v;
      }
      if (!ligne.nom) throw refus("saisie");
      if ("actif" in valeurs) ligne.actif = !!valeurs.actif;
      if ("date_entree" in valeurs) ligne.date_entree = valeurs.date_entree || null;
      ligne.updated_at = maintenant();
      if (ancien) Object.assign(ancien, ligne);
      else data.paie_employes.push(ligne);
      return structuredClone(ligne);
    },
    supprimerEmploye(id) {
      const e = data.paie_employes.find((x) => x.id === id);
      if (!e) throw refus("droit");
      exiger(e.entite_id);
      if (data.paie_fiches.some((f) => f.employe_id === id)) throw refus("utilise");
      data.paie_employes.splice(data.paie_employes.indexOf(e), 1);
    },
    fiches(entiteId) {
      if (!voit(entiteId)) return [];
      return structuredClone(data.paie_fiches.filter((x) => x.entite_id === entiteId));
    },
    emettre(p) {
      exiger(p.entite_id);
      const deja = data.paie_fiches.find((f) => f.id === p.id);
      if (deja) {
        if (deja.entite_id !== p.entite_id) throw refus("droit");
        const change = deja.employe_id !== p.employe_id || deja.periode !== p.periode || deja.date_paiement !== p.date_paiement || deja.net !== Number(p.net) || deja.frais !== Number(p.frais || 0) || deja.devise !== t(p.devise).toUpperCase() || deja.moyen !== p.moyen || deja.reference !== t(p.reference) || deja.note !== t(p.note);
        if (change) throw refus("deja_emise", deja.numero);
        return deja.id;
      }
      const s = data.paie_employes.find((x) => x.id === p.employe_id && x.entite_id === p.entite_id);
      if (!s) throw refus("salarie");
      const jour = aujourdhui();
      if (!p.date_paiement || p.date_paiement < "2000-01-01" || p.date_paiement > jour) throw refus("date");
      if (!p.periode || p.periode !== premierDuMois(p.periode) || p.periode > moisSuivant(jour)) throw refus("periode");
      const net = Number(p.net);
      const frais = Number(p.frais || 0);
      if (!(net > 0) || Math.round(net * 100) / 100 !== net) throw refus("montant");
      if (!(frais >= 0) || Math.round(frais * 100) / 100 !== frais) throw refus("frais");
      const devise = t(p.devise).toUpperCase();
      if (!/^[A-Z]{3}$/.test(devise)) throw refus("devise");
      if (!MOYENS.some((m) => m.code === p.moyen)) throw refus("moyen");
      if (p.remplace_id) {
        if (!data.paie_fiches.some((f) => f.id === p.remplace_id && f.entite_id === p.entite_id && f.statut === "annulee" && f.employe_id === p.employe_id)) throw refus("remplace");
        if (data.paie_fiches.some((f) => f.remplace_id === p.remplace_id && f.statut === "emise")) throw refus("deja_remplacee");
      }
      const org = organisationDe(p.entite_id);
      if (p.mouvement_bancaire_id) {
        // Comme la base (R406-04) : une sortie d'un compte de la même organisation, sinon refus.
        const mvt = (data.banque_mouvements || []).find((m) => m.id === p.mouvement_bancaire_id);
        const releve = (data.banque_imports || []).find((i) => i.id === mvt?.import_id);
        if (!mvt || Number(mvt.montant) >= 0 || (mvt.organisation_id && org && mvt.organisation_id !== org) || (releve && releve.statut !== "garde")) throw refus("mouvement");
        const pris = data.paie_fiches.find((f) => f.statut === "emise" && f.mouvement_bancaire_id === p.mouvement_bancaire_id && f.organisation_id === org);
        if (pris) throw voit(pris.entite_id) ? refus("mouvement_pris", pris.numero) : refus("mouvement_ailleurs");
      }
      const reglages = reglagesDe(p.entite_id) || {};
      const employeur = employeurDe(reglages);
      if (!employeur.nom) throw refus("employeur");
      const modele = {};
      for (const [cle, max] of Object.entries(BORNES_MODELE)) {
        const v = t((p.modele || {})[cle]);
        if (v.length > max) throw refus("trop_long", cle);
        modele[cle] = v;
      }
      modele.signature_salarie = (p.modele || {}).signature_salarie !== false;
      modele.afficher_compte = (p.modele || {}).afficher_compte || "masque";
      for (const cle of ["reference", "note"]) if (t(p[cle]).length > BORNES_FICHE[cle]) throw refus("trop_long", cle);
      const { prefixe } = reglagesSalaires(reglages);
      if (!prefixeValide(prefixe)) throw refus("prefixe");
      const annee = Number(p.date_paiement.slice(0, 4));
      const seq = Math.max(0, ...data.paie_fiches.filter((f) => f.entite_id === p.entite_id && f.annee === annee).map((f) => f.seq)) + 1;
      data.paie_fiches.push({
        id: p.id, created_at: maintenant(), entite_id: p.entite_id, organisation_id: org, employe_id: s.id,
        numero: `${prefixe}-${annee}-${String(seq).padStart(4, "0")}`, annee, seq, periode: p.periode, date_paiement: p.date_paiement,
        net, devise, moyen: p.moyen, reference: t(p.reference), frais, note: t(p.note), employeur, salarie: salarieFige(s), modele,
        mouvement_bancaire_id: p.mouvement_bancaire_id || null, statut: "emise", emise_le: jour, emise_par: userId(), annulee_le: null, annulee_jour: null, annulee_par: null,
        motif_annulation: null, remplace_id: p.remplace_id || null,
      });
      return p.id;
    },
    annuler(id, motif) {
      const f = data.paie_fiches.find((x) => x.id === id);
      if (!f || !gere(f.entite_id)) throw refus("droit");
      if (f.statut !== "emise") throw refus("deja_annulee");
      const m = t(motif);
      if (m.length < 3 || m.length > BORNES_FICHE.motif) throw refus("motif");
      Object.assign(f, { statut: "annulee", annulee_le: maintenant(), annulee_jour: aujourdhui(), annulee_par: userId(), motif_annulation: m });
    },
  };
}

// Deux salariés et deux fiches entièrement inventés, pour montrer l'écran en démonstration.
export function salairesDemo({ entiteId, organisationId = null, devise, uid, aujourdhui, reglages }) {
  const moisDe = (recul) => {
    const [a, m] = aujourdhui.split("-").map(Number);
    const d = new Date(Date.UTC(a, m - 1 - recul, 1));
    return d.toISOString().slice(0, 10);
  };
  const employes = [
    { nom: "Alex Martin", adresse: "12 Sample Road\nExample District 10110", numero_fiscal: "0 0000 00000 00 0", matricule: "E001", poste: "Travel consultant", date_entree: "2024-03-01", banque: "Example Bank", compte: "000-0-12345-6", titulaire: "Alex Martin" },
    { nom: "Sam Taylor", adresse: "4 Demo Street\nExample District 10120", numero_fiscal: "", matricule: "E002", poste: "Driver", date_entree: "2025-06-15", banque: "", compte: "", titulaire: "" },
  ].map((e) => ({ id: uid(), entite_id: entiteId, created_at: `${moisDe(3)}T08:00:00Z`, updated_at: `${moisDe(3)}T08:00:00Z`, numero_securite_sociale: "", actif: true, ...e }));
  const r = reglagesSalaires(reglages);
  const fiches = [2, 1].map((recul, i) => {
    const periode = moisDe(recul);
    const date = `${periode.slice(0, 8)}28`;
    const annee = Number(date.slice(0, 4));
    return {
      id: uid(), created_at: `${date}T09:00:00Z`, entite_id: entiteId, organisation_id: organisationId, employe_id: employes[0].id,
      numero: `${r.prefixe}-${annee}-${String(i + 1).padStart(4, "0")}`, annee, seq: i + 1, periode, date_paiement: date,
      net: [1850, 1920][i], devise: devise || "EUR", moyen: "virement", reference: `TRF-${periode.slice(0, 7)}`, frais: 1, note: "",
      employeur: employeurDe(reglages), salarie: salarieFige(employes[0]), modele: r.modele, mouvement_bancaire_id: null, statut: "emise",
      emise_le: date, emise_par: null, annulee_le: null, annulee_jour: null, annulee_par: null, motif_annulation: null, remplace_id: null,
    };
  });
  // Numérotation par année : à cheval sur deux années, chacune repart à 1.
  if (fiches[0].annee !== fiches[1].annee) Object.assign(fiches[1], { seq: 1, numero: `${r.prefixe}-${fiches[1].annee}-0001` });
  return { paie_employes: employes, paie_fiches: fiches };
}
