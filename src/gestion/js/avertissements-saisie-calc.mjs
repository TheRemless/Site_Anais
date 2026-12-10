// Prévenir à la saisie (refonte D15, 06.12.2026) : trois avertissements, jamais un blocage. Logique pure, sans navigateur ni base : les écrans
// (Nouveau dossier, changement de date d'une réservation) appellent ces fonctions et écrivent la phrase à côté de la ligne concernée.
//   date_passee          : le service est daté d'avant aujourd'hui ;
//   net_superieur        : le net du partenaire dépasse le prix de vente (seulement pour qui voit les nets, jamais en Taxi) ;
//   contrat_echu         : le contrat du partenaire a pris fin (même règle que la fiche partenaire, etatContratCalc), pour un service daté après sa fin
//                          ou sans date ; un service daté pendant le contrat est couvert ;
//   contrat_avant_service: le contrat est encore valable aujourd'hui mais se termine avant la date du service.
// Un avertissement n'empêche rien : l'enregistrement va jusqu'au bout.
import { arrondi, montantLigne } from "./calc.mjs";
import { etatContratCalc } from "./contrat-calc.mjs";
import { estApporteur } from "./apporteurs-calc.mjs";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const jour = (v) => {
  const d = String(v || "").slice(0, 10);
  return ISO.test(d) ? d : "";
};
const nombre = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Une date de service est passée quand elle est strictement avant `ajd`. Date absente ou illisible, ou jour de référence illisible : pas d'avertissement.
export const datePassee = (date, ajd) => !!jour(date) && !!jour(ajd) && jour(date) < jour(ajd);

// Le net total d'une ligne : le net unitaire pour la quantité (comme reservationsDepuisDocument, qui en fait le net prévu du service).
// null quand le net est absent.
export function netTotalLigne(l) {
  const net = nombre(l && l.net);
  if (net === null) return null;
  const q = nombre(l && l.qte);
  return arrondi(net * (q === null ? 1 : q));
}

// Le net d'une ligne dépasse-t-il son prix de vente ? Rend { net, vente } ou null. Comparaison dans la MÊME devise seulement : une devise
// différente (ou inconnue d'un côté) ne se compare pas. Sans prix de vente (offert, prix à 0 ou pas encore saisi), rien à comparer : une
// ligne offerte a toujours un net, ce n'est pas une erreur de saisie.
export function netAuDessus(l, { deviseVente = "", deviseNet = "" } = {}) {
  if (!l || l.kind === "texte" || l.offert) return null;
  if (String(deviseVente || "") !== String(deviseNet || "")) return null;
  const net = netTotalLigne(l);
  const vente = montantLigne(l);
  if (net === null || !(vente > 0) || !(net > vente)) return null;
  return { net, vente };
}

// L'avertissement du contrat d'un partenaire pour un service daté `date` (peut être vide), ou null. Ni apporteur, ni partenaire inconnu, ni
// contrat sans date de fin.
export function avertissementContrat(partenaire, date, ajd) {
  if (!partenaire || estApporteur(partenaire)) return null;
  const { fin, fini } = etatContratCalc(partenaire, ajd);
  if (!fin) return null;
  const d = jour(date);
  // Un service daté pendant le contrat (jusqu'au dernier jour compris) est couvert, même si le contrat a pris fin depuis : rien à dire.
  if (fini) return d && d <= fin ? null : { code: "contrat_echu", partenaire_id: partenaire.id || null, nom: partenaire.nom || "", fin };
  return d && d > fin ? { code: "contrat_avant_service", partenaire_id: partenaire.id || null, nom: partenaire.nom || "", fin } : null;
}

// Les avertissements de toutes les lignes d'un dossier en cours de saisie : Map identifiant de ligne → [avertissement].
//   `ajd` : le jour de l'organisation ; `partenaireDe(id)` : la fiche du partenaire (ou null) ; `voitNets` : le droit « prix nets » ;
//   `taxi` : Taxi n'a ni net ni contrat (le chauffeur est payé par le client) ; `deviseVente`, `deviseNet` : les devises comparées.
// Le contrat se dit une fois par partenaire, sur sa première ligne : un service et ses options ne répètent pas la même phrase.
export function avertissementsLignes(lignes, { ajd = "", partenaireDe = () => null, voitNets = false, taxi = false, deviseVente = "", deviseNet = "" } = {}) {
  const sortie = new Map();
  const contratDit = new Set();
  for (const l of lignes || []) {
    if (!l || l.kind === "texte") continue;
    const a = [];
    if (datePassee(l.date_service, ajd)) a.push({ code: "date_passee", date: jour(l.date_service) });
    if (voitNets && !taxi) {
      const n = netAuDessus(l, { deviseVente, deviseNet });
      if (n) a.push({ code: "net_superieur", ...n });
    }
    if (!taxi && l.partenaire_id && !contratDit.has(l.partenaire_id)) {
      const c = avertissementContrat(partenaireDe(l.partenaire_id), l.date_service, ajd);
      if (c) {
        a.push(c);
        contratDit.add(l.partenaire_id);
      }
    }
    if (a.length) sortie.set(l.id, a);
  }
  return sortie;
}
