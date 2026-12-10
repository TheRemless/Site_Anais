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
// règle de son écran. La discussion est réservée AVANT la lecture, par outil, à qui tient les mêmes droits (banque-lecture.js,
// DROITS_PAR_OUTIL, migration 262). Aucune écriture : un test lit ce fichier et sa source de données.
import { resume, formatMontant, commissionNulle } from "./calc.mjs";
import { tr, N_ } from "./i18n.mjs";
import { aRecevoirParPartenaire, sommeRestes, derniereCorrection } from "./encaisser-calc.mjs";
import { duParPartenaire } from "./operations-calc.mjs";
import { detailDu, netAvecBanque, sortisParNet, attentesParNet, resteNet, payable } from "./paiements-partenaire-calc.mjs";
import { cibleAgence, aEmettre, reglagesFid, dateCommission } from "./fiduciaire-calc.mjs";
import { relevesDuMois, relevesAllumes } from "./releves-calc.mjs";
import { syntheseMois, adresseBanque, TYPES_PART } from "./banque-calc.mjs";
import { paiementsCandidats } from "./banque-fiches.mjs";
import { valeur, variation, periodeComparee, debutMois, finDeMois } from "./stats-calc.mjs";
import { moduleAllume, fonctionnementDe } from "./modules.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { fiduciaireDisponible } from "./documents-reglages-calc.mjs";
import { texteManque, netAZero } from "./fiduciaire-textes.mjs";
import { propre, refMouvement, NOMS_OUTILS_COMPTA, NOMS_OUTILS_ECRITURE } from "./agent-banque-lecture.mjs";
// Le moteur des questions de la comptabilité (écran Comptabilité, PR 475) : « noté mais introuvable en banque ». Une seule règle pour les deux.
import { resteAFaire, utiles, importPartiel, aRendreAuClient } from "./comptabilite-calc.mjs";
import { etapesEntreprise, regleeSelon, lireQuestions } from "./comptabilite-lectures.mjs";
import { ongletsDe } from "./comptabilite-acces.mjs";
import { NOMS_ETAPES, texteEtape } from "./comptabilite-textes.mjs";
import { refQuestion } from "./agent-argent-questions.mjs";
import { executerEcriture } from "./agent-argent.mjs";
import { montantsDits, devisesDites, parolesRecentes } from "./agent-argent-calc.mjs";
// Les cartes d'argent (agent-argent.mjs) : mêmes lectures, mêmes droits. Elles préparent une carte et n'écrivent rien ici.
export { OUTILS_ECRITURE, outilsEcriture } from "./agent-argent.mjs";

// La banque_fiches_possibles de la Banque classe les paiements des clients avec la même fonction que l'écran « Expliquer ».
export { paiementsCandidats };

export { NOMS_OUTILS_COMPTA, NOMS_OUTILS_ECRITURE };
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
      client: S("Nom d'un client (« est-ce que les Martin ont payé ? », « combien Mme X a versé ? »), ou \"\"."),
      entreprise: ENTREPRISE,
    }),
  },
  {
    name: "compta_mois",
    description: "Le point d'un mois : entrées et sorties en banque, ce qui reste à expliquer, dépenses par catégorie, commissions reçues, prévues et encore à recevoir, nets payés et dus, ventes et encaissements des clients, comparés au mois d'avant." + COMMUN,
    input_schema: obj({ mois: S("AAAA-MM, une année « AAAA » (chiffres de l'écran Statistiques seulement), ou \"\" pour le mois en cours."), entreprise: ENTREPRISE }),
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
export const motsDe = (s) => plat(s).split(/[^a-z0-9]+/).filter(Boolean);
// Chaque mot cherché commence un mot du texte (« err » ne trouve pas « Perrin ») ; un numéro se dit aussi sans ses zéros (« 142 » pour « 2026-0142 »).
export const contient = (texte, mots) => {
  const t = motsDe(texte);
  return mots.every((m) => t.some((w) => w.startsWith(m) || (/^\d+$/.test(m) && w.replace(/^0+/, "").startsWith(m))));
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
  !!(ctx && ctx.compta && ctx.compta.permis === true && ["entreprises", "options", "reservations", "nets", "dossiers", "clients", "partenaires", "sortisBanque", "sortiesEnAttente", "faits", "aPreparer", "factures", "releveLignes", "releveVersions", "calcul", "journal", "paiementsDossiers", "documents", "paie", "comptes", "devisesCachees", "banqueMois", "paiements", "imports", "partsFiches", "contreparties", "disparues", "reponses"].every((f) => typeof ctx.compta[f] === "function"));

export const libelleEntreprise = (e) => propre(e.nom || e.slug, 60);
function choisirEntreprises(entreprises, saisie) {
  const mots = motsDe(saisie);
  if (!mots.length) return entreprises;
  // Le nom exact d'abord ; sinon les entreprises dont le nom porte TOUS les mots (« Taxi » ne ramène pas celles qui partagent un autre mot).
  const exactes = entreprises.filter((e) => [plat(e.nom), plat(e.slug)].includes(plat(saisie).trim()));
  return exactes.length ? exactes : entreprises.filter((e) => contient(`${e.nom} ${e.slug}`, mots));
}

// Le contexte d'un appel : les droits relus à chaque appel. La réservation de la discussion ne se fait pas ici : elle est posée AVANT la
// lecture, par outil (banque-lecture.js, droitsAReserver).
export async function ouvrir(ctx, saisie) {
  const [toutes, options] = await Promise.all([ctx.compta.entreprises(), ctx.compta.options()]);
  const choisies = choisirEntreprises(toutes || [], saisie);
  const a = new Map((toutes || []).map((e) => [e.id, accesDe(e, options || [])]));
  return { toutes: toutes || [], choisies, options: options || [], acces: (e) => a.get(e.id), erreur: saisie && !choisies.length ? { erreur: "entreprise_inconnue", entreprises: (toutes || []).map(libelleEntreprise) } : null };
}

// Les lignes d'une entreprise, lues une fois par appel.
export function donneesDe(ctx, e, acces) {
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
    entite: e.id,
    base,
    netsNotes,
    // La ligne privée d'un service, complétée de ce que la banque a sorti pour elle, comme l'écran du dû.
    nets: () =>
      une("nets", async () => {
        if (!acces.netsVus) return () => null;
        // Comme l'écran du dû : ce que la banque a sorti, et les sorties qui attendent une réponse (migration 255).
        // Une panne d'une de ces lectures rend le dû faux : elle est marquée, la réponse dit « pas vérifiable » (executerCompta).
        const [par, sortis, enAttente] = await Promise.all([netsNotes(), ctx.compta.sortisBanque(e.id), ctx.compta.sortiesEnAttente(e.id)]).catch((err) => {
          throw Object.assign(err, { lectureDuDu: true });
        });
        const carte = sortisParNet(sortis);
        const attentes = enAttente ? attentesParNet(enAttente) : null;
        return (r) => netAvecBanque(par.get(r.id) || null, carte, attentes);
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

export async function dusClients(ctx, e, d, { mois = "" } = {}) {
  const b = await d.base();
  // Le même calcul que l'écran : resume() sur le dossier complété de son résumé en base, sans documents chargés.
  const db = { documents: [], paiements: [], clients: [] };
  const resumes = b.dossiers.map((x) => resume(x, db, e.reglages || {}));
  const dus = resumes.filter((r) => (r.statut === "accepte" || r.statut === "acompte") && r.reste > 0 && (!mois || moisDe(r.dossier.date_depart) === mois)).sort((x, y) => String(x.dossier.date_depart || "9999").localeCompare(String(y.dossier.date_depart || "9999")) || y.reste - x.reste);
  const rembourser = resumes.filter((r) => aRendreAuClient(r) > 0);
  const parDevise = groupes(dus, (r) => String(r.devise || d.devise).toUpperCase());
  const noms = await d.clients([...dus.slice(0, LIGNES_MAX), ...rembourser.slice(0, LIGNES_MAX)].map((r) => r.dossier.client_id));
  const ligne = (r, montant) => ({ client: noms.get(r.dossier.client_id) || "", dossier: r.dossier.ref || "", ...(r.dossier.date_depart ? { depart: r.dossier.date_depart } : {}), ...montant, devise: String(r.devise || d.devise).toUpperCase(), lien: lienEcran(`#/dossier/${r.dossier.id}`, e.id) });
  return {
    regle: mois ? `à ce jour, dossiers qui partent en ${mois} où il reste à régler chez nous` : REGLE_CLIENTS,
    totaux: [...parDevise].map(([devise, l]) => ({ devise, reste: total(l, (r) => r.reste), dossiers: l.length })),
    lignes: dus.slice(0, LIGNES_MAX).map((r) => ligne(r, { reste: r.reste })),
    ...(dus.length > LIGNES_MAX ? { liste_coupee: `${LIGNES_MAX} dossiers montrés sur ${dus.length} ; les totaux comptent tout.` } : {}),
    ...(rembourser.length ? { a_rembourser_aux_clients: rembourser.slice(0, LIGNES_MAX).map((r) => ligne(r, { a_rembourser: aRendreAuClient(r) })) } : {}),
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
    commission_total: sommeRestes(parPartenaire),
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
  // Passés et à venir séparés, avec le même calcul : ce qui n'a pas encore eu lieu n'est pas à payer aujourd'hui de la même façon.
  const resteDe = (l) => total(duParPartenaire(l, netDe, b.ecartees), (g) => g.reste);
  const passes = resteDe(services.filter((r) => r.date_service && r.date_service < ctx.aujourdhui));
  const aVenir = resteDe(services.filter((r) => !r.date_service || r.date_service >= ctx.aujourdhui));
  const trop = total(tableau, (g) => g.trop);
  const payeSansNet = total(tableau, (g) => g.payeSansNet);
  const sorti = total(tableau, (g) => g.sorti_banque);
  const sansNet = tableau.reduce((n, g) => n + g.sansNet, 0);
  return {
    regle: REGLE_NETS,
    net_total_reste: total(tableau, (g) => g.reste),
    net_reste_services_passes: passes,
    net_reste_services_a_venir: aVenir,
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

// ---- Trois réponses jamais confondues (relecture B, 03.12) --------------------------------------------------------------------------------
// `etat` de chaque résultat : « trouve », « zero_verifie » (regardé en entier, rien), « introuvable » (le nom ou la référence ne désigne
// rien), « plusieurs » (à préciser), « pas_verifiable » (relevé non importé, droit manquant, lecture coupée).
export const ETATS = Object.freeze(["trouve", "zero_verifie", "introuvable", "plusieurs", "pas_verifiable", "a_regler"]);

// Les noms de partenaires visibles qui répondent aux mots, et les proches quand aucun.
async function partenairesNommes(ctx, o, mots) {
  const noms = new Map();
  let visible = false;
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!a.partenaires) continue;
    visible = true;
    for (const p of await ctx.compta.partenaires(e.id)) if (p.nom) noms.set(plat(p.nom), propre(p.nom, 60));
  }
  const tous = [...noms.values()];
  const trouves = tous.filter((n) => contient(n, mots));
  const debuts = mots.map((m) => m.slice(0, 3));
  const proches = trouves.length ? [] : tous.filter((n) => motsDe(n).some((w) => debuts.some((d) => w.startsWith(d)))).slice(0, 6);
  return { visible, trouves, proches };
}

// Avant de parler de payer : les sorties en attente des derniers mois au nom du partenaire ou d'un des montants dus (RE-01).
const PAYER_MOIS = 3;
const MOTS_COMMUNS = new Set(["tour", "tours", "travel", "boat", "boats", "speed", "lanta", "company", "transfer", "exemple", "service", "services"]);
async function sortiesAVerifier(ctx, o, cibles) {
  const permises = new Map(o.toutes.filter((e) => o.acces(e).banque).map((e) => [e.id, e]));
  if (!permises.size) return { etat: "pas_verifiable", pourquoi: "non vérifiable avec vos droits : la Banque n'est pas visible", sorties: [] };
  const cachees = await ctx.compta.devisesCachees().catch(() => null);
  const entiere = !!cachees && ![...cachees].length;
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false && permises.has(c.entite_id));
  const courant = moisDe(ctx.aujourdhui);
  const debut = cibles.map((c) => c.depuis || courant).sort()[0];
  const nb = Math.max(PAYER_MOIS, (Number(courant.slice(0, 4)) - Number(debut.slice(0, 4))) * 12 + Number(courant.slice(5)) - Number(debut.slice(5)) + 1);
  const periodes = [...Array(Math.min(nb, MOIS_MAX)).keys()].map((i) => debutMois(`${courant}-01`, -i).slice(0, 7));
  const sorties = [];
  const manquants = [];
  const derniers = [];
  for (const c of comptes) {
    const imports = (await ctx.compta.imports(c.id)).filter((i) => !i.statut || i.statut === "garde");
    const dernier = imports.map((i) => i.periode).sort().pop();
    derniers.push({ compte: etiquetteCompte(c), dernier_releve_importe: dernier || "aucun" });
    for (const m of periodes) {
      const imp = imports.find((i) => i.periode === m);
      if (!imp || importPartiel(imp)) manquants.push({ compte: etiquetteCompte(c), mois: m, ...(imp ? { importe_avant_la_fin_du_mois: true } : {}) });
      if (!imp) continue;
      const lu = await ctx.compta.banqueMois(c.id, m);
      for (const x of lu.mouvements || []) {
        if (!(Number(x.montant) < 0) || !["a_expliquer", "propose"].includes(x.statut)) continue;
        const devise = String(c.devise || "").toUpperCase();
        const qui = [(x.contrepartie || {}).nom, x.description].filter(Boolean).join(" ");
        const texte = plat(qui);
        const raisons = [];
        for (const cible of cibles) {
          const distinctifs = motsDe(cible.nom).filter((w) => w.length >= 4 && !MOTS_COMMUNS.has(w));
          if (distinctifs.some((w) => texte.includes(w))) raisons.push(`au nom de ${cible.nom}`);
          if (cible.devise === devise && cible.montants.some((v) => c2(v) === c2(Math.abs(x.montant)))) raisons.push(`du même montant qu'un dû à ${cible.nom}`);
        }
        if (raisons.length) sorties.push({ date: x.date, montant: Math.abs(Number(x.montant)), devise, compte: etiquetteCompte(c), ...(qui ? { qui: propre(qui, 80) } : {}), ref: refMouvement(x.id), pourquoi: [...new Set(raisons)], lien: lienEcran(adresseBanque({ compteId: c.id, periode: m, onglet: "mouvements" }), c.entite_id) });
      }
    }
  }
  const etat = sorties.length ? "trouve" : nb > MOIS_MAX || !entiere || manquants.length || !comptes.length ? "pas_verifiable" : "zero_verifie";
  return {
    etat,
    sorties: sorties.slice(0, 10),
    ...(derniers.length ? { banque_lue_jusqu_a: derniers.slice(0, 8) } : {}),
    ...(sorties.length > 10 ? { liste_coupee: `10 sorties montrées sur ${sorties.length}.` } : {}),
    ...(manquants.length ? { releves_non_importes: manquants.slice(0, 12) } : {}),
    ...(!entiere ? { pourquoi: "non vérifiable avec vos droits : tous les comptes ne sont pas visibles" } : !comptes.length ? { pourquoi: "aucun compte bancaire suivi" } : {}),
  };
}

// Les services derrière le total d'un partenaire nommé (RE-08).
const SERVICES_MAX = 25;
async function servicesDus(ctx, d, { mois, mots }) {
  const [b, netDe] = await Promise.all([d.base(), d.nets()]);
  const garde = await filtrePartenaire(d, mots);
  const services = b.reservations.filter((r) => (!mois || moisDe(r.date_service) === mois) && garde(r.partenaire_id) && r.statut !== "annule" && !b.ecartees.has(r.dossier_id));
  const commissions = aRecevoirParPartenaire(services, netDe, { ecartees: b.ecartees, ajd: ctx.aujourdhui }).flatMap((p) => p.dossiers.map((x) => ({ ...x, partenaire_id: p.partenaire_id }))).filter((x) => x.reste > 0 || x.sansCommission);
  const nets = detailDu(services.filter((r) => !r.paye_sur_place), netDe).filter((l) => Number(l.reste) > 0);
  const noms = await d.clients([...commissions.map((x) => (b.parDossier.get(x.dossier_id) || {}).client_id), ...nets.map((l) => (b.parDossier.get(l.reservation.dossier_id) || {}).client_id)]);
  const ligne = async (dossierId, partenaireId, date, plus) => {
    const dos = b.parDossier.get(dossierId) || {};
    return { partenaire: await d.nomPartenaire(partenaireId), dossier: dos.ref || "", client: noms.get(dos.client_id) || "", ...(date ? { date_service: date } : {}), ...plus, devise: d.devise, lien: lienEcran(`#/dossier/${dossierId}`, d.entite) };
  };
  const c = [];
  for (const x of commissions.slice(0, SERVICES_MAX)) c.push(await ligne(x.dossier_id, x.partenaire_id, x.date, { commission_reste: x.reste, ...(x.aVenir ? { a_venir: true } : {}), ...(x.dejaRecu ? { commission_deja_recue: x.dejaRecu } : {}) }));
  const n = [];
  for (const l of nets.slice(0, SERVICES_MAX)) n.push(await ligne(l.reservation.dossier_id, l.reservation.partenaire_id, l.reservation.date_service, { net_reste: Number(l.reste), ...(!l.reservation.date_service || l.reservation.date_service >= ctx.aujourdhui ? { a_venir: true } : {}) }));
  const coupe = (l) => (l.length > SERVICES_MAX ? { liste_coupee: `${SERVICES_MAX} services montrés sur ${l.length} ; les totaux comptent tout.` } : {});
  return { commissions: { lignes: c, ...coupe(commissions) }, nets: { lignes: n, ...coupe(nets) }, montants: nets.map((l) => Number(l.reste)) };
}

// Les dossiers d'un client nommé, payés compris, avec ses versements (RE-07).
async function dossiersDuClient(ctx, o, mots) {
  const out = [];
  const noms = new Set();
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!a.clients) continue;
    const d = donneesDe(ctx, e, a);
    const b = await d.base();
    const clients = await d.clients(b.dossiers.map((x) => x.client_id));
    const siens = b.dossiers.filter((x) => contient(clients.get(x.client_id) || "", mots));
    if (!siens.length) continue;
    const paiements = await ctx.compta.paiementsDossiers(e.id, siens.map((x) => x.id));
    for (const x of siens) {
      const r = resume(x, { documents: [], paiements: [], clients: [] }, e.reglages || {});
      const devise = String(r.devise || d.devise).toUpperCase();
      noms.add(clients.get(x.client_id));
      out.push({
        entreprise: libelleEntreprise(e),
        client: clients.get(x.client_id),
        dossier: x.ref || "",
        ...(x.date_depart ? { depart: x.date_depart } : {}),
        total_vente: r.total,
        paye_par_le_client: r.recu,
        reste_du_client: r.reste,
        devise,
        statut: r.statut,
        ...(x.annule ? { annule: true } : {}),
        versements: paiements.filter((p) => p.dossier_id === x.id).sort((p, q) => String(p.date).localeCompare(String(q.date))).slice(-12).map((p) => ({ date: p.date, montant: Number(p.montant), ...(p.moyen ? { moyen: propre(p.moyen, 30) } : {}) })),
        lien: lienEcran(`#/dossier/${x.id}`, e.id),
      });
    }
  }
  return { lignes: out, noms: [...noms] };
}

async function dus(entree, ctx) {
  if (entree.mois && !moisValide(entree.mois)) return { resultat: { etat: "introuvable", erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: { etat: "introuvable", ...o.erreur } };
  const motsClient = motsDe(entree.client);
  if (motsClient.length) {
    if (!o.choisies.some((e) => o.acces(e).clients)) return { resultat: { etat: "pas_verifiable", pourquoi: "non vérifiable avec vos droits : les paiements des clients ne sont pas visibles" } };
    const c = await dossiersDuClient(ctx, o, motsClient);
    if (!c.lignes.length) return { resultat: { etat: "introuvable", conseil: "Aucun client visible ne porte ce nom : ne dis pas qu'il a payé ni qu'il ne doit rien, demande le nom exact ou la référence du dossier." } };
    return { resultat: { etat: c.noms.length > 1 ? "plusieurs" : c.lignes.some((l) => l.reste_du_client > 0) ? "trouve" : "zero_verifie", au: ctx.aujourdhui, ...(c.noms.length > 1 ? { clients_trouves: c.noms.slice(0, 10) } : {}), dossiers: c.lignes.slice(0, 20), ...(c.lignes.length > 20 ? { liste_coupee: `20 dossiers montrés sur ${c.lignes.length}.` } : {}) } };
  }
  const mots = motsDe(entree.partenaire);
  const vue = entree.vue || "";
  let noms = null;
  if (mots.length) {
    noms = await partenairesNommes(ctx, o, mots);
    if (!noms.visible) return { resultat: { etat: "pas_verifiable", pourquoi: "non vérifiable avec vos droits : les noms des partenaires ne sont pas visibles" } };
    if (!noms.trouves.length) return { resultat: { etat: "introuvable", erreur: "partenaire_inconnu", proches: noms.proches, conseil: "Aucun partenaire visible ne porte ce nom : ne dis jamais qu'on ne lui doit rien. Demande lequel." } };
  }
  const out = [];
  const cache = [];
  const cibles = new Map();
  const aDepartager = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const d = donneesDe(ctx, e, a);
    const bloc = { entreprise: libelleEntreprise(e), devise: d.devise };
    if ((!vue || vue === "clients") && a.clients && !mots.length) {
      bloc.clients_nous_doivent = await dusClients(ctx, e, d, { mois: entree.mois });
    }
    if ((!vue || vue === "commissions") && a.commissions) {
      const c = await dusCommissions(ctx, e, d, { mois: entree.mois, mots });
      if (!mots.length || c.commission_total || c.services_sans_commission_notee) bloc.commissions_a_recevoir = c;
    }
    if ((!vue || vue === "nets") && a.nets) {
      const n = await dusNets(ctx, e, d, { mois: entree.mois, mots });
      if (!mots.length || n.net_total_prevu || n.net_total_paye || n.services_sans_net) {
        bloc.nets_a_payer = n;
        // Tous les partenaires dus, pas seulement les montrés ; le total et chaque service ; une sortie rattachée qui attend sa réponse bloque.
        const [base, netDe] = await Promise.all([d.base(), d.nets()]);
        const garde = await filtrePartenaire(d, mots);
        const siens = base.reservations.filter((r) => (!entree.mois || moisDe(r.date_service) === entree.mois) && garde(r.partenaire_id) && r.statut !== "annule" && !r.paye_sur_place && !base.ecartees.has(r.dossier_id));
        for (const l of detailDu(siens, netDe).filter((x) => Number(x.reste) > 0)) {
          const nom = await d.nomPartenaire(l.reservation.partenaire_id);
          const k = `${nom}|${d.devise}`;
          const cible = cibles.get(k) || { nom, devise: d.devise, montants: [0], depuis: "" };
          cible.montants[0] = total([cible.montants[0], l.reste]);
          cible.montants.push(Number(l.reste));
          const m = moisDe(l.reservation.date_service);
          if (m && (!cible.depuis || m < cible.depuis)) cible.depuis = m;
          cibles.set(k, cible);
          if (!payable(l)) aDepartager.push({ entreprise: libelleEntreprise(e), partenaire: nom, dossier: (base.parDossier.get(l.reservation.dossier_id) || {}).ref || "", net_reste: Number(l.reste), devise: d.devise, lien: lienEcran("#/du", e.id) });
        }
      }
    }
    if (mots.length && (a.commissions || a.nets)) {
      const sv = await servicesDus(ctx, d, { mois: entree.mois, mots });
      if (sv.commissions.lignes.length) bloc.services_commissions = sv.commissions;
      if (sv.nets.lignes.length) bloc.services_nets = sv.nets;
    }
    if (Object.keys(bloc).length > 2) out.push(bloc);
    const manque = [!a.clients && !a.finances && !a.taxi ? "clients" : "", !a.netsVus && a.mode !== "sur_mesure" ? "commissions et nets" : ""].filter(Boolean);
    if (manque.length) cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: manque });
  }
  // Les totaux de toutes les entreprises, devise par devise. Jamais quand plusieurs partenaires répondent au même mot.
  const plusieurs = !!noms && noms.trouves.length > 1;
  const totaux = new Map();
  const noter = (devise, cle, montant) => {
    const t = totaux.get(devise) || { devise };
    t[cle] = total([t[cle] || 0, montant]);
    totaux.set(devise, t);
  };
  if (!plusieurs) for (const b of out) {
    for (const t of (b.clients_nous_doivent || {}).totaux || []) noter(t.devise, "clients_nous_doivent", t.reste);
    if (b.commissions_a_recevoir) noter(b.devise, "commission_a_recevoir", b.commissions_a_recevoir.commission_total);
    if (b.nets_a_payer) noter(b.devise, "net_a_payer", b.nets_a_payer.net_total_reste);
  }
  // Un total de plusieurs partenaires d'un même mot ne se dit pas : seules les lignes par partenaire restent.
  if (plusieurs) for (const b of out) for (const k of ["nets_a_payer", "commissions_a_recevoir"]) if (b[k]) { delete b[k].commission_total; delete b[k].net_total_reste; delete b[k].net_total_prevu; delete b[k].net_total_paye; delete b[k].net_reste_services_passes; delete b[k].net_reste_services_a_venir; }
  // Payer : la banque d'abord.
  const verif = cibles.size && (!vue || vue === "nets") ? await sortiesAVerifier(ctx, o, [...cibles.values()]) : null;
  const avant = verif
    ? verif.etat === "trouve"
      ? { a_verifier_avant_de_payer: verif, conseil_paiement: "Commence par ces sorties : elles ont peut-être déjà payé. Ne conseille PAS de payer, fais-les expliquer d'abord." }
      : verif.etat === "pas_verifiable"
        ? { a_verifier_avant_de_payer: verif, conseil_paiement: "La banque n'a pas pu être vérifiée : dis-le avant de parler de payer, ne conseille pas de payer." }
        : { sorties_verifiees: verif }
    : {};
  const rien = !out.length || [...totaux.values()].every((t) => !t.clients_nous_doivent && !t.commission_a_recevoir && !t.net_a_payer);
  const etat = plusieurs ? "plusieurs" : !out.length && cache.length ? "pas_verifiable" : rien ? (cache.length ? "pas_verifiable" : "zero_verifie") : "trouve";
  const enAttente = aDepartager.length ? { a_departager_avant_de_payer: aDepartager.slice(0, 10), conseil_paiement: "Une sortie en banque est déjà rattachée à ces services et attend une réponse dans « Dû aux partenaires » : ne conseille PAS de payer avant." } : {};
  return { resultat: { ...avant, ...enAttente, etat, ...(noms ? { partenaires_trouves: noms.trouves } : {}), au: ctx.aujourdhui, ...(entree.mois ? { mois_des_services: entree.mois } : {}), entreprises: out, ...(plusieurs ? {} : { totaux_par_devise: [...totaux.values()] }), ...(cache.length ? { acces_limite: cache } : {}), ...(out.length ? {} : { conseil: "Rien de visible pour son accès : dis-le simplement, sans rien deviner." }) } };
}

// ---- La banque d'un mois -----------------------------------------------------------------------------------------------------------------
export const etiquetteCompte = (c) => {
  const fin = String(c.numero || "").replace(/\D/g, "").slice(-4);
  return `${propre(c.libelle || c.banque || "Compte", 40)}${fin ? ` …${fin}` : ""}`;
};
// Les comptes des entreprises où « banque.voir » est tenu (banque_peut), avec la synthèse du mois de l'écran Banque.
async function banqueDe(ctx, o, mois) {
  const permises = new Map(o.toutes.filter((e) => o.acces(e).banque).map((e) => [e.id, e]));
  if (!permises.size) return [];
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false && permises.has(c.entite_id) && o.choisies.some((e) => e.id === c.entite_id));
  const out = [];
  for (const c of comptes) {
    const e = permises.get(c.entite_id);
    const m = await ctx.compta.banqueMois(c.id, mois);
    const base = { entreprise: libelleEntreprise(e), compte: etiquetteCompte(c), devise: String(c.devise || "").toUpperCase(), releve_importe: !!m.imp, lien: lienEcran(adresseBanque({ compteId: c.id, periode: mois, onglet: "mouvements" }), e.id) };
    if (!m.imp) {
      // Les dépenses en espèces existent sans relevé : l'écran Banque les montre, l'Assistant aussi.
      const sans = (m.depenses || []).length ? syntheseMois(m) : null;
      out.push({ ...base, entite: e.id, ...(sans && sans.categories.length ? { depenses_par_categorie: sans.categories.map((x) => ({ categorie: propre(x.libelle, 60), montant: x.total, ...(x.especes ? { dont_especes: x.especes } : {}) })), depenses_sans_piece: sans.categories.reduce((n, x) => n + x.sans_piece, 0), depenses_regle: "sans relevé importé : les virements ne sont pas comptés" } : {}) });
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
  ["revenu", "revenu", "encaissé chez nous, moins les nets payés, plus les commissions reçues (écran Statistiques) ; ni les dépenses ni les salaires ne sont enlevés"],
  ["marge", "marge_des_services", "services de la période d'après leur date : vente moins net, ou commission attendue (écran Statistiques)"],
  ["marge_inconnue", "services_a_marge_inconnue", "prix de vente des services dont le net ou la commission n'est pas saisi : leur marge n'est pas comptée"],
  ["vendu", "ventes", "date de la facture, sinon de l'acceptation ou du devis (écran Statistiques)"],
  ["encaisse", "encaisse_des_clients", "date du paiement du client"],
  ["commission_recue", "commission_recue", "commissions soldées, comptées en entier à la date du solde ; un versement partiel n'y est pas encore"],
  ["commission_prevue", "commission_prevue_des_services", "date du service"],
  ["net_paye", "net_paye", "nets comptés en entier à la date du dernier paiement"],
];
async function statsDe(ctx, e, periode) {
  const faits = await ctx.compta.faits(e.id, periode.comparaison[0], periode.au, ctx.aujourdhui);
  // Une passe par devise : chaque mesure ne voit que les montants de cette devise, jamais d'addition entre elles. Le tri est celui des
  // écrans (stats-calc) : les nets et les commissions comptent dans la devise de l'entreprise, même pour un dossier vendu dans une autre.
  const entreprise = faits.devise_defaut || (e.reglages || {}).devise || "";
  const tous = { ...faits, devise_defaut: entreprise, ...Object.fromEntries(["dossiers", "paiements", "reservations"].map((k) => [k, (faits[k] || []).map((x) => (x.devise ? x : { ...x, devise: entreprise }))])) };
  const brutes = new Set(["dossiers", "paiements", "reservations"].flatMap((k) => tous[k].map((x) => x.devise)));
  if (brutes.size && entreprise) brutes.add(entreprise);
  const out = [];
  for (const brute of brutes) {
    const ctxS = { du: periode.du, au: periode.au, jour: ctx.aujourdhui, devise: brute };
    const bloc = { devise: String(brute || "").toUpperCase() };
    let quelque = false;
    for (const [mesure, cle, regle] of MESURES_MOIS) {
      if (!faits.nets && /commission|net|marge|revenu/.test(mesure)) continue;
      const actuel = valeur(mesure, tous, ctxS);
      const avant = valeur(mesure, tous, { ...ctxS, du: periode.comparaison[0], au: periode.comparaison[1] });
      const v = variation(actuel.montant, avant.montant);
      if (actuel.nombre || avant.nombre) quelque = true;
      bloc[cle] = { montant: actuel.montant, periode_comparee: avant.montant, ecart: v.delta, ...(v.pct === null ? {} : { ecart_pct: v.pct }), regle };
    }
    if (quelque) out.push(bloc);
  }
  return out;
}

// Les versements partiels d'une commission pas encore soldée : l'écran Statistiques ne les compte pas, la banque oui (RE-10).
async function partielsPasComptes(d, periode) {
  const notes = await d.netsNotes();
  const l = [...notes.values()].filter((n) => !n.commission_recue_le && n.commission_partielle_le >= periode.du && n.commission_partielle_le <= periode.au && Number(n.commission_recue) > 0);
  return l.length ? { montant: total(l, (n) => n.commission_recue), devise: d.devise, services: l.length } : null;
}
// Une année : les chiffres de l'écran Statistiques seulement (la Banque et la liste de clôture se lisent mois par mois).
async function pointDeLAnnee(annee, entree, ctx) {
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: { etat: "introuvable", ...o.erreur } };
  const du = `${annee}-01-01`;
  if (du > ctx.aujourdhui) return { resultat: { etat: "introuvable", erreur: "mois_a_venir" } };
  const au = ctx.aujourdhui.startsWith(annee) ? ctx.aujourdhui : `${annee}-12-31`;
  const periode = { du, au, comparaison: periodeComparee(du, au, "an") };
  const entreprises = [];
  const cache = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!a.stats) {
      cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: ["chiffres des Statistiques"] });
      continue;
    }
    const d = donneesDe(ctx, e, a);
    const chiffres = await statsDe(ctx, e, periode);
    const partiels = a.netsVus ? await partielsPasComptes(d, periode) : null;
    if (chiffres.length) entreprises.push({ entreprise: libelleEntreprise(e), chiffres, ...(partiels ? { commissions_recues_en_partie_pas_dans_ces_chiffres: partiels } : {}), lien: lienEcran("#/analyses", e.id) });
  }
  return { resultat: { etat: entreprises.length ? "trouve" : cache.length ? "pas_verifiable" : "zero_verifie", annee, periode: `du ${jjmmaaaa(du)} au ${jjmmaaaa(au)}`, comparee_a: `du ${jjmmaaaa(periode.comparaison[0])} au ${jjmmaaaa(periode.comparaison[1])}`, entreprises, ...(cache.length ? { acces_limite: cache } : {}) } };
}

async function pointDuMois(entree, ctx) {
  const mois = entree.mois || moisDe(ctx.aujourdhui);
  if (/^20\d{2}$/.test(mois)) return pointDeLAnnee(mois, entree, ctx);
  if (!moisValide(mois)) return { resultat: { etat: "introuvable", erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM, une année AAAA." } };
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
      const s = await statsDe(ctx, e, periode);
      if (s.length) {
        bloc.chiffres = s;
        bloc.lien_statistiques = lienEcran("#/analyses", e.id);
        const partiels = a.netsVus ? await partielsPasComptes(d, periode) : null;
        if (partiels) bloc.commissions_recues_en_partie_pas_dans_ces_chiffres = partiels;
      }
    }
    if (a.commissions) {
      const c = await dusCommissions(ctx, e, d, { mois });
      if (c.commission_total || c.services_sans_commission_notee) bloc.commission_encore_a_recevoir_sur_les_services_du_mois = { commission_reste: c.commission_total, regle: c.regle, lien: c.lien, ...(c.services_sans_commission_notee ? { services_sans_commission_notee: c.services_sans_commission_notee } : {}) };
    }
    if (a.nets) {
      const n = await dusNets(ctx, e, d, { mois });
      if (n.net_total_prevu || n.net_total_paye || n.services_sans_net) bloc.net_encore_a_payer_sur_les_services_du_mois = { net_reste: n.net_total_reste, net_prevu: n.net_total_prevu, net_paye: n.net_total_paye, regle: n.regle, lien: n.lien, ...(n.services_sans_net ? { services_sans_net: n.services_sans_net } : {}) };
    }
    if (Object.keys(bloc).length > 2) entreprises.push(bloc);
    if (!a.stats || (!a.netsVus && a.mode !== "sur_mesure")) cache.push({ entreprise: libelleEntreprise(e), non_visible_pour_son_acces: [!a.stats ? "ventes et encaissements" : "", !a.netsVus && a.mode !== "sur_mesure" ? "commissions et nets" : ""].filter(Boolean) });
  }
  const comptes = banque.map((c) => {
    const p = banqueAvant.find((x) => x.entite === c.entite && x.compte === c.compte);
    return sansEntite({ ...c, ...(p && p.releve_importe ? { mois_precedent_entier: { entrees: p.entrees, sorties: p.sorties, mouvements_a_expliquer: p.reste_a_expliquer.mouvements } } : { mois_precedent_entier: "relevé non importé" }) });
  });
  const questions = await partieConstats(ctx, o, mois);
  const sansReleve = comptes.filter((c) => !c.releve_importe).map((c) => c.compte);
  return {
    resultat: {
      etat: !entreprises.length && !comptes.length ? (cache.length ? "pas_verifiable" : "zero_verifie") : sansReleve.length || cache.length ? "pas_verifiable" : "trouve",
      ...(sansReleve.length ? { releves_non_importes: sansReleve.map((compte) => ({ compte, mois })) } : {}),
      ...questions,
      mois,
      periode: `du ${jjmmaaaa(periode.du)} au ${jjmmaaaa(periode.au)}${periode.en_cours ? " (mois en cours)" : ""}`,
      comparee_a: `du ${jjmmaaaa(periode.comparaison[0])} au ${jjmmaaaa(periode.comparaison[1])}`,
      ...(comptes.length ? { banque: { regle: "date du mouvement sur le relevé ; un compte rangé sous une entreprise peut recevoir ou payer pour une autre", comptes } } : {}),
      entreprises,
      ...(cache.length ? { acces_limite: cache } : {}),
      ...(entreprises.length || comptes.length ? {} : { conseil: "Aucune donnée visible pour ce mois avec son accès : dis-le simplement." }),
    },
  };
}

// ---- Noté mais introuvable en banque (controles-compta-calc.mjs) --------------------------------------------------------------------------
export const CONSTATS_MAX = 8;
export const jourPlus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const moisSuivant = (mois) => debutMois(`${mois}-01`, 1).slice(0, 7);
// Le mois vu comme l'écran Comptabilité le voit : les mêmes lectures (avec les droits de la personne), la même composition de la liste et des
// questions (comptabilite-lectures.mjs). Une seule fois par appel.
const essayer = async (f) => {
  try {
    return { valeur: await f(), erreur: null };
  } catch (err) {
    return { valeur: null, erreur: String((err && err.message) || err).slice(0, 120) };
  }
};
async function ongletsEt(ctx, o, e) {
  const a = o.acces(e);
  const onglets = ongletsDe({ permissions: e.permissions || [], reglages: e.reglages || {}, publieSite: e.publie_site, options: o.options, voitTout: e.voit_tout === true }).filter((x) => x !== "banque");
  if (a.banque) onglets.unshift("banque");
  return onglets;
}
// L'entreprise comme l'écran la voit (contexte-entreprise.mjs), d'après les lectures de la personne.
async function contexteDe(ctx, o, e) {
  const a = o.acces(e);
  const d = donneesDe(ctx, e, a);
  const b = await d.base();
  const notes = await d.netsNotes();
  const perms = new Set(e.permissions || []);
  const reglages = e.reglages || {};
  const contexte = { reglages, publieSite: e.publie_site, options: o.options };
  const ids = [...new Set(b.dossiers.map((x) => x.client_id).filter(Boolean))];
  const clients = new Map((a.finances ? await ctx.compta.clients(e.id, ids) : []).map((c) => [c.id, c]));
  const premier = new Map();
  for (const r of b.reservations) if (r.date_service && r.statut !== "annule" && (!premier.has(r.dossier_id) || r.date_service < premier.get(r.dossier_id))) premier.set(r.dossier_id, r.date_service);
  const resumes = () => b.dossiers.map((x) => ({ ...resume(x, { documents: [], paiements: [], clients: [] }, reglages), depart: x.date_depart || premier.get(x.id) || null }));
  return {
    id: e.id,
    nom: () => libelleEntreprise(e),
    db: { reservations: b.reservations, partenaires: [...b.partenaires.values()] },
    devise: () => d.devise,
    reglages: () => reglages,
    netDe: (r) => notes.get(r.id) || null,
    dossiersAnnules: () => b.ecartees,
    dossierDe: (id) => b.parDossier.get(id) || null,
    clientDe: (id) => clients.get(id) || null,
    moduleActif: (n) => moduleAllume(n, contexte),
    peut: (c) => perms.has(c),
    voitNets: () => perms.has("partenaires.nets"),
    modeTaxi: () => estTaxi(reglages),
    modeExcursions: () => fonctionnementDe(reglages) !== "sur_mesure",
    resumes,
  };
}
const MOIS_DE_CLOTURE = new WeakMap();
export async function cloturePour(ctx, o, mois) {
  let parMois = MOIS_DE_CLOTURE.get(o);
  if (!parMois) MOIS_DE_CLOTURE.set(o, (parMois = new Map()));
  if (parMois.has(mois)) return parMois.get(mois);
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false);
  const tous = await Promise.all(o.toutes.map(async (e) => ({ id: e.id, onglets: await ongletsEt(ctx, o, e) })));
  const contextes = new Map(await Promise.all(o.toutes.map(async (e) => [e.id, await contexteDe(ctx, o, e)])));
  const contexte = (id) => contextes.get(id);
  const avec = (onglet) => tous.filter((x) => x.onglets.includes(onglet));
  const parEntreprise = async (liste, f) => new Map(await Promise.all(liste.map(async (x) => [x.id, await essayer(() => f(x.id))])));
  const banque = avec("banque").length > 0;
  const lisibles = comptes.filter((c) => o.toutes.some((e) => e.id === c.entite_id && o.acces(e).banque));
  const [lus, parts, cachees, preparer, factures, releves, salaires, sortis] = await Promise.all([
    banque ? essayer(async () => Promise.all(lisibles.map(async (compte) => ({ compte, ...(await essayer(() => ctx.compta.banqueMois(compte.id, mois))) })))) : { valeur: [] },
    banque ? essayer(() => ctx.compta.partsFiches()) : { valeur: [] },
    // Sans droit Banque, rien n'est vérifiable (comme l'écran, R477-04).
    banque ? essayer(() => ctx.compta.devisesCachees()) : { valeur: null },
    avec("fiduciaire").length ? essayer(() => ctx.compta.aPreparer()) : { valeur: [] },
    avec("fiduciaire").length ? essayer(async () => (await Promise.all(avec("fiduciaire").map((x) => ctx.compta.factures(x.id)))).flatMap((l) => l || [])) : { valeur: [] },
    parEntreprise(avec("releves"), async (id) => {
      const [lignes, versions] = await Promise.all([ctx.compta.releveLignes(id, mois), ctx.compta.releveVersions(id, mois)]);
      return versions === null ? null : relevesDuMois(lignes, versions);
    }),
    parEntreprise(avec("salaires"), (id) => ctx.compta.paie(id)),
    parEntreprise(avec("du"), (id) => ctx.compta.sortisBanque(id)),
  ]);
  // Les comptes d'une devise qu'elle ne voit pas : sans réponse de la base (migration 261), rien n'est vérifiable.
  const devises = cachees.valeur ? new Set([...cachees.valeur].map((x) => String(x).toUpperCase())) : null;
  const d = { mois, ajd: ctx.aujourdhui, acces: tous, tous, banque, comptes: lus, parts: parts.erreur ? parts : { ...parts, erreur: cachees.erreur || null }, cachees: devises, preparer, factures, releves, salaires, sortis };
  const lecteurs = {
    banqueMois: (id, m) => ctx.compta.banqueMois(id, m),
    banquePartsFiches: () => ctx.compta.partsFiches(),
    banqueContreparties: () => ctx.compta.contreparties(),
    banquePartsDisparues: () => ctx.compta.disparues(),
    comptaReponses: (ids) => ctx.compta.reponses(ids),
    paiementsPeriode: ({ entiteId, du, au }) => ctx.compta.paiements(entiteId, du, au),
  };
  const questions = banque ? await lireQuestions(d, lecteurs, contexte) : null;
  const reglee = regleeSelon(questions);
  const bilan = { plusTard: 0, nonVerifiable: null };
  const entreprises = new Map(tous.map((x) => [x.id, etapesEntreprise({ a: x, cx: contexte(x.id), d, mois, ajd: ctx.aujourdhui, questions, reglee, contexte, bilan })]));
  const r = { d, comptes, tous, contexte, entreprises, questions, bilan, tousLesComptes: banque && !!devises && devises.size === 0 };
  parMois.set(mois, r);
  return r;
}

// Les constats d'un mois, ceux de l'écran (moteur de la PR 475), dits avec ses mots.
const VERIFIE = {
  introuvable: N_("les relevés importés couvrent la date et aucun mouvement n'est rattaché à cette fiche"),
  facture_introuvable: N_("les relevés importés couvrent la date, aucun mouvement n'est rattaché à cette fiche et une facture existe déjà"),
  montant: N_("la somme rattachée en banque diffère du montant noté"),
  attendue: N_("rien n'est noté sur la fiche et les relevés importés couvrent la période"),
  mouvement: N_("rien n'est noté sur la fiche et les relevés importés couvrent la période"),
  pas_note: N_("la banque montre de l'argent rattaché à ce service et rien n'est noté sur la fiche"),
  moyen: N_("aucun moyen de paiement n'est noté sur la fiche"),
  doublon: N_("deux saisies identiques dans le dossier"),
  disparue: N_("le mouvement est rattaché à un service ou un paiement supprimé"),
  facture_orpheline: N_("la facture existe et son dossier a été supprimé"),
};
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
const lienMouvement = (m) => lienEcran(adresseBanque({ compteId: m.compte_id, periode: m.periode, onglet: "mouvements" }), m.compte_entite_id);
async function unConstat(ctx, o, r, c) {
  const e = o.toutes.find((x) => x.id === c.entite_id);
  const a = o.acces(e);
  const cx = r.contexte(c.entite_id);
  const dossiers = [...new Set((c.fiches || []).map((f) => (cx.dossierDe(f.dossier_id) || {}).ref).filter(Boolean))];
  const partenaire = c.partenaire_id && a.partenaires ? propre((cx.db.partenaires.find((p) => p.id === c.partenaire_id) || {}).nom, 60) : "";
  const lienDe = (s) => (s.code === "rattacher" && (s.mouvements || []).length ? lienMouvement(s.mouvements[0]) : "");
  // Seule `principal` est une preuve ; sinon la première réponse n'est qu'une piste.
  const preuve = (c.solutions || []).some((s) => s.principal);
  const piste = (c.solutions || []).some((s) => s.code === "rattacher");
  const premier = (c.solutions || []).map(lienDe).find(Boolean);
  return {
    ref: refQuestion(r.d.mois, c.id),
    entreprise: libelleEntreprise(e),
    montant: c.montant,
    devise: String(c.devise || cx.devise()).toUpperCase(),
    ...(dossiers.length ? { dossier: dossiers.slice(0, 5).join(", ") } : {}),
    ...(partenaire ? { partenaire } : {}),
    constat: remplirConstat(c.pourquoi),
    verifie: VERIFIE[c.type] ? tr(VERIFIE[c.type]) : "",
    ...(preuve ? { suppose: tr("rien : la preuve est complète, il reste à la valider") } : piste ? { suppose: tr("que le mouvement proposé est bien celui de cette fiche : possible, pas prouvé") } : {}),
    solutions: (c.solutions || []).slice(0, 5).map((s, i) => ({ rang: i + 1, proposition: remplirConstat(s.titre), ...(s.raison ? { raison: remplirConstat(s.raison) } : {}), ...(s.principal ? { preuve_complete: true } : {}), ...(lienDe(s) ? { lien: lienDe(s) } : {}) })),
    lien: premier || ((c.fiches || [])[0] && c.fiches[0].dossier_id ? lienEcran(`#/dossier/${c.fiches[0].dossier_id}`, c.entite_id) : lienEcran("#/encaisser", c.entite_id)),
  };
}
// Ce que l'écran dit de ce qui ne peut pas être vérifié : les mêmes phrases.
function nonVerifiables(r, o) {
  const q = r.questions;
  if (!o.toutes.some((e) => o.acces(e).banque)) return [tr("Non vérifiable avec vos droits.")];
  if (!q || q.erreur) return ["La recherche des montants introuvables en banque a échoué : rien n'est affirmé."];
  const out = (q.bloques || []).map((b) => (b.droits ? tr("Non vérifiable avec vos droits : un compte en {devise} peut être rangé sous une entreprise que vous ne voyez pas.", { devise: b.devise }) : `${b.compte ? etiquetteCompte(b.compte) : "Un compte"} : relevé pas importé, pas lu ou incomplet, rien n'est affirmé à son sujet.`));
  if (!r.d.cachees && !out.length) out.push(tr("Non vérifiable avec vos droits."));
  return [...new Set(out)];
}
async function constatsDuMois(ctx, o, mois) {
  const r = await cloturePour(ctx, o, mois);
  const visees = new Set(o.choisies.map((e) => e.id));
  const bruts = ((r.questions && r.questions.constats) || []).filter((c) => visees.has(c.entite_id));
  const liste = [];
  for (const c of bruts.slice(0, CONSTATS_MAX)) liste.push(await unConstat(ctx, o, r, c));
  return { liste, bruts, non_verifiable: nonVerifiables(r, o), plus_tard: ((r.questions && r.questions.plusTard) || []).filter((l) => visees.has(l.entite_id)).length };
}
// Ce qui part dans un résultat : les constats dans l'ordre du moteur, ce qui reste non vérifié, et ce que la personne doit en faire.
async function partieConstats(ctx, o, mois) {
  const r = await constatsDuMois(ctx, o, mois);
  return {
    ...(r.liste.length ? { constats: r.liste, total_constats: r.bruts.length, comment_en_parler: "Réponds d'abord à la question posée. Ces constats ne viennent ensuite que si elle demande où en est le mois, si c'est bon ou ce qui manque : un seul, ce qui est vérifié, ce qui est supposé, les solutions dans l'ordre, puis UNE question courte. Rien n'est fait." } : {}),
    ...(r.non_verifiable.length ? { controles_banque_non_faits: r.non_verifiable } : {}),
    ...(r.plus_tard ? { montants_a_verifier_plus_tard: r.plus_tard } : {}),
  };
}
// Les constats dont une solution vise ces mouvements (« à quoi correspond cette entrée ? ») : le mois de la ligne et celui d'avant.
export async function questionsLiees(lignes, ctx) {
  const o = await ouvrir(ctx, "");
  const refs = new Set(lignes.map((l) => l.ref));
  const mois = [...new Set(lignes.flatMap((l) => (l.date ? [moisDe(l.date), moisPrecedent(moisDe(l.date))] : [])))].slice(0, 3);
  const liees = [];
  const vus = new Set();
  for (const m of mois) {
    const r = await constatsDuMois(ctx, o, m);
    for (let i = 0; i < r.liste.length; i++) {
      const c = r.bruts[i];
      if (!vus.has(c.id) && (c.solutions || []).some((x) => (x.mouvements || []).some((y) => refs.has(refMouvement(y.mouvement_id))))) {
        vus.add(c.id);
        liees.push(r.liste[i]);
      }
    }
  }
  return { liste: liees.slice(0, 3) };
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
  if (!a.releves) bloc.releves_eteints = "relevés par partenaire éteints ou non visibles : les services pas encore facturables ne sont pas listés";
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
  const cachees = o.choisies.filter((e) => o.acces(e).fiduciaire && !o.acces(e).preparer).map(libelleEntreprise);
  if (!concernees.length) return { resultat: { mois, entreprises: [], fiduciaire_eteinte: eteintes, conseil: "Aucune entreprise où la fiduciaire est allumée et visible pour son accès : dis-le simplement." } };
  const rows = await ctx.compta.aPreparer();
  const entreprises = [];
  for (const e of concernees) {
    const a = o.acces(e);
    entreprises.push({ entreprise: libelleEntreprise(e), ...(await fiduciaireDe(ctx, e, a, donneesDe(ctx, e, a), mois, rows)) });
  }
  return { resultat: { mois, entreprises, ...(eteintes.length ? { fiduciaire_eteinte: eteintes } : {}), ...(cachees.length ? { non_visible: cachees.map((e) => `${e} : non vérifiable avec vos droits`) } : {}) } };
}

// ---- Ce qui manque pour boucler un mois ------------------------------------------------------------------------------------------------------
const ONGLET_ETAPE = { clients: "#/encaisser", commissions: "#/encaisser", du: "#/du", factures: "#/fiduciaire", envoi: "#/fiduciaire" };
function lienEtape(x, e, mois) {
  if (x.compte) return lienEcran(adresseBanque({ compteId: x.compte.id, periode: mois, onglet: "mouvements" }), e.id);
  if (x.cle === "releves") return lienEcran(`#/fiduciaire/releves/${mois}`, e.id);
  if (x.cle === "services" || x.cle === "sans_date") {
    const l = (x.lignes || [])[0] || {};
    const dossier = l.reservation ? l.reservation.dossier_id : l.dossier && l.dossier.id;
    return dossier ? lienEcran(`#/dossier/${dossier}`, e.id) : "";
  }
  return ONGLET_ETAPE[x.cle] ? lienEcran(ONGLET_ETAPE[x.cle], e.id) : "";
}
const parDeviseMontants = (montants) => [...groupes((montants || []).filter((m) => Number(m.montant)), (m) => String(m.devise || "").toUpperCase())].map(([devise, l]) => ({ devise, montant: total(l, (m) => m.montant) }));

async function aBoucler(entree, ctx) {
  const mois = entree.mois || moisPrecedent(moisDe(ctx.aujourdhui));
  if (!moisValide(mois)) return { resultat: { etat: "introuvable", erreur: "mois_invalide", conseil: "Le mois s'écrit AAAA-MM." } };
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return { resultat: { etat: "introuvable", ...o.erreur } };
  if (`${mois}-01` > ctx.aujourdhui) return { resultat: { etat: "introuvable", erreur: "mois_a_venir", conseil: "Ce mois n'a pas commencé." } };
  const vue = await cloturePour(ctx, o, mois);
  const tousLesComptes = vue.tousLesComptes;
  const banque = await banqueDe(ctx, o, mois);
  const entreprises = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    const cx = vue.contexte(e.id);
    const liste = vue.entreprises.get(e.id);
    const onglets = liste.onglets;
    const preparer = vue.d.preparer.valeur || [];
    const resumes = cx.resumes;
    const revoir = preparer.filter((r) => r.entite_id === e.id && r.a_revoir && !r.type && (!r.date_service || r.date_service <= finDeMois(`${mois}-01`)));
    const montrees = utiles(liste.etapes);
    const ligne = (x) => ({ quoi: tr(NOMS_ETAPES[x.cle]), dit: texteEtape(x), ...(x.compte ? { compte: etiquetteCompte(x.compte) } : {}), ...(parDeviseMontants(x.montants).length ? { montants: parDeviseMontants(x.montants) } : {}), ...(x.avant ? { dont_des_mois_avant: x.avant } : {}), ...(lienEtape(x, e, mois) ? { lien: lienEtape(x, e, mois) } : {}) });
    const aRegler = resteAFaire(montrees).filter((x) => x.etat === "a_faire").map(ligne);
    const nonVerifiable = montrees.filter((x) => x.etat === "illisible").map((x) => `${tr(NOMS_ETAPES[x.cle])} : lecture impossible`);
    if (!a.netsVus && a.mode !== "sur_mesure") nonVerifiable.push("commissions et partenaires : non vérifiable avec vos droits");
    if (!a.finances && !a.taxi) nonVerifiable.push("clients : non vérifiable avec vos droits");
    if (!a.banque) nonVerifiable.push("banque : non vérifiable avec vos droits");
    const sansPiece = banque.filter((c) => c.entite === e.id).reduce((n, c) => n + (c.depenses_sans_piece || 0), 0);
    const rembourser = a.finances ? resumes().filter((r) => aRendreAuClient(r) > 0) : [];
    const aSavoir = [
      ...(sansPiece ? [{ quoi: "Dépenses sans pièce", nombre: sansPiece }] : []),
      ...(revoir.length ? [{ quoi: "Services déjà facturés à revoir", nombre: revoir.length, cas: [...new Set(revoir.map((r) => queFaireARevoir(r.manque)))], lien: lienEcran("#/fiduciaire", e.id) }] : []),
      ...(rembourser.length ? [{ quoi: "Remboursements à faire aux clients", nombre: rembourser.length, montants: parDeviseMontants(rembourser.map((r) => ({ montant: aRendreAuClient(r), devise: r.devise }))), lien: lienEcran("#/encaisser", e.id) }] : []),
      ...liste.bouge.slice(0, 5).map((x) => ({ quoi: `Relevé de ${propre(x.nom, 60)} modifié depuis son envoi` })),
    ];
    if (!montrees.length && !nonVerifiable.length && !aSavoir.length && !onglets.length) continue;
    entreprises.push({
      entreprise: libelleEntreprise(e),
      reste: aRegler.length,
      a_regler: aRegler,
      verifie: montrees.filter((x) => x.etat === "fait").map((x) => tr(NOMS_ETAPES[x.cle])),
      ...(montrees.some((x) => x.etat === "attente") ? { en_attente_de_la_fin_du_mois: montrees.filter((x) => x.etat === "attente").map(ligne) } : {}),
      ...(nonVerifiable.length ? { non_verifiable: nonVerifiable } : {}),
      ...(aSavoir.length ? { a_savoir: aSavoir } : {}),
    });
  }
  const questions = await partieConstats(ctx, o, mois);
  const reste = entreprises.reduce((n, x) => n + x.reste, 0);
  const trous = entreprises.some((x) => x.non_verifiable) || !tousLesComptes || !entreprises.length;
  const termine = finDeMois(`${mois}-01`) < ctx.aujourdhui;
  return {
    resultat: {
      etat: reste ? "a_regler" : trous || !termine ? "pas_verifiable" : "zero_verifie",
      mois,
      mois_termine: termine,
      points_a_regler: reste,
      regle: "la même liste que l'écran Comptabilité : ce qui attend jusqu'à la fin du mois, mois d'avant compris",
      entreprises,
      ...(!tousLesComptes ? { banque_partielle: "non vérifiable avec vos droits : tous les comptes ne sont pas visibles" } : {}),
      ...questions,
    },
  };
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
  const trouves = [];
  // « facture COM-2026-004 », « n° INV-2026-004 » : le numéro seul compte, jamais ses chiffres contre un dossier (RF-04).
  const numeroCite = /\b(?:COM|CN|INV)-\d{4}-\d+\b/.exec(saisie.toUpperCase());
  const brute = numeroCite ? numeroCite[0] : saisie.toUpperCase().replace(/\s+/g, "");
  const memeRef = (x) => String(x || "").toUpperCase().replace(/\s+/g, "") === brute;
  const deFacture = /^(COM|CN)-\d{4}-\d+$/.test(brute);
  const deClient = /^INV-\d{4}-\d+$/.test(brute);
  const reference = /\b\d{4}-\d{3,5}\b/.exec(brute);
  // Tout est lu d'abord, entreprise par entreprise : la référence exacte se cherche dans toutes avant de se contenter d'un morceau.
  const lus = [];
  for (const e of o.choisies) {
    const a = o.acces(e);
    if (!(a.commissions || a.nets || a.preparer || a.clients)) continue;
    const d = donneesDe(ctx, e, a);
    const b = await d.base();
    const factures = a.preparer ? (await ctx.compta.factures(e.id)) || [] : [];
    const documents = a.clients && /^[A-Z]{2,6}-\d{4}-\d+$/.test(brute) && !deFacture ? await ctx.compta.documents(e.id, b.dossiers.map((x) => x.id)) : [];
    lus.push({ e, a, d, b, factures, documents });
  }
  const exacts = lus.map((x) => {
    const parFacture = new Set(x.factures.filter((f) => memeRef(f.numero)).map((f) => f.reservation_id));
    const parDocument = new Set(x.documents.filter((f) => memeRef(f.numero)).map((f) => f.dossier_id));
    const dossiers = new Set([...x.b.dossiers.filter((y) => memeRef(y.ref)).map((y) => y.id), ...parDocument]);
    return { ...x, parFacture, dossiers };
  });
  const exact = exacts.some((x) => x.parFacture.size || x.dossiers.size);
  if (!exact && deClient && numeroCite) return { resultat: { etat: "introuvable", erreur: "facture_inconnue", conseil: "Aucune facture visible ne porte ce numéro : dis-le, ne montre aucun autre dossier à la place." } };
  if (!exact && deFacture) return { resultat: { etat: "introuvable", erreur: "facture_inconnue", conseil: "Aucune facture de la fiduciaire visible ne porte ce numéro : dis-le, ne montre aucun autre dossier à la place." } };
  const dossiersTrouves = [];
  let approche = false;
  for (const x of exacts) {
    const { e, a, d, b, factures } = x;
    let candidats = [];
    let siens = [];
    if (exact) {
      candidats = b.reservations.filter((r) => x.parFacture.has(r.id) || x.dossiers.has(r.dossier_id));
      siens = b.dossiers.filter((y) => x.dossiers.has(y.id));
    } else if (reference) {
      siens = b.dossiers.filter((y) => String(y.ref || "").includes(reference[0]));
      candidats = b.reservations.filter((r) => siens.some((y) => y.id === r.dossier_id));
      if (siens.length) approche = true;
    } else {
      const noms = await d.clients(b.dossiers.map((y) => y.client_id));
      candidats = b.reservations.filter((r) => {
        const dos = b.parDossier.get(r.dossier_id) || {};
        return contient(`${dos.ref || ""} ${noms.get(dos.client_id) || ""} ${(b.partenaires.get(r.partenaire_id) || {}).nom || ""} ${r.libelle || ""}`, mots);
      });
      siens = b.dossiers.filter((y) => contient(`${y.ref || ""} ${noms.get(y.client_id) || ""}`, mots));
    }
    for (const r of candidats) trouves.push({ e, a, d, b, r, factures: factures.filter((f) => f.reservation_id === r.id) });
    if (a.clients) for (const y of siens) dossiersTrouves.push({ e, a, d, y });
  }
  if (!trouves.length && !dossiersTrouves.length) return { resultat: { etat: "introuvable", erreur: "introuvable", conseil: "Aucun dossier ni service visible ne correspond : demande la référence du dossier, le numéro de la facture ou le nom du client." } };
  trouves.sort((x, y) => String(y.r.date_service || "").localeCompare(String(x.r.date_service || "")));
  // Le dossier lui-même : total, reçu, reste, versements datés et documents, même sans service.
  const blocs = [];
  for (const { e, d, y } of dossiersTrouves.slice(0, DETAILS_MAX)) {
    const [paiements, documents, noms] = await Promise.all([ctx.compta.paiementsDossiers(e.id, [y.id]), ctx.compta.documents(e.id, [y.id]), d.clients([y.client_id])]);
    const r = resume(y, { documents: [], paiements: [], clients: [] }, e.reglages || {});
    blocs.push({ entreprise: libelleEntreprise(e), dossier: y.ref || "", client: noms.get(y.client_id) || "", total_vente: r.total, paye_par_le_client: r.recu, reste_du_client: r.reste, devise: String(r.devise || d.devise).toUpperCase(), statut: r.statut, ...(y.annule ? { annule: true } : {}), versements: paiements.sort((p, q) => String(p.date).localeCompare(String(q.date))).slice(-12).map((p) => ({ date: p.date, montant: Number(p.montant), ...(p.moyen ? { moyen: propre(p.moyen, 30) } : {}) })), documents: documents.slice(0, 10).map((x) => ({ numero: x.numero || "", type: x.type, date: x.date_emission, ...(x.envoye_le ? { envoye_le: x.envoye_le } : {}) })), lien: lienEcran(`#/dossier/${y.id}`, e.id) });
  }
  const services = [];
  for (const t of trouves.slice(0, DETAILS_MAX)) {
    const { e, a, d, b, r, factures } = t;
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
        // La base dit « commission non reçue » aussi pour une commission notée à 0 et jamais facturée : rien n'est attendu (comme cibleAgence).
        const attend = r.paye_sur_place && commissionNulle(n) && !nombre(c.deja_facture) ? (c.manque || []).filter((x) => x !== "commission_non_recue") : c.manque || [];
        s.calcul_de_la_facture = {
          cas: c.cas === "sur_place" ? "commission reçue du prestataire" : "marge : prix de vente (moins la remise) moins net payé",
          montant_qui_revient_a_l_agence: nombre(c.cible),
          deja_facture: nombre(c.deja_facture),
          ...(nombre(c.remise) ? { remise_au_client: nombre(c.remise) } : {}),
          ...(c.date ? { date_de_la_facture: c.date } : {}),
          ...(c.ecart ? { commission_ecart_avec_le_prevu: nombre(c.ecart) } : {}),
          ...(attend.length ? { ce_qui_manque: manqueTexte(attend, c, d.devise) } : {}),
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
      const lignes = await ctx.compta.journal(e.id, [r.id], JOURNAL_MAX);
      if (lignes.length) s.historique = lignes.map((l) => ligneJournal(l, l.auteur));
    } else s.historique = "son accès ne montre pas le journal";
    services.push(s);
  }
  return { resultat: { etat: approche || new Set(dossiersTrouves.map((x) => x.y.id)).size > 1 ? "plusieurs" : "trouve", ...(approche ? { recherche_approchee: "aucune référence exacte : ce qui suit ne fait que contenir ces chiffres, dis-le" } : {}), ...(blocs.length ? { dossiers: blocs } : {}), services, ...(trouves.length > DETAILS_MAX ? { liste_coupee: `${DETAILS_MAX} services montrés sur ${trouves.length} : précise avec la référence du dossier.` } : {}), ...(dossiersTrouves.length > DETAILS_MAX ? { dossiers_coupes: `${DETAILS_MAX} dossiers montrés sur ${dossiersTrouves.length}.` } : {}) } };
}

// ---- Exécution ---------------------------------------------------------------------------------------------------------------------------
// Réduit la plus longue liste jusqu'à ce que le résultat tienne. Les totaux, calculés avant, ne bougent pas.
// Un résultat trop long : on ne coupe que les listes de détail. Jamais la liste des entreprises ou des comptes, ni les totaux, ni ce que
// l'accès ne montre pas (RD-05). Les plus profondes d'abord, et la coupure se dit sur l'objet qui la porte (donc par entreprise).
const GARDEES = new Set(["entreprises", "comptes", "acces_limite", "fiduciaire_eteinte", "totaux", "totaux_par_devise", "factures", "avoirs", "montants", "constats", "partenaires_trouves", "non_verifiable", "releves_non_importes", "sorties", "controles_banque_non_faits"]);
export function borner(resultat, max = REPONSE_MAX) {
  const listes = (v, porteur, cle, profondeur, out) => {
    if (Array.isArray(v)) {
      if (v.length > 1 && porteur && !GARDEES.has(cle)) out.push({ liste: v, porteur, profondeur });
      v.forEach((x) => listes(x, null, "", profondeur + 1, out));
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) listes(x, v, k, profondeur + 1, out);
    return out;
  };
  for (let tours = 0; JSON.stringify(resultat).length > max && tours < 2000; tours++) {
    const l = listes(resultat, null, "", 0, []).sort((a, b) => b.profondeur - a.profondeur || JSON.stringify(b.liste).length - JSON.stringify(a.liste).length);
    if (!l.length) break;
    // La plus longue en texte parmi les listes de détail encore coupables, les plus profondes d'abord.
    const { liste, porteur } = l[0];
    liste.length = Math.max(1, Math.floor(liste.length * 0.6));
    porteur.liste_coupee = "Liste raccourcie ici ; les totaux comptent tout. Précise l'entreprise, le mois ou le partenaire pour le détail.";
  }
  // Plafond dur : un résultat encore trop long ne part pas, la réponse le dit.
  if (JSON.stringify(resultat).length > max) return { etat: "pas_verifiable", erreur: "resultat_trop_long", conseil: "Trop de lignes pour les montrer d'un coup, même raccourcies : demande une entreprise, un mois ou un partenaire, et dis que rien n'a été montré." };
  return resultat;
}

function etatDe(x) {
  if (x.erreur) return x.erreur === "outil_non_permis" ? "pas_verifiable" : "introuvable";
  // La fiduciaire : à émettre, à revoir, à envoyer ou bloqué ; sans entreprise lisible, rien n'est vérifié.
  if (!x.entreprises || !x.entreprises.length) return "pas_verifiable";
  const quelque = x.entreprises.some((e) => (e.a_emettre && (e.a_emettre.factures.length || e.a_emettre.avoirs.length)) || e.a_revoir || ((e.factures_pas_encore_envoyees || {}).totaux || []).length || ((e.pas_encore_facturable || {}).par_raison || []).length);
  const trous = x.entreprises.some((e) => e.releves_eteints || e.non_visible) || (x.non_visible || []).length;
  return quelque ? "trouve" : trous ? "pas_verifiable" : "zero_verifie";
}

export async function executerCompta(nom, entree, ctx) {
  const ecriture = NOMS_OUTILS_ECRITURE.includes(nom);
  if (!(ecriture || NOMS_OUTILS_COMPTA.includes(nom)) || !peutLireCompta(ctx)) return { resultat: { erreur: "outil_non_permis" } };
  const f = { compta_dus: dus, compta_mois: pointDuMois, compta_a_boucler: aBoucler, compta_fiduciaire: fiduciaire, compta_detail: detail }[nom];
  let r;
  try {
    if (ecriture) return await executerEcriture(nom, entree, { compta: ctx.compta, aujourdhui: ctx.aujourdhui, dits: montantsDits(parolesRecentes(ctx.textes || [])), devises: devisesDites(parolesRecentes(ctx.textes || [])), cartes: ctx.cartes || [] });
    r = await f(entree, { compta: ctx.compta, aujourdhui: ctx.aujourdhui });
  } catch (err) {
    if (!err || !err.lectureDuDu) throw err;
    return { resultat: { etat: "pas_verifiable", erreur: "lecture_du_du_en_panne", conseil: "Ce qui est dû n'a pas pu être lu en entier (les sorties de la banque) : aucun chiffre, dis que ce n'est pas vérifiable et ne conseille PAS de payer. Propose de réessayer." } };
  }
  // Toute réponse dit son état (ETATS) : jamais un vide qui se lirait comme « rien ».
  const x = r.resultat;
  const resultat = x.etat ? x : { etat: etatDe(x), ...x };
  return { resultat: borner(resultat) };
}
