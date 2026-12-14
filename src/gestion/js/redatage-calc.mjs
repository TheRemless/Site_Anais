// Le prix et le net d'une ligne venue du catalogue suivent la date du service et le groupe tant qu'ils n'ont pas été retouchés à la main
// (égaux au catalogue d'avant), et ce que vaut au catalogue un service déjà facturé ou réservé (« Vendre à »). Logique pure (node --test).
import { tarifAu, netAu, nombrePrix, groupeDeLigne } from "./prix-calc.mjs";
import { estLigneEnfant } from "./operations-calc.mjs";
import { venteDuTarif, prestationSupplement } from "./demande-base.mjs";

const vide = (v) => v === null || v === undefined || v === "";
const meme = (a, b) => (vide(a) ? vide(b) : !vide(b) && Number(a) === Number(b));
const arr = (x) => Math.round(x * 100) / 100;

// Le prix de vente et le net du catalogue d'une ligne à cette date et pour ce groupe, ou null quand la ligne ne vient pas d'un tarif.
// Une ligne enfant d'un tarif par personne porte son tarif : ses prix sont les prix enfant.
export function catalogueDeLigne(l, quand, { prestations = [], netDe = () => null } = {}) {
  if (!l || l.kind === "texte" || l.kind === "remise" || l.libre || !l.prestation_id) return null;
  const p = prestations.find((x) => x.id === l.prestation_id);
  if (!p || p.sur_place) return null;
  const jour = tarifAu(p, quand);
  const net = netAu(p, netDe(p), quand);
  const enfant = p.unite !== "ch" && estLigneEnfant(l);
  return { prix: nombrePrix(enfant ? (jour.details || {}).enfant : jour.prix_vente), net: net ? nombrePrix(enfant ? net.net_enfant : net.net) : null };
}

// Après un changement de date, de quantité ou de groupe : les lignes `lignes` (modifiées sur place) comparées à `avant` (leur copie d'avant).
// Un prix ou un net égal au catalogue d'avant prend celui d'après ; tapé à la main, il reste. `groupeAvant(l)` / `groupeApres(l)` : le groupe
// dit ailleurs (dossier, réservation) ou null. `prixSuit` faux (document envoyé) : le prix ne change pas, il est seulement proposé.
// `serviceDe(l)` : { paye, date } du service réservé sur la ligne, ou null. Payé au partenaire, son net ne bouge pas ; sinon sa date passe
// avant celle de la ligne pour le net (le prix de vente, lui, est celui du document).
// Rend les lignes touchées : [{ ligne, prix, net, propose, garde }] (`propose` : le prix du catalogue non appliqué ; `garde` : le catalogue
// n'a pas de prix à cette date, la ligne garde le sien).
export function redaterLignes(avant, lignes, { prestations = [], netDe = () => null, groupeAvant = () => null, groupeApres = () => null, prixSuit = true, serviceDe = () => null } = {}) {
  const out = [];
  for (const l of lignes) {
    const o = (avant || []).find((x) => x.id === l.id);
    const p = o && l.prestation_id ? prestations.find((x) => x.id === l.prestation_id) : null;
    if (!p) continue;
    const q0 = { date: o.date_service || "", personnes: groupeDeLigne(avant, o, p.unite, groupeAvant(o)) };
    const q1 = { date: l.date_service || "", personnes: groupeDeLigne(lignes, l, p.unite, groupeApres(l)) };
    if (q0.date === q1.date && q0.personnes === q1.personnes) continue;
    const c0 = catalogueDeLigne(o, q0, { prestations, netDe });
    const c1 = catalogueDeLigne(l, q1, { prestations, netDe });
    if (!c0 || !c1) continue;
    const fait = { ligne: l, prix: false, net: false, propose: null, garde: false };
    // Un montant écrit à la place du prix unitaire est une saisie à la main.
    if (vide(l.montant) && meme(l.unite, c0.prix) && !meme(c0.prix, c1.prix)) {
      // Pas de prix au catalogue à la nouvelle date : la ligne n'est jamais vidée.
      if (c1.prix === null) fait.garde = true;
      else if (!prixSuit) fait.propose = c1.prix;
      else {
        l.unite = c1.prix;
        fait.prix = true;
        // Un tarif à 0 à cette date est offert ; en sortant d'un tarif à 0, la ligne ne l'est plus.
        if (c1.prix === 0) l.offert = true;
        else if (c0.prix === 0) delete l.offert;
      }
    }
    const service = serviceDe(l);
    if (!(service && service.paye)) {
      const au = (ligne, q) => (service && service.date ? catalogueDeLigne(ligne, { ...q, date: service.date }, { prestations, netDe }) : null);
      const n0 = (au(o, q0) || c0).net;
      const n1 = (au(l, q1) || c1).net;
      if (n1 !== null && meme(l.net, n0) && !meme(l.net, n1)) (l.net = n1), (fait.net = true);
    }
    if (fait.prix || fait.net || fait.garde || fait.propose !== null) out.push(fait);
  }
  return out;
}

// Ce que vaut au catalogue un service d'après ses lignes (facture ou devis, quantités déjà à jour), sans ses options. null dès qu'une ligne
// n'en dit rien (hors catalogue, sans prix à cette date) : on ne propose alors rien.
export function valeurDesLignes(lignes, quand, catalogue) {
  let total = null;
  for (const l of lignes || []) {
    if (!l || l.kind === "texte" || l.kind === "remise" || l.option_de) continue;
    const q = vide(l.qte) ? 1 : Number(l.qte);
    // Offert à la main : compte 0, comme sur la facture.
    if (l.offert && nombrePrix(l.unite)) continue;
    const c = catalogueDeLigne(l, quand, catalogue);
    if (!c || c.prix === null) return null;
    total = (total || 0) + c.prix * q;
  }
  return total === null ? null : arr(total);
}

// La même chose pour un service sans ligne de facture : le tarif, ses enfants, et le supplément d'un prix de base pour 1 ou 2 personnes.
export function valeurSansLigne(p, { date = "", adultes = 0, enfants = 0, jours = null } = {}, prestations = []) {
  const base = venteDuTarif({ prestation: p, adultes, enfants, jours, prestations, date });
  if (base === null) return null;
  const n = (Number(adultes) || 0) + (Number(enfants) || 0);
  const sup = n > 2 ? prestationSupplement(p, prestations) : null;
  if (!sup) return base;
  const prix = nombrePrix(tarifAu(sup, { date, personnes: n }).prix_vente);
  return prix === null ? null : arr(base + prix * (n - 2));
}

// La quantité d'un tarif par véhicule, par bateau, par session ou par jour ne se lit pas sur la réservation seule : elle n'est connue que
// quand le montant enregistré est celui qu'on recalcule pour une unité (ou les jours notés).
export const quantiteIncertaine = (p, jours = null) => !!p && (["veh", "boat", "ses"].includes(p.unite) || (p.unite === "day" && !jours));
