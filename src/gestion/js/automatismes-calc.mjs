// « Mes automatismes » (14.12.2026) : les rappels et les tâches que l'agence écrit elle-même, en phrases. « Quand [3 jours avant le service] et
// [pour telle sorte de service, tel partenaire, payé sur place] alors [une tâche, un message préparé] ». Les règles vivent dans les réglages de
// l'entreprise (reglages.automatismes). Ce module calcule, sans base ni navigateur, ce qu'elles produisent un jour donné : rien n'est écrit
// d'avance, une date déplacée ou un service annulé changent le résultat d'eux-mêmes. Seuls « fait » et « écarté » se gardent, sous une clé qui
// porte la date du service (tests/gestion-automatismes.test.js).
import { tr, N_, pluriel } from "./i18n.mjs";

export const PLAFOND_REGLES = 60;
export const LONGUEUR_TACHE = 160;
export const LONGUEUR_MESSAGE = 2000;
export const JOURS_MAX = 365;
// Ce qui est « après » le service ou « à la création » ne s'entasse pas : passé ce délai sans geste, la chose sort de la liste.
export const GARDE_APRES = 14;
export const GARDE_CREATION = 30;
// Un paiement attendu reste après le service, puis « À encaisser » le porte seul.
export const GARDE_PAIEMENT = 60;

export const QUANDS = ["avant", "jour", "apres", "creation", "paiement", "manque"];
export const AVEC_JOURS = new Set(["avant", "apres", "paiement", "manque"]);
export const JOURS_DEPART = { avant: 1, apres: 1, paiement: 7, manque: 3 };
export const INFOS_SERVICE = [
  ["heure", N_("l'heure de pickup")],
  ["lieu", N_("le lieu de pickup")],
  ["hotel", N_("l'hôtel du client")],
  ["telephone", N_("le numéro du client")],
  ["partenaire", N_("le partenaire")],
  ["reference", N_("la référence du partenaire")],
  ["date", N_("la date du service")],
];
export const INFOS_VOYAGE = [
  ["telephone", N_("le numéro du client")],
  ["email", N_("l'adresse e-mail du client")],
  ["date", N_("la date de départ")],
  ["retour", N_("la date de retour")],
];
export const FAMILLES_CIBLES = [
  ["excursion", N_("les excursions")],
  ["activite", N_("les activités")],
  ["transfert", N_("les transferts et billets")],
  ["location", N_("les locations")],
];
export const REGLEMENTS = [["sur_place", N_("payés sur place")], ["chez_nous", N_("payés chez nous")]];
export const DESTINATAIRES_REGLE = ["client", "partenaire", "chauffeur"];

// « services » : une réservation par prestation (excursions, taxi). « voyages » : un dossier (agence sur mesure, sans réservations).
export const INFOS = (mode) => (mode === "voyages" ? INFOS_VOYAGE : INFOS_SERVICE);

export const estIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
export const plusJours = (iso, n) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);
export const ecartJours = (de, a) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

const texte = (v) => String(v ?? "").trim();
const entier = (v, defaut) => (Number.isInteger(Number(v)) && texte(v) !== "" && Number(v) >= 0 && Number(v) <= JOURS_MAX ? Number(v) : defaut);

// ---- Les règles enregistrées ----------------------------------------------------------------------------------------------------------
// Une règle illisible (réglage abîmé, ancienne forme) est ignorée plutôt que de produire n'importe quoi.
export function normaliserRegle(x) {
  if (!x || typeof x !== "object" || !/^a_[a-z0-9]{4,16}$/.test(x.id || "")) return null;
  const q = x.quand || {};
  const a = x.alors || {};
  if (!QUANDS.includes(q.type) || !["tache", "message"].includes(a.type)) return null;
  const s = x.si || {};
  return {
    id: x.id,
    actif: x.actif !== false,
    depuis: estIso(x.depuis) ? x.depuis : "0000-01-01",
    quand: { type: q.type, jours: AVEC_JOURS.has(q.type) ? entier(q.jours, JOURS_DEPART[q.type]) : 0, info: q.type === "manque" ? texte(q.info) || "heure" : "" },
    si: { genre: texte(s.genre), typePartenaire: texte(s.typePartenaire), partenaire: texte(s.partenaire), reglement: REGLEMENTS.some(([k]) => k === s.reglement) ? s.reglement : "" },
    alors: a.type === "tache" ? { type: "tache", texte: texte(a.texte) } : { type: "message", pour: DESTINATAIRES_REGLE.includes(a.pour) ? a.pour : "client", modele: texte(a.modele), texte: texte(a.texte), langue: ["fr", "en", "th"].includes(a.langue) ? a.langue : "" },
  };
}
export function reglesDe(reglages) {
  const vus = new Set();
  return (Array.isArray((reglages || {}).automatismes) ? reglages.automatismes : []).map(normaliserRegle).filter((r) => r && !vus.has(r.id) && vus.add(r.id));
}
export function nouvelleCleRegle(regles, hasard = Math.random) {
  for (;;) {
    const cle = `a_${hasard().toString(36).slice(2, 10).padEnd(8, "0")}`;
    if (!regles.some((r) => r.id === cle)) return cle;
  }
}

// Ce qui empêche d'enregistrer (texte français, traduit à l'affichage). `saisie` : la règle avec ses jours tels que tapés.
export function erreurRegle(saisie, { modeles = [] } = {}) {
  const q = saisie.quand;
  if (AVEC_JOURS.has(q.type)) {
    const min = q.type === "avant" || q.type === "apres" ? 1 : 0;
    const n = Number(q.jours);
    if (!/^\d{1,3}$/.test(texte(q.jours)) || n < min || n > JOURS_MAX) return min ? N_("Indiquez un nombre de jours, de 1 à 365.") : N_("Indiquez un nombre de jours, de 0 à 365.");
  }
  const a = saisie.alors;
  if (a.type === "tache") {
    if (!texte(a.texte)) return N_("Écrivez la tâche à faire.");
    if (texte(a.texte).length > LONGUEUR_TACHE) return N_("Une tâche tient en 160 caractères.");
    return null;
  }
  if (a.modele) return modeles.length && !modeles.includes(a.modele) ? N_("Ce modèle n'existe plus : choisissez-en un autre.") : null;
  if (!texte(a.texte)) return N_("Choisissez un modèle ou écrivez le message.");
  if (texte(a.texte).length > LONGUEUR_MESSAGE) return N_("Un message tient en 2000 caractères.");
  return null;
}

// Reprendre une règle en pause, ou changer son déclencheur : ce qui s'est passé entre-temps ne ressort pas d'un coup.
export const depuisApres = (ancienne, neuve, ajd) => (!ancienne || (!ancienne.actif && neuve.actif) || ancienne.quand.type !== neuve.quand.type ? ajd : ancienne.depuis);

// ---- La phrase ------------------------------------------------------------------------------------------------------------------------
// `noms` : { genre(cle), typePartenaire(cle), partenaire(id), modele(id) } → le nom lisible, vide s'il n'existe plus.
export function phraseQuand(q, mode = "services") {
  const n = Number(q.jours) || 0;
  const voyage = mode === "voyages";
  if (q.type === "avant") return pluriel(n, voyage ? N_("{n} jour avant le départ") : N_("{n} jour avant le service"), voyage ? N_("{n} jours avant le départ") : N_("{n} jours avant le service"));
  if (q.type === "jour") return voyage ? tr("Le jour du départ") : tr("Le jour du service");
  if (q.type === "apres") return pluriel(n, voyage ? N_("{n} jour après le retour") : N_("{n} jour après le service"), voyage ? N_("{n} jours après le retour") : N_("{n} jours après le service"));
  if (q.type === "creation") return voyage ? tr("Dès qu'un dossier est créé") : tr("Dès qu'une réservation est créée");
  if (q.type === "paiement") return n ? pluriel(n, voyage ? N_("Quand un paiement est attendu, à partir de {n} jour avant le départ") : N_("Quand un paiement est attendu, à partir de {n} jour avant le service"), voyage ? N_("Quand un paiement est attendu, à partir de {n} jours avant le départ") : N_("Quand un paiement est attendu, à partir de {n} jours avant le service")) : voyage ? tr("Quand un paiement est attendu, à partir du jour du départ") : tr("Quand un paiement est attendu, à partir du jour du service");
  const info = (INFOS(mode).find(([k]) => k === q.info) || INFOS_SERVICE.find(([k]) => k === q.info) || [])[1];
  const quoi = info ? tr(info) : q.info;
  if (q.info === "date") return tr("Quand {info} manque", { info: quoi });
  return pluriel(n, voyage ? N_("Quand {info} manque, {n} jour avant le départ") : N_("Quand {info} manque, {n} jour avant le service"), voyage ? N_("Quand {info} manque, {n} jours avant le départ") : N_("Quand {info} manque, {n} jours avant le service"), { info: quoi });
}
export function phraseSi(si, noms = {}) {
  const gone = tr("(supprimé)");
  const out = [];
  if (si.genre) {
    const [sorte, cle] = si.genre.split(":");
    const famille = FAMILLES_CIBLES.find(([k]) => k === cle);
    out.push(tr("pour {quoi}", { quoi: sorte === "f" && famille ? tr(famille[1]) : (noms.genre && noms.genre(cle)) || gone }));
  }
  if (si.typePartenaire) out.push(tr("chez un partenaire « {type} »", { type: (noms.typePartenaire && noms.typePartenaire(si.typePartenaire)) || gone }));
  if (si.partenaire) out.push(tr("chez {nom}", { nom: (noms.partenaire && noms.partenaire(si.partenaire)) || gone }));
  const r = REGLEMENTS.find(([k]) => k === si.reglement);
  if (r) out.push(tr(r[1]));
  return out.join(", ");
}
export function phraseAlors(a, noms = {}) {
  if (a.type === "tache") return tr("ajouter la tâche « {tache} »", { tache: a.texte || "…" });
  const qui = a.pour === "chauffeur" ? tr("au chauffeur") : a.pour === "partenaire" ? tr("au partenaire") : tr("au client");
  const titre = a.modele ? (noms.modele && noms.modele(a.modele)) || tr("(supprimé)") : "";
  return titre ? tr("préparer le message « {titre} » {qui}", { titre, qui }) : tr("préparer un message {qui}", { qui });
}
export function phraseRegle(r, noms = {}, mode = "services") {
  const si = phraseSi(r.si, noms);
  return tr("{quand}{si} : {alors}.", { quand: phraseQuand(r.quand, mode), si: si ? `, ${si}` : "", alors: phraseAlors(r.alors, noms) });
}

// ---- Les conditions ---------------------------------------------------------------------------------------------------------------------
// Une cible (préparée par automatismes-donnees.mjs) : { id, dossierId, date, fin, creeLe, annule, genre, famille, typePartenaire, partenaireId,
// surPlace, heure, lieu, hotel, telephone, email, reference, reste, devise }.
export function correspond(si, x, mode = "services") {
  // Une agence sans réservations n'a ni genre, ni partenaire, ni paiement sur place : une règle qui en demande ne s'y applique pas.
  if (mode === "voyages") return !si.genre && !si.typePartenaire && !si.partenaire && !si.reglement;
  if (si.genre) {
    const [sorte, cle] = si.genre.split(":");
    if (sorte === "g" ? x.genre !== cle : x.famille !== cle) return false;
  }
  if (si.typePartenaire && (!x.partenaireId || x.typePartenaire !== si.typePartenaire)) return false;
  if (si.partenaire && x.partenaireId !== si.partenaire) return false;
  if (si.reglement === "sur_place" && !x.surPlace) return false;
  if (si.reglement === "chez_nous" && x.surPlace) return false;
  return true;
}

function manqueIci(info, x) {
  if (info === "date") return !x.date;
  if (info === "retour") return !!x.date && !x.retour;
  if (info === "partenaire") return !x.partenaireId;
  if (info === "heure" || info === "lieu") return !x.sansPickup && !texte(x[info]);
  return !texte(x[info]);
}

// L'échéance d'une cible pour une règle : la date depuis laquelle la chose est à faire, ou null si la règle ne demande rien aujourd'hui.
export function echeanceDe(regle, x, ajd) {
  const { type, jours, info } = regle.quand;
  const d = estIso(x.date) ? x.date : "";
  const depuis = regle.depuis;
  // Un voyage pas encore pris (devis sans réponse) n'a ni préparatifs ni retour.
  if (x.pris === false && (type === "avant" || type === "jour" || type === "apres")) return null;
  // Un message « avant » n'a plus de sens le jour même (« à demain ») ; une tâche pas faite reste à faire ce jour-là.
  if (type === "avant") return d && ajd >= plusJours(d, -jours) && (regle.alors.type === "message" ? ajd < d : ajd <= d) ? plusJours(d, -jours) : null;
  if (type === "jour") return d === ajd ? d : null;
  if (type === "apres") {
    const fin = estIso(x.fin) ? x.fin : d;
    if (!fin) return null;
    const e = plusJours(fin, jours);
    return e <= ajd && e >= depuis && e >= plusJours(ajd, -GARDE_APRES) ? e : null;
  }
  if (type === "creation") {
    const c = x.creeLe;
    return estIso(c) && c >= depuis && c <= ajd && c >= plusJours(ajd, -GARDE_CREATION) && (!d || d >= ajd) ? c : null;
  }
  if (type === "paiement") {
    if (!(x.reste > 0) || !d) return null;
    const e = plusJours(d, -jours);
    return ajd >= e && d >= plusJours(ajd, -GARDE_PAIEMENT) ? e : null;
  }
  if (!manqueIci(info, x)) return null;
  if (info === "date") return estIso(x.creeLe) && x.creeLe >= plusJours(ajd, -JOURS_MAX) ? x.creeLe : null;
  return d && d >= ajd && ajd >= plusJours(d, -jours) ? plusJours(d, -jours) : null;
}

// ---- Ce que les règles produisent --------------------------------------------------------------------------------------------------------
// Une chose à faire : { cle, marques, regle, dossierId, cibles, date, echeance }. Un message au client se groupe par dossier et par jour (deux
// services le même jour : un seul message), un paiement par dossier ; le reste, une ligne par service. La clé porte la date : déplacée, la chose
// revient. « Fait » et « Écarter » se gardent service par service (`marques`) : un service ajouté ensuite au même dossier ressort, seul.
const jourDe = (type, x) => (type === "creation" ? x.creeLe : x.date || "-");
export function produire({ regles, cibles, ajd, mode = "services", faits = null }) {
  const out = new Map();
  for (const regle of regles) {
    if (!regle.actif) continue;
    const type = regle.quand.type;
    const parDossier = mode === "voyages" || type === "paiement" || (regle.alors.type === "message" && regle.alors.pour === "client");
    const retenues = [];
    for (const x of cibles) {
      if (x.annule || !correspond(regle.si, x, mode)) continue;
      // Le message au client la veille : déjà envoyé par le Point du soir, il n'est pas redemandé.
      if (x.rappelParti && type === "avant" && regle.quand.jours === 1 && regle.alors.type === "message" && regle.alors.pour === "client") continue;
      const marque = `${regle.id}:${x.id}:${jourDe(type, x)}`;
      if (faits && faits.has(marque)) continue;
      const echeance = echeanceDe(regle, x, ajd);
      if (echeance) retenues.push({ x, echeance, marque });
    }
    // Paiement : la date de référence d'un dossier est celle de son premier service retenu.
    retenues.sort((a, b) => String(a.x.date || "9999").localeCompare(String(b.x.date || "9999")) || String(a.x.heure || "").localeCompare(String(b.x.heure || "")));
    for (const { x, echeance, marque } of retenues) {
      const jour = jourDe(type, x);
      const portee = parDossier ? x.dossierId : x.id;
      const cle = type === "paiement" ? `${regle.id}:${portee}` : `${regle.id}:${portee}:${jour}`;
      const deja = out.get(cle);
      if (deja) {
        deja.cibles.push(x);
        deja.marques.push(marque);
        if (echeance < deja.echeance) deja.echeance = echeance;
        continue;
      }
      // Une règle écrite aujourd'hui ne dit pas « en retard » de ce qu'elle vient seulement de voir.
      out.set(cle, { cle, marques: [marque], regle, dossierId: x.dossierId, cibles: [x], date: x.date || "", echeance });
    }
  }
  for (const c of out.values()) {
    if (c.regle.quand.type === "paiement") c.cle = `${c.cle}:${c.date || "-"}`;
    if (c.echeance < c.regle.depuis) c.echeance = c.regle.depuis > ajd ? ajd : c.regle.depuis;
  }
  return [...out.values()]
    .sort((a, b) => a.echeance.localeCompare(b.echeance) || (a.date || "9999").localeCompare(b.date || "9999"));
}

// Aperçu avant d'enregistrer : ce que la règle donne aujourd'hui, puis ce qui s'ajoutera dans les sept jours (la première date où ça paraît).
export function apercu({ regle, cibles, ajd, mode = "services", faits = null, jours = 7 }) {
  const r = [{ ...regle, actif: true }];
  const aujourdhui = produire({ regles: r, cibles, ajd, mode, faits });
  const vues = new Set(aujourdhui.map((c) => c.cle));
  const aVenir = [];
  for (let i = 1; i <= jours; i++) {
    const jour = plusJours(ajd, i);
    for (const c of produire({ regles: r, cibles, ajd: jour, mode, faits })) if (!vues.has(c.cle)) (vues.add(c.cle), aVenir.push({ ...c, echeance: jour }));
  }
  return { aujourdhui, aVenir };
}

// Plusieurs choses d'une même règle se rangent sous elle : « 12 : Rappel de la veille ».
export function parRegle(choses) {
  const m = new Map();
  for (const c of choses) {
    if (!m.has(c.regle.id)) m.set(c.regle.id, { regle: c.regle, choses: [] });
    m.get(c.regle.id).choses.push(c);
  }
  return [...m.values()];
}

// Les variables propres à une chose groupée : les services réunis, la première heure. `vars` : celles du message pour la première cible.
export function variablesGroupe(vars, cibles) {
  const distincts = (f) => [...new Set(cibles.map(f).filter(Boolean))];
  const services = distincts((x) => x.libelle);
  return { ...vars, ...(services.length > 1 ? { prestation: services.join(", ") } : {}), services: services.join(", ") || vars.prestation || "" };
}
