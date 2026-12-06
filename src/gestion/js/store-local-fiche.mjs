// Démonstration : les gestes de la fiche dossier que la vraie base fait par des fonctions (migrations 265, 266 et 267). Mêmes contrôles, mêmes réponses
// { ok, raison, … } : paiement retiré gardé barré, « garder le reste », annuler plusieurs services, défaire, rétablir. Les méthodes s'ajoutent au magasin de démonstration
// (`this` est le magasin : les écritures passent par son `modifier`, avec le journal et les nets qui suivent).
// Pas de transaction ici : une seule personne, un seul onglet à la fois ; les mêmes vérifications se font avant la première écriture.

const refus = (raison, plus = {}) => ({ ok: false, raison, ...plus });
const clone = (x) => structuredClone(x);

export function methodesFiche(c) {
  const d = () => c.data();
  const dossierDe = (id) => d().dossiers.find((x) => x.id === id) || null;
  const liste = (nom) => (d()[nom] ||= []);
  const lignesDe = (dossierId) => ({
    reservations: d().reservations.filter((r) => r.dossier_id === dossierId).map(clone),
    documents: d().documents.filter((x) => x.dossier_id === dossierId).map(clone),
    dossiers: [clone(dossierDe(dossierId))],
  });
  // La version lue à l'écran (updated_at) n'est plus celle de la ligne. Une ligne jamais modifiée n'a pas encore de version : seul « rien lu » (null) lui correspond.
const periime = (ligne, vu) => !!vu && (ligne.updated_at || null) !== vu;
  return {
    // ---- D1 : le paiement retiré reste dans le dossier, barré ----
    async paiementRetirer(id, motif, vu = null) {
      const m = String(motif || "").trim();
      if (!m || m.length > 300) return refus("motif");
      const p = d().paiements.find((x) => x.id === id);
      if (!p) {
        const deja = liste("paiements_retires").find((x) => x.paiement_id === id);
        return deja ? { ok: true, deja: true, retire: clone(deja) } : refus("introuvable");
      }
      if (!c.droit(p.entite_id, "paiements.ecrire")) return refus("droit");
      if (periime(p, vu)) return refus("change", { paiement: clone(p) });
      const retire = { id: c.uid(), entite_id: p.entite_id, dossier_id: p.dossier_id, paiement_id: p.id, date: p.date, montant: p.montant, type: p.type || null, moyen: p.moyen || null, origine_montant: p.origine_montant ?? null, origine_devise: p.origine_devise || null, note: p.note || null, saisi_le: p.created_at || null, saisi_par: p.cree_par || null, motif: m, retire_le: new Date().toISOString(), retire_par: c.utilisateur().user_id };
      liste("paiements_retires").push(retire);
      d().paiements = d().paiements.filter((x) => x.id !== id);
      c.journaliser("paiements", "delete", p);
      c.sauve();
      return { ok: true, retire: clone(retire) };
    },
    async paiementRetablir(retireId) {
      const r = liste("paiements_retires").find((x) => x.id === retireId);
      if (!r) return refus("introuvable");
      if (!c.droit(r.entite_id, "paiements.ecrire")) return refus("droit");
      let p = d().paiements.find((x) => x.id === r.paiement_id);
      if (!p) {
        p = { id: r.paiement_id, created_at: r.saisi_le || new Date().toISOString(), entite_id: r.entite_id, dossier_id: r.dossier_id, date: r.date, montant: r.montant, type: r.type, moyen: r.moyen, origine_montant: r.origine_montant, origine_devise: r.origine_devise, note: r.note, cree_par: r.saisi_par, updated_at: new Date().toISOString() };
        d().paiements.push(p);
        c.journaliser("paiements", "insert", p);
      }
      d().paiements_retires = liste("paiements_retires").filter((x) => x.id !== retireId);
      c.sauve();
      return { ok: true, paiement: clone(p) };
    },
    // ---- D2 : garder le reste ----
    async resteGarder(dossierId, motif, vu) {
      const m = String(motif || "").trim();
      if (!m || m.length > 300) return refus("motif");
      const dos = dossierDe(dossierId);
      if (!dos) return refus("introuvable");
      if (!c.droit(dos.entite_id, "paiements.ecrire")) return refus("droit");
      const resume = await this.resumeDossier(dossierId);
      const rendre = Math.round(((Number(resume.a_rembourser) || 0) + (Number(resume.trop_percu) || 0)) * 100) / 100;
      if (rendre <= 0) return refus("rien");
      if (vu === null || vu === undefined || Math.round(Number(vu) * 100) !== Math.round(rendre * 100)) return refus("change", { a_rembourser: rendre });
      const garde = Math.round(((Number(dos.reste_garde_montant) || 0) + rendre) * 100) / 100;
      await this.modifier("dossiers", dossierId, { reste_garde_montant: garde, reste_garde_motif: dos.reste_garde_motif ? `${dos.reste_garde_motif} ; ${m}`.slice(0, 300) : m, reste_garde_le: new Date().toISOString(), reste_garde_par: c.utilisateur().user_id });
      return { ok: true, montant: rendre, garde };
    },
    async resteRouvrir(dossierId) {
      const dos = dossierDe(dossierId);
      if (!dos) return refus("introuvable");
      if (!c.droit(dos.entite_id, "paiements.ecrire")) return refus("droit");
      if (dos.reste_garde_montant === null || dos.reste_garde_montant === undefined) return { ok: true, deja: true };
      await this.modifier("dossiers", dossierId, { reste_garde_montant: null, reste_garde_motif: null, reste_garde_le: null, reste_garde_par: null });
      return { ok: true };
    },
    // ---- D3 : annuler plusieurs services ----
    async servicesAnnuler({ dossierId, services, motif, documents = [], annulerDossier = false }) {
      const m = String(motif || "").trim();
      if (!m || m.length > 300) return refus("motif");
      if (!Array.isArray(services) || (!services.length && !annulerDossier)) return refus("vide");
      const dos = dossierDe(dossierId);
      if (!dos) return refus("introuvable");
      if (!c.droit(dos.entite_id, "dossiers.ecrire")) return refus("droit");
      if (documents.length && !c.droit(dos.entite_id, "documents.ecrire")) return refus("droit");
      if (dos.annule) return refus("dossier_annule");
      const lignes = [];
      const deja = [];
      for (const s of services) {
        const r = d().reservations.find((x) => x.id === s.id && x.dossier_id === dossierId);
        if (!r) return refus("introuvable");
        if (r.statut === "annule") { deja.push(r.id); continue; }
        if (periime(r, s.vu)) return refus("change", { id: r.id });
        lignes.push({ r, s });
      }
      if (deja.length) return refus("deja", { ids: deja });
      const docs = [];
      for (const x of documents) {
        const doc = d().documents.find((y) => y.id === x.id && y.dossier_id === dossierId);
        if (!doc) return refus("introuvable");
        if (periime(doc, x.vu)) return refus("change_document", { id: doc.id });
        docs.push({ doc, x });
      }
      const id = c.uid();
      const maintenant = new Date().toISOString();
      const avant = { reservations: lignes.map(({ r }) => ({ id: r.id, statut: r.statut, details: clone(r.details || {}) })), documents: docs.map(({ doc }) => ({ id: doc.id, contenu: clone(doc.contenu), envoye_le: doc.envoye_le || null })), dossier_annule: false };
      for (const { doc, x } of docs) await this.modifier("documents", doc.id, { contenu: x.contenu, updated_at: maintenant });
      for (const { r, s } of lignes) {
        await this.modifier("reservations", r.id, { statut: "annule", details: { ...(r.details || {}), annulation: id, annule_motif: m, annule_le: maintenant, ...(annulerDossier ? { annule_avec_dossier: true } : {}), ...((s.lignes || []).length ? { lignes_retirees: s.lignes } : {}) } });
      }
      if (annulerDossier) await this.modifier("dossiers", dossierId, { annule: true });
      const apres = { reservations: Object.fromEntries(lignes.map(({ r }) => [r.id, d().reservations.find((x) => x.id === r.id).updated_at])), documents: Object.fromEntries(docs.map(({ doc }) => [doc.id, d().documents.find((x) => x.id === doc.id).updated_at])), dossier_annule: !!annulerDossier };
      const trace = { id, entite_id: dos.entite_id, dossier_id: dossierId, motif: m, services: lignes.map(({ r }) => r.id), retrait_facture: docs.length > 0, dossier_annule: !!annulerDossier, avant, apres, fait_le: maintenant, fait_par: c.utilisateur().user_id, prevenu_le: null, defait_le: null, defait_par: null };
      liste("dossier_annulations").push(trace);
      c.sauve();
      return { ok: true, annulation: clone(trace), lignes: lignesDe(dossierId) };
    },
    async annulationDefaire(id) {
      const a = liste("dossier_annulations").find((x) => x.id === id);
      if (!a) return refus("introuvable");
      const dos = dossierDe(a.dossier_id);
      if (!dos) return refus("introuvable");
      if (!c.droit(a.entite_id, "dossiers.ecrire")) return refus("droit");
      if (a.defait_le) return { ok: true, deja: true };
      if (a.prevenu_le) return refus("prevenu");
      if (a.avant.documents.length && !c.droit(a.entite_id, "documents.ecrire")) return refus("droit");
      if (!!dos.annule !== !!a.apres.dossier_annule) return refus("change", { quoi: "dossier" });
      for (const x of a.avant.reservations) {
        const r = d().reservations.find((y) => y.id === x.id);
        if (!r || r.statut !== "annule" || r.updated_at !== a.apres.reservations[x.id]) return refus("change", { quoi: "service", id: x.id });
      }
      for (const x of a.avant.documents) {
        const doc = d().documents.find((y) => y.id === x.id);
        if (!doc || doc.updated_at !== a.apres.documents[x.id]) return refus("change", { quoi: "document", id: x.id });
      }
      for (const x of a.avant.reservations) await this.modifier("reservations", x.id, { statut: x.statut, details: clone(x.details) });
      for (const x of a.avant.documents) await this.modifier("documents", x.id, { contenu: clone(x.contenu) });
      if (a.dossier_annule) await this.modifier("dossiers", a.dossier_id, { annule: false });
      // Comme la base : la décision « garder le reste » prise après l'annulation n'a plus de raison d'être.
      if (dossierDe(a.dossier_id).reste_garde_montant != null) await this.modifier("dossiers", a.dossier_id, { reste_garde_montant: null, reste_garde_motif: null, reste_garde_le: null, reste_garde_par: null });
      a.defait_le = new Date().toISOString();
      a.defait_par = c.utilisateur().user_id;
      c.sauve();
      return { ok: true, lignes: lignesDe(a.dossier_id) };
    },
    async annulationPrevenue(id) {
      const a = liste("dossier_annulations").find((x) => x.id === id);
      if (!a) return refus("introuvable");
      if (!c.droit(a.entite_id, "dossiers.ecrire")) return refus("droit");
      a.prevenu_le = a.prevenu_le || new Date().toISOString();
      c.sauve();
      return { ok: true, annulation: clone(a) };
    },
    // ---- D4 : rétablir ----
    async servicesRetablir({ dossierId, services = [], documents = [], reactiverDossier = false }) {
      if (!services.length && !reactiverDossier) return refus("vide");
      const dos = dossierDe(dossierId);
      if (!dos) return refus("introuvable");
      if (!c.droit(dos.entite_id, "dossiers.ecrire")) return refus("droit");
      if (documents.length && !c.droit(dos.entite_id, "documents.ecrire")) return refus("droit");
      const cibles = [];
      for (const s of services) {
        const r = d().reservations.find((x) => x.id === s.id && x.dossier_id === dossierId);
        if (!r) return refus("introuvable");
        if (r.statut !== "annule") return refus("pas_annule", { id: r.id });
        if (periime(r, s.vu)) return refus("change", { id: r.id });
        cibles.push(r);
      }
      const docs = [];
      for (const x of documents) {
        const doc = d().documents.find((y) => y.id === x.id && y.dossier_id === dossierId);
        if (!doc) return refus("introuvable");
        if (periime(doc, x.vu)) return refus("change_document", { id: doc.id });
        docs.push({ doc, x });
      }
      for (const { doc, x } of docs) await this.modifier("documents", doc.id, { contenu: x.contenu });
      for (const r of cibles) {
        const { annulation, annule_motif, annule_le, annule_avec_dossier, lignes_retirees, ...reste } = r.details || {};
        await this.modifier("reservations", r.id, { statut: "confirme", details: reste });
      }
      if (reactiverDossier && dos.annule) await this.modifier("dossiers", dossierId, { annule: false });
      // Des services rétablis changent ce qui est dû : la décision « garder le reste » est reprise (comme la base).
      if (dossierDe(dossierId).reste_garde_montant != null) await this.modifier("dossiers", dossierId, { reste_garde_montant: null, reste_garde_motif: null, reste_garde_le: null, reste_garde_par: null });
      c.sauve();
      return { ok: true, lignes: lignesDe(dossierId) };
    },
    // Ce que le dossier a de plus que les documents et paiements : les paiements retirés et la trace des annulations (lisibles avec les mêmes droits que la fiche).
    async annexesDossier(dossierId) {
      const dos = dossierDe(dossierId);
      if (!dos) return { retires: [], annulations: [] };
      return {
        retires: c.droit(dos.entite_id, "finances.voir") ? liste("paiements_retires").filter((x) => x.dossier_id === dossierId).map(clone) : [],
        annulations: liste("dossier_annulations").filter((x) => x.dossier_id === dossierId).map(clone),
      };
    },
  };
}
