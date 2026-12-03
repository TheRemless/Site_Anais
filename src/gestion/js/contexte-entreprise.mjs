// Le contexte d'une entreprise précise (écran Comptabilité, 03.12.2026) : ses données, ses droits, sa devise, ses réglages et ses écritures,
// que ce soit l'entreprise active du menu ou une autre. Un écran qui montre plusieurs entreprises donne à chaque bloc le contexte de la sienne ;
// une ligne de service donne le sien (contexteDeLaLigne). Rien ici ne lit `etat.entiteId` pour décider où écrire : une écriture part toujours
// avec l'entreprise de sa ligne, la base vérifie les droits de cette entreprise-là.
import { etat, donneesDe, permissionsDe, voitToutDans, reglagesDe, entitesAccessibles, optionsOrganisation, modifier, inserer, enregistrerReglages } from "./etat.mjs";
import { moduleAllume, fonctionnementDe } from "./modules.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { resume, arrondi, montantEnDevise } from "./calc.mjs";

// Un contexte par entreprise, refait quand les données changent (etat.mjs refait etat.db à chaque écriture et à chaque relecture).
let pour = null;
let gardes = new Map();
export function contexteEntreprise(id = etat.entiteId) {
  if (pour !== etat.db) {
    pour = etat.db;
    gardes = new Map();
  }
  if (!gardes.has(id)) gardes.set(id, creer(id));
  return gardes.get(id);
}
export const contexteDeLaLigne = (ligne) => contexteEntreprise((ligne && ligne.entite_id) || etat.entiteId);

// Une valeur calculée à la première lecture, puis gardée.
const paresseux = (f) => {
  let v;
  let fait = false;
  return () => (fait ? v : ((fait = true), (v = f())));
};
const index = (liste, cle = "id") => paresseux(() => new Map(liste().map((x) => [x[cle], x])));

function creer(id) {
  const entite = () => ((etat.brut && etat.brut.entites) || []).find((e) => e.id === id) || null;
  // Un contexte gardé par un écran ou une fenêtre ouverte suit les écritures faites depuis : données, réglages et droits sont toujours ceux du moment.
  const vivant = (lire, propre) => () => (contexteEntreprise(id) === cx ? propre() : lire(contexteEntreprise(id)));
  const db = vivant((x) => x.db, paresseux(() => (id === etat.entiteId ? etat.db : donneesDe(id))));
  const reglages = vivant((x) => x.reglages(), paresseux(() => (id === etat.entiteId ? etat.db.reglages : reglagesDe(id))));
  const permissions = vivant((x) => x.permissions(), paresseux(() => new Set(permissionsDe(id))));
  const peut = (code) => permissions().has(code);
  const devise = () => reglages().devise;
  // Le montant dans la devise de l'entreprise (ou celle de la ligne) : formatMontant lit la devise et les droits de l'entreprise active.
  const formatMontant = (n, code) => {
    if (!peut("finances.voir")) return "—";
    const v = arrondi(n);
    return `${v < 0 ? "- " : ""}${montantEnDevise(v, code || devise(), { centimes: false })}`;
  };
  const prix = (n) => (n === null || n === undefined || n === "" ? "—" : formatMontant(n));
  const nets = index(() => db().reservations_nets, "reservation_id");
  const dossiers = index(() => db().dossiers);
  const clients = index(() => db().clients);
  const partenaires = index(() => db().partenaires);
  const cx = {
    id,
    entite,
    nom: () => (entite() || {}).nom || "",
    get db() {
      return db();
    },
    reglages,
    devise,
    peut,
    permissions,
    voitTout: () => voitToutDans(id),
    voitNets: () => peut("partenaires.nets"),
    moduleActif: (nom) => moduleAllume(nom, { reglages: reglages(), publieSite: (entite() || {}).publie_site, options: optionsOrganisation() }),
    modeTaxi: () => estTaxi(reglages()),
    modeExcursions: () => fonctionnementDe(reglages()) !== "sur_mesure",
    // L'entreprise est-elle encore ouverte à la personne ? Une fenêtre gardée ouverte pendant qu'un accès est retiré n'écrit plus.
    accessible: () => entitesAccessibles().some((e) => e.id === id),
    formatMontant,
    prix,
    // « CHF 550 · THB 1'200 » : jamais une addition de devises différentes.
    formatSommes: (paires, defaut = devise()) => {
      const s = new Map();
      for (const p of paires) s.set(p.devise || defaut, arrondi((s.get(p.devise || defaut) || 0) + (Number(p.montant) || 0)));
      return s.size ? [...s].map(([code, v]) => formatMontant(v, code)).join(" · ") : formatMontant(0, defaut);
    },
    netReservation: (r) => (r && db().reservations_nets.find((n) => n.reservation_id === r.id)) || null,
    // Les mêmes, par un index posé à la première lecture : pour les listes (une recherche par ligne serait linéaire).
    netDe: (r) => nets().get(r.id) || null,
    dossierDe: (dossierId) => dossiers().get(dossierId) || null,
    clientDe: (clientId) => clients().get(clientId) || null,
    partenaireDe: (partenaireId) => partenaires().get(partenaireId) || null,
    nomPartenaire: (partenaireId) => (partenaires().get(partenaireId) || {}).nom || "",
    regleCommissionDe: (partenaireId) => {
      if (!partenaireId || !peut("partenaires.nets")) return null;
      const prive = db().partenaires_prives.find((n) => n.partenaire_id === partenaireId);
      return (prive && prive.commission_regle) || null;
    },
    dossiersAnnules: () => new Set(db().dossiers.filter((d) => d.annule).map((d) => d.id)),
    // `depart` : la date du dossier, sinon celle de son premier service. Un dossier sans date de départ mais aux services datés n'est pas « sans date ».
    resumes: () => {
      const premier = new Map();
      for (const r of db().reservations) if (r.date_service && r.statut !== "annule" && (!premier.has(r.dossier_id) || r.date_service < premier.get(r.dossier_id))) premier.set(r.dossier_id, r.date_service);
      return db().dossiers.map((d) => ({ ...resume(d, db(), reglages()), depart: d.date_depart || premier.get(d.id) || null }));
    },
    // Les écritures : l'entreprise est écrite sur la ligne, jamais déduite du menu.
    modifier,
    inserer: (table, ligne) => inserer(table, { ...ligne, entite_id: id }),
    enregistrerLie: (table, cle, parentId, valeurs) => {
      const existante = db()[table].find((r) => r[cle] === parentId);
      return existante ? modifier(table, existante.id, valeurs) : inserer(table, { [cle]: parentId, ...valeurs, entite_id: id });
    },
    enregistrerReglages: (valeur, versionLue) => enregistrerReglages(valeur, versionLue, id),
    versionReglages: () => (etat.brut.reglages_maj || {})[id],
    // Un lien vers une fiche de cette entreprise : l'outil y passe en l'ouvrant, et la coque propose de revenir à la Comptabilité.
    lien: (adresse) => (id === etat.entiteId ? adresse : `${adresse}${adresse.includes("?") ? "&" : "?"}entite=${id}`),
  };
  return cx;
}
