// « Mes automatismes » : ce que l'écran et « Aujourd'hui » lisent dans l'entreprise ouverte (cibles, noms, modèles, variables d'un message)
// et la garde de ce qui a été fait ou écarté. Le calcul est pur : automatismes-calc.mjs et automatismes-cibles.mjs. Chargé à la demande.
import { etat, reglages, resumes, resumeDossier, nomClient, peut, moduleActif, modeTaxi, entiteActive } from "./etat.mjs";
import { jourLocal } from "./contexte-org.mjs";
import { tr, langueActive } from "./i18n.mjs";
import { messagesDefautPour } from "./defauts.mjs";
import { formatMontant } from "./calc.mjs";
import { variablesMessage, remplirGabarit, langueClient } from "./operations-calc.mjs";
import { telWhatsApp } from "./partenaires-calc.mjs";
import { partenaireDeTaxi, chauffeurRegle } from "./voucher-rapide-calc.mjs";
import { genresService, genresProposes } from "./genres-service-calc.mjs";
import { typesPartenaires, nomType } from "./types-partenaires-calc.mjs";
import { ciblesServices, ciblesVoyages, modelesPour, trouverModele } from "./automatismes-cibles.mjs";
import { reglesDe, produire, variablesGroupe } from "./automatismes-calc.mjs";

// Une réservation par service là où l'entreprise en a ; sinon (l'agence sur mesure), le voyage d'un dossier.
export const modeRegles = () => (moduleActif("reservations") ? "services" : "voyages");

// `liste` : les résumés déjà calculés par l'écran, pour ne pas les refaire.
export function cibles(liste = null) {
  const voirArgent = peut("finances.voir");
  let rs = null;
  const resumeDe = (id) => {
    if (!voirArgent) return null;
    if (!rs) rs = new Map((liste && liste.length ? liste : resumes()).map((r) => [r.dossier.id, r]));
    return rs.get(id) || null;
  };
  const commun = { dossiers: etat.db.dossiers, clients: etat.db.clients, resumeDe, jourDe: jourLocal };
  return modeRegles() === "voyages"
    ? ciblesVoyages(commun)
    : ciblesServices({ ...commun, reservations: etat.db.reservations, partenaires: etat.db.partenaires, prestations: etat.db.prestations, trajets: etat.db.trajets, genres: genresService(reglages()), types: typesPartenaires(reglages()) });
}

export const clientDe = (chose) => etat.db.clients.find((c) => c.id === chose.cibles[0].clientId) || null;
const partenaireParId = (id) => etat.db.partenaires.find((p) => p.id === id) || null;
const chauffeurParDefaut = () => (modeTaxi() ? partenaireDeTaxi(etat.db.partenaires, chauffeurRegle(reglages())) : null);

export const sourcesModeles = () => ({
  stockes: reglages().messages || [],
  // L'entreprise dont les clients lisent l'anglais n'en reçoit jamais en français.
  defauts: messagesDefautPour(reglages()).filter((m) => langueClient(reglages()) !== "en" || m.langue !== "fr"),
});
export const modeles = (pour) => modelesPour(pour, sourcesModeles());
export const modele = (id, pour) => trouverModele(id, pour, sourcesModeles());

// Les noms lisibles qu'une phrase cite ; vide pour ce qui n'existe plus.
export function noms(pour = "client") {
  const genres = genresProposes(genresService(reglages()));
  const types = typesPartenaires(reglages());
  return {
    genre: (cle) => (genres.find((g) => g.cle === cle) || {}).nom || "",
    typePartenaire: (cle) => nomType(types.find((t) => t.cle === cle)),
    partenaire: (id) => (partenaireParId(id) || {}).nom || "",
    modele: (id) => (modele(id, pour) || {}).titre || "",
  };
}

export function choses(liste = null, faits = null) {
  const regles = reglesDe(reglages());
  if (!regles.some((r) => r.actif)) return [];
  return produire({ regles, cibles: cibles(liste), ajd: jourLocal(), mode: modeRegles(), faits });
}

// ---- Les variables d'une chose à faire ---------------------------------------------------------------------------------------------------
const entreprise = () => {
  const e = reglages().emetteur || {};
  return { nom: e.nom || (entiteActive() || {}).nom || "", telephone: e.telephone || "", lien_avis: (e.lien_avis || "").trim(), devise: reglages().devise || "" };
};

export function partenaireDe(chose) {
  const x = chose.cibles[0];
  return partenaireParId(x.partenaireId) || (chose.regle.alors.pour === "chauffeur" ? chauffeurParDefaut() : null);
}

export function variables(chose, langue) {
  const x = chose.cibles[0];
  const client = clientDe(chose) || {};
  const dossier = etat.db.dossiers.find((d) => d.id === chose.dossierId) || {};
  const partenaire = partenaireDe(chose) || {};
  const reservation = x.r || { date_service: x.date, libelle: x.libelle, personnes: {} };
  const vars = variablesMessage({ reservation, client, dossier, partenaire, entreprise: entreprise(), langue });
  // Le reste à payer, seulement pour qui voit les montants.
  const resume = peut("finances.voir") ? resumeDossier(chose.dossierId) : null;
  const reste = resume && resume.reste > 0 ? formatMontant(resume.reste, resume.devise) : "";
  return variablesGroupe({ ...vars, reste, bonjour: `${langue === "fr" ? "Bonjour" : "Hello"}${vars.prenom ? ` ${vars.prenom}` : ""},` }, chose.cibles);
}

// La tâche écrite par la personne, avec ses variables, dans la langue de l'écran.
export const texteTache = (chose) => remplirGabarit(chose.regle.alors.texte, variables(chose, langueActive()));

// Ce que la fenêtre « Copier un message » doit recevoir pour cette chose. null : le modèle de la règle n'existe plus.
export function message(chose) {
  const a = chose.regle.alors;
  const client = clientDe(chose) || {};
  const partenaire = a.pour === "client" ? null : partenaireDe(chose);
  const pour = a.pour === "client" ? "client" : "partenaire";
  const telephone = pour === "client" ? client.telephone || "" : telWhatsApp(partenaire) || "";
  const qui = pour === "client" ? nomClient(clientDe(chose)) : partenaire ? partenaire.nom : "";
  let choisi, liste;
  if (a.modele) {
    choisi = modele(a.modele, a.pour);
    if (!choisi) return null;
    // Le même usage dans les autres langues reste à portée ; le modèle de la règle passe devant.
    liste = [choisi, ...(choisi.cle ? modeles(a.pour).filter((m) => m.id !== choisi.id && m.cle === choisi.cle && m.langue !== choisi.langue) : [])];
  } else {
    choisi = { id: chose.regle.id, titre: tr("Message de l'automatisme"), corps: a.texte, langue: a.langue || langueClient(reglages()) || "en", cle: "", pour };
    liste = [choisi];
  }
  return { pour, qui, telephone, partenaire, titre: tr("Message à {nom}", { nom: qui || tr("Sans nom") }), modeles: liste, langue: choisi.langue, cle: choisi.cle || "", nomModele: choisi.titre, vars: (l) => variables(chose, l) };
}
export const texteMessage = (m) => remplirGabarit(m.modeles[0].corps, m.vars(m.langue)).replace(/\n{3,}/g, "\n\n");

// « sam. 19 déc. » : la date du service d'une chose à faire.
export const jourCourt = (iso) => (iso && iso !== "-" ? new Intl.DateTimeFormat(langueActive(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)) : tr("date à fixer"));
export const resumeChose = (chose) => {
  const x = chose.cibles[0];
  const services = [...new Set(chose.cibles.map((c) => c.libelle).filter(Boolean))].join(", ");
  return [services || (modeRegles() === "voyages" ? tr("Voyage") : tr("Service")), jourCourt(x.date)].join(" · ");
};

// ---- Fait ou écarté --------------------------------------------------------------------------------------------------------------------------
// En base (migration 355), la même chose sur tous les appareils. Tant qu'elle n'est pas appliquée, sur l'appareil, et l'écran le dit.
const CLE_LOCALE = () => `gestion-automatismes-faits:${etat.entiteId}`;
const GARDE_LOCALE_JOURS = 400;
function lireLocal() {
  try {
    const o = JSON.parse(localStorage.getItem(CLE_LOCALE()) || "{}");
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}
function ecrireLocal(o) {
  const limite = Date.now() - GARDE_LOCALE_JOURS * 86400000;
  try {
    localStorage.setItem(CLE_LOCALE(), JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => Date.parse(v.le) > limite))));
  } catch {
    // stockage refusé : la marque vaut tant que la page reste ouverte
  }
}

// `partage` : faux tant que la base ne garde pas les marques (sur cet appareil seulement). `erreur` : les marques n'ont pas pu être relues.
export const garde = { partage: true, erreur: false };

export async function lireFaits(liste) {
  const entiteId = etat.entiteId;
  let serveur = [];
  garde.erreur = false;
  try {
    serveur = await etat.store.automatismesFaits(entiteId, liste.map((c) => c.cle));
  } catch (err) {
    console.warn(err);
    garde.erreur = true;
  }
  garde.partage = serveur !== null;
  const local = lireLocal();
  // La base est prête : ce qui attendait sur l'appareil la rejoint.
  if (serveur && !garde.erreur && Object.keys(local).length && peut("dossiers.ecrire")) {
    for (const [cle, v] of Object.entries(local)) {
      try {
        // null : la table manque toujours, la marque reste sur l'appareil.
        if ((await etat.store.noterAutomatisme({ entite_id: entiteId, dossier_id: v.dossier_id, cle, statut: v.statut })) === null) {
          garde.partage = false;
          break;
        }
        delete local[cle];
      } catch (err) {
        console.warn(err);
        // Le dossier n'existe plus : la marque n'a plus rien à garder.
        if (err && (err.code === "23503" || err.code === "42501")) delete local[cle];
      }
    }
    ecrireLocal(local);
  }
  return new Set([...(serveur || []).map((x) => x.cle), ...Object.keys(lireLocal())]);
}

export async function noter(chose, statut) {
  const ligne = { entite_id: etat.entiteId, dossier_id: chose.dossierId, cle: chose.cle, statut };
  if ((await etat.store.noterAutomatisme(ligne)) !== null) return;
  garde.partage = false;
  ecrireLocal({ ...lireLocal(), [chose.cle]: { statut, dossier_id: chose.dossierId, le: new Date().toISOString() } });
}
export async function reprendre(chose) {
  const local = lireLocal();
  if (local[chose.cle]) {
    delete local[chose.cle];
    ecrireLocal(local);
  }
  await etat.store.oublierAutomatisme(etat.entiteId, chose.cle);
}
