// Démonstration des cartes d'annulation, d'avis de météo et de rappels (refonte du 06.12.2026). Rien ne part chez Anthropic : quelques phrases sont reconnues, puis
// les cartes se fabriquent d'après les données de la démo, dans la forme exacte que donne la fonction « agent » (agent/groupes.js). La carte, son clic et son annulation
// sont ceux de l'outil. Une phrase qui n'est pas reconnue rend null (la démonstration habituelle répond).
import { raccourciDe } from "./agent-raccourcis.mjs";
import { serviceEnBateau } from "./agent-groupes.mjs";
import { langueActive } from "./i18n.mjs";

const plat = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’‘]/g, "'");
const L = (fr, an) => (langueActive() === "en" ? an : fr);
const decale = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const nomClient = (c) => [c && c.prenom, c && c.nom].filter(Boolean).join(" ");
const MOTS_VIDES = new Set("le la les un une des du de d l a au aux et ou pour sur par dans en the of to for from on in and or at all tout toute tous cancel annule annuler annulez cancels dossier file booking koh island ile".split(" "));

const texte = (delta) => ({ t: "texte", delta });
const carte = (c) => ({ t: "carte", carte: { avertissements: [], ...c } });

// Les services actifs d'un dossier, d'après ce que la personne dit : « tout » ou un mot du libellé.
function servicesVises(t, actifs) {
  if (/\b(tout|toute|tous|all|everything|entire|whole)\b/.test(t)) return actifs;
  const mots = t.replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((m) => m.length >= 3 && !MOTS_VIDES.has(m) && !/^(ex|2026|\d+)$/.test(m));
  return actifs.filter((r) => { const l = plat(r.libelle); return mots.some((m) => l.includes(m)); });
}

export function repondreGroupesDemo(texteDit, { data, entiteId, aujourdhui }) {
  const t = plat(texteDit);
  const demain = decale(aujourdhui, 1);
  // 1. « Qui part demain ? » : aucun modèle, la carte « rappels ».
  if (raccourciDe(texteDit)) {
    return [texte(L("Voici ce qui part demain. Le Point du soir envoie les rappels.", "Here is who leaves tomorrow. The Evening check sends the reminders.")), carte({ genre: "rappels", titre: L("Départs de demain", "Tomorrow's departures"), donnees: { date: demain } })];
  }
  const reservations = data.reservations.filter((r) => r.entite_id === entiteId);
  // 2. « Il y a une tempête demain, préviens ceux qui partent en bateau » : les services de demain en bateau d'après le catalogue.
  if (/(tempete|storm|meteo|weather|typhon|mauvais temps|bad weather)/.test(t) && /(bateau|bateaux|boat|boats|mer|sea)/.test(t) && !/annul|cancel/.test(t.replace(/report ou annulation/, ""))) {
    const date = /apres-demain|day after/.test(t) ? decale(aujourdhui, 2) : /aujourd|today/.test(t) ? aujourdhui : demain;
    const reglages = data.reglages[entiteId] || {};
    if (reglages.fonctionnement === "taxi") { // code-en-dur[slug écrit]: le mode d'une entreprise de la démonstration, lu sans importer taxi-calc.mjs (budget de vitesse : un fichier de plus au premier écran)
      return [texte(L("Cette entreprise est un service de taxi : il n'y a pas de bateau à prévenir.", "This company is a taxi service: there is no boat to warn."))];
    }
    const du = reservations.filter((r) => r.date_service === date && r.statut !== "annule" && !(data.dossiers.find((d) => d.id === r.dossier_id) || {}).annule);
    const lus = du.map((r) => ({ r, d: data.dossiers.find((d) => d.id === r.dossier_id) || {}, verdict: serviceEnBateau(r, { prestation: data.prestations.find((p) => p.id === r.prestation_id) || null, trajet: data.trajets.find((x) => x.id === r.trajet_id) || null, partenaire: data.partenaires.find((p) => p.id === r.partenaire_id) || null }) }));
    const bateaux = lus.filter((x) => x.verdict === "oui");
    const inconnus = lus.filter((x) => x.verdict === "inconnu").length;
    if (!bateaux.length) return [texte(L(`Aucun service en bateau ce jour-là dans le catalogue (${du.length} service${du.length > 1 ? "s" : ""} ce jour${inconnus ? `, ${inconnus} hors catalogue non pris` : ""}). Rien à prévenir.`, `No boat service that day in the catalogue (${du.length} service${du.length > 1 ? "s" : ""} that day${inconnus ? `, ${inconnus} outside the catalogue not counted` : ""}). Nobody to warn.`))];
    const services = bateaux.map(({ r, d }) => { const c = data.clients.find((x) => x.id === d.client_id) || {}; return { reservation_id: r.id, dossier_id: r.dossier_id, libelle: r.libelle, heure: r.heure_pickup || "", client: nomClient(c), a_numero: !!String(c.telephone || "").trim() }; }).sort((a, b) => a.heure.localeCompare(b.heure));
    const sansNumero = new Set(services.filter((s) => !s.a_numero).map((s) => s.dossier_id)).size;
    return [
      texte(L(`${new Set(services.map((s) => s.dossier_id)).size} client(s) partent en bateau ce jour-là. Relisez les messages et décochez ceux qui ne doivent pas partir.`, `${new Set(services.map((s) => s.dossier_id)).size} client(s) leave by boat that day. Review the messages and untick any that should not go.`)),
      carte({ genre: "meteo", titre: L("Avis de météo", "Weather notice"), donnees: { date, entite_id: entiteId, raison: "", critere: L("le modèle de voucher, le mode du trajet ou la famille de la prestation du catalogue", "the voucher model, the route mode or the catalogue service family"), services, exclus: { sans_numero: sansNumero, inconnus } } }),
    ];
  }
  // 3. « Annule Koh Rok pour le dossier EX-2026-0060 » : une carte pour plusieurs services.
  if (/\b(annul\w*|cancel\w*)\b/.test(t)) {
    const ref = (/\b([a-z]{1,4}-?20\d{2}-\d{3,5})\b/.exec(t) || [])[1];
    const dossiers = data.dossiers.filter((d) => d.entite_id === entiteId && ref && plat(d.ref) === ref.toLowerCase());
    if (!ref) return null;
    if (dossiers.length !== 1) return [texte(L(dossiers.length ? "Ce numéro existe plusieurs fois : lequel ?" : `Je ne trouve pas de dossier ${ref.toUpperCase()}.`, dossiers.length ? "That number exists more than once: which one?" : `I can't find a file ${ref.toUpperCase()}.`))];
    const d = dossiers[0];
    const toutes = reservations.filter((r) => r.dossier_id === d.id);
    const actifs = toutes.filter((r) => r.statut !== "annule");
    if (d.annule || !actifs.length) return [texte(L("Ce dossier est déjà annulé : il n'y a plus rien à annuler.", "This file is already cancelled: nothing left to cancel."))];
    const vises = servicesVises(t, actifs);
    if (!vises.length) return [texte(L(`Quels services annuler dans ${d.ref} ? ${actifs.map((r) => r.libelle).join(" ; ")}. Dites « tout » pour tout annuler.`, `Which services should I cancel in ${d.ref}? ${actifs.map((r) => r.libelle).join("; ")}. Say “all” to cancel everything.`))];
    const c = data.clients.find((x) => x.id === d.client_id) || {};
    return [
      texte(L("Annulation prête, à vérifier.", "Cancellation ready, to check.")),
      carte({ genre: "annulation", titre: L(`Annulation ${d.ref}, ${nomClient(c)}`, `Cancellation ${d.ref}, ${nomClient(c)}`).replace(/, $/, ""), donnees: { dossier_id: d.id, dossier_ref: d.ref, entite_id: d.entite_id, client: nomClient(c), reservation_ids: vises.map((r) => r.id), services: vises.map((r) => ({ id: r.id, libelle: r.libelle, date: r.date_service || "", heure: r.heure_pickup || "" })), tous: vises.length === actifs.length, raison: "" } }),
    ];
  }
  return null;
}
