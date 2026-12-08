// Démonstration : ce que font les fonctions de la migration 207 (fiduciaire_releve_lignes, preparer_releve_fiduciaire,
// envoyer_releves_fiduciaire, retirer_envoi_releve_fiduciaire), sur les données du navigateur. Mêmes règles, mêmes messages d'erreur.
import { venteConvertieValable } from "./devise-paiements-calc.mjs";
import { deviseEtrangere } from "./fiduciaire-local.mjs";
import { fiduciaireDisponible } from "./documents-reglages-calc.mjs";
import { partRemise, initiales, cleDestinataire } from "./fiduciaire-calc.mjs";
import { relevesAllumes } from "./releves-calc.mjs";

const nul = (v) => (v === undefined || v === "" ? null : v);
const num = (v) => (v === undefined || v === null || v === "" ? null : Number(v));

const voitReleves = (droit, voitTout, entiteId) => droit(entiteId, "fiduciaire.gerer") && droit(entiteId, "partenaires.nets") && voitTout(entiteId);
const exiger = (ctx, entiteId) => {
  if (!voitReleves(ctx.droit, ctx.voitTout, entiteId)) throw new Error("Droit insuffisant");
};

function remiseDe(data, r) {
  const ids = [r.ligne_id, ...((r.details && r.details.lignes_ids) || [])].filter(Boolean);
  if (!ids.length) return 0;
  const doc = (data.documents || [])
    .filter((x) => x.dossier_id === r.dossier_id && x.type === "facture" && ((x.contenu || {}).lignes || []).some((l) => ids.includes(l.id)))
    .sort((a, b) => String(b.date_emission || "").localeCompare(String(a.date_emission || "")) || String(b.created_at || "").localeCompare(String(a.created_at || "")))[0];
  return doc ? partRemise(doc.contenu, ids, r.montant_vente) : 0;
}

// Comme releve_vente_convertie (migration 285) : rien de plus sur les lignes des dossiers dans la devise de l'entreprise.
const venteDansLAutreDevise = (data, ctx, r, n) => {
  const devise = deviseEtrangere(data, ctx.resumeDe, r);
  return devise ? { vente: venteConvertieValable(n, { vente: r.montant_vente, devise, remise: remiseDe(data, r) }), vente_origine: r.montant_vente ?? null, devise_vente: devise, remise: 0 } : {};
};

export function releveLignesLocales(data, ctx, entiteId, mois) {
  exiger(ctx, entiteId);
  const dansMois = (d) => String(d || "").startsWith(mois.slice(0, 7));
  const services = new Map(data.reservations.filter((r) => r.entite_id === entiteId).map((r) => {
    const p = data.partenaires.find((x) => x.id === r.partenaire_id && x.entite_id === entiteId) || null;
    const d = data.dossiers.find((x) => x.id === r.dossier_id) || {};
    const c = data.clients.find((x) => x.id === d.client_id) || {};
    return [r.id, { r, p, d, annule: !!d.annule || r.statut === "annule", client: initiales(c.prenom, c.nom) }];
  }));
  // Le jour qui range un service : sa date ; sans date, sa première facture, sinon son net payé, sinon sa commission reçue (R405-01).
  const facturesDe = (id) => (data.fiduciaire_factures || []).filter((x) => x.entite_id === entiteId && x.reservation_id === id).map((x) => x.date_facture).filter(Boolean).sort();
  const netDe = (id) => data.reservations_nets.find((x) => x.reservation_id === id) || {};
  const jourDe = (r) => r.date_service || facturesDe(r.id)[0] || nul(netDe(r.id).paye_le) || nul(netDe(r.id).commission_recue_le) || nul(netDe(r.id).commission_partielle_le) || null;
  for (const s of services.values()) s.jour = jourDe(s.r);
  const groupes = new Map();
  for (const f of (data.fiduciaire_factures || []).filter((x) => x.entite_id === entiteId).sort((a, b) => String(a.date_facture).localeCompare(String(b.date_facture)) || String(a.created_at).localeCompare(String(b.created_at)) || String(a.numero).localeCompare(String(b.numero)))) {
    const s = services.get(f.reservation_id);
    const cle = !f.destinataire_id && s && s.p && (f.destinataire || {}).nom === s.p.nom ? s.p.id : cleDestinataire(f);
    const k = `${f.reservation_id}|${cle}`;
    const g = groupes.get(k) || { reservation_id: f.reservation_id, cle, premiere: f.date_facture, factures: [] };
    g.factures.push({ numero: f.numero, type: f.type, date: f.date_facture, montant: Number(f.montant), devise: f.devise });
    g.dernier = f;
    groupes.set(k, g);
  }
  const lignes = [];
  for (const { r, p, d, annule, client, jour } of services.values()) {
    if (!dansMois(jour)) continue;
    const n = data.reservations_nets.find((x) => x.reservation_id === r.id) || {};
    const g = p ? groupes.get(`${r.id}|${p.id}`) : null;
    if (annule && !g && !Number(n.net_paye) && !Number(n.commission_recue)) continue;
    const paiements = data.paiements.filter((x) => x.dossier_id === r.dossier_id);
    const rs = d.id ? ctx.resumeDe(d) : null;
    lignes.push({
      tri: [p ? p.id : "", jour, d.ref || "", r.id],
      l: {
        cle: p ? p.id : "", partenaire: p ? p.nom : "", adresse: p ? ((p.contact || {}).adresse || "") : "", reservation_id: r.id,
        origine: "service", dossier: d.ref || "", client, libelle: r.libelle, date_service: r.date_service,
        annule, sur_place: !!r.paye_sur_place, vente: num(r.montant_vente), remise: r.paye_sur_place || annule ? 0 : remiseDe(data, r),
        net_prevu: num(n.net_prevu), net_paye: num(n.net_paye), paye_le: nul(n.paye_le) ?? null, versements: n.paye_versements ?? null,
        commission_prevue: num(n.commission_prevue), commission_recue: num(n.commission_recue), commission_recue_le: nul(n.commission_recue_le) ?? null,
        // Seulement quand elle change la date, comme la base : un relevé déjà préparé reste identique (relectures R446-01 et B01).
        ...(nul(n.commission_partielle_le) && (!nul(n.commission_recue_le) || n.commission_partielle_le > n.commission_recue_le) ? { commission_partielle_le: n.commission_partielle_le } : {}),
        client_regle: !!rs && Number(rs.total) > 0 && Number(rs.recu) >= Number(rs.total),
        client_regle_le: paiements.length ? paiements.map((x) => x.date).sort().at(-1) : null,
        factures: g ? g.factures : [],
        ...venteDansLAutreDevise(data, ctx, r, n),
      },
    });
  }
  for (const g of groupes.values()) {
    const s = services.get(g.reservation_id);
    const autre = s && dansMois(s.jour) && !(s.p && g.cle === s.p.id);
    const supprime = !s && dansMois(g.premiere);
    if (!autre && !supprime) continue;
    const f = g.dernier;
    const date = s ? s.r.date_service : null;
    const ref = s ? s.d.ref || "" : "";
    lignes.push({
      tri: [g.cle, (s && s.jour) || g.premiere, ref, g.reservation_id],
      l: {
        cle: g.cle, partenaire: (f.destinataire || {}).nom || "", adresse: (f.destinataire || {}).adresse || "", reservation_id: g.reservation_id,
        origine: s ? "autre" : "supprime", dossier: ref, client: s ? s.client : "", libelle: s ? s.r.libelle : f.libelle,
        date_service: date, sur_place: f.cas === "sur_place", factures: g.factures,
      },
    });
  }
  const comparer = (a, b) => a.tri.reduce((x, v, i) => x || String(v).localeCompare(String(b.tri[i])), 0);
  return structuredClone(lignes.sort(comparer).map((x) => x.l));
}

export function relevesListe(data, ctx, entiteId, mois) {
  if (!voitReleves(ctx.droit, ctx.voitTout, entiteId)) return [];
  return structuredClone((data.fiduciaire_releves || []).filter((x) => x.entite_id === entiteId && x.mois.startsWith(mois.slice(0, 7))));
}

const lignesPartenaire = (data, ctx, entiteId, cle, mois) => releveLignesLocales(data, ctx, entiteId, mois).filter((l) => l.cle === cle);
const memes = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const versionsDe = (data, entiteId, cle, mois) => (data.fiduciaire_releves || []).filter((x) => x.entite_id === entiteId && x.partenaire_cle === cle && x.mois === mois).sort((a, b) => b.version - a.version);

export function preparerReleveLocal(data, ctx, entiteId, cle, mois) {
  const jour = `${String(mois).slice(0, 7)}-01`;
  if (!cle) throw new Error("Relevé impossible sans partenaire ni mois");
  exiger(ctx, entiteId);
  const reg = data.reglages[entiteId] || {};
  if (!fiduciaireDisponible(reg) || !relevesAllumes(reg)) throw new Error("Les relevés par partenaire ne sont pas allumés dans cette entreprise (réglages de l'écran Fiduciaire)");
  data.fiduciaire_releves = data.fiduciaire_releves || [];
  const lignes = lignesPartenaire(data, ctx, entiteId, cle, jour);
  const versions = versionsDe(data, entiteId, cle, jour);
  const dernier = versions[0];
  if (dernier && (dernier.envoye_le || dernier.telecharge_le) && memes(dernier.contenu.lignes, lignes)) return dernier.id;
  if (!lignes.length && !versions.some((v) => v.envoye_le)) throw new Error("Rien à mettre sur ce relevé");
  const e = reg.emetteur || {};
  const contenu = {
    partenaire: lignes.length ? { nom: lignes[0].partenaire, adresse: lignes[0].adresse } : dernier.contenu.partenaire,
    emetteur: Object.fromEntries(["nom", "sous_titre", "adresse", "telephone", "licence", "contact"].filter((k) => e[k] !== undefined && e[k] !== null).map((k) => [k, e[k]])),
    devise: reg.devise || "",
    lignes,
  };
  if (!contenu.emetteur.nom) throw new Error("L'identité de l'entreprise (Réglages, émetteur) est vide");
  // Une version téléchargée a pu partir par e-mail : elle reste telle quelle (R405-02).
  if (dernier && !dernier.envoye_le && !dernier.telecharge_le) {
    Object.assign(dernier, { contenu, prepare_le: ctx.maintenant, prepare_par: ctx.utilisateurId });
    return dernier.id;
  }
  const ligne = { id: crypto.randomUUID(), created_at: ctx.maintenant, entite_id: entiteId, partenaire_cle: cle, mois: jour, version: (dernier ? dernier.version : 0) + 1, contenu, prepare_le: ctx.maintenant, prepare_par: ctx.utilisateurId, envoye_le: null, envoye_par: null, telecharge_le: null };
  data.fiduciaire_releves.push(ligne);
  return ligne.id;
}

export function envoyerRelevesLocal(data, ctx, ids, date) {
  if (!date) throw new Error("La date d'envoi manque");
  const choisis = (data.fiduciaire_releves || []).filter((x) => ids.includes(x.id));
  // Tout ou rien, comme la base : tous les contrôles avant la première écriture.
  for (const r of choisis) {
    exiger(ctx, r.entite_id);
    if (date > ctx.aujourdhui) throw new Error("La date d'envoi ne peut pas être dans le futur");
    if (r.envoye_le) throw new Error("Ce relevé est déjà marqué envoyé");
    if (versionsDe(data, r.entite_id, r.partenaire_cle, r.mois)[0].version > r.version || !memes(r.contenu.lignes, lignesPartenaire(data, ctx, r.entite_id, r.partenaire_cle, r.mois))) {
      throw new Error(`Le relevé de ${r.contenu.partenaire.nom} a changé depuis sa préparation : préparez-le à nouveau`);
    }
  }
  for (const r of choisis) Object.assign(r, { envoye_le: date, envoye_par: ctx.utilisateurId });
  return choisis.length;
}

export function noterTelechargementLocal(data, ctx, id) {
  const r = (data.fiduciaire_releves || []).find((x) => x.id === id);
  if (!r) throw new Error("Droit insuffisant");
  exiger(ctx, r.entite_id);
  if (!r.envoye_le && !r.telecharge_le) r.telecharge_le = ctx.maintenant;
}

export function retirerEnvoiLocal(data, ctx, id) {
  const r = (data.fiduciaire_releves || []).find((x) => x.id === id);
  if (!r) throw new Error("Droit insuffisant");
  exiger(ctx, r.entite_id);
  if (!r.envoye_le) throw new Error("Ce relevé n'est pas marqué envoyé");
  if (versionsDe(data, r.entite_id, r.partenaire_cle, r.mois)[0].version > r.version) throw new Error("Une version plus récente existe : la mention d'envoi reste");
  Object.assign(r, { envoye_le: null, envoye_par: null });
}
