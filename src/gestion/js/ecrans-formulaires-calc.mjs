// Les formulaires que l'agence ajuste : pour chaque champ d'origine, son nom, s'il peut se masquer, devenir obligatoire ou recevoir une valeur
// de départ. Logique pure. `ids` : l'identifiant du contrôle dans les écrans. `fixe` : la raison dite à l'écran quand le champ ne se masque pas.
// `defaut` : "texte" | "nombre" | "choix" (les choix sont donnés par l'écran). `neutres` : les valeurs qui valent « vide ».
// `source` : où l'appelant apporte la valeur dans l'objet donné au formulaire. Ce qu'il apporte, aucune valeur de départ ne le remplace.
import { N_ } from "./i18n.mjs";
import { CHEZ_NOUS } from "./calc.mjs";

const c = (cle, nom, ids, o = {}) => ({ cle, nom, ids: Array.isArray(ids) ? ids : [ids], ...o });
const CALCUL = N_("Nécessaire aux prix et aux totaux.");

export const FORMULAIRES = {
  client: {
    nom: N_("Fiche client"),
    champs: [
      c("civilite", N_("Civilité"), ["c-civ", "civ"], { defaut: "choix", sansVide: true, source: "civilite" }),
      c("prenom", N_("Prénom"), ["c-prenom", "prenom"]),
      c("nom", N_("Nom"), ["c-nom", "nom"], { fixe: N_("La fiche se retrouve par le nom.") }),
      c("telephone", N_("Téléphone"), ["c-tel", "tel"]),
      c("email", N_("E-mail"), ["c-email", "email"]),
      c("adresse", N_("Adresse ou hôtel"), ["c-adr", "adr", "hotel"]),
      c("chambre", N_("Numéro de chambre"), ["c-chambre", "chambre"]),
      c("notes", N_("Notes"), ["c-notes"]),
    ],
  },
  partenaire: {
    nom: N_("Fiche partenaire"),
    champs: [
      c("nom", N_("Nom"), "p-nom", { fixe: N_("La fiche se retrouve par le nom.") }),
      c("nom_thai", N_("Nom en thaï"), "p-thai"),
      c("type", N_("Type"), "p-groupe", { fixe: N_("Le type range la liste et choisit le voucher."), defaut: "choix", sansVide: true, source: ["groupe", "categorie"] }),
      c("zone", N_("Zone"), "p-zone", { defaut: "texte", source: "contact.zone" }),
      c("role", N_("Rôle"), "p-role"),
      c("personne", N_("Personne"), "p-personne"),
      c("emails", N_("E-mails"), "p-emails"),
      c("line", N_("Line"), "p-line"),
      c("web", N_("Site"), "p-web"),
      c("adresse", N_("Adresse"), "p-adresse"),
      c("embarcadere", N_("Embarcadère ou point de départ"), "p-pier", { defaut: "texte", source: "contact.embarcadere" }),
      c("licence", N_("Licence"), "p-licence"),
      c("reglement", N_("Règlement par les clients"), "p-mode", { defaut: "choix", sansVide: true, neutres: [CHEZ_NOUS], source: "regles.mode_reglement" }),
      c("age_enfant", N_("Tarif enfant jusqu'à (ans, compris)"), "p-age-enfant", { defaut: "nombre", source: "regles.ages.enfant_max" }),
      c("age_gratuit", N_("Gratuit en dessous de (ans)"), "p-age-gratuit", { defaut: "nombre", source: "regles.ages.gratuit_sous" }),
      c("annulation", N_("Annulation"), "p-annul", { defaut: "texte", source: "regles.annulation" }),
      c("enfants", N_("Enfants, une règle par ligne"), "p-enfants", { defaut: "texte", source: "regles.enfants" }),
      c("checkin", N_("Check-in, une règle par ligne"), "p-checkin"),
      c("checkin_voucher", N_("Consigne de check-in sur le voucher (anglais)"), "p-checkin-voucher"),
      c("checkin_voucher_fr", N_("Consigne de check-in sur le voucher (français)"), "p-checkin-voucher-fr"),
      c("avance_sauf", N_("Sauf départ de"), "p-avance-sauf"),
      c("checkin_passeport", N_("Consigne de check-in avec passeport (anglais)"), "p-checkin-passeport"),
      c("checkin_passeport_fr", N_("Consigne de check-in avec passeport (français)"), "p-checkin-passeport-fr"),
      c("contrat_statut", N_("Statut du contrat"), "p-statut"),
      c("saison", N_("Saison"), "p-saison"),
      c("validite", N_("Validité"), "p-validite"),
      c("etat_contrat", N_("État"), "p-etat"),
      c("fin_contrat", N_("Fin du contrat"), "p-fin"),
      c("documents", N_("Documents"), "p-docs"),
      c("notes", N_("Notes"), "p-notes"),
    ],
  },
  tarif: {
    nom: N_("Tarif"),
    champs: [
      c("partenaire", N_("Partenaire"), "x-part", { fixe: N_("Un tarif appartient à un partenaire.") }),
      c("genre", N_("Genre de service"), "x-genre"),
      c("famille", N_("Famille"), "x-famille", { fixe: N_("La famille range les tarifs et choisit le voucher."), defaut: "choix", sansVide: true, source: "famille" }),
      c("groupe", N_("Groupe"), "x-groupe", { defaut: "texte", source: "groupe" }),
      c("libelle", N_("Libellé"), "x-lib", { fixe: N_("C'est le nom imprimé au client.") }),
      c("libelle_en", N_("Libellé en anglais"), "x-lib-en"),
      c("libelle_fr", N_("Libellé en français (vouchers français)"), "x-lib-fr"),
      c("modele", N_("Modèle de voucher"), "x-modele"),
      c("prix", N_("Prix de vente"), "x-prix", { fixe: CALCUL }),
      c("unite", N_("Unité"), "x-unite", { fixe: CALCUL, defaut: "choix", sansVide: true, source: "unite" }),
      c("prix_enfant", N_("Prix enfant"), "x-prix-enf"),
      c("net", N_("Prix net"), "x-net", { fixe: N_("Nécessaire aux marges.") }),
      c("net_enfant", N_("Net enfant"), "x-net-enf"),
      c("age_enfant", N_("Tarif enfant jusqu'à (ans, compris)"), "x-age-enfant"),
      c("age_gratuit", N_("Gratuit en dessous de (ans)"), "x-age-gratuit"),
      c("horaires", N_("Horaires"), "x-horaires"),
      c("duree", N_("Durée"), "x-duree", { defaut: "texte", source: "details.duree" }),
      c("capacite", N_("Capacité"), "x-cap"),
      c("qui", N_("Pour qui"), "x-qui"),
      c("bateau", N_("Bateau et quai"), "x-bateau"),
      c("parc", N_("Frais de parc"), "x-parc"),
      c("moteur", N_("Moteur"), "x-moteur"),
      c("thai_adulte", N_("Tarif thaï adulte"), "x-thai-ad"),
      c("thai_enfant", N_("Tarif thaï enfant"), "x-thai-enf"),
      c("montant_thai", N_("Montant en thaï"), "x-montant-thai"),
      c("inclus", N_("Inclus"), "x-inclus", { defaut: "texte", source: "details.inclus" }),
      c("conditions", N_("Conditions"), "x-cond", { defaut: "texte", source: "details.conditions" }),
      c("note", N_("Remarque interne"), "x-note"),
    ],
  },
  dossier: {
    nom: N_("Dossier"),
    champs: [
      c("reference", N_("Numéro du dossier"), ["ref", "m-ref"], { fixe: N_("Chaque dossier a son numéro.") }),
      c("pays", N_("Pays ou destination"), ["pays", "m-pays"], { fixe: N_("Le titre du devis et la référence en dépendent."), defaut: "choix", sansVide: true }),
      c("type_document", N_("Commencer par"), "type-doc", { fixe: N_("Il faut un premier document."), defaut: "choix", sansVide: true }),
      c("debut", N_("Début"), ["depart", "m-depart"]),
      c("fin", N_("Fin"), ["retour", "m-retour"]),
      c("titre", N_("Titre du devis"), "bandeau"),
      c("acceptation", N_("Date d'acceptation du devis"), "m-accepte"),
      c("responsable", N_("Responsable du dossier"), "m-resp"),
      c("adultes", N_("Adultes"), "nd-adultes", { fixe: CALCUL, defaut: "nombre" }),
      c("enfants", N_("Enfants"), "nd-enfants", { fixe: CALCUL, defaut: "nombre" }),
      c("note", N_("Note interne du dossier"), "notes", { defaut: "texte" }),
    ],
  },
  reservation: {
    nom: N_("Réservation"),
    champs: [
      c("prestation", N_("Prestation"), "r-lib", { fixe: N_("C'est le service réservé.") }),
      c("partenaire", N_("Partenaire"), "r-part", { fixe: N_("Le catalogue, les prix et le voucher en dépendent."), defaut: "choix", source: "partenaire_id" }),
      c("tarif", N_("Tarif du catalogue"), "r-tarif", { fixe: CALCUL }),
      c("genre", N_("Genre de service"), "r-genre"),
      c("statut", N_("Statut"), "r-statut", { fixe: N_("Il sert à l'annulation."), sansVide: true }),
      c("reference", N_("Référence du partenaire"), "r-ref"),
      c("date", N_("Date du service"), "r-date", { fixe: N_("Le programme du jour et les prix en dépendent.") }),
      c("heure", N_("Heure de pickup"), "r-heure", { defaut: "texte", source: "heure_pickup" }),
      c("lieu", N_("Lieu de pickup"), "r-lieu", { defaut: "texte", source: "lieu_pickup" }),
      c("adultes", N_("Adultes"), "r-ad", { fixe: CALCUL, defaut: "nombre", initial: "1", source: "personnes" }),
      c("enfants", N_("Enfants"), "r-enf", { fixe: CALCUL, defaut: "nombre", initial: "0", neutres: ["0"], source: "personnes" }),
      c("bebes", N_("Bébés"), "r-beb", { neutres: ["0"] }),
      c("vente", N_("Vendu au client"), "r-vente", { fixe: CALCUL }),
      c("notes", N_("Notes internes"), "r-notes", { defaut: "texte", source: "notes" }),
    ],
  },
};

export const LONGUEUR_NOM_CHAMP = 60;
export const champFormulaire = (form, cle) => (FORMULAIRES[form] || { champs: [] }).champs.find((x) => x.cle === cle) || null;

// Les champs que l'appelant apporte déjà (brochure, ligne choisie, fiche commencée). « 1 adulte » et « 0 enfant » en font partie.
const apporte = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
export const champsFournis = (form, objet) => (FORMULAIRES[form] || { champs: [] }).champs.filter((def) => [def.source || []].flat().some((chemin) => apporte(chemin.split(".").reduce((o, k) => (o || {})[k], objet)))).map((def) => def.cle);

// Ce qui s'enregistre : seulement ce qui diffère de l'origine, et jamais un champ fixe masqué ni un champ masqué obligatoire.
export function nettoyerRegles(form, regles = {}) {
  const sortie = {};
  for (const def of (FORMULAIRES[form] || { champs: [] }).champs) {
    const r = regles[def.cle] || {};
    const x = {};
    const nom = String(r.nom || "").trim().slice(0, LONGUEUR_NOM_CHAMP);
    if (nom) x.nom = nom;
    if (r.masque && !def.fixe) x.masque = true;
    if (r.requis && !x.masque) x.requis = true;
    const d = String(r.defaut ?? "").trim();
    if (d && def.defaut) x.defaut = d;
    if (Object.keys(x).length) sortie[def.cle] = x;
  }
  return sortie;
}
