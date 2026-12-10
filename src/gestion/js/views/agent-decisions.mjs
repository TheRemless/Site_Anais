// Les décisions des services sur une carte « dossier » ou « reservation » (lot D) : les quatre listes sous chaque service, et le retour d'un
// aller-retour (une seconde ligne, à compléter). Les choix restent sur la carte, comme les lieux et les quantités saisis ; la validation et
// « Vérifier avant » partent de la carte telle qu'elle est montrée (donnees()).
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { valeursService, retourDuService, sontAllerRetour } from "../decisions-service-calc.mjs";
import { blocDecisions } from "./decisions-service.mjs";
import { entreeMontant, montrerCompris } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { permissionsDe, etat } from "../etat.mjs";
import { contexteDecisions } from "./agent-valider.mjs";

// carte -> { services: { clé (index du service, « r<index de l'aller> » pour un retour ajouté): { partenaire_id, reglement, modele_voucher, sens, date, heure_pickup, prix } }, retours: [index de l'aller] }
const choix = new Map();
const de = (c) => choix.get(c.id) || { services: {}, retours: [] };
const noter = (c, i, valeurs) => {
  const x = de(c);
  choix.set(c.id, { ...x, services: { ...x.services, [i]: { ...(x.services[i] || {}), ...valeurs } } });
};
export const oublierChoix = (c) => choix.delete(c.id);

// Les points de la fonction qu'un choix de la personne règle : le champ à avoir choisi sur chaque service visé (donnees.controles_services).
const CHAMP_DU_POINT = { voucher_sans_rapport: "modele_voucher", prestataire_non_pose: "partenaire_id", prestataire_different: "partenaire_id", reglement_fiche: "reglement", retour_absent: "sens" };
export function pointCorrige(c, avertissement) {
  const code = String(avertissement).split(":")[0];
  const vises = (((c && c.donnees) || {}).controles_services || {})[code];
  if (!CHAMP_DU_POINT[code] || !Array.isArray(vises) || !vises.length) return false;
  const x = de(c);
  // Le retour : ajouté ici, sous ce service. Les autres champs : choisis sur la carte, pour ce service.
  return vises.every((i) => (code === "retour_absent" ? x.retours.includes(i) : (x.services[i] || {})[CHAMP_DU_POINT[code]] !== undefined));
}

const entiteDe = (s, entiteId) => (s && s.entite_id) || entiteId || etat.entiteId;
// La clé des choix d'un service : un retour ajouté suit son aller, même quand un autre retour est retiré avant lui.
const cleDe = (s, i) => (s && s.retour_de !== undefined ? `r${s.retour_de}` : i);
const poser = (s, i, x) => {
  const v = x.services[cleDe(s, i)];
  if (!s || !v) return s;
  return { ...s, ...v, ...(v.prix !== undefined ? { origine_prix: v.prix === null ? "a_fixer" : "saisi" } : {}) };
};

// La carte « dossier » avec les choix faits sur elle, puis les retours ajoutés ici (à la fin : les index des autres services ne bougent pas).
export function donneesDossier(c, donnees) {
  const x = de(c);
  if (!donnees || !Array.isArray(donnees.services) || (!Object.keys(x.services).length && !x.retours.length)) return donnees;
  const services = donnees.services.map((s, i) => poser(s, i, x));
  x.retours.forEach((i) => {
    if (!services[i]) return;
    const r = retourDuService(services[i], contexteDecisions(entiteDe(services[i])));
    services.push(poser({ ...r, retour_de: i }, i, x));
  });
  return { ...donnees, services };
}
// La carte « reservation » : le retour, s'il y en a un, va dans `retour`.
export function donneesService(c, donnees, entiteId) {
  const x = de(c);
  if (!donnees || !donnees.service || (!Object.keys(x.services).length && !x.retours.length)) return donnees;
  const service = poser(donnees.service, 0, x);
  if (!x.retours.includes(0)) return { ...donnees, service };
  return { ...donnees, service, retour: poser({ ...retourDuService(service, contexteDecisions(entiteDe(service, entiteId))), retour_de: 0 }, 0, x) };
}

function choisir(c, i, s, cle, valeur, redessiner, services = []) {
  noter(c, cleDe(s, i), { [cle]: valeur });
  const x = de(c);
  if (cle === "sens" && s.retour_de === undefined) {
    const retours = x.retours.filter((n) => n !== i);
    // Un retour déjà sur la carte (posé par l'Assistant, deux services aux lieux inversés) n'est pas doublé.
    if (valeur === "aller_retour" && !services.some((y, j) => j !== i && y.retour_de === undefined && sontAllerRetour(s, y))) retours.push(i);
    choix.set(c.id, { ...x, retours });
  }
  redessiner(c);
}

// Date, heure et prix du retour ajouté ici : rien n'est repris de l'aller.
function champsRetour(c, i, s, devise, redessiner) {
  const cleChoix = cleDe(s, i);
  const champ = (cle, nom, type) => {
    const input = h("input", { type, id: `d-${c.id}-${i}-${cle}`, value: s[cle] || "", onchange: () => (noter(c, cleChoix, { [cle]: input.value }), redessiner(c)) });
    return h("label", { class: "decision" }, h("span", null, nom), input);
  };
  const prix = entreeMontant({ id: `d-${c.id}-${i}-prix`, value: s.prix ?? "", onchange: () => {
    const lu = lireMontant(prix.value);
    if (lu.erreur && lu.erreur !== "vide") return;
    noter(c, cleChoix, { prix: lu.erreur ? null : lu.valeur });
    redessiner(c);
  } });
  montrerCompris(prix, devise, lireMontant);
  return h("div", { class: "decisions" }, champ("date", tr("Date du retour"), "date"), champ("heure_pickup", tr("Heure de pickup"), "time"), h("label", { class: "decision" }, h("span", null, tr("Prix du retour ({devise})", { devise })), h("span", { class: "montant-bloc" }, prix)));
}

// Retour au point de départ : ce que le client veut faire, imprimé sur le voucher. Sans lui la carte ne se valide pas.
function champProgramme(c, i, s, redessiner) {
  const input = h("input", { type: "text", id: `d-${c.id}-${i}-programme`, value: s.programme_trajet || "", autocomplete: "off", placeholder: tr("Ce que le client veut faire, en anglais"), onchange: () => (noter(c, cleDe(s, i), { programme_trajet: input.value }), redessiner(c)) });
  return h("label", { class: "decision" }, h("span", null, tr("Programme (imprimé)")), input);
}

// Le bloc sous un service d'une carte encore proposée. `services` : tous ceux de la carte (pour savoir si un aller-retour a ses deux trajets).
export function blocService(c, i, s, { services = [], entiteId = null, devise, redessiner }) {
  if (c.statut !== "proposee") return null;
  const id = entiteDe(s, entiteId);
  const ctx = contexteDecisions(id);
  const v = valeursService(s, ctx);
  const voirPartenaires = permissionsDe(id).includes("partenaires.lire");
  const x = de(c);
  const ajoute = s.retour_de !== undefined;
  const seul = !ajoute && v.sens === "aller_retour" && !x.retours.includes(i) && !services.some((y, j) => j !== i && sontAllerRetour(s, y));
  const nom = s.libelle || s.texte || "";
  return h(
    "div",
    { class: "agent-decisions" },
    ajoute ? champsRetour(c, i, s, devise, redessiner) : null,
    v.sens === "retour_depart" ? champProgramme(c, i, s, redessiner) : null,
    blocDecisions({ v: ajoute ? { ...v, sens_possibles: [] } : v, prefixe: `d-${c.id}-${i}`, libelle: nom, partenaires: ctx.partenaires, voirPartenaires, surChoix: (cle, valeur) => choisir(c, i, s, cle, valeur, redessiner, services) }),
    ajoute ? h("button", { class: "lien agent-retirer-retour", type: "button", onclick: () => choisir(c, s.retour_de, {}, "sens", "aller_simple", redessiner) }, tr("Retirer le retour")) : null,
    seul ? h("button", { class: "secondaire petit", type: "button", onclick: () => choisir(c, i, s, "sens", "aller_retour", redessiner) }, tr("Ajouter le retour")) : null,
    ajoute || x.retours.includes(i) ? h("p", { class: "aide" }, ajoute ? tr("Vérifiez que le prix de l'aller n'est pas celui des deux trajets.") : tr("Le retour est ajouté en dessous.")) : null
  );
}
