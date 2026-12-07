// Relevé mensuel par partenaire pour la fiduciaire : totaux, état et écarts avec ce qui est parti. Fonctions pures.
// Les lignes brutes viennent de la base (migration 207, fiduciaire_releve_lignes) ou de la démonstration (releves-local.mjs).
// Un relevé n'est pas une facture : il récapitule des factures déjà émises, les commissions reçues et les nets payés.
//   entrées : commissions reçues du partenaire ; sorties : nets payés au partenaire ; solde : entrées moins sorties (Jérémy, 01.12.2026) ;
//   part de l'agence : commission reçue ou marge, calculée comme pour les factures (cibleAgence) ;
//   reste dû : net prévu non payé et commission prévue non reçue, montrés à part, hors du solde.
import { cibleAgence, dateCommission } from "./fiduciaire-calc.mjs";
import { resteNet } from "./paiements-partenaire-calc.mjs";
import { fiduciaireDisponible } from "./documents-reglages-calc.mjs";
import { normaliser, comparer as comparerTri } from "./mobile-calc.mjs";

const arrondi = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const nombre = (x) => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
const somme = (liste, f) => arrondi(liste.reduce((s, x) => s + (nombre(f(x)) || 0), 0));

// La date montrée sur la ligne est celle que prend la facture (relecture R446-B02).
export { dateCommission };

export const relevesAllumes = (reglages) => ((reglages || {}).fiduciaire || {}).releves === true;
// Comme la base (fiduciaire_releve_voit, preparer_releve_fiduciaire) : les deux droits, la vue de tous les dossiers de l'entreprise et
// l'écran Fiduciaire disponible (relecture R405-05). `voitTout` et `reglages` : ceux de l'entreprise active.
export const peutVoirReleves = (peut, { voitTout = false, reglages = null } = {}) =>
  !!(peut("fiduciaire.gerer") && peut("partenaires.nets") && voitTout === true && fiduciaireDisponible(reglages || {}));

// Mois « AAAA-MM » : le mois d'avant ou d'après.
export function moisVoisin(mois, pas) {
  const [a, m] = mois.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + pas, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Les versements d'un net payé en plusieurs fois (migration 236) ; sans eux, le net payé et sa date.
export function versementsDe(l) {
  const v = Array.isArray(l.versements) ? l.versements.filter((x) => x && nombre(x.montant)) : [];
  if (v.length > 1) return v.map((x) => ({ date: x.date || null, montant: Number(x.montant) }));
  return nombre(l.net_paye) ? [{ date: l.paye_le || null, montant: Number(l.net_paye) }] : [];
}

export function calculerLigne(l) {
  const factures = l.factures || [];
  const facture = somme(factures, (f) => f.montant);
  const base = { ...l, factures, facture, entree: 0, sortie: 0, part: null, reste_net: 0, reste_commission: 0, manque: [], signal: null };
  // Ligne qui ne porte que des factures : le prestataire a changé, ou le service est supprimé. Un total non nul reste à annuler par un avoir.
  if (l.origine !== "service") return { ...base, part: 0, signal: facture !== 0 ? "ecart" : null };
  const cible = cibleAgence(
    { statut: l.annule ? "annule" : "", paye_sur_place: l.sur_place, montant_vente: l.vente, remise: l.remise },
    l,
    { regle: l.client_regle, date: l.client_regle_le },
    facture
  );
  base.entree = nombre(l.commission_recue) || 0;
  base.sortie = nombre(l.net_paye) || 0;
  // Annulé chez nous sans facture : plus rien ne revient à l'agence.
  base.part = cible.pret ? cible.cible : l.annule && !l.sur_place ? 0 : null;
  base.manque = cible.manque;
  if (!l.annule && l.sur_place && !l.commission_recue_le) base.reste_commission = Math.max(0, arrondi((nombre(l.commission_prevue) || 0) - base.entree));
  if (!l.annule && !l.sur_place) base.reste_net = resteNet(l.net_prevu, base.sortie);
  // Une facture annulée par un avoir sur un service encore bloqué compte comme « sans facture » : le motif reste écrit (R446-04).
  if (!factures.length || (facture === 0 && base.part === null && base.manque.length)) base.signal = l.annule && !(base.part > 0) ? null : "sans_facture";
  else if (base.part !== null ? base.part !== facture : facture !== 0) base.signal = "ecart";
  return base;
}

export function totaux(lignes) {
  const entrees = somme(lignes, (l) => l.entree);
  const sorties = somme(lignes, (l) => l.sortie);
  return {
    services: lignes.length,
    vente: somme(lignes, (l) => (l.annule ? 0 : l.vente)),
    entrees,
    sorties,
    solde: arrondi(entrees - sorties),
    part: somme(lignes, (l) => l.part),
    facture: somme(lignes, (l) => l.facture),
    reste_net: somme(lignes, (l) => l.reste_net),
    reste_commission: somme(lignes, (l) => l.reste_commission),
    sans_facture: lignes.filter((l) => l.signal === "sans_facture").length,
    ecarts: lignes.filter((l) => l.signal === "ecart").length,
  };
}

// Ce qui compte d'une ligne : un changement de l'un de ces champs fait d'un relevé envoyé un relevé « modifié ».
export const CHAMPS_SUIVIS = ["date_service", "dossier", "libelle", "annule", "sur_place", "vente", "net_prevu", "net_paye", "paiements", "commission_prevue", "commission_recue", "commission_recue_le", "part", "factures"];
const valeurSuivie = (l, champ) => {
  if (champ === "paiements") return versementsDe(l).map((v) => `${v.date || ""} ${v.montant}`).join(" + ");
  if (champ === "factures") return (l.factures || []).map((f) => `${f.numero} ${Number(f.montant)}`).join(" + ");
  if (champ === "annule" || champ === "sur_place") return !!l[champ];
  if (champ === "commission_recue_le") return dateCommission(l) || ""; // la date que la ligne montre (relecture R446-B16)
  if (champ === "date_service" || champ === "dossier" || champ === "libelle") return l[champ] || "";
  return nombre(l[champ]);
};
const cleLigne = (l) => `${l.reservation_id}`;

// Écarts entre les lignes d'une version et les lignes d'aujourd'hui. Renvoie [{ type: ajoute | retire | modifie, ligne, champs: [{ champ, avant, apres }] }].
export function comparer(avant, apres) {
  const a = new Map(avant.map((l) => [cleLigne(l), calculerLigne(l)]));
  const b = new Map(apres.map((l) => [cleLigne(l), calculerLigne(l)]));
  const sortie = [];
  for (const [cle, l] of b) {
    const v = a.get(cle);
    if (!v) sortie.push({ type: "ajoute", ligne: l, champs: [] });
    else {
      const champs = CHAMPS_SUIVIS.map((champ) => ({ champ, avant: valeurSuivie(v, champ), apres: valeurSuivie(l, champ) })).filter((c) => c.avant !== c.apres);
      if (champs.length) sortie.push({ type: "modifie", ligne: l, champs });
    }
  }
  for (const [cle, l] of a) if (!b.has(cle)) sortie.push({ type: "retire", ligne: l, champs: [] });
  return sortie;
}

// La base n'accepte d'envoyer qu'une version dont les lignes sont exactement celles du moment (nom du partenaire et paiement du client
// compris) : une version préparée n'est « prête » qu'à cette condition, sinon elle se refait.
const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

// État d'un relevé : lignes d'aujourd'hui et versions enregistrées (de ce partenaire et de ce mois).
//   a_preparer : rien d'enregistré ; prepare : la version prête dit la même chose qu'aujourd'hui ; perime : préparé, jamais envoyé, données changées ;
//   envoye : la dernière version envoyée dit toujours la même chose ; modifie : elle ne dit plus la même chose (`pret` : la version suivante déjà préparée).
export function etatReleve(lignes, versions) {
  const tri = [...(versions || [])].sort((x, y) => y.version - x.version);
  const derniere = tri[0] || null;
  const envoyee = tri.find((v) => v.envoye_le) || null;
  const brouillon = derniere && !derniere.envoye_le ? derniere : null;
  const aJour = brouillon ? stable(brouillon.contenu.lignes) === stable(lignes) : false;
  if (envoyee) {
    const changements = comparer(envoyee.contenu.lignes, lignes);
    return { code: changements.length ? "modifie" : "envoye", envoyee, brouillon, pret: aJour ? brouillon : null, changements };
  }
  if (brouillon) return { code: aJour ? "prepare" : "perime", envoyee: null, brouillon, pret: aJour ? brouillon : null, changements: aJour ? [] : comparer(brouillon.contenu.lignes, lignes) };
  return { code: "a_preparer", envoyee: null, brouillon: null, pret: null, changements: [] };
}

// Les relevés d'un mois : un par partenaire qui a des lignes aujourd'hui ou une version enregistrée. Les services sans prestataire sont à part.
export function relevesDuMois(lignes, versions) {
  const groupes = new Map();
  const groupe = (cle) => {
    if (!groupes.has(cle)) groupes.set(cle, { cle, brutes: [], versions: [] });
    return groupes.get(cle);
  };
  for (const l of lignes || []) groupe(l.cle || "").brutes.push(l);
  for (const v of versions || []) groupe(v.partenaire_cle).versions.push(v);
  // Un partenaire sans plus aucun service ne reste que si un relevé est parti : un brouillon vidé n'a plus rien à dire.
  const releves = [...groupes.values()].filter((g) => g.brutes.length || g.versions.some((v) => v.envoye_le)).map((g) => {
    const tri = [...g.versions].sort((x, y) => y.version - x.version);
    // La première ligne qui porte le nom : une facture ancienne sans destinataire ne rend pas muet un partenaire nommé ailleurs.
    const ligne = g.brutes.find((l) => String(l.partenaire || "").trim()) || g.brutes[0];
    const qui = ligne ? { nom: ligne.partenaire, adresse: ligne.adresse } : (tri[0] && tri[0].contenu.partenaire) || { nom: "", adresse: "" };
    const calculees = g.brutes.map(calculerLigne);
    return { cle: g.cle, nom: String(qui.nom || "").trim(), adresse: qui.adresse || "", brutes: g.brutes, lignes: calculees, totaux: totaux(calculees), versions: tri, etat: g.cle ? etatReleve(g.brutes, g.versions) : { code: "sans_partenaire", changements: [], pret: null, envoyee: null, brouillon: null } };
  });
  return releves.sort((x, y) => Number(!x.cle) - Number(!y.cle) || x.nom.localeCompare(y.nom, "en", { sensitivity: "base" }));
}

export const totauxDuMois = (releves) => totaux(releves.flatMap((r) => r.lignes));

// Page de synthèse du PDF : les services sans prestataire (null s'il n'y en a pas) et le total de tout le mois, eux compris,
// pour que le PDF dise le même total que l'écran et le tableur. `versions` : les relevés imprimés.
export function totauxSynthese(versions, sansPartenaire = []) {
  const seuls = sansPartenaire.map(calculerLigne);
  return { sans: seuls.length ? totaux(seuls) : null, total: totaux([...versions.flatMap((v) => v.contenu.lignes.map(calculerLigne)), ...seuls]) };
}

// ---- Recherche, état et tri de la liste des relevés d'un mois (07.12.2026) ------------------------------------------------------------
// Les états regroupés en puces : chaque relevé est dans une seule puce, la somme des puces égale le mois.
//   a_preparer : à préparer ou périmé ; prepares : préparé, pas encore envoyé ; envoyes : envoyé ; a_revoir : modifié depuis l'envoi ou sans prestataire.
export const PUCES_RELEVES = ["a_preparer", "prepares", "envoyes", "a_revoir"];
export const puceDuReleve = (r) => ({ a_preparer: "a_preparer", perime: "a_preparer", prepare: "prepares", envoye: "envoyes", modifie: "a_revoir", sans_partenaire: "a_revoir" })[r.etat.code] || "a_preparer";
// Le texte où chercher : le partenaire, ses services et leurs clients (sans accents, mots dans le désordre).
export const texteDuReleve = (r) => [r.nom, ...(r.lignes || []).flatMap((l) => [l.libelle, l.client, l.dossier])].filter((x) => typeof x === "string" && x).join(" ");
export function filtrerReleves(liste, { recherche = "", puce = "" } = {}) {
  const mots = normaliser(recherche).split(/\s+/).filter(Boolean);
  return liste.filter((r) => (!puce || puceDuReleve(r) === puce) && (!mots.length || mots.every((m) => normaliser(texteDuReleve(r)).includes(m))));
}
// Les tris : partenaire, solde, part de l'agence, nombre de services, état. « Sans prestataire » (clé vide) reste en bas : ce n'est pas un partenaire.
const VALEURS_RELEVES = { nom: (r) => r.nom, solde: (r) => r.totaux.solde, part: (r) => r.totaux.part, services: (r) => r.totaux.services, etat: (r) => PUCES_RELEVES.indexOf(puceDuReleve(r)) };
export function trierReleves(liste, { cle = "", sens = 1 } = {}) {
  const valeur = VALEURS_RELEVES[cle];
  if (!valeur) return liste.slice();
  return liste.map((r, i) => ({ r, i })).sort((a, b) => Number(!a.r.cle) - Number(!b.r.cle) || comparerTri(valeur(a.r), valeur(b.r)) * sens || a.i - b.i).map((x) => x.r);
}
