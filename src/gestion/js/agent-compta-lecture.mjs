// Agent de Gestion : l'interlocuteur comptable, EN LECTURE (03.12.2026, « faudrait qu'Anaïs puisse vraiment discuter de tout avec
// l'assistant »). Cinq outils, sans aucun appel à l'IA, sur toutes les entreprises de l'organisation où la personne a le droit, quelle que
// soit celle où la discussion est ouverte :
//   - compta_dus : ce qu'on nous doit (clients, commissions) et ce qu'on doit (nets), par partenaire et par mois ;
//   - compta_mois : le point d'un mois (banque, commissions, nets, dépenses, ventes), comparé au mois d'avant ;
//   - compta_a_boucler : ce qui manque pour boucler un mois, en liste courte avec le geste et l'écran ;
//   - compta_fiduciaire : à facturer, ce qui bloque et pourquoi, relevés à préparer, envoyés, modifiés depuis l'envoi ;
//   - compta_detail : d'où vient un montant (calcul, factures, correction) et qui a changé quoi (journal).
//
// AUCUNE SECONDE FORMULE : chaque montant vient du calcul de l'écran, importé tel quel (duParPartenaire, aRecevoirParPartenaire,
// resume, cibleAgence, relevesDuMois, syntheseMois, les mesures de stats-calc). Les totaux sont ceux des outils : le modèle n'additionne rien.
//
// CE FICHIER EST LA SOURCE. La fonction « agent » embarque sa copie regroupée avec les calculs, supabase/functions/agent/compta-lecture.js,
// fabriquée par « node scripts/regrouper-compta.mjs » (un test vérifie qu'elle est à jour). La démonstration importe ce fichier-ci.
//
// Droits : ctx.compta.entreprises() les relit à CHAQUE appel, entreprise par entreprise, avec la session de la personne. Chaque section a la
// règle de son écran. Ce qui a servi à répondre est noté (`droits`) : la discussion n'est ensuite lisible que par qui tient les mêmes
// (migration des discussions réservées). Aucune écriture : un test lit ce fichier et sa source de données.
import { resume, formatMontant } from "./calc.mjs";
import { tr, N_ } from "./i18n.mjs";
import { aRecevoirParPartenaire, sommeRestes, derniereCorrection } from "./encaisser-calc.mjs";
import { duParPartenaire } from "./operations-calc.mjs";
import { detailDu, netAvecBanque, sortisParNet, resteNet } from "./paiements-partenaire-calc.mjs";
import { cibleAgence, aEmettre, reglagesFid, dateCommission } from "./fiduciaire-calc.mjs";
import { relevesDuMois, relevesAllumes } from "./releves-calc.mjs";
import { syntheseMois, adresseBanque, TYPES_PART } from "./banque-calc.mjs";
import { paiementsCandidats } from "./banque-fiches.mjs";
import { valeur, variation, periodeComparee, debutMois, finDeMois } from "./stats-calc.mjs";
import { moduleAllume, fonctionnementDe } from "./modules.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { fiduciaireDisponible } from "./documents-reglages-calc.mjs";
import { texteManque, netAZero } from "./fiduciaire-textes.mjs";
import { propre, refMouvement, NOMS_OUTILS_COMPTA } from "./agent-banque-lecture.mjs";
// Le moteur des questions de la comptabilité (écran Comptabilité, PR 475) : « noté mais introuvable en banque ». Une seule règle pour les deux.
import { constats } from "./controles-compta-calc.mjs";

// La banque_fiches_possibles de la Banque classe les paiements des clients avec la même fonction que l'écran « Expliquer ».
export { paiementsCandidats };

export { NOMS_OUTILS_COMPTA };
export const LIGNES_MAX = 15;
export const PARTENAIRES_MAX = 15;
export const MOIS_MAX = 12;
export const DETAILS_MAX = 3;
export const JOURNAL_MAX = 12;
export const REPONSE_MAX = 16000;
// Au-delà, la lecture échoue : jamais un total calculé sur une partie des lignes.
export const LECTURE_MAX = 100000;

const S = (description) => ({ type: "string", description });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const ENTREPRISE = S("Nom d'une entreprise (« Secret », « Taxi », « Zwald »), ou \"\" pour toutes celles que la personne a le droit de voir (le défaut : n'en choisis une que si la question la nomme).");
const MOIS = (t) => S(`${t} Format AAAA-MM.`);
const COMMUN =
  " Lecture seule, sur toutes les entreprises de l'organisation où la personne a le droit, quelle que soit celle de la discussion. Chaque ligne dit son entreprise et sa devise. N'additionne rien toi-même : les totaux sont dans le résultat, jamais entre devises différentes. Chaque total porte sa « regle » (à quelle date il se rattache au mois) : dis-la quand deux chiffres diffèrent. Les champs « lien » sont des adresses de l'écran : recopie-les tels quels.";
export const OUTILS_COMPTA = [
  {
    name: "compta_dus",
    description: "Ce qu'on nous doit et ce qu'on doit, à ce jour : clients à encaisser, commissions à recevoir des partenaires (par partenaire et par mois du service), nets à payer aux partenaires (par partenaire et par mois du service). Mêmes chiffres que les écrans « À encaisser » et « Dû aux partenaires »." + COMMUN,
    input_schema: obj({
      vue: { type: "string", enum: ["", "clients", "commissions", "nets"], description: "Une seule partie, ou \"\" pour les trois." },
      mois: S("AAAA-MM pour ne garder que les services de ce mois (commissions et nets), ou \"\" pour tout ce qui reste dû."),
      partenaire: S("Mots du nom d'un partenaire, ou \"\"."),
      entreprise: ENTREPRISE,
    }),
  },
  {
    name: "compta_mois",
    description: "Le point d'un mois : entrées et sorties en banque, ce qui reste à expliquer, dépenses par catégorie, commissions reçues, prévues et encore à recevoir, nets payés et dus, ventes et encaissements des clients, comparés au mois d'avant." + COMMUN,
    input_schema: obj({ mois: MOIS("Le mois voulu, ou \"\" pour le mois en cours."), entreprise: ENTREPRISE }),
  },
  {
    name: "compta_a_boucler",
    description: "Ce qui manque pour boucler un mois : relevé non importé, mouvements à expliquer, propositions à valider, dépenses sans pièce, commissions non reçues, commissions et nets non notés, nets à payer, factures de la fiduciaire à émettre, à revoir ou à envoyer, relevés par partenaire à préparer ou modifiés. Liste courte, avec le nombre, le montant, le geste et le lien de l'écran." + COMMUN,
    input_schema: obj({ mois: MOIS("Le mois à boucler, ou \"\" pour le mois précédent."), entreprise: ENTREPRISE }),
  },
  {
    name: "compta_fiduciaire",
    description: "La fiduciaire : factures et avoirs à émettre, ce qui empêche de facturer et pourquoi, services à revoir, factures émises pas encore envoyées, relevés par partenaire (à préparer, préparés, envoyés, modifiés depuis l'envoi). Une entreprise où la fiduciaire est éteinte (Taxi) n'y figure jamais." + COMMUN,
    input_schema: obj({ mois: MOIS("Le mois des relevés, des services bloqués et des factures, ou \"\" pour le mois précédent."), entreprise: ENTREPRISE }),
  },
  {
    name: "compta_detail",
    description: "Pourquoi ce montant : le détail du calcul d'une commission, d'un net ou d'une facture pour la fiduciaire (prix, net, commission prévue et reçue, dates, correction), les factures du service et l'historique de qui a changé quoi. Cherche par référence de dossier (« 2026-0142 »), numéro de facture (« COM-2026-004 »), ou mots du client, du partenaire et du service. Avant de parler d'un chiffre qui surprend, appelle-le." + COMMUN,
    input_schema: obj({ recherche: S("Référence de dossier, numéro de facture ou mots."), entreprise: ENTREPRISE }),
  },
];

// ---- Petits outils -----------------------------------------------------------------------------------------------------------------------
const nombre = (x) => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
const c2 = (x) => Math.round(Number(x || 0) * 100);
// Une somme au centime de montants déjà calculés par les écrans, dans une même devise.
const total = (liste, f = (x) => x) => liste.reduce((s, x) => s + c2(f(x)), 0) / 100;
const plat = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const motsDe = (s) => plat(s).split(/[^a-z0-9]+/).filter(Boolean);
const contient = (texte, mots) => {
  const t = plat(texte);
  return mots.every((m) => t.includes(m));
};
const moisValide = (s) => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const moisDe = (iso) => String(iso || "").slice(0, 7);
const moisPrecedent = (mois) => debutMois(`${mois}-01`, -1).slice(0, 7);
const jjmmaaaa = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || "") ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const parCle = (liste, k = "id") => new Map((liste || []).map((x) => [x[k], x]));
const groupes = (liste, cle) => {
  const m = new Map();
  for (const x of liste) {
    const k = cle(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
// Une liste coupée dit toujours combien il y en avait ; les totaux, eux, sont calculés avant la coupe.
const couper = (liste, max) => (liste.length > max ? { lignes: liste.slice(0, max), liste_coupee: `${max} montrées sur ${liste.length} ; les totaux comptent tout.` } : { lignes: liste });

// Un lien vers un écran, dans l'entreprise voulue (liste blanche à l'écran, agent-liens.mjs).
export const lienEcran = (chemin, entite) => `${chemin}${chemin.includes("?") ? "&" : "?"}entite=${entite}`;

// ---- Entreprises et droits ---------------------------------------------------------------------------------------------------------------
// Ce que chaque entreprise permet à la personne, d'après les mêmes règles que ses écrans.
export function accesDe(e, options) {
  const p = new Set(e.permissions || []);
  const r = e.reglages || {};
  const mode = fonctionnementDe(r);
  const taxi = estTaxi(r);
  const contexte = { reglages: r, publieSite: e.publie_site, options };
  const lire = p.has("dossiers.lire");
  const fiduciaire = fiduciaireDisponible(r) && reglagesFid(r).actif && moduleAllume("fiduciaire", contexte);
  return {
    mode,
    taxi,
    // À encaisser : les clients (jamais en Taxi), puis les commissions (excursions et Taxi).
    clients: lire && p.has("finances.voir") && !taxi,
    commissions: lire && p.has("partenaires.nets") && mode !== "sur_mesure",
    nets: lire && p.has("partenaires.nets") && moduleAllume("du", contexte),
    stats: p.has("analytics.voir") && p.has("finances.voir"),
    statsNets: p.has("partenaires.nets"),
    banque: e.banque === true,
    salaires: p.has("salaires.voir"),
    fiduciaire,
    preparer: fiduciaire && (p.has("fiduciaire.preparer") || p.has("fiduciaire.gerer")),
    gerer: fiduciaire && p.has("fiduciaire.gerer"),
    releves: fiduciaire && p.has("fiduciaire.gerer") && p.has("partenaires.nets") && e.voit_tout === true && relevesAllumes(r),
    journal: p.has("journal.voir"),
    partenaires: p.has("partenaires.lire"),
    finances: p.has("finances.voir"),
    netsVus: p.has("partenaires.nets"),
  };
}
const CAPACITES = ["clients", "commissions", "nets", "stats", "banque", "preparer"];
// La personne a-t-elle de quoi parler d'argent quelque part ? Sinon les outils ne sont même pas proposés.
export const aUnAccesCompta = (entreprises, options) => (entreprises || []).some((e) => CAPACITES.some((c) => accesDe(e, options)[c]));

export const peutLireCompta = (ctx) =>
  !!(ctx && ctx.compta && ctx.compta.permis === true && ["entreprises", "options", "reservations", "nets", "dossiers", "clients", "partenaires", "sortisBanque", "faits", "aPreparer", "factures", "releveLignes", "releveVersions", "calcul", "journal", "comptes", "banqueMois", "paiements", "imports", "partsFiches", "reponses"].every((f) => typeof ctx.compta[f] === "function"));

const libelleEntreprise = (e) => propre(e.nom || e.slug, 60);
function choisirEntreprises(entreprises, saisie) {
  const mots = motsDe(saisie);
  if (!mots.length) return entreprises;
  // Le nom exact d'abord ; sinon les entreprises dont le nom porte TOUS les mots (« Taxi » ne ramène pas celles qui partagent un autre mot).
  const exactes = entreprises.filter((e) => [plat(e.nom), plat(e.slug)].includes(plat(saisie).trim()));
  return exactes.length ? exactes : entreprises.filter((e) => contient(`${e.nom} ${e.slug}`, mots));
}

// Le contexte d'un appel : les droits relus, et ce qui a servi à répondre.
async function ouvrir(ctx, saisie) {
  const [toutes, options] = await Promise.all([ctx.compta.entreprises(), ctx.compta.options()]);
  const choisies = choisirEntreprises(toutes || [], saisie);
  const droits = new Set();
  const a = new Map((toutes || []).map((e) => [e.id, accesDe(e, options || [])]));
  // `exiger` : ce qu'il faudra tenir pour relire la réponse. La portée « toute » compte aussi : un total de tous les dossiers ne se relit
  // pas avec une portée limitée aux siens.
  const exiger = (e, ...codes) => {
    for (const c of codes) droits.add(`${e.id}:${c}`);
    // Les noms des partenaires sortent avec les chiffres : ils se relisent avec le droit de les voir.
    if ((e.permissions || []).includes("partenaires.lire")) droits.add(`${e.id}:partenaires.lire`);
    if (e.voit_tout === true) droits.add(`${e.id}:voit_tout`);
  };
  return { toutes: toutes || [], choisies, options: options || [], droits, exiger, acces: (e) => a.get(e.id), erreur: saisie && !choisies.length ? { erreur: "entreprise_inconnue", entreprises: (toutes || []).map(libelleEntreprise) } : null };
}

// Les lignes d'une entreprise, lues une fois par appel.
function donneesDe(ctx, e, acces) {
  const memo = new Map();
  const une = (cle, f) => {
    if (!memo.has(cle)) memo.set(cle, f());
    return memo.get(cle);
  };
  const base = () =>
    une("base", async () => {
      const [reservations, dossiers, partenaires] = await Promise.all([ctx.compta.reservations(e.id), ctx.compta.dossiers(e.id), acces.partenaires ? ctx.compta.partenaires(e.id) : []]);
      return { reservations, dossiers, parDossier: parCle(dossiers), ecartees: new Set(dossiers.filter((d) => d.annule).map((d) => d.id)), partenaires: parCle(partenaires) };
    });
  // La ligne privée telle que notée, sans la banque : la fiduciaire ne compte que ce qui est noté (comme son écran).
  const netsNotes = () => une("netsNotes", async () => (acces.netsVus ? parCle(await ctx.compta.nets(e.id), "reservation_id") : new Map()));
  return {
    base,
    netsNotes,
    // La ligne privée d'un service, complétée de ce que la banque a sorti pour elle, comme l'écran du dû.
    nets: () =>
      une("nets", async () => {
        if (!acces.netsVus) return () => null;
        const [par, sortis] = await Promise.all([netsNotes(), ctx.compta.sortisBanque(e.id)]);
        const carte = sortisParNet(sortis);
        return (r) => netAvecBanque(par.get(r.id) || null, carte);
      }),
    clients: async (ids) => {
      const lus = await ctx.compta.clients(e.id, [...new Set(ids.filter(Boolean))]);
      return new Map(lus.map((c) => [c.id, propre([c.prenom, c.nom].filter(Boolean).join(" "), 60)]));
    },
    nomPartenaire: async (id) => {
      const b = await base();
      if (!acces.partenaires) return "partenaire (son accès ne montre pas les noms)";
      return propre((b.partenaires.get(id) || {}).nom, 60) || "Sans partenaire";
    },
    devise: String((e.reglages || {}).devise || "").toUpperCase(),
  };
}

// ---- Ce qu'on nous doit, ce qu'on doit -------------------------------------------------------------------------------------------------
const REGLE_CLIENTS = "à ce jour : dossiers acceptés ou avec acompte où il reste à régler chez nous (écran « À encaisser »), sans découpage par mois";
const REGLE_COMMISSIONS = "services payés sur place pas encore soldés (écran « À encaisser »), rattachés au mois du service";
const REGLE_NETS = "services réglés chez nous, net prévu moins payé ou sorti en banque (écran « Dû aux partenaires »), rattachés au mois du service";

export async function dusClients(ctx, e, d) {
  const b = await d.base();
  // Le même calcul que l'écran : resume() sur le dossier complété de son résumé en base, sans documents chargés.
  const db = { documents: [], paiements: [], clients: [] };
  const resumes = b.dossiers.map((x) => resume(x, db, e.reglages || {}));
  const dus = resumes.filter((r) => (r.statut === "accepte" || r.statut === "acompte") && r.reste > 0).sort((x, y) => String(x.dossier.date_depart || "9999").localeCompare(String(y.dossier.date_depart || "9999")) || y.reste - x.reste);
  const rembourser = resumes.filter((r) => Number(r.dossier.a_rembourser) > 0);
  const parDevise = groupes(dus, (r) => String(r.devise || d.devise).toUpperCase());
  const noms = await d.clients([...dus.slice(0, LIGNES_MAX), ...rembourser.slice(0, LIGNES_MAX)].map((r) => r.dossier.client_id));
  const ligne = (r, montant) => ({ client: noms.get(r.dossier.client_id) || "", dossier: r.dossier.ref || "", ...(r.dossier.date_depart ? { depart: r.dossier.date_depart } : {}), ...montant, devise: String(r.devise || d.devise).toUpperCase(), lien: lienEcran(`#/dossier/${r.dossier.id}`, e.id) });
  return {
    regle: REGLE_CLIENTS,
    totaux: [...parDevise].map(([devise, l]) => ({ devise, reste: total(l, (r) => r.reste), dossiers: l.length })),
    lignes: dus.slice(0, LIGNES_MAX).map((r) => ligne(r, { reste: r.reste })),
    ...(dus.length > LIGNES_MAX ? { liste_coupee: `${LIGNES_MAX} dossiers montrés sur ${dus.length} ; les totaux comptent tout.` } : {}),
    ...(rembourser.length ? { a_rembourser_aux_clients: rembourser.slice(0, LIGNES_MAX).map((r) => ligne(r, { a_rembourser: Number(r.dossier.a_rembourser) })) } : {}),
    lien: lienEcran("#/encaisser", e.id),
  };
}

async function filtrePartenaire(d, mots) {
  if (!mots.length) return () => true;
  const b = await d.base();
  return (id) => contient((b.partenaires.get(id) || {}).nom || "", mots);
}

// Les commissions à recevoir : le calcul de l'écran « À encaisser », sur tous les services ou sur ceux d'un mois.
export async function dusCommissions(ctx, e, d, { mois = "", mots = [] } = {}) {
  const [b, netDe] = await Promise.all([d.base(), d.nets()]);
  const garde = await filtrePartenaire(d, mots);
  const ajd = ctx.aujourdhui;
  const services = b.reservations.filter((r) => (!mois || moisDe(r.date_service) === mois) && garde(r.partenaire_id));
  const parPartenaire = aRecevoirParPartenaire(services, netDe, { ecartees: b.ecartees, ajd }).filter((p) => p.reste > 0 || p.dossiers.some((x) => x.sansCommission));
  const lignes = [];
  for (const p of parPartenaire.slice(0, PARTENAIRES_MAX)) {
    // Le détail par mois du service : le même calcul sur les services de chaque mois.
    const siens = services.filter((r) => (r.partenaire_id || null) === (p.partenaire_id || null));
    const parMois = [...groupes(siens, (r) => moisDe(r.date_service) || "sans date")]
      .map(([m, l]) => ({ mois: m, reste: sommeRestes(aRecevoirParPartenaire(l, netDe, { ecartees: b.ecartees, ajd })) }))
      .filter((x) => x.reste > 0)
      .sort((x, y) => x.mois.localeCompare(y.mois));
    lignes.push({
      partenaire: await d.nomPartenaire(p.partenaire_id),
      reste: p.reste,
      devise: d.devise,
      dossiers: p.dossiers.length,
      ...(parMois.length ? { par_mois: parMois.slice(-MOIS_MAX) } : {}),
      ...(p.dossiers.some((x) => x.aVenir) ? { dont_services_pas_encore_passes: sommeRestes(p.dossiers.filter((x) => x.aVenir)) } : {}),
      ...(p.dossiers.some((x) => x.partielLe) ? { versement_partiel_deja_recu: true } : {}),
    });
  }
  const sansCommission = parPartenaire.reduce((n, p) => n + p.dossiers.reduce((m, x) => m + x.sansCommission, 0), 0);
  return {
    regle: REGLE_COMMISSIONS,
    total: sommeRestes(parPartenaire),
    devise: d.devise,
    par_partenaire: lignes,
    ...(parPartenaire.length > PARTENAIRES_MAX ? { liste_coupee: `${PARTENAIRES_MAX} partenaires montrés sur ${parPartenaire.length} ; le total compte tout.` } : {}),
    ...(sansCommission ? { services_sans_commission_notee: sansCommission } : {}),
    lien: lienEcran("#/encaisser", e.id),
  };
}

// Les nets à payer : le tableau de l'écran « Dû aux partenaires ».
export async function dusNets(ctx, e, d, { mois = "", mots = [] } = {}) {
  const [b, netDe] = await Promise.all([d.base(), d.nets()]);
  const garde = await filtrePartenaire(d, mots);
  const services = b.reservations.filter((r) => (!mois || moisDe(r.date_service) === mois) && garde(r.partenaire_id));
  const tableau = duParPartenaire(services, netDe, b.ecartees);
  const dus = tableau.filter((g) => g.reste > 0);
  const parPartenaire = [...groupes(dus, (g) => g.partenaire_id || "")].map(([id, l]) => ({ id, reste: total(l, (g) => g.reste), par_mois: l.map((g) => ({ mois: g.mois === "sans-date" ? "sans date" : g.mois, reste: g.reste })).sort((x, y) => x.mois.localeCompare(y.mois)) })).sort((x, y) => y.reste - x.reste);
  const lignes = [];
  for (const p of parPartenaire.slice(0, PARTENAIRES_MAX)) {
    lignes.push({ partenaire: await d.nomPartenaire(p.id || null), net_reste: p.reste, devise: d.devise, net_par_mois: p.par_mois.slice(-MOIS_MAX).map((x) => ({ mois: x.mois, net_reste: x.reste })) });
  }
  const trop = total(tableau, (g) => g.trop);
  const payeSansNet = total(tableau, (g) => g.payeSansNet);
  const sorti = total(tableau, (g) => g.sorti_banque);
  const sansNet = tableau.reduce((n, g) => n + g.sansNet, 0);
  return {
    regle: REGLE_NETS,
    net_total_reste: total(tableau, (g) => g.reste),
    net_total_prevu: total(tableau, (g) => g.net_prevu),
    net_total_paye: total(tableau, (g) => g.net_paye),
    devise: d.devise,
    par_partenaire: lignes,
    ...(parPartenaire.length > PARTENAIRES_MAX ? { liste_coupee: `${PARTENAIRES_MAX} partenaires montrés sur ${parPartenaire.length} ; les totaux comptent tout.` } : {}),
    ...(trop ? { net_paye_en_trop: trop } : {}),
    ...(payeSansNet ? { net_paye_sans_net_prevu: payeSansNet } : {}),
    ...(sorti ? { net_sorti_en_banque_pas_note_ici: sorti } : {}),
    ...(sansNet ? { services_sans_net: sansNet } : {}),
    lien: lienEcran("#/du", e.id),
  };
}

async function dus(entree, ctx) {
  if (entree.mois && !moisValide(entree.mois)) return { resultat: { erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const mots = motsDe(entree.partenaire);
  const vue = entree.vue || "";
  const out = [];
  const cache = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    const bloc = { entreprise: libelleEntreprise(e), devise: d.devise };
    if ((!vue || vue === "clients") && a.clients && !mots.length) {
      o.exiger(e, "finances.voir", "dossiers.lire");
      bloc.clients_nous_doivent = await dusClients(ctx, e, d);
    }
    if ((!vue || vue === "commissions") && a.commissions) {
      o.exiger(e, "partenaires.nets", "dossiers.lire");
      bloc.commissions_a_recevoir = await dusCommissions(ctx, e, d, { mois: entree.mois, mots });
    }
    if ((!vue || vue === "nets") && a.nets) {
      o.exiger(e, "partenaires.nets", "dossiers.lire");
      bloc.nets_a_payer = await dusNets(ctx, e, d, { mois: entree.mois, mots });
    }
    if (Object.keys(bloc).length > 2) out.push(bloc);
    const manque = [!a.clients && !a.finances && !a.taxi ? "clients" : "", !a.netsVus && a.mode !== "sur_mesure" ? "commissions et nets" : ""].filter(Boolean);
    if (manque.length) cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: manque });
  }
  // Les totaux de toutes les entreprises, devise par devise.
  const totaux = new Map();
  const noter = (devise, cle, montant) => {
    const t = totaux.get(devise) || { devise };
    t[cle] = total([t[cle] || 0, montant]);
    totaux.set(devise, t);
  };
  for (const b of out) {
    for (const t of (b.clients_nous_doivent || {}).totaux || []) noter(t.devise, "clients_nous_doivent", t.reste);
    if (b.commissions_a_recevoir) noter(b.devise, "commission_a_recevoir", b.commissions_a_recevoir.total);
    if (b.nets_a_payer) noter(b.devise, "net_a_payer", b.nets_a_payer.net_total_reste);
  }
  return { resultat: { au: ctx.aujourdhui, ...(entree.mois ? { mois_des_services: entree.mois } : {}), entreprises: out, totaux_par_devise: [...totaux.values()], ...(cache.length ? { acces_limite: cache } : {}), ...(out.length ? {} : { conseil: "Rien de visible avec son accès pour cette demande : dis-le simplement, sans rien deviner." }) }, droits: o.droits };
}

// ---- La banque d'un mois -----------------------------------------------------------------------------------------------------------------
const etiquetteCompte = (c) => {
  const fin = String(c.numero || "").replace(/\D/g, "").slice(-4);
  return `${propre(c.libelle || c.banque || "Compte", 40)}${fin ? ` …${fin}` : ""}`;
};
// Les comptes des entreprises où « banque.voir » est tenu (banque_peut), avec la synthèse du mois de l'écran Banque.
async function banqueDe(ctx, o, mois) {
  const permises = new Map(o.toutes.filter((e) => o.acces(e).banque).map((e) => [e.id, e]));
  if (!permises.size) return [];
  const comptes = (await ctx.compta.comptes()).filter((c) => permises.has(c.entite_id) && o.choisies.some((e) => e.id === c.entite_id));
  const out = [];
  for (const c of comptes) {
    const e = permises.get(c.entite_id);
    o.exiger(e, "banque.voir");
    const m = await ctx.compta.banqueMois(c.id, mois);
    const base = { entreprise: libelleEntreprise(e), compte: etiquetteCompte(c), devise: String(c.devise || "").toUpperCase(), releve_importe: !!m.imp, lien: lienEcran(adresseBanque({ compteId: c.id, periode: mois, onglet: "mouvements" }), e.id) };
    if (!m.imp) {
      out.push({ ...base, entite: e.id });
      continue;
    }
    const s = syntheseMois(m);
    const proposes = (m.mouvements || []).filter((x) => x.statut === "propose").length;
    const sansPiece = s.categories.reduce((n, x) => n + x.sans_piece, 0);
    out.push({
      ...base,
      entite: e.id,
      solde_debut: s.solde_debut,
      solde_fin: s.solde_fin,
      entrees: s.entrees,
      sorties: s.sorties,
      reste_a_expliquer: { mouvements: s.restant, montant: s.montant_restant },
      dont_propositions_a_valider: proposes,
      explique_par_nature: Object.entries(s.parType).map(([k, v]) => ({ nature: TYPES_PART[k] || k, montant: v })),
      depenses_par_categorie: s.categories.map((x) => ({ categorie: propre(x.libelle, 60), montant: x.total, ...(x.especes ? { dont_especes: x.especes } : {}) })),
      depenses_sans_piece: sansPiece,
    });
  }
  return out;
}
const sansEntite = ({ entite: _e, ...x }) => x;

// ---- Les chiffres des statistiques ---------------------------------------------------------------------------------------------------------
// Un mois : le mois entier, ou jusqu'à aujourd'hui pour le mois en cours, comparé à la même période du mois d'avant (écran Statistiques).
export function periodeDuMois(mois, aujourdhui) {
  const du = `${mois}-01`;
  const au = moisDe(aujourdhui) === mois ? aujourdhui : finDeMois(du);
  return { du, au, comparaison: periodeComparee(du, au, "prec"), en_cours: moisDe(aujourdhui) === mois, a_venir: du > aujourdhui };
}
const MESURES_MOIS = [
  ["vendu", "ventes", "date de la facture, sinon de l'acceptation ou du devis (écran Statistiques)"],
  ["encaisse", "encaisse_des_clients", "date du paiement du client"],
  ["commission_recue", "commission_recue", "date de réception de la commission"],
  ["commission_prevue", "commission_prevue_des_services", "date du service"],
  ["net_paye", "net_paye", "date du paiement du net"],
];
async function statsDe(ctx, e, periode) {
  const faits = await ctx.compta.faits(e.id, periode.comparaison[0], periode.au, ctx.aujourdhui);
  // Une passe par devise des lignes : chaque mesure ne voit que les lignes de cette devise, jamais d'addition entre elles.
  const brutes = new Set(["dossiers", "paiements", "reservations"].flatMap((k) => (faits[k] || []).map((x) => x.devise || "")));
  const out = [];
  for (const brute of brutes) {
    const une = { nets: faits.nets, ...Object.fromEntries(["dossiers", "paiements", "reservations"].map((k) => [k, (faits[k] || []).filter((x) => (x.devise || "") === brute)])) };
    const ctxS = { du: periode.du, au: periode.au, jour: ctx.aujourdhui };
    const bloc = { devise: String(brute || faits.devise_defaut || (e.reglages || {}).devise || "").toUpperCase() };
    let quelque = false;
    for (const [mesure, cle, regle] of MESURES_MOIS) {
      if (!faits.nets && /commission|net/.test(mesure)) continue;
      const actuel = valeur(mesure, une, ctxS);
      const avant = valeur(mesure, une, { ...ctxS, du: periode.comparaison[0], au: periode.comparaison[1] });
      const v = variation(actuel.montant, avant.montant);
      if (actuel.nombre || avant.nombre) quelque = true;
      bloc[cle] = { montant: actuel.montant, mois_precedent: avant.montant, ecart: v.delta, ...(v.pct === null ? {} : { ecart_pct: v.pct }), regle };
    }
    if (quelque) out.push(bloc);
  }
  return out;
}

async function pointDuMois(entree, ctx) {
  const mois = entree.mois || moisDe(ctx.aujourdhui);
  if (!moisValide(mois)) return { resultat: { erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const periode = periodeDuMois(mois, ctx.aujourdhui);
  if (periode.a_venir) return { resultat: { erreur: "mois_a_venir", conseil: `Le mois ${mois} n'a pas commencé : pour ce qui est attendu, utilise compta_dus avec ce mois.` } };
  const avant = moisPrecedent(mois);
  const [banque, banqueAvant] = await Promise.all([banqueDe(ctx, o, mois), banqueDe(ctx, o, avant)]);
  const entreprises = [];
  const cache = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    const bloc = { entreprise: libelleEntreprise(e), devise: d.devise };
    if (a.stats) {
      o.exiger(e, "analytics.voir", "finances.voir", ...(a.statsNets ? ["partenaires.nets"] : []));
      const s = await statsDe(ctx, e, periode);
      if (s.length) bloc.chiffres = s;
    }
    if (a.commissions) {
      o.exiger(e, "partenaires.nets", "dossiers.lire");
      const c = await dusCommissions(ctx, e, d, { mois });
      if (c.total || c.services_sans_commission_notee) bloc.commission_encore_a_recevoir_sur_les_services_du_mois = { commission_reste: c.total, regle: c.regle, lien: c.lien, ...(c.services_sans_commission_notee ? { services_sans_commission_notee: c.services_sans_commission_notee } : {}) };
    }
    if (a.nets) {
      o.exiger(e, "partenaires.nets", "dossiers.lire");
      const n = await dusNets(ctx, e, d, { mois });
      if (n.net_total_prevu || n.net_total_paye || n.services_sans_net) bloc.net_encore_a_payer_sur_les_services_du_mois = { net_reste: n.net_total_reste, net_prevu: n.net_total_prevu, net_paye: n.net_total_paye, regle: n.regle, lien: n.lien, ...(n.services_sans_net ? { services_sans_net: n.services_sans_net } : {}) };
    }
    if (Object.keys(bloc).length > 2) entreprises.push(bloc);
    if (!a.stats || (!a.netsVus && a.mode !== "sur_mesure")) cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: [!a.stats ? "ventes et encaissements" : "", !a.netsVus && a.mode !== "sur_mesure" ? "commissions et nets" : ""].filter(Boolean) });
  }
  const comptes = banque.map((c) => {
    const p = banqueAvant.find((x) => x.entite === c.entite && x.compte === c.compte);
    return sansEntite({ ...c, ...(p && p.releve_importe ? { mois_precedent: { entrees: p.entrees, sorties: p.sorties, mouvements_a_expliquer: p.reste_a_expliquer.mouvements } } : { mois_precedent: "relevé non importé" }) });
  });
  const questions = await partieConstats(ctx, o, mois);
  return {
    resultat: {
      ...questions,
      mois,
      periode: `du ${jjmmaaaa(periode.du)} au ${jjmmaaaa(periode.au)}${periode.en_cours ? " (mois en cours)" : ""}`,
      comparee_a: `du ${jjmmaaaa(periode.comparaison[0])} au ${jjmmaaaa(periode.comparaison[1])}`,
      ...(comptes.length ? { banque: { regle: "date du mouvement sur le relevé ; un compte rangé sous une entreprise peut recevoir ou payer pour une autre", comptes } } : {}),
      entreprises,
      ...(cache.length ? { acces_limite: cache } : {}),
      ...(entreprises.length || comptes.length ? {} : { conseil: "Aucune donnée visible pour ce mois avec son accès : dis-le simplement." }),
    },
    droits: o.droits,
  };
}

// ---- Noté mais introuvable en banque (controles-compta-calc.mjs) --------------------------------------------------------------------------
export const CONSTATS_MAX = 8;
const jourPlus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const moisSuivant = (mois) => debutMois(`${mois}-01`, 1).slice(0, 7);
// Les textes du moteur : { texte, vars } ; un montant est { montant, devise }, une date AAAA-MM-JJ. Un texte libre du relevé reste masqué.
// `tr` : dans la fonction, le français ; dans la démonstration, la langue de l'écran.
export function remplirConstat(t) {
  const valeurDe = (v) => {
    // Les montants comme à l'écran.
    if (v && typeof v === "object" && "montant" in v) return formatMontant(v.montant, String(v.devise || "").toUpperCase());
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""))) return jjmmaaaa(v);
    return propre(String(v ?? ""), 120);
  };
  const vars = Object.fromEntries(Object.entries((t && t.vars) || {}).map(([k, v]) => [k, valeurDe(v)]));
  return t && t.texte ? tr(t.texte, vars) : "";
}
const VERIFIE = {
  introuvable: N_("les relevés importés couvrent la date et aucun mouvement n'est rattaché à cette fiche"),
  facture_introuvable: N_("les relevés importés couvrent la date, aucun mouvement n'est rattaché à cette fiche et une facture existe déjà"),
  montant: N_("la somme rattachée en banque diffère du montant noté"),
  attendue: N_("rien n'est noté sur la fiche et les relevés importés couvrent la période"),
  mouvement: N_("rien n'est noté sur la fiche et les relevés importés couvrent la période"),
  moyen: N_("aucun moyen de paiement n'est noté sur la fiche"),
  doublon: N_("deux saisies identiques dans le dossier"),
};

// Les constats d'un mois, comme l'écran les pose (mêmes entrées : mois voisins, parts, paiements à trois jours près, factures, réponses).
// Il faut voir TOUS les comptes de l'organisation : s'il en manque un, la couverture paraîtrait bonne et l'alerte serait fausse.
async function constatsDuMois(ctx, o, mois) {
  if (!o.toutes.length || !o.toutes.every((e) => o.acces(e).banque)) return { indisponible: "les contrôles « noté mais introuvable en banque » demandent de voir la Banque de toutes les entreprises" };
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false);
  if (!comptes.length) return { liste: [], bruts: [] };
  const voisins = [moisPrecedent(mois), mois, moisSuivant(mois)];
  const lus = await Promise.all(
    comptes.map(async (c) => {
      const e = o.toutes.find((x) => x.id === c.entite_id);
      o.exiger(e, "banque.voir");
      const imports = (await ctx.compta.imports(c.id)).filter((i) => !i.statut || i.statut === "garde");
      const releves = await Promise.all(voisins.filter((m) => imports.some((i) => i.periode === m)).map((m) => ctx.compta.banqueMois(c.id, m)));
      return { ...c, imports, mouvements: releves.flatMap((x) => x.mouvements), parts: releves.flatMap((x) => (x.rapprochements || []).filter((r) => r.statut === "valide")), rapproche: !!e && (e.permissions || []).includes("banque.rapprocher") };
    })
  );
  const concernees = o.toutes.filter((e) => o.acces(e).netsVus || o.acces(e).finances);
  const entreprises = [];
  const paiements = [];
  const factures = [];
  const par = new Map();
  for (const e of concernees) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    const b = await d.base();
    const nets = a.netsVus ? new Map((await ctx.compta.nets(e.id)).map((n) => [n.reservation_id, n])) : new Map();
    o.exiger(e, ...(a.netsVus ? ["partenaires.nets"] : []), ...(a.finances ? ["finances.voir"] : []));
    entreprises.push({ id: e.id, devise: d.devise, reglages: e.reglages || {}, reservations: a.netsVus ? b.reservations : [], netDe: (r) => nets.get(r.id) || null, ecartees: b.ecartees, partenaires: [...b.partenaires.values()], peut: (code) => (e.permissions || []).includes(code) });
    if (a.finances) for (const p of await ctx.compta.paiements(e.id, jourPlus(`${mois}-01`, -3), jourPlus(finDeMois(`${mois}-01`), 3))) paiements.push({ ...p, devise: (b.parDossier.get(p.dossier_id) || {}).devise || "" });
    if (a.preparer) factures.push(...((await ctx.compta.factures(e.id)) || []));
    par.set(e.id, { e, a, d, b });
  }
  const [fiches, reponses] = await Promise.all([ctx.compta.partsFiches(), ctx.compta.reponses(entreprises.map((e) => e.id))]);
  const parts = new Map([...fiches, ...lus.flatMap((c) => c.parts)].map((p) => [p.id, p]));
  const visees = new Set(o.choisies.map((e) => e.id));
  const bruts = constats({ mois, ajd: ctx.aujourdhui, entreprises, paiements, comptes: lus, parts: [...parts.values()], factures, reponses }).filter((c) => visees.has(c.entite_id));
  const liste = [];
  for (const c of bruts.slice(0, CONSTATS_MAX)) {
    const { e, a, d, b } = par.get(c.entite_id);
    const dos = b.parDossier.get(c.dossier_id) || {};
    const service = b.reservations.find((r) => r.id === c.reservation_id);
    const premiere = c.solutions[0] || {};
    const lienDe = (s) => (s.code === "rattacher" ? lienEcran(adresseBanque({ compteId: s.compte_id, periode: s.periode, onglet: "mouvements" }), s.compte_entite_id) : null);
    liste.push({
      entreprise: libelleEntreprise(e),
      montant: c.montant,
      devise: String(c.devise || d.devise).toUpperCase(),
      ...(dos.ref ? { dossier: dos.ref } : {}),
      ...(service && a.partenaires && service.partenaire_id ? { partenaire: await d.nomPartenaire(service.partenaire_id) } : {}),
      constat: remplirConstat(c.pourquoi),
      verifie: VERIFIE[c.type] ? tr(VERIFIE[c.type]) : "",
      suppose: premiere.code === "rattacher" ? tr("que le mouvement proposé est bien celui de cette fiche : possible, pas prouvé") : tr("aucun mouvement proposé"),
      solutions: c.solutions.map((s, i) => ({ rang: i + 1, proposition: remplirConstat(s.titre), ...(s.raison ? { raison: remplirConstat(s.raison) } : {}), ...(lienDe(s) ? { lien: lienDe(s) } : {}) })),
      lien: lienDe(premiere) || (c.dossier_id ? lienEcran(`#/dossier/${c.dossier_id}`, e.id) : lienEcran("#/encaisser", e.id)),
    });
  }
  return { liste, bruts };
}
// Ce qui part dans un résultat : les constats d'abord, dans l'ordre du moteur, et ce que la personne doit en faire.
async function partieConstats(ctx, o, mois) {
  const r = await constatsDuMois(ctx, o, mois);
  if (r.indisponible) return { controles_banque_non_faits: r.indisponible };
  if (!r.liste.length) return {};
  return {
    a_demander_d_abord: r.liste,
    total_constats: r.bruts.length,
    comment_en_parler: "Cite ces constats d'abord, un par un : ce qui est vérifié, ce qui est supposé, les solutions dans l'ordre. Puis UNE seule question courte. Rien n'est fait : les gestes se font dans l'écran du lien.",
  };
}
// Les constats dont une solution vise ces mouvements (« à quoi correspond cette entrée ? ») : le mois de la ligne et celui d'avant.
export async function questionsLiees(lignes, ctx) {
  const o = await ouvrir(ctx, "");
  const refs = new Set(lignes.map((l) => l.ref));
  const mois = [...new Set(lignes.flatMap((l) => (l.date ? [moisDe(l.date), moisPrecedent(moisDe(l.date))] : [])))].slice(0, 3);
  const liees = [];
  for (const m of mois) {
    const r = await constatsDuMois(ctx, o, m);
    if (r.indisponible) return { liste: [], droits: [] };
    r.bruts.slice(0, CONSTATS_MAX).forEach((c, i) => {
      if (c.solutions.some((s) => s.code === "rattacher" && refs.has(refMouvement(s.mouvement_id)))) liees.push(r.liste[i]);
    });
  }
  return { liste: liees.slice(0, 3), droits: liees.length ? [...o.droits] : [] };
}

// ---- La fiduciaire -------------------------------------------------------------------------------------------------------------------------
// Les motifs avec les mots des écrans (fiduciaire-textes) : le reste d'un net payé en partie et le net prévu à 0. `net` : la ligne qui
// porte net_prevu et net_paye ; null si la personne ne voit pas les nets (le motif reste sans montant).
const manqueTexte = (codes, net = null, devise = "", reste = null) => {
  const r = reste ?? (net ? resteNet(net.net_prevu, net.net_paye) : 0);
  return (codes || []).map((c) => texteManque(c, r > 0 ? formatMontant(r, devise) : null, netAZero(net)));
};
// Un service déjà facturé que le calcul remet en cause : ce qu'il faut faire, avec les trois cas de l'écran Fiduciaire.
const queFaireARevoir = (codes) => {
  const m = codes || [];
  if (m.length === 1 && m[0] === "client_non_solde") return "Déjà facturé et le client n'a pas tout payé dans ce dossier : pas d'avoir pour l'instant. Encaisser le reste, l'écran dira ensuite s'il faut un complément ou un avoir.";
  if (m.some((x) => x === "prestataire_partiel" || x === "prestataire_non_paye")) return "Déjà facturé mais le prestataire n'est pas noté payé en entier : noter le paiement ou corriger le net prévu dans le dossier. L'écran dira ensuite s'il faut un complément ou un avoir.";
  return "Déjà facturé mais le calcul ne dit plus ce qui revient à l'agence : corriger la réservation ou ses montants, un avoir se proposera ensuite.";
};
const ETATS_RELEVE = { a_preparer: "à préparer", prepare: "préparé, pas envoyé", perime: "préparé mais les données ont changé : à préparer de nouveau", envoye: "envoyé", modifie: "modifié depuis l'envoi", sans_partenaire: "services sans prestataire" };

// Ce que la fiduciaire attend d'une entreprise pour un mois. `rows` : fiduciaire_a_preparer, déjà lue pour toutes les entreprises.
async function fiduciaireDe(ctx, e, a, d, mois, rows) {
  const dev = d.devise;
  const siennes = rows.filter((r) => r.entite_id === e.id);
  const emettre = siennes.filter((r) => r.type);
  const revoir = siennes.filter((r) => r.a_revoir && !r.type);
  const notes = await d.netsNotes();
  const ligne = (r) => ({
    service: propre(r.libelle, 160),
    ...(r.type ? { a_emettre: r.type === "avoir" ? "avoir" : "facture", montant: Number(r.montant), devise: String(r.devise || dev).toUpperCase() } : { montant_deja_facture: Number(r.deja_facture), devise: String(r.devise || dev).toUpperCase() }),
    a: propre(r.destinataire_nom, 60),
    ...(r.date_service ? { date_service: r.date_service } : {}),
    ...(r.date_cible ? { recu_le: r.date_cible } : {}),
    ...((r.manque || []).length ? { pourquoi: manqueTexte(r.manque, notes.get(r.reservation_id) || null, String(r.devise || dev).toUpperCase()) } : {}),
    ...(r.a_revoir && !r.type ? { que_faire: queFaireARevoir(r.manque) } : {}),
  });
  const sommeType = (type) => [...groupes(emettre.filter((r) => r.type === type), (r) => String(r.devise || dev).toUpperCase())].map(([devise, l]) => ({ devise, nombre: l.length, montant: total(l, (r) => r.montant) }));
  const bloc = {
    a_emettre: {
      regle: "à ce jour, tous mois confondus (écran « Fiduciaire ») : dès qu'une commission est reçue, ou qu'un service chez nous est payé par le client et au partenaire",
      factures: sommeType("facture"),
      avoirs: sommeType("avoir"),
      ...couper(emettre.map(ligne), LIGNES_MAX),
      lien: lienEcran("#/fiduciaire", e.id),
    },
    ...(revoir.length ? { a_revoir: couper(revoir.map(ligne), LIGNES_MAX) } : {}),
  };
  const factures = await ctx.compta.factures(e.id);
  if (factures) {
    const duMois = factures.filter((f) => moisDe(f.date_facture) === mois);
    const pasEnvoyees = factures.filter((f) => !f.envoyee_le);
    const somme = (l) => [...groupes(l, (f) => String(f.devise || dev).toUpperCase())].map(([devise, x]) => ({ devise, nombre: x.length, montant: total(x, (f) => f.montant) }));
    bloc.factures_emises_dans_le_mois = { regle: "date de la facture (un service d'un mois peut être facturé un autre mois)", totaux: somme(duMois) };
    bloc.factures_pas_encore_envoyees = { totaux: somme(pasEnvoyees), ...couper(pasEnvoyees.map((f) => ({ numero: f.numero, montant: Number(f.montant), devise: String(f.devise || dev).toUpperCase(), date: f.date_facture, a: propre((f.destinataire || {}).nom, 60) })), LIGNES_MAX) };
  }
  if (a.releves) {
    const [lignes, versions] = await Promise.all([ctx.compta.releveLignes(e.id, mois), ctx.compta.releveVersions(e.id, mois)]);
    if (versions !== null) {
      const releves = relevesDuMois(lignes, versions);
      bloc.releves_par_partenaire = {
        regle: "services du mois d'après leur date (écran « Relevés par partenaire »)",
        ...couper(
          releves.map((r) => ({
            partenaire: propre(r.nom, 60) || "Sans prestataire",
            etat: ETATS_RELEVE[r.etat.code] || r.etat.code,
            services: r.totaux.services,
            commission_recue: r.totaux.entrees,
            net_paye: r.totaux.sorties,
            net_solde_du_releve: r.totaux.solde,
            ...(r.totaux.reste_commission ? { commission_pas_encore_recue: r.totaux.reste_commission } : {}),
            ...(r.totaux.reste_net ? { net_pas_encore_paye: r.totaux.reste_net } : {}),
            ...(r.etat.envoyee ? { envoye_le: String(r.etat.envoyee.envoye_le).slice(0, 10) } : {}),
            ...(r.etat.changements && r.etat.changements.length ? { changements_depuis: r.etat.changements.length } : {}),
            devise: dev,
            lien: lienEcran(`#/fiduciaire/releves/${mois}${/^[0-9a-f-]{36}$/i.test(r.cle) ? `/${r.cle}` : ""}`, e.id),
          })),
          LIGNES_MAX
        ),
      };
      // Ce qui empêche de facturer, service par service : le « manque » du calcul de la facture, sur les lignes des relevés du mois.
      const bloques = releves.flatMap((r) => r.lignes.filter((l) => l.origine === "service" && l.manque && l.manque.length && !l.annule).map((l) => ({ service: propre(l.libelle, 100), dossier: l.dossier, partenaire: propre(r.nom, 60), ...(l.date_service ? { date_service: l.date_service } : {}), pourquoi: manqueTexte(l.manque, l, dev, l.reste_net) })));
      // Le compte par motif ignore le montant propre à chaque service.
      const parRaison = [...groupes(releves.flatMap((r) => r.lignes.filter((l) => l.origine === "service" && !l.annule).flatMap((l) => l.manque || [])), (x) => x)].map(([code, l]) => ({ raison: texteManque(code), services: l.length }));
      bloc.pas_encore_facturable = { regle: "services du mois (date du service) dont le calcul de la facture manque de quelque chose", par_raison: parRaison, ...couper(bloques, LIGNES_MAX) };
    }
  }
  return bloc;
}

async function fiduciaire(entree, ctx) {
  const mois = entree.mois || moisPrecedent(moisDe(ctx.aujourdhui));
  if (!moisValide(mois)) return { resultat: { erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const concernees = o.choisies.filter((e) => o.acces(e).preparer);
  const eteintes = o.choisies.filter((e) => !o.acces(e).fiduciaire).map(libelleEntreprise);
  if (!concernees.length) return { resultat: { mois, entreprises: [], fiduciaire_eteinte: eteintes, conseil: "Aucune entreprise où la fiduciaire est allumée et visible pour son accès : dis-le simplement." }, droits: o.droits };
  const rows = await ctx.compta.aPreparer();
  const entreprises = [];
  for (const e of concernees) {
    const a = o.acces(e);
    o.exiger(e, a.gerer ? "fiduciaire.gerer" : "fiduciaire.preparer", ...(a.netsVus ? ["partenaires.nets"] : []));
    entreprises.push({ entreprise: libelleEntreprise(e), ...(await fiduciaireDe(ctx, e, a, donneesDe(ctx, e, a), mois, rows)) });
  }
  return { resultat: { mois, entreprises, ...(eteintes.length ? { fiduciaire_eteinte: eteintes } : {}) }, droits: o.droits };
}

// ---- Ce qui manque pour boucler un mois ------------------------------------------------------------------------------------------------------
async function aBoucler(entree, ctx) {
  const mois = entree.mois || moisPrecedent(moisDe(ctx.aujourdhui));
  if (!moisValide(mois)) return { resultat: { erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  if (`${mois}-01` > ctx.aujourdhui) return { resultat: { erreur: "mois_a_venir", conseil: "Ce mois n'a pas commencé." } };
  const points = [];
  const point = (e, quoi, geste, lien, plus = {}) => points.push({ entreprise: libelleEntreprise(e), quoi, ...plus, geste, lien });
  const termine = finDeMois(`${mois}-01`) < ctx.aujourdhui;
  for (const c of await banqueDe(ctx, o, mois)) {
    const e = o.toutes.find((x) => x.id === c.entite);
    if (!c.releve_importe) {
      point(e, `Relevé de ${mois} pas importé (${c.compte})`, "Importer le relevé dans la Banque", c.lien);
      continue;
    }
    if (c.reste_a_expliquer.mouvements) point(e, `Mouvements à expliquer (${c.compte})`, c.dont_propositions_a_valider ? "Valider les propositions, puis expliquer le reste" : "Expliquer chaque ligne", c.lien, { nombre: c.reste_a_expliquer.mouvements, montant: c.reste_a_expliquer.montant, devise: c.devise, ...(c.dont_propositions_a_valider ? { dont_propositions_a_valider: c.dont_propositions_a_valider } : {}) });
    if (c.depenses_sans_piece) point(e, "Dépenses sans pièce", "Joindre la facture ou le reçu", lienEcran(adresseBanque({ compteId: new URLSearchParams(c.lien.split("?")[1]).get("compte"), periode: mois, onglet: "depenses" }), e.id), { nombre: c.depenses_sans_piece });
  }
  let rows = null;
  const cache = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    if (a.commissions || a.nets) {
      o.exiger(e, "partenaires.nets", "dossiers.lire");
      const [b, netDe] = await Promise.all([d.base(), d.nets()]);
      const duMois = b.reservations.filter((r) => moisDe(r.date_service) === mois && r.statut !== "annule" && !b.ecartees.has(r.dossier_id));
      const passes = duMois.filter((r) => r.date_service < ctx.aujourdhui);
      if (a.commissions) {
        const attente = aRecevoirParPartenaire(passes, netDe, { ecartees: b.ecartees, ajd: ctx.aujourdhui });
        const dossiers = attente.flatMap((p) => p.dossiers).filter((x) => x.reste > 0);
        if (dossiers.length) point(e, "Commissions pas encore reçues", "Les encaisser dans « À encaisser » quand le partenaire a payé", lienEcran("#/encaisser", e.id), { nombre: dossiers.length, unite: "dossiers", commission_reste: sommeRestes(attente), devise: d.devise });
        const sans = passes.filter((r) => r.paye_sur_place && !(netDe(r) || {}).commission_recue_le && nombre((netDe(r) || {}).commission_prevue) === null);
        if (sans.length) point(e, "Services payés sur place sans commission notée", "Noter la commission dans le dossier", lienEcran(`#/dossier/${sans[0].dossier_id}`, e.id), { nombre: sans.length, unite: "services" });
      }
      if (a.nets) {
        const lignes = detailDu(passes.filter((r) => !r.paye_sur_place), netDe);
        const aPayer = duParPartenaire(passes, netDe, b.ecartees);
        const reste = total(aPayer, (g) => g.reste);
        const n = lignes.filter((l) => Number(l.reste) > 0).length;
        if (reste > 0) point(e, "Nets pas encore payés aux partenaires", "Payer dans « Dû aux partenaires »", lienEcran("#/du", e.id), { nombre: n, unite: "services", net_reste: reste, devise: d.devise });
        const sansNet = aPayer.reduce((s, g) => s + g.sansNet, 0);
        if (sansNet) point(e, "Services réglés chez nous sans net prévu", "Noter le net dans le dossier", lienEcran("#/du", e.id), { nombre: sansNet, unite: "services" });
      }
    } else if (a.mode !== "sur_mesure" && !a.netsVus) cache.push(libelleEntreprise(e));
    if (a.preparer) {
      o.exiger(e, a.gerer ? "fiduciaire.gerer" : "fiduciaire.preparer", ...(a.netsVus ? ["partenaires.nets"] : []));
      if (!rows) rows = await ctx.compta.aPreparer();
      // Les services du mois et d'avant : une facture datée de décembre pour un service de novembre appartient à novembre ici.
      const siennes = rows.filter((r) => r.entite_id === e.id && (!r.date_service || r.date_service <= finDeMois(`${mois}-01`)));
      const emettre = siennes.filter((r) => r.type);
      const revoir = siennes.filter((r) => r.a_revoir && !r.type);
      if (emettre.length) point(e, "Factures ou avoirs à émettre pour la fiduciaire (services jusqu'à la fin du mois)", "Les créer dans l'écran Fiduciaire", lienEcran("#/fiduciaire", e.id), { nombre: emettre.length, montants: [...groupes(emettre, (r) => `${r.type}|${String(r.devise || d.devise).toUpperCase()}`)].map(([k, l]) => ({ type: k.split("|")[0], devise: k.split("|")[1], montant: total(l, (r) => r.montant) })) });
      if (revoir.length) point(e, "Services déjà facturés à revoir", "Ouvrir l'écran Fiduciaire", lienEcran("#/fiduciaire", e.id), { nombre: revoir.length, cas: [...new Set(revoir.map((r) => queFaireARevoir(r.manque)))] });
      const factures = (await ctx.compta.factures(e.id)) || [];
      const pasEnvoyees = factures.filter((f) => !f.envoyee_le && moisDe(f.date_facture) <= mois);
      if (pasEnvoyees.length) point(e, "Factures pas encore envoyées à la fiduciaire", "Les envoyer puis les marquer envoyées", lienEcran("#/fiduciaire", e.id), { nombre: pasEnvoyees.length });
      if (a.releves) {
        const [lignes, versions] = await Promise.all([ctx.compta.releveLignes(e.id, mois), ctx.compta.releveVersions(e.id, mois)]);
        if (versions !== null) {
          const releves = relevesDuMois(lignes, versions);
          const faire = releves.filter((r) => ["a_preparer", "perime", "prepare"].includes(r.etat.code));
          const modifies = releves.filter((r) => r.etat.code === "modifie");
          const lien = lienEcran(`#/fiduciaire/releves/${mois}`, e.id);
          if (faire.length) point(e, "Relevés par partenaire pas encore envoyés", termine ? "Préparer, télécharger et marquer envoyés" : "À faire une fois le mois terminé", lien, { nombre: faire.length });
          if (modifies.length) point(e, "Relevés modifiés depuis leur envoi", "Préparer une nouvelle version et la renvoyer", lien, { nombre: modifies.length });
        }
      }
    }
  }
  const questions = await partieConstats(ctx, o, mois);
  return { resultat: { ...questions, mois, mois_termine: termine, regle: "banque : date du mouvement ; commissions et nets : date du service (services déjà passés) ; fiduciaire : à ce jour, services jusqu'à la fin du mois", a_faire: points.slice(0, 25), ...(points.length > 25 ? { liste_coupee: `25 points montrés sur ${points.length}.` } : {}), ...(points.length ? {} : { conseil: "Rien ne reste à faire pour ce mois dans ce que son accès montre : dis-le, en précisant les limites d'accès." }), ...(cache.length ? { nets_et_commissions_non_visibles: cache } : {}) }, droits: o.droits };
}

// ---- Pourquoi ce montant ---------------------------------------------------------------------------------------------------------------------
const CHAMPS_JOURNAL = {
  net_prevu: "net_prevu", net_paye: "net_paye", paye_le: "net_paye_le", commission_prevue: "commission_prevue", commission_recue: "commission_recue", commission_recue_le: "commission_recue_le", commission_partielle_le: "commission_partielle_le", commission_ecart_motif: "motif_ecart", commission_corrigee_motif: "motif_correction", montant_vente: "prix_de_vente", paye_sur_place: "paye_sur_place", statut: "statut", date_service: "date_service", montant: "montant", date: "date",
};
// Du journal, seulement les montants, les dates et les statuts : jamais un texte libre.
export function ligneJournal(l, qui) {
  const changes = [];
  for (const [k, v] of Object.entries(l.details && typeof l.details === "object" ? l.details : {})) {
    const nom = CHAMPS_JOURNAL[k];
    if (!nom) continue;
    const valeurDe = (x) => (x === null || x === undefined ? null : typeof x === "number" || typeof x === "boolean" ? x : /^[\d.\-: T+]{1,32}$/.test(String(x)) || /^[a-z_]{1,24}$/.test(String(x)) ? String(x) : "(texte)");
    if (v && typeof v === "object" && ("avant" in v || "apres" in v)) changes.push({ champ: nom, avant: valeurDe(v.avant), apres: valeurDe(v.apres) });
    else changes.push({ champ: nom, avant: null, apres: "modifié" });
  }
  return { le: String(l.created_at || "").slice(0, 16).replace("T", " "), qui: propre(qui || "automatique", 40), geste: l.action === "insert" ? "créé" : l.action === "delete" ? "supprimé" : "modifié", changements: changes };
}

async function detail(entree, ctx) {
  const saisie = String(entree.recherche || "").trim().slice(0, 100);
  if (saisie.length < 2) return { resultat: { erreur: "precise", conseil: "Donne une référence de dossier, un numéro de facture ou le nom du client, du partenaire ou du service." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: o.erreur };
  const mots = motsDe(saisie);
  const numero = /^[A-Za-z]{2,6}-\d{4}-\d{1,5}$/.test(saisie) ? saisie.toUpperCase() : "";
  const ref = /\b\d{4}-\d{3,5}\b/.exec(saisie);
  const trouves = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!(a.commissions || a.nets || a.preparer || a.clients)) continue;
    const d = donneesDe(ctx, e, a);
    const b = await d.base();
    const factures = a.preparer ? (await ctx.compta.factures(e.id)) || [] : [];
    const visees = numero ? new Set(factures.filter((f) => String(f.numero).toUpperCase() === numero).map((f) => f.reservation_id)) : null;
    let candidats = b.reservations;
    if (visees && visees.size) candidats = candidats.filter((r) => visees.has(r.id));
    else if (ref) candidats = candidats.filter((r) => String((b.parDossier.get(r.dossier_id) || {}).ref || "").includes(ref[0]));
    else {
      const noms = await d.clients(b.dossiers.map((x) => x.client_id));
      candidats = candidats.filter((r) => {
        const dos = b.parDossier.get(r.dossier_id) || {};
        return contient(`${dos.ref || ""} ${noms.get(dos.client_id) || ""} ${(b.partenaires.get(r.partenaire_id) || {}).nom || ""} ${r.libelle || ""}`, mots);
      });
    }
    for (const r of candidats) trouves.push({ e, a, d, b, r, factures: factures.filter((f) => f.reservation_id === r.id) });
  }
  if (!trouves.length) return { resultat: { erreur: "introuvable", conseil: "Aucun service visible ne correspond : demande la référence du dossier, le numéro de la facture ou le nom du client." }, droits: o.droits };
  trouves.sort((x, y) => String(y.r.date_service || "").localeCompare(String(x.r.date_service || "")));
  const services = [];
  for (const t of trouves.slice(0, DETAILS_MAX)) {
    const { e, a, d, b, r, factures } = t;
    o.exiger(e, "dossiers.lire", ...(a.netsVus ? ["partenaires.nets"] : []), ...(a.finances ? ["finances.voir"] : []));
    const netDe = await d.nets();
    const n = netDe(r);
    const dos = b.parDossier.get(r.dossier_id) || {};
    const noms = await d.clients([dos.client_id]);
    const s = {
      entreprise: libelleEntreprise(e),
      devise: d.devise,
      dossier: dos.ref || "",
      client: noms.get(dos.client_id) || "",
      service: propre(r.libelle, 120),
      ...(r.date_service ? { date_service: r.date_service } : {}),
      ...(a.partenaires ? { partenaire: await d.nomPartenaire(r.partenaire_id) } : {}),
      paye: r.paye_sur_place ? "sur place au prestataire (il nous reverse une commission)" : "chez nous (nous payons un net au prestataire)",
      ...(r.statut === "annule" || dos.annule ? { annule: true } : {}),
      ...(a.finances || a.netsVus ? { prix_de_vente: nombre(r.montant_vente) } : {}),
      lien: lienEcran(`#/dossier/${r.dossier_id}`, e.id),
    };
    if (a.netsVus && n) {
      Object.assign(s, r.paye_sur_place ? { commission_prevue: nombre(n.commission_prevue), commission_recue: nombre(n.commission_recue), commission_recue_le: n.commission_recue_le || null, ...(n.commission_partielle_le ? { commission_versement_partiel_le: n.commission_partielle_le } : {}), ...(dateCommission(n) ? { commission_datee_du: dateCommission(n), regle_de_la_date: "la facture prend la plus tardive du solde et du dernier versement partiel" } : {}) } : { net_prevu: nombre(n.net_prevu), net_paye: nombre(n.net_paye), net_paye_le: n.paye_le || null });
      const c = derniereCorrection(n);
      if (c) s.commission_correction = { le: c.le, commission_avant: c.avant, commission_apres: c.apres, motif: c.motif, ...(c.note ? { note: propre(c.note, 160) } : {}), ...(c.modifieeDepuis ? { commission_modifiee_depuis: c.actuelle } : {}) };
      if (Array.isArray(n.paye_versements) && n.paye_versements.length > 1) s.net_versements = n.paye_versements.slice(0, 10).map((v) => ({ date: v.date || null, net_montant: nombre(v.montant) }));
    }
    if (a.gerer && a.netsVus) {
      // Le calcul de la base, celui de « Revoir le calcul ».
      const c = await ctx.compta.calcul(r.id);
      if (c) {
        s.calcul_de_la_facture = {
          cas: c.cas === "sur_place" ? "commission reçue du prestataire" : "marge : prix de vente (moins la remise) moins net payé",
          montant_qui_revient_a_l_agence: nombre(c.cible),
          deja_facture: nombre(c.deja_facture),
          ...(nombre(c.remise) ? { remise_au_client: nombre(c.remise) } : {}),
          ...(c.date ? { date_de_la_facture: c.date } : {}),
          ...(c.ecart ? { commission_ecart_avec_le_prevu: nombre(c.ecart) } : {}),
          ...((c.manque || []).length ? { ce_qui_manque: manqueTexte(c.manque, c, d.devise) } : {}),
          ...(c.a_revoir ? { a_revoir: true, que_faire: queFaireARevoir(c.manque) } : {}),
        };
      }
    } else if (a.preparer && a.netsVus && r.paye_sur_place) {
      const deja = total(factures, (f) => f.montant);
      const cible = cibleAgence({ statut: r.statut, paye_sur_place: true, montant_vente: r.montant_vente, dossier_annule: !!dos.annule }, n, null, deja);
      s.calcul_de_la_facture = { montant_qui_revient_a_l_agence: cible.cible, deja_facture: deja, a_emettre: aEmettre(cible, deja).montant, ...(cible.date ? { date_de_la_facture: cible.date } : {}), ...(cible.manque.length ? { ce_qui_manque: manqueTexte(cible.manque) } : {}) };
    }
    if (factures.length) s.factures_pour_la_fiduciaire = factures.slice(0, 10).map((f) => ({ numero: f.numero, type: f.type, montant: Number(f.montant), devise: String(f.devise || d.devise).toUpperCase(), date: f.date_facture, envoyee_le: f.envoyee_le ? String(f.envoyee_le).slice(0, 10) : null }));
    if (a.journal) {
      o.exiger(e, "journal.voir");
      const lignes = await ctx.compta.journal(e.id, [r.id], JOURNAL_MAX);
      if (lignes.length) s.historique = lignes.map((l) => ligneJournal(l, l.auteur));
    } else s.historique = "son accès ne montre pas le journal";
    services.push(s);
  }
  return { resultat: { services, ...(trouves.length > DETAILS_MAX ? { liste_coupee: `${DETAILS_MAX} services montrés sur ${trouves.length} : précise avec la référence du dossier.` } : {}) }, droits: o.droits };
}

// ---- Exécution ---------------------------------------------------------------------------------------------------------------------------
// Réduit la plus longue liste jusqu'à ce que le résultat tienne. Les totaux, calculés avant, ne bougent pas.
export function borner(resultat, max = REPONSE_MAX) {
  const listes = (v, out = []) => {
    if (Array.isArray(v)) {
      if (v.length > 2) out.push(v);
      v.forEach((x) => listes(x, out));
    } else if (v && typeof v === "object") Object.values(v).forEach((x) => listes(x, out));
    return out;
  };
  let tours = 0;
  while (JSON.stringify(resultat).length > max && tours++ < 200) {
    const l = listes(resultat).sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)[0];
    if (!l) break;
    l.length = Math.max(2, Math.floor(l.length * 0.7));
    resultat.liste_coupee = "Des listes ont été raccourcies ; les totaux comptent tout. Précise l'entreprise, le mois ou le partenaire pour le détail.";
  }
  return resultat;
}

// Rend { resultat, droits } : `droits`, les « entreprise:droit » à tenir pour relire la réponse.
export async function executerCompta(nom, entree, ctx) {
  if (!NOMS_OUTILS_COMPTA.includes(nom) || !peutLireCompta(ctx)) return { resultat: { erreur: "outil_non_permis" } };
  const f = { compta_dus: dus, compta_mois: pointDuMois, compta_a_boucler: aBoucler, compta_fiduciaire: fiduciaire, compta_detail: detail }[nom];
  const r = await f(entree, { compta: ctx.compta, aujourdhui: ctx.aujourdhui });
  return { resultat: borner(r.resultat), droits: [...(r.droits || [])] };
}
