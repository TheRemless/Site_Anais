// Aujourd'hui (refonte du 06.12.2026) : le calcul pur de l'écran. Aucune lecture de la base ni du DOM, testé avec node --test.
// Les données viennent des listes qui existent déjà (agenda, point du soir, À encaisser, Taxi hier, tâches) ; ce module ne fait que les ranger :
// la journée en créneaux, ce qui est passé, la bande des sept jours, « Préparé pour vous » et les groupes de « À faire ».
import { ajouterJours, fraisAvec } from "./operations-calc.mjs";
import { heureNormalisee, minutesDe, annonceDe } from "./point-soir-calc.mjs";

export const NB_JOURS = 7;
const SANS_HEURE = 24 * 60;

export const estIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
// Les sept jours de la bande, aujourd'hui en tête.
export const semaine = (ajd) => Array.from({ length: NB_JOURS }, (_, i) => ajouterJours(ajd, i));
// Le jour montré : « semaine », un des sept jours, sinon aujourd'hui (un choix d'hier gardé en mémoire ne reste pas).
export function jourChoisi(choix, ajd) {
  if (choix === "semaine") return "semaine";
  return estIso(choix) && choix >= ajd && choix <= ajouterJours(ajd, NB_JOURS - 1) ? choix : ajd;
}

// Les services d'un jour, dans l'ordre des heures (un service sans heure à la fin). Les services annulés (ou d'un dossier annulé) restent, marqués :
// la ligne se grise au lieu de disparaître. Les frais de parc ne sont pas des départs.
export function servicesDuJour(reservations, jour, { ecartes = new Set(), prestationDe = null } = {}) {
  const frais = fraisAvec(prestationDe);
  return (reservations || [])
    .filter((r) => r && r.date_service === jour && !frais(r))
    .map((r) => ({ r, heure: heureNormalisee(r.heure_pickup), minutes: minutesDe(r.heure_pickup), annule: r.statut === "annule" || ecartes.has(r.dossier_id), passe: false, prochain: false }))
    .sort((a, b) => a.minutes - b.minutes || String(a.r.libelle || "").localeCompare(String(b.r.libelle || "")));
}

// Aujourd'hui seulement : ce qui est passé (heure atteinte) et le prochain départ. Un service sans heure n'est ni passé ni « prochain ».
export function marquerJournee(items, { jour, ajd, minutesMaintenant }) {
  const aujourdhui = jour === ajd;
  let prochain = null;
  const marques = items.map((x) => {
    const passe = aujourdhui && !!x.heure && x.minutes <= minutesMaintenant;
    const y = { ...x, passe, prochain: false };
    if (aujourdhui && !passe && !x.annule && x.heure && !prochain) prochain = y;
    return y;
  });
  if (prochain) prochain.prochain = true;
  return marques;
}

// Les départs de même heure se groupent sous une seule heure ; « dans 40 min » ne se dit que sur le créneau du prochain départ.
export function creneaux(items) {
  const out = [];
  for (const x of items) {
    const g = out[out.length - 1];
    if (g && g.heure === x.heure) g.items.push(x);
    else out.push({ heure: x.heure, minutes: x.minutes, items: [x] });
  }
  return out.map((g) => ({ ...g, passe: g.items.every((x) => x.passe), proche: g.items.some((x) => x.prochain) }));
}

export const resumeJour = (items) => {
  const annules = items.filter((x) => x.annule).length;
  return { departs: items.length - annules, annules };
};

// « dans 40 min » : l'écart entre l'heure du départ et maintenant, en minutes ; au-delà d'une heure, en heures et minutes.
export function dans(minutesDepart, minutesMaintenant) {
  const e = Math.max(0, Math.round(minutesDepart - minutesMaintenant));
  return e < 60 ? { h: 0, min: e } : { h: Math.floor(e / 60), min: e % 60 };
}

// La ligne repliable des départs passés : combien, combien restent à encaisser et pour quelle somme (par devise). Un dossier qui a deux départs
// passés ne compte qu'une fois. `resteDe(dossierId)` rend { reste, devise } ou null (sans le droit de voir l'argent : toujours null).
export function repliPasses(items, resteDe = () => null) {
  const passes = items.filter((x) => x.passe);
  const vus = new Set();
  const dus = [];
  for (const x of passes) {
    if (x.annule || vus.has(x.r.dossier_id)) continue;
    vus.add(x.r.dossier_id);
    const d = resteDe(x.r.dossier_id);
    if (d && d.reste > 0) dus.push({ dossierId: x.r.dossier_id, reste: d.reste, devise: d.devise });
  }
  return { n: passes.length, nActifs: passes.filter((x) => !x.annule).length, dus };
}

// La bande des sept jours : le nombre de départs (hors annulés) de chaque jour.
export function bande(reservations, ajd, { ecartes = new Set(), prestationDe = null } = {}) {
  const frais = fraisAvec(prestationDe);
  const jours = semaine(ajd);
  const n = new Map(jours.map((j) => [j, 0]));
  for (const r of reservations || []) if (n.has(r.date_service) && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !frais(r)) n.set(r.date_service, n.get(r.date_service) + 1);
  return jours.map((iso) => ({ iso, n: n.get(iso) }));
}

// Un contrat de partenaire échu : l'alerte du départ, avec sa date de fin (« Contrat échu le 30.11 »). La liste est celle de contratsAEcheance
// avec 0 jour de marge. Rend une Map id du partenaire → date de fin (ou null).
export const partenairesEchus = (contrats) => new Map((contrats || []).filter((c) => c.passe).map((c) => [c.partenaire.id, c.fin || null]));

// ---- Rappels de demain --------------------------------------------------------------------------------------------------------------
// Les clients qui partent demain et n'ont pas reçu le rappel : une trace d'annonce (details.pickup_annonce) l'éteint, comme au Point du soir.
export function rappelsDeDemain(reservations, demain, { ecartes = new Set(), prestationDe = null } = {}) {
  const frais = fraisAvec(prestationDe);
  const clients = new Map();
  for (const r of reservations || []) {
    if (r.date_service !== demain || r.statut === "annule" || ecartes.has(r.dossier_id) || frais(r)) continue;
    const cle = r.dossier_id;
    const g = clients.get(cle) || { dossierId: cle, annonce: true };
    if (!annonceDe(r)) g.annonce = false;
    clients.set(cle, g);
  }
  return [...clients.values()].filter((g) => !g.annonce);
}

// ---- Préparé pour vous --------------------------------------------------------------------------------------------------------------
// Ce qui attend un toucher, sans rien envoyer. `n` : rappels (clients), vouchers, factures, confirmations (Taxi : le rappel de la veille).
// Chaque ligne dit où elle mène : `cible` « soir » (le Point du soir) ou « afaire » (le groupe de À faire), `un` : le dossier quand il n'y en a qu'un.
// Agence : `relances`, les soldes en retard à relancer (le groupe de À faire).
export function preparePourVous({ rappels = 0, vouchers = [], factures = [], confirmations = 0, relances = 0, taxi = false } = {}) {
  const lignes = [];
  if (relances) lignes.push({ cle: "relances", n: relances, cible: "afaire" });
  if (taxi) {
    if (confirmations) lignes.push({ cle: "confirmations", n: confirmations, cible: "soir" });
    return lignes;
  }
  if (rappels) lignes.push({ cle: "rappels", n: rappels, cible: "soir" });
  if (vouchers.length) lignes.push({ cle: "vouchers", n: vouchers.length, cible: "afaire", un: vouchers.length === 1 ? vouchers[0].dossierId : null });
  if (factures.length) lignes.push({ cle: "factures", n: factures.length, cible: "afaire", un: factures.length === 1 ? factures[0].dossierId : null });
  return lignes;
}

// ---- À faire ------------------------------------------------------------------------------------------------------------------------
// Un groupe par sorte de geste, avec son compteur. Un groupe vide n'existe pas. L'ordre est celui d'une journée : prévenir, envoyer, rendre, encaisser.
// `rappelsDepart` : les rappels avant le départ (client, partenaire) des deux prochaines heures encore à faire, en tête : c'est le plus pressé.
export const ORDRE_GROUPES = ["rappelsDepart", "vouchers", "factures", "remboursements", "encaissements", "commissions", "confirmations"];
export function groupesAFaire({ rappelsDepart = [], vouchers = [], factures = [], remboursements = [], encaissements = [], commissions = [], confirmations = [] } = {}) {
  const tous = { rappelsDepart, vouchers, factures, remboursements, encaissements, commissions, confirmations };
  return ORDRE_GROUPES.map((cle) => ({ cle, items: tous[cle] })).filter((g) => g.items.length);
}

// Les encaissements « à faire » : un reste dû dont le premier service est aujourd'hui ou avant (un départ dans dix jours se règle plus tard, il vit
// dans À encaisser). Un dossier annulé n'a pas de reste à prendre. `premierJour(dossierId)` : la date du premier service non annulé, ou null.
export function encaissementsDus(resumes, ajd, premierJour) {
  return (resumes || [])
    .filter((x) => x.statut !== "annule" && x.reste > 0)
    .map((x) => ({ resume: x, jour: premierJour(x.dossier.id) }))
    .filter((x) => x.jour && x.jour <= ajd)
    .sort((a, b) => a.jour.localeCompare(b.jour) || b.resume.reste - a.resume.reste);
}

// La date du premier service non annulé de chaque dossier, d'après les réservations.
export function premiersJours(reservations, ecartes = new Set()) {
  const m = new Map();
  for (const r of reservations || []) {
    if (!r.date_service || r.statut === "annule" || ecartes.has(r.dossier_id)) continue;
    const v = m.get(r.dossier_id);
    if (!v || r.date_service < v) m.set(r.dossier_id, r.date_service);
  }
  return (id) => m.get(id) || null;
}

// Les remboursements dus : ce que la base a compté au-delà du dû (dossiers.a_rembourser), dossiers annulés compris.
export const remboursementsDus = (resumes) => (resumes || []).filter((x) => Number(x.dossier.a_rembourser) > 0);

// La somme encaissée aujourd'hui : les paiements du jour, par devise de leur dossier.
export function encaisseDuJour(paiements, ajd, deviseDe) {
  const par = new Map();
  let n = 0;
  for (const p of paiements || []) {
    if (p.date !== ajd || !(Number(p.montant) > 0)) continue;
    n++;
    const dev = deviseDe(p.dossier_id) || "";
    par.set(dev, (par.get(dev) || 0) + Number(p.montant));
  }
  return { n, sommes: [...par].map(([devise, montant]) => ({ devise, montant })) };
}
