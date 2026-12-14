// Les réglages de l'outil que l'Assistant prépare (14.12.2026) : une carte est une liste de changements { cible, avant, apres } sur une liste
// blanche de cibles (types de partenaires, genres de service, champs, voucher, messages, automatismes, périodes d'un tarif). Le même moteur sert
// à la fonction « agent » (ce qui est proposé) et à l'écran (ce qui est appliqué puis annulé). Aucune cible ne touche aux droits, aux
// utilisateurs, au paiement, à la banque, et rien n'efface de données : « retirer » un champ le masque, ses valeurs restent. Logique pure.
import { typesPartenaires, TYPES_DEPART, CLE_AUTRE, erreurTypes } from "./types-partenaires-calc.mjs";
import { genresService, erreurGenres } from "./genres-service-calc.mjs";
import { champsFiches, erreurChampsFiches } from "./champs-fiches-calc.mjs";
import { erreursDefinition } from "./champs-calc.mjs";
import { coucheDe, avecCouche, MODELES_ATELIER } from "./atelier-calc.mjs";
import { normaliserRegle, PLAFOND_REGLES } from "./automatismes-calc.mjs";
import { N_ } from "./i18n.mjs";

export const CIBLES = ["type", "genre", "champ", "champ_fiche", "tarif_genre", "ligne", "ajout", "environ", "regle", "saison", "saison_net", "voix", "message", "message_champ", "reglage", "tarif"];
// Le journal des cartes appliquées, rangé dans les réglages de l'entreprise : il dit qu'une carte a été annulée et garde ce qui a vraiment été
// écrit quand la personne a retouché un texte avant d'appliquer. Jamais un net (les réglages se lisent sans le droit des nets).
export const CLE_JOURNAL = "assistant_reglages";
export const JOURNAL_MAX = 20;

const trier = (v) => (Array.isArray(v) ? v.map(trier) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, trier(v[k])])) : v);
export const stable = (v) => JSON.stringify(trier(v ?? null));
const copie = (v) => (v === undefined ? undefined : structuredClone(v));

const typesNets = (reglages) => typesPartenaires(reglages).map((t) => ({ cle: t.cle, nom: t.nom, route: t.route }));
const typesDeDepart = (liste) => liste.length === TYPES_DEPART.length && liste.every((t, i) => t.cle === TYPES_DEPART[i].cle && !t.nom && t.route === !!TYPES_DEPART[i].route);
const champDe = (monde, c) => (monde.champs || []).find((d) => d.objet === c.objet && d.cle === c.cle) || null;
const ficheDe = (r, c) => champsFiches(r, c.objet, { masques: true }).find((d) => d.cle === c.cle) || null;
const tarifDe = (monde, id) => (monde.prestations || []).find((p) => p.id === id) || null;
const netDe = (monde, id) => (monde.nets || []).find((n) => n.prestation_id === id) || null;
const saisonsBrutes = (x) => (x && x.details && Array.isArray(x.details.saisons) ? x.details.saisons : []);
const reglesBrutes = (r) => (Array.isArray((r || {}).automatismes) ? r.automatismes : []);
const messagesBruts = (r) => (Array.isArray((r || {}).messages) ? r.messages : []);
export const moduleTexte = (v) => (v === true ? "oui" : v === false ? "non" : "auto");

// La valeur en place d'une cible, sous la forme que les cartes comparent. null : elle n'existe pas.
export function lire(monde, c) {
  const r = monde.reglages || {};
  switch (c.t) {
    case "type": {
      const t = typesNets(r).find((x) => x.cle === c.cle);
      return t ? { nom: t.nom, route: t.route } : null;
    }
    case "genre": {
      const g = genresService(r).find((x) => x.cle === c.cle && !x.supprime);
      if (!g) return null;
      const { cle, ...reste } = g;
      return reste;
    }
    case "champ": {
      const d = champDe(monde, c);
      return d ? { libelle: d.libelle, type: d.type, choix: d.choix || [], obligatoire: !!d.obligatoire, sur_documents: !!d.sur_documents, masque: !!d.masque_le } : null;
    }
    case "champ_fiche": {
      const d = ficheDe(r, c);
      return d ? { libelle: d.libelle, type: d.type, choix: d.choix || [], masque: !!d.masque } : null;
    }
    case "tarif_genre": {
      const p = tarifDe(monde, c.id);
      return p ? String((p.details || {}).genre || "") : null;
    }
    case "ligne": {
      const x = coucheDe(r, c.modele, c.portee);
      const m = (x.masques || {})[c.ligne];
      return { masque: typeof m === "boolean" ? m : null, libelle: (x.libelles || {})[c.ligne] || {} };
    }
    case "ajout":
      return (coucheDe(r, c.modele, c.portee).ajouts || []).find((a) => a.id === c.id) || null;
    case "environ":
      return coucheDe(r, c.modele, c.portee).environ || "";
    case "regle": {
      const x = reglesBrutes(r).find((y) => y && y.id === c.id);
      return x ? normaliserRegle(x) : null;
    }
    case "saison":
      return saisonsBrutes(tarifDe(monde, c.id)).find((s) => s.id === c.saison) || null;
    case "saison_net":
      return saisonsBrutes(netDe(monde, c.id)).find((s) => s.id === c.saison) || null;
    case "voix":
      return String((r.assistant_voix || {})[c.champ] || "");
    case "message": {
      const m = messagesBruts(r).find((x) => String(x.id) === String(c.id));
      return m ? { ...m } : null;
    }
    case "message_champ": {
      const m = messagesBruts(r).find((x) => String(x.id) === String(c.id));
      return m ? String(m[c.champ] || "") : null;
    }
    case "reglage": {
      const [groupe, cle] = String(c.champ).split(".");
      const v = (r[groupe] || {})[cle];
      return groupe === "modules" ? moduleTexte(v) : String(v ?? "");
    }
    case "tarif": {
      const p = tarifDe(monde, c.id);
      if (!p) return null;
      return c.champ === "actif" ? (p.actif === false ? "non" : "oui") : String(p[c.champ] ?? "");
    }
    default:
      return null;
  }
}

// La valeur en place est-elle celle attendue ? « Absent » vaut aussi pour un champ masqué, une ligne de voucher sans réglage.
export function memeValeur(c, actuelle, attendue) {
  if ((c.t === "champ" || c.t === "champ_fiche") && (!attendue || attendue.masque) && (!actuelle || actuelle.masque)) return !attendue || !actuelle || stable(actuelle) === stable(attendue);
  return stable(actuelle) === stable(attendue);
}

const remplacer = (liste, test, valeur, inserer = (l, v) => [...l, v]) => {
  const i = liste.findIndex(test);
  if (valeur === null) return liste.filter((_, k) => k !== i);
  return i < 0 ? inserer(liste, valeur) : liste.map((x, k) => (k === i ? valeur : x));
};
const posee = (o, cle, liste) => {
  if (liste.length) o[cle] = liste;
  else delete o[cle];
};
function ecrireCouche(monde, c, modifier) {
  const couche = copie(coucheDe(monde.reglages, c.modele, c.portee));
  modifier(couche);
  monde.reglages = avecCouche(monde.reglages, c.modele, c.portee, couche);
}

// Écrit une valeur dans le monde (modifié en place). `valeur` null : la cible disparaît (un champ est seulement masqué).
export function ecrire(monde, c, valeur) {
  const r = monde.reglages;
  const v = copie(valeur);
  switch (c.t) {
    case "type": {
      const liste = remplacer(typesNets(r), (t) => t.cle === c.cle, v && { cle: c.cle, nom: v.nom, route: !!v.route }, (l, x) => {
        const i = l.findIndex((t) => t.cle === CLE_AUTRE);
        return i < 0 ? [...l, x] : [...l.slice(0, i), x, ...l.slice(i)];
      });
      const partenaires = { ...(r.partenaires || {}), types: liste };
      if (typesDeDepart(liste)) delete partenaires.types;
      if (Object.keys(partenaires).length) r.partenaires = partenaires;
      else delete r.partenaires;
      return;
    }
    case "genre": {
      const gardes = Array.isArray(r.genres_service) ? r.genres_service : [];
      posee(r, "genres_service", remplacer(gardes, (g) => g && g.cle === c.cle, v && { cle: c.cle, ...v }));
      return;
    }
    case "champ": {
      const d = champDe(monde, c);
      if (!d && !v) return;
      const { masque, ...valeurs } = v || { ...lire(monde, c), masque: true };
      const ligne = { ...(d || { objet: c.objet, cle: c.cle, ordre: Math.max(0, ...(monde.champs || []).filter((x) => x.objet === c.objet && !x.masque_le).map((x) => x.ordre || 0)) + 10 }), ...valeurs, masque_le: masque ? (d && d.masque_le) || new Date().toISOString() : null };
      monde.champs = remplacer(monde.champs || [], (x) => x.objet === c.objet && x.cle === c.cle, ligne);
      return;
    }
    case "champ_fiche": {
      const d = ficheDe(r, c);
      if (!d && !v) return;
      const x = v || { ...lire(monde, c), masque: true };
      const ligne = { cle: c.cle, objet: c.objet, libelle: x.libelle, type: x.type, ...(x.type === "liste" ? { choix: x.choix || [] } : {}), ...(x.masque ? { masque: true } : {}) };
      posee(r, "champs_fiches", remplacer(Array.isArray(r.champs_fiches) ? r.champs_fiches : [], (y) => y && y.objet === c.objet && y.cle === c.cle, ligne));
      return;
    }
    case "tarif_genre": {
      const p = tarifDe(monde, c.id);
      if (!p) return;
      const details = { ...(p.details || {}) };
      if (v) details.genre = v;
      else delete details.genre;
      p.details = details;
      return;
    }
    case "ligne":
      return ecrireCouche(monde, c, (x) => {
        x.masques = { ...(x.masques || {}) };
        x.libelles = { ...(x.libelles || {}) };
        if (typeof v?.masque === "boolean") x.masques[c.ligne] = v.masque;
        else delete x.masques[c.ligne];
        if (v && v.libelle && Object.keys(v.libelle).length) x.libelles[c.ligne] = v.libelle;
        else delete x.libelles[c.ligne];
      });
    case "ajout":
      return ecrireCouche(monde, c, (x) => (x.ajouts = remplacer(x.ajouts || [], (a) => a.id === c.id, v)));
    case "environ":
      return ecrireCouche(monde, c, (x) => (v ? (x.environ = v) : delete x.environ));
    case "regle":
      posee(r, "automatismes", remplacer(reglesBrutes(r), (y) => y && y.id === c.id, v));
      return;
    case "saison":
    case "saison_net": {
      let x = c.t === "saison" ? tarifDe(monde, c.id) : netDe(monde, c.id);
      if (!x && c.t === "saison_net" && v) (monde.nets = monde.nets || []).push((x = { prestation_id: c.id, details: {} }));
      if (!x) return;
      const details = { ...(x.details || {}) };
      posee(details, "saisons", remplacer(saisonsBrutes(x), (s) => s.id === c.saison, v));
      x.details = details;
      return;
    }
    case "voix":
      r.assistant_voix = { lieu: "", fr: "", en: "", ...(r.assistant_voix || {}), [c.champ]: String(v ?? "") };
      return;
    case "message":
      r.messages = remplacer(messagesBruts(r), (x) => String(x.id) === String(c.id), v);
      return;
    case "message_champ": {
      const m = messagesBruts(r).find((x) => String(x.id) === String(c.id));
      if (m) r.messages = remplacer(messagesBruts(r), (x) => String(x.id) === String(c.id), { ...m, [c.champ]: String(v ?? "") });
      return;
    }
    case "reglage": {
      const [groupe, cle] = String(c.champ).split(".");
      const bloc = { ...(r[groupe] || {}) };
      if (groupe === "modules") bloc[cle] = { oui: true, non: false }[v] ?? null;
      else if (v === "" || v === null) delete bloc[cle];
      else bloc[cle] = groupe === "conditions" ? Number(v) : v;
      r[groupe] = bloc;
      return;
    }
    case "tarif": {
      const p = tarifDe(monde, c.id);
      if (!p) return;
      if (c.champ === "actif") p.actif = v !== "non";
      else if (c.champ === "prix_vente") p.prix_vente = v === "" || v === null ? null : Number(v);
      else p[c.champ] = String(v ?? "");
      return;
    }
    default:
      throw new Error(`cible inconnue : ${c.t}`);
  }
}

export const inverse = (changements) => [...changements].reverse().map((x) => ({ cible: x.cible, avant: x.apres, apres: x.avant }));

// Une cible que la liste blanche connaît, bien formée : la carte vient de la base, elle ne fait pas foi à elle seule.
export function ciblePermise(c) {
  if (!c || !CIBLES.includes(c.t)) return false;
  if (["champ", "champ_fiche"].includes(c.t) && !(c.t === "champ" ? ["client", "dossier", "reservation"] : ["partenaire", "tarif"]).includes(c.objet)) return false;
  if (["ligne", "ajout", "environ"].includes(c.t) && !(MODELES_ATELIER.includes(c.modele) && c.portee && ["entreprise", "genre", "partenaire"].includes(c.portee.type))) return false;
  if (c.t === "reglage" && !["conditions", "modules", "voucher", "assistant_voix"].includes(String(c.champ).split(".")[0])) return false;
  if (c.t === "tarif" && !["libelle", "libelle_en", "prix_vente", "actif"].includes(c.champ)) return false;
  if (c.t === "voix" && !["fr", "en", "lieu"].includes(c.champ)) return false;
  if (c.t === "message_champ" && !["titre", "corps"].includes(c.champ)) return false;
  return true;
}

// Ce que le résultat d'un changement aurait d'impossible (mêmes règles que les écrans). null : rien.
export function erreurResultat(monde, changements) {
  const r = monde.reglages || {};
  const touche = (t) => changements.some((x) => x.cible.t === t);
  if (touche("type")) {
    const e = erreurTypes(typesNets(r));
    if (e) return e;
  }
  if (touche("genre")) {
    const e = erreurGenres(genresService(r).filter((g) => !g.supprime));
    if (e) return e;
  }
  for (const { cible, apres } of changements) {
    if (cible.t === "champ" && apres && !apres.masque) {
      const e = erreursDefinition({ id: cible.cle, objet: cible.objet, ...apres, masque_le: null }, (monde.champs || []).map((d) => ({ ...d, id: d.cle })), { creation: false });
      if (e.length) return e[0];
      if ((monde.champs || []).filter((d) => d.objet === cible.objet && !d.masque_le).length > 20) return N_("Vingt champs actifs au plus sur une même fiche.");
    }
    if (cible.t === "champ_fiche") {
      const e = erreurChampsFiches(champsFiches(r, cible.objet, { masques: true }));
      if (e) return e;
    }
    if (cible.t === "regle" && apres && reglesBrutes(r).length > PLAFOND_REGLES) return N_("Soixante automatismes au plus.");
  }
  return null;
}

// Applique des changements. Rend { monde, faits } (`faits` : ceux qu'il a fallu écrire), ou { erreur: "change" } quand une cible n'est plus
// dans l'état d'avant (quelqu'un l'a modifiée depuis), ou { erreur: "interdit" | texte d'un refus }.
export function appliquer(monde, changements) {
  if (!Array.isArray(changements) || !changements.length || !changements.every((x) => x && ciblePermise(x.cible))) return { erreur: "interdit" };
  const neuf = { reglages: structuredClone(monde.reglages || {}), champs: structuredClone(monde.champs || []), prestations: structuredClone(monde.prestations || []), nets: structuredClone(monde.nets || []) };
  const faits = [];
  for (const x of changements) {
    const actuelle = lire(neuf, x.cible);
    if (memeValeur(x.cible, actuelle, x.apres)) continue;
    if (!memeValeur(x.cible, actuelle, x.avant)) return { erreur: "change" };
    if (["tarif_genre", "saison", "saison_net", "tarif"].includes(x.cible.t) && !tarifDe(neuf, x.cible.id)) return { erreur: "change" };
    ecrire(neuf, x.cible, x.apres);
    faits.push(x);
  }
  const e = erreurResultat(neuf, faits);
  return e ? { erreur: e } : { monde: neuf, faits };
}

// ---- Journal des cartes appliquées ------------------------------------------------------------------------------------------------------
export const journalDe = (reglages) => (Array.isArray((reglages || {})[CLE_JOURNAL]) ? reglages[CLE_JOURNAL] : []);
export const entreeJournal = (reglages, carteId) => journalDe(reglages).find((e) => e && e.carte === carteId) || null;
export function noterJournal(reglages, entree) {
  const liste = [entree, ...journalDe(reglages).filter((e) => e && e.carte !== entree.carte)].slice(0, JOURNAL_MAX);
  return { ...reglages, [CLE_JOURNAL]: liste };
}
// Les changements tels qu'ils se gardent dans le journal : jamais un net.
export const pourJournal = (changements) => changements.filter((x) => x.cible.t !== "saison_net");

// Où en est une carte validée : « appliquee » (tout est en place : elle s'annule d'un geste), « annulee » (revenu comme avant),
// « changee » (quelqu'un a retouché depuis : l'annulation d'un geste écraserait son travail).
export function etatCarte(monde, changements, entree = null) {
  if (entree && entree.annulee) return "annulee";
  const tous = (cote) => changements.every((x) => memeValeur(x.cible, lire(monde, x.cible), x[cote]));
  if (tous("apres")) return "appliquee";
  return tous("avant") ? "annulee" : "changee";
}
// La carte « reglage » d'avant ce lot (voix, texte type, catalogue, réglage) lue comme des changements, pour pouvoir l'annuler aussi.
export function changementsAnciens(d, { nouvelId = "" } = {}) {
  if (!d) return null;
  if (d.sujet === "voix") return [{ cible: { t: "voix", champ: d.champ }, avant: String(d.avant || ""), apres: String(d.valeur || "") }];
  if (d.sujet === "message") {
    if (d.champ === "nouveau") return [{ cible: { t: "message", id: nouvelId }, avant: null, apres: { id: nouvelId, pour: "client", titre: d.libelle, langue: d.langue, corps: d.valeur } }];
    return [{ cible: { t: "message_champ", id: d.cle, champ: d.champ }, avant: String(d.avant || ""), apres: String(d.valeur || "") }];
  }
  if (d.sujet === "reglage") return [{ cible: { t: "reglage", champ: d.champ }, avant: String(d.avant ?? ""), apres: String(d.valeur ?? "") }];
  if (d.sujet === "catalogue") return [{ cible: { t: "tarif", id: d.cible_id, champ: d.champ }, avant: String(d.avant ?? ""), apres: String(d.valeur ?? "") }];
  return null;
}
