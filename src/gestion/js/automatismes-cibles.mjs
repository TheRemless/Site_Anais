// « Mes automatismes » : ce à quoi une règle s'applique (un service, ou un voyage de l'agence sans réservations) et les messages dont elle part.
// Logique pure, sans base ni navigateur (tests/gestion-automatismes.test.js). Le calcul des règles est dans automatismes-calc.mjs.
import { dateFinService, estFraisDeParc, hotelEtChambre, typeVoucher, destinataireMessage } from "./operations-calc.mjs";
import { genreDeService } from "./genres-service-calc.mjs";
import { annonceDe } from "./point-soir-calc.mjs";
import { variablesNonRemplies } from "./variables-agence-calc.mjs";
import { typeDuPartenaire, typesPartenaires } from "./types-partenaires-calc.mjs";

// Un paiement n'est « attendu » que d'un dossier accepté (la règle d'Aujourd'hui et d'À encaisser).
export const ACCEPTES = new Set(["accepte", "acompte"]);
// Les préparatifs d'un voyage sur mesure n'ont lieu que s'il est pris : un devis sans réponse ne part pas.
const PRIS = new Set(["accepte", "acompte", "solde", "sur_place"]);
const FAMILLE_DU_VOUCHER = { billet: "transfert", transfert: "transfert", location: "location", bateau: "excursion", activite: "activite" };

// « 2026-12-14 » reste tel quel ; un instant de la base se lit dans le fuseau de l'organisation (`jourDe`).
const jourDeCreation = (v, jourDe) => (!v ? "" : String(v).length <= 10 ? String(v) : jourDe(new Date(v)));
const parId = (liste) => new Map((liste || []).map((x) => [x.id, x]));

export const dossiersHorsJeu = (dossiers) => new Set((dossiers || []).filter((d) => d.annule || d.sans_suite_le).map((d) => d.id));

// `resumeDe(dossierId)` : { statut, reste, devise } ou null (sans le droit de voir l'argent : toujours null, aucun paiement n'est « attendu »).
export function ciblesServices({ reservations, dossiers, clients, partenaires, prestations, trajets, genres = [], types = typesPartenaires({}), resumeDe = () => null, jourDe }) {
  const d = parId(dossiers), c = parId(clients), p = parId(partenaires), pr = parId(prestations), t = parId(trajets);
  const horsJeu = dossiersHorsJeu(dossiers);
  const out = [];
  for (const r of reservations || []) {
    const dossier = d.get(r.dossier_id);
    if (!dossier) continue;
    const prestation = pr.get(r.prestation_id) || null;
    if (estFraisDeParc(r, prestation)) continue;
    const client = c.get(dossier.client_id) || {};
    const partenaire = p.get(r.partenaire_id) || null;
    const trajet = t.get(r.trajet_id) || null;
    const genre = genreDeService(genres, r, prestation);
    const modele = typeVoucher(r, prestation, partenaire, trajet, genres);
    const resume = resumeDe(r.dossier_id);
    out.push({
      id: r.id,
      dossierId: r.dossier_id,
      clientId: dossier.client_id || null,
      r,
      date: r.date_service || "",
      fin: dateFinService(r) || "",
      creeLe: jourDeCreation(r.created_at, jourDe),
      annule: r.statut === "annule" || horsJeu.has(r.dossier_id),
      libelle: r.libelle || "",
      heure: r.heure_pickup || "",
      lieu: r.lieu_pickup || "",
      sansPickup: modele === "location",
      hotel: hotelEtChambre(client, r).hotel,
      telephone: client.telephone || "",
      email: client.email || "",
      reference: r.reference_partenaire || "",
      partenaireId: r.partenaire_id || null,
      typePartenaire: partenaire ? typeDuPartenaire(partenaire, types).cle : "",
      genre: genre ? genre.cle : "",
      famille: (genre && genre.base) || (prestation && prestation.famille) || FAMILLE_DU_VOUCHER[modele] || "",
      surPlace: !!r.paye_sur_place,
      // Le rappel de la veille déjà parti pour cette date (details.pickup_annonce).
      rappelParti: !!annonceDe(r),
      reste: resume && ACCEPTES.has(resume.statut) ? resume.reste : null,
      devise: resume ? resume.devise : "",
    });
  }
  return out;
}

export function ciblesVoyages({ dossiers, clients, resumeDe = () => null, jourDe }) {
  const c = parId(clients);
  const horsJeu = dossiersHorsJeu(dossiers);
  return (dossiers || []).map((dossier) => {
    const client = c.get(dossier.client_id) || {};
    const resume = resumeDe(dossier.id);
    return {
      id: dossier.id,
      dossierId: dossier.id,
      clientId: dossier.client_id || null,
      dossier,
      date: dossier.date_depart || "",
      fin: dossier.date_retour || dossier.date_depart || "",
      retour: dossier.date_retour || "",
      creeLe: jourDeCreation(dossier.created_at, jourDe),
      annule: horsJeu.has(dossier.id),
      pris: resume ? PRIS.has(resume.statut) : !!dossier.accepte_le,
      libelle: dossier.bandeau || dossier.ref || "",
      telephone: client.telephone || "",
      email: client.email || "",
      reste: resume && ACCEPTES.has(resume.statut) ? resume.reste : null,
      devise: resume ? resume.devise : "",
    };
  });
}

// ---- Les modèles d'où part un message ---------------------------------------------------------------------------------------------------
// Ceux de l'entreprise, puis les modèles de départ de chaque usage qu'elle n'a pas écrit (la règle de la fenêtre « Copier un message »).
export function modelesPour(pour, { stockes = [], defauts = [] }) {
  const vers = pour === "chauffeur" ? "partenaire" : pour;
  const miens = (stockes || []).filter((m) => m && m.corps && destinataireMessage(m) === vers);
  const usage = (m) => `${m.cle || ""}|${m.langue}`;
  const pris = new Set(miens.filter((m) => m.cle).map(usage));
  return [
    ...miens.filter((m) => m.actif !== false),
    ...(defauts || []).filter((m) => destinataireMessage(m) === vers && m.cle && !pris.has(usage(m))).map((m) => ({ ...m, id: `defaut:${m.id}`, defaut: true })),
  ];
}
// Ceux qu'une règle sait remplir en entier : un message de facture, de voucher ou de réponse à une demande partirait avec ses mots entre accolades.
export const modelesRemplissables = (liste) => liste.filter((m) => !variablesNonRemplies(m.corps, "automatisme", null).length);
// Le modèle d'une règle. Un modèle de départ que l'entreprise a depuis enregistré chez elle se retrouve par son usage et sa langue.
export function trouverModele(id, pour, { stockes = [], defauts = [] }) {
  const liste = modelesPour(pour, { stockes, defauts });
  const direct = liste.find((m) => m.id === id);
  if (direct || !id.startsWith("defaut:")) return direct || null;
  const origine = (defauts || []).find((m) => `defaut:${m.id}` === id);
  return origine ? liste.find((m) => m.cle === origine.cle && m.langue === origine.langue) || null : null;
}
