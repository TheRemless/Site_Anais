// Démonstration : les gestes de la fiche dossier que la vraie base fait par des fonctions (migrations 265, 266 et 267). Mêmes contrôles, mêmes réponses
// { ok, raison, … } : paiement retiré gardé barré, « garder le reste », annuler plusieurs services, défaire, rétablir. Les méthodes s'ajoutent au magasin de démonstration
// (`this` est le magasin : les écritures passent par son `modifier`, avec le journal et les nets qui suivent).
// Pas de transaction ici : une seule personne, un seul onglet à la fois ; tout est contrôlé AVANT la première écriture, comme la base le fait (un refus n'écrit rien).
import { imputationDossier } from "./operations-calc.mjs";
import { totalDossier, sommePaiements, aujourdhui } from "./calc.mjs";

const refus = (raison, plus = {}) => ({ ok: false, raison, ...plus });
const clone = (x) => structuredClone(x);
const arr = (n) => Math.round((Number(n) || 0) * 100) / 100;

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
  const gardeDe = (dossierId) => liste("dossiers_gardes").find((g) => g.dossier_id === dossierId) || null;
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
      await this.rafraichirGarde(p.dossier_id);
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
      await this.rafraichirGarde(r.dossier_id);
      c.sauve();
      return { ok: true, paiement: clone(p) };
    },
    // Comme recalculer_dossier (migration 266) : le montant gardé ne dépasse jamais ce qui dépasse encore ; il baisse (jusqu'à disparaître) quand de l'argent est rendu.
    async rafraichirGarde(dossierId) {
      const g = gardeDe(dossierId);
      const dos = dossierDe(dossierId);
      if (!g || !dos) return;
      // Ce qui dépasse encore, sans retirer le montant gardé (le résumé, lui, le retire déjà).
      const libre = imputationDossier({ total: totalDossier(d().documents.filter((x) => x.dossier_id === dossierId)), recu: sommePaiements(d().paiements.filter((p) => p.dossier_id === dossierId)), reservations: d().reservations.filter((r) => r.dossier_id === dossierId), annule: !!dos.annule, garde: 0 }).excedent;
      if (g.montant > libre) {
        if (libre > 0) g.montant = libre;
        else d().dossiers_gardes = liste("dossiers_gardes").filter((x) => x.dossier_id !== dossierId);
      }
    },
    // ---- D2 : garder le reste ----
    async resteGarder(dossierId, motif, vu) {
      const m = String(motif || "").trim();
      if (!m || m.length > 300) return refus("motif");
      const dos = dossierDe(dossierId);
      if (!dos) return refus("introuvable");
      if (!c.droit(dos.entite_id, "paiements.ecrire")) return refus("droit");
      const resume = await this.resumeDossier(dossierId);
      const rendre = arr((Number(resume.a_rembourser) || 0) + (Number(resume.trop_percu) || 0));
      if (rendre <= 0) return refus("rien");
      if (vu === null || vu === undefined || Math.round(Number(vu) * 100) !== Math.round(rendre * 100)) return refus("change", { a_rembourser: rendre });
      const g = gardeDe(dossierId);
      if (g) Object.assign(g, { montant: arr(g.montant + rendre), motif: g.motif ? `${g.motif} ; ${m}`.slice(0, 300) : m });
      else liste("dossiers_gardes").push({ dossier_id: dossierId, entite_id: dos.entite_id, montant: rendre, motif: m, garde_le: new Date().toISOString(), garde_par: c.utilisateur().user_id });
      c.sauve();
      return { ok: true, montant: rendre, garde: gardeDe(dossierId).montant };
    },
    async resteRouvrir(dossierId) {
      const dos = dossierDe(dossierId);
      if (!dos) return refus("introuvable");
      if (!c.droit(dos.entite_id, "paiements.ecrire")) return refus("droit");
      if (!gardeDe(dossierId)) return { ok: true, deja: true };
      d().dossiers_gardes = liste("dossiers_gardes").filter((x) => x.dossier_id !== dossierId);
      c.sauve();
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
      // Le dossier est annulé quand plus aucun service ne reste actif : décidé ici, jamais d'après l'écran.
      const toutes = d().reservations.filter((r) => r.dossier_id === dossierId);
      const restent = toutes.filter((r) => r.statut !== "annule" && !lignes.some((l) => l.r.id === r.id)).length;
      if (annulerDossier && restent > 0) return refus("dossier_change");
      const annule = restent === 0 && (toutes.length > 0 || annulerDossier);
      const id = c.uid();
      const maintenant = new Date().toISOString();
      const avant = { reservations: lignes.map(({ r }) => ({ id: r.id, statut: r.statut, details: clone(r.details || {}) })), dossier_annule: false };
      const documentsAvant = docs.map(({ doc }) => ({ document_id: doc.id, contenu: clone(doc.contenu), envoye_le: doc.envoye_le || null }));
      for (const { doc, x } of docs) await this.modifier("documents", doc.id, { contenu: x.contenu, updated_at: maintenant });
      for (const { r, s } of lignes) {
        const retirees = s.lignes && typeof s.lignes === "object" && !Array.isArray(s.lignes) ? s.lignes : {};
        await this.modifier("reservations", r.id, { statut: "annule", details: { ...(r.details || {}), annulation: id, annule_motif: m, annule_le: maintenant, ...(annule ? { annule_avec_dossier: true } : {}), ...(Object.keys(retirees).length ? { lignes_retirees: retirees } : {}) } });
      }
      if (annule) await this.modifier("dossiers", dossierId, { annule: true });
      const apres = { reservations: Object.fromEntries(lignes.map(({ r }) => [r.id, d().reservations.find((x) => x.id === r.id).updated_at])), documents: Object.fromEntries(docs.map(({ doc }) => [doc.id, d().documents.find((x) => x.id === doc.id).updated_at])), dossier_annule: annule };
      const trace = { id, entite_id: dos.entite_id, dossier_id: dossierId, motif: m, services: lignes.map(({ r }) => r.id), retrait_facture: docs.length > 0, dossier_annule: annule, avant, apres, fait_le: maintenant, fait_par: c.utilisateur().user_id, prevenu_le: null, defait_le: null, defait_par: null };
      liste("dossier_annulations").push(trace);
      liste("dossier_annulations_documents").push(...documentsAvant.map((x) => ({ annulation_id: id, entite_id: dos.entite_id, dossier_id: dossierId, ...x })));
      await this.rafraichirGarde(dossierId);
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
      const documentsAvant = liste("dossier_annulations_documents").filter((x) => x.annulation_id === a.id);
      if (a.retrait_facture && (!c.droit(a.entite_id, "documents.ecrire") || !c.droit(a.entite_id, "finances.voir"))) return refus("droit");
      if (!!dos.annule !== !!a.apres.dossier_annule) return refus("change", { quoi: "dossier" });
      for (const x of a.avant.reservations) {
        const r = d().reservations.find((y) => y.id === x.id);
        if (!r || r.statut !== "annule" || r.updated_at !== a.apres.reservations[x.id]) return refus("change", { quoi: "service", id: x.id });
      }
      for (const x of documentsAvant) {
        const doc = d().documents.find((y) => y.id === x.document_id);
        if (!doc || doc.updated_at !== a.apres.documents[x.document_id]) return refus("change", { quoi: "document", id: x.document_id });
      }
      // De l'argent est entré, parti ou a été retiré depuis l'annulation : la défaire remettrait un dû peut-être déjà réglé ou rendu.
      // La démo date certaines lignes du seul jour (aujourdhui(), jour de l'appareil) et l'annulation de l'instant (UTC) : comparées comme textes, une ligne
      // du jour passait pour postérieure dès que l'appareil avait changé de jour avant UTC. Un jour seul compte s'il est après le jour de l'annulation.
      const jourFait = aujourdhui(new Date(a.fait_le));
      const depuis = (v) => !!v && (String(v).length <= 10 ? String(v) > jourFait : Date.parse(v) > Date.parse(a.fait_le));
      if (d().paiements.some((p) => p.dossier_id === a.dossier_id && (depuis(p.created_at) || depuis(p.updated_at))) || liste("paiements_retires").some((p) => p.dossier_id === a.dossier_id && depuis(p.retire_le))) return refus("change", { quoi: "paiement" });
      for (const x of a.avant.reservations) await this.modifier("reservations", x.id, { statut: x.statut, details: clone(x.details) });
      for (const x of documentsAvant) await this.modifier("documents", x.document_id, { contenu: clone(x.contenu) });
      if (a.dossier_annule) await this.modifier("dossiers", a.dossier_id, { annule: false });
      a.defait_le = new Date().toISOString();
      a.defait_par = c.utilisateur().user_id;
      await this.rafraichirGarde(a.dossier_id);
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
        cibles.push({ r, s });
      }
      const docs = [];
      for (const x of documents) {
        const doc = d().documents.find((y) => y.id === x.id && y.dossier_id === dossierId);
        if (!doc) return refus("introuvable");
        if (periime(doc, x.vu)) return refus("change_document", { id: doc.id });
        docs.push({ doc, x });
      }
      for (const { doc, x } of docs) await this.modifier("documents", doc.id, { contenu: x.contenu });
      for (const { r, s } of cibles) {
        const { annulation, annule_motif, annule_le, annule_avec_dossier, lignes_retirees, ...reste } = r.details || {};
        // Les lignes qui n'ont pas pu revenir sur la facture restent dans la réservation, pour une autre fois.
        await this.modifier("reservations", r.id, { statut: "confirme", details: s.garder_lignes && lignes_retirees ? { ...reste, lignes_retirees } : reste });
      }
      if (reactiverDossier && dos.annule) await this.modifier("dossiers", dossierId, { annule: false });
      await this.rafraichirGarde(dossierId);
      c.sauve();
      return { ok: true, lignes: lignesDe(dossierId) };
    },
    // Ce que le dossier a de plus que les documents et paiements : les paiements retirés, le montant gardé et la trace des annulations (mêmes droits de lecture que la base).
    async annexesDossier(dossierId) {
      const dos = dossierDe(dossierId);
      if (!dos) return { retires: [], annulations: [], garde: null };
      const finances = c.droit(dos.entite_id, "finances.voir");
      return {
        retires: finances ? liste("paiements_retires").filter((x) => x.dossier_id === dossierId).map(clone) : [],
        garde: finances && gardeDe(dossierId) ? clone(gardeDe(dossierId)) : null,
        annulations: c.droit(dos.entite_id, "dossiers.lire") ? liste("dossier_annulations").filter((x) => x.dossier_id === dossierId).map(clone) : [],
      };
    },
  };
}
