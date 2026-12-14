// Les cartes de l'Assistant qui règlent l'outil (14.12.2026) : ce qui change en mots simples (avant, après), les textes en brouillon qu'elle
// relit, l'application avec sa session et « Annuler ». Le moteur est agent-outil-calc.mjs : une cible modifiée par quelqu'un d'autre depuis la
// proposition n'est jamais écrasée. La fonction « agent » n'écrit jamais : tout part d'ici, avec les droits de la personne (la base les tient).
import { etat, reglages, enregistrerReglages, modifier, modifierProtege, enregistrerLie, rebatirDonnees, peut, estSuperAdmin, permissionsActives, entiteActive, entitesAccessibles } from "../etat.mjs";
import { h, champ, modal, toast, confirmer } from "../ui.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { montantEnDevise, formatNombre } from "../calc.mjs";
import { appliquer, inverse, etatCarte, lire, memeValeur, noterJournal, entreeJournal, pourJournal, changementsAnciens } from "../agent-outil-calc.mjs";
import { droitsRegler, refP } from "../agent-outil-regler.mjs";
import { estTaxi } from "../taxi-calc.mjs";
import { nomType, typesPartenaires, typeDuPartenaire, suiviCategorie } from "../types-partenaires-calc.mjs";
import { estApporteur } from "../apporteurs-calc.mjs";
import { FAMILLES, libelleUnite } from "../partenaires-calc.mjs";
import { TYPES_CHAMPS } from "../champs-calc.mjs";
import { coucheDe, fusionner, LIGNES_ESSENTIELLES, LONGUEUR_TEXTE, LONGUEUR_LIBELLE } from "../atelier-calc.mjs";
import { datesDePeriode } from "../tarif-infos-calc.mjs";
import * as A from "../automatismes-calc.mjs";
import { chargerChamps, definitionsConnues } from "./champs.mjs";
import { poserFeuille } from "./agent-feuille.mjs";
import { exempleAtelier } from "./atelier-vouchers.mjs";
import { ajusterBooking } from "./voucher-taxi.mjs";
import { apercuA4 } from "./commun.mjs";
import { cibles, modeRegles, modele as modeleMessage } from "../automatismes-donnees.mjs";

const GENRES_AVEC_CHAMPS = ["champ", "champ_fiche", "genre", "tarif_genre"];
const NOMS_MODELES = { billet: N_("Voucher du billet de bateau"), bateau: N_("Voucher de sortie en mer"), transfert: N_("Voucher de transfert"), activite: N_("Voucher d'activité"), location: N_("Voucher de location"), confirmation: N_("Confirmation de réservation") };
const NOMS_FICHES = { client: N_("la fiche client"), dossier: N_("le dossier"), reservation: N_("la réservation"), partenaire: N_("la fiche partenaire"), tarif: N_("la fiche tarif") };
const AVERTISSEMENTS = {
  toute_organisation: N_("Ce champ vaut pour toutes les entreprises de l'organisation."),
  champ_partout: N_("Ce champ n'est plus coché dans aucun genre : il sera demandé à toutes les réservations."),
  genre_sans_tarif: N_("Aucun tarif n'est rangé dans ce genre : la question ne se pose que si vous choisissez ce genre sur la réservation."),
  champs_masques: N_("Un voucher masque la ligne des champs de l'agence : ce champ ne s'y imprimera pas."),
  periode_chevauche: N_("Ces dates en touchent une autre période : la plus précise passe devant."),
};
const oui = (v) => (v ? tr("oui") : tr("non"));
const vide = () => tr("vide");
const libelleType = (t) => tr((TYPES_CHAMPS.find(([c]) => c === t) || [, t])[1]);
const langueEcran = (x, l) => x?.[l] || x?.en || x?.fr || "";

// Une ligne « avant → après ».
const modif = (quoi, avant, apres) => h("p", { class: "agent-modif" }, quoi ? h("span", { class: "outil-quoi" }, quoi) : null, avant === null ? null : h("del", null, avant || vide()), avant === null ? null : " → ", h("ins", null, apres || vide()));
const phrase = (...t) => h("p", { class: "outil-ligne" }, ...t);

// ---- Le monde que l'écran voit, sous la forme du moteur ------------------------------------------------------------------------------------
async function monde({ frais = false } = {}) {
  const champs = await chargerChamps({ forcer: frais });
  return {
    entiteId: etat.entiteId,
    reglages: reglages(),
    champs,
    prestations: etat.db.prestations,
    nets: etat.db.prestations_nets || [],
    partenaires: etat.db.partenaires,
    permissions: permissionsActives(),
    superAdmin: estSuperAdmin(),
    publieSite: (entiteActive() || {}).publie_site,
    aujourdhui: jourLocal(),
  };
}
let champsLus = null;
const mondeLu = () => ({ reglages: reglages(), champs: definitionsConnues() || champsLus || [], prestations: etat.db.prestations, nets: etat.db.prestations_nets || [], partenaires: etat.db.partenaires });
export async function preparer() {
  champsLus = await chargerChamps();
}

// Le droit d'appliquer (et de défaire) une carte, relu sur la personne : ce que la base refuserait ne se propose pas en bouton.
function refusDroit(changements) {
  const d = droitsRegler({ permissions: permissionsActives(), superAdmin: estSuperAdmin(), reglages: reglages(), publieSite: (entiteActive() || {}).publie_site });
  const t = new Set(changements.map((x) => x.cible.t));
  if (!d.admin) return tr("Seule une administratrice peut appliquer ce changement.");
  if ((t.has("type") || t.has("genre") || t.has("champ_fiche")) && !d.partenaires) return tr("Votre rôle ne permet pas de modifier les partenaires et les tarifs.");
  if ((t.has("ligne") || t.has("ajout") || t.has("environ")) && !d.vouchers) return tr("Cette entreprise n'envoie pas de vouchers : rien à composer ici.");
  if (t.has("champ") && !d.superAdmin) return tr("Les champs des fiches sont réservés à l'administratrice de l'organisation.");
  if ((t.has("tarif_genre") || t.has("saison")) && !peut("partenaires.ecrire")) return tr("Votre rôle ne permet pas de modifier les tarifs.");
  if (t.has("saison") && !d.saisons) return tr("Changer un prix demande le droit « Modifier les prix de vente ».");
  if (t.has("saison_net") && !d.nets) return tr("Changer un net demande le droit sur les nets.");
  if (t.has("tarif") && !peut("catalogue.ecrire")) return tr("Seule une administratrice peut appliquer ce changement.");
  return "";
}
const autreEntreprise = (d) => (d.entite_id && d.entite_id !== etat.entiteId ? entitesAccessibles().find((e) => e.id === d.entite_id)?.nom || tr("une autre entreprise") : "");

// ---- Les changements tels qu'elle les a retouchés -----------------------------------------------------------------------------------------
function retouches(c, textesSaisis) {
  const d = c.donnees || {};
  const lu = (cle, defaut) => (textesSaisis.has(`${c.id}:${cle}`) ? textesSaisis.get(`${c.id}:${cle}`) : defaut);
  const out = [];
  for (const [i, x] of (d.changements || []).entries()) {
    const { cible, apres } = x;
    if (cible.t === "tarif_genre" && lu(`tarif${i}`, true) === false) continue;
    if (cible.t === "ajout" && apres) {
      const neuf = { ...apres, libelle: { ...apres.libelle }, texte: { ...apres.texte } };
      for (const l of Object.keys(neuf.texte)) neuf.texte[l] = String(lu(`texte${i}${l}`, neuf.texte[l])).trim();
      for (const l of Object.keys(neuf.libelle)) neuf.libelle[l] = String(lu(`libelle${i}${l}`, neuf.libelle[l])).trim();
      out.push({ ...x, apres: neuf });
      continue;
    }
    if (cible.t === "regle" && apres && apres.alors.texte !== undefined && !apres.alors.modele) {
      out.push({ ...x, apres: { ...apres, alors: { ...apres.alors, texte: String(lu(`regle${i}`, apres.alors.texte)).trim() } } });
      continue;
    }
    out.push(x);
  }
  return out;
}
const texteVide = (changements) => changements.some(({ cible, apres }) => (cible.t === "ajout" && apres && !Object.values(apres.texte || {}).some(Boolean)) || (cible.t === "regle" && apres && !apres.alors.modele && !apres.alors.texte));

// ---- Ce que la carte montre -------------------------------------------------------------------------------------------------------------
function zoneTexte(c, textesSaisis, cle, defaut, libelle, { rows = 3, max = LONGUEUR_TEXTE, lecture = false } = {}) {
  const z = h("textarea", { class: "agent-reponse", rows, maxlength: max, readonly: lecture });
  z.value = textesSaisis.has(`${c.id}:${cle}`) ? textesSaisis.get(`${c.id}:${cle}`) : defaut;
  z.addEventListener("input", () => textesSaisis.set(`${c.id}:${cle}`, z.value));
  return champ(libelle, z);
}

function lignesChamp(x, noms) {
  const { cible, avant, apres } = x;
  const ou = tr(NOMS_FICHES[cible.objet]);
  const nom = apres?.libelle || avant?.libelle || noms.champ;
  if (!avant) return [phrase(h("strong", null, tr("Nouveau champ « {champ} »", { champ: nom })), " ", tr("sur {fiche}", { fiche: ou })), phrase([libelleType(apres.type), apres.type === "liste" ? (apres.choix || []).join(", ") : null, apres.obligatoire ? tr("obligatoire") : null, apres.sur_documents ? tr("imprimé sur le voucher") : null].filter(Boolean).join(" · "))];
  const out = [phrase(h("strong", null, tr("Champ « {champ} »", { champ: avant.libelle })), " ", tr("sur {fiche}", { fiche: ou }))];
  if (avant.libelle !== apres.libelle) out.push(modif(tr("Libellé"), avant.libelle, apres.libelle));
  if (!!avant.masque !== !!apres.masque) out.push(modif(tr("Formulaires"), avant.masque ? tr("masqué") : tr("affiché"), apres.masque ? tr("masqué, valeurs gardées") : tr("affiché")));
  if ((avant.choix || []).join() !== (apres.choix || []).join()) out.push(modif(tr("Choix"), (avant.choix || []).join(", "), (apres.choix || []).join(", ")));
  if (!!avant.obligatoire !== !!apres.obligatoire) out.push(modif(tr("Obligatoire"), oui(avant.obligatoire), oui(apres.obligatoire)));
  if (!!avant.sur_documents !== !!apres.sur_documents) out.push(modif(tr("Imprimé sur le voucher"), oui(avant.sur_documents), oui(apres.sur_documents)));
  return out;
}

function lignesGenre(x, noms) {
  const { avant, apres } = x;
  const base = (v) => tr((FAMILLES.find(([k]) => k === v) || [, v])[1]);
  const nomChamp = (cle, requis) => `${(noms.champs || {})[cle] || champsLus?.find((d) => d.objet === "reservation" && d.cle === cle)?.libelle || cle}${requis ? ` (${tr("obligatoire")})` : ""}`;
  const out = [];
  if (!avant) out.push(phrase(h("strong", null, tr("Nouveau genre de service « {genre} »", { genre: apres.nom }))), phrase(tr("Se comporte comme : {base}. Prix {unite}.", { base: base(apres.base), unite: libelleUnite(apres.unite) })));
  else {
    out.push(phrase(h("strong", null, tr("Genre de service « {genre} »", { genre: avant.nom }))));
    if (avant.nom !== apres.nom) out.push(modif(tr("Nom"), avant.nom, apres.nom));
    if (avant.base !== apres.base) out.push(modif(tr("Se comporte comme"), base(avant.base), base(apres.base)));
    if (avant.unite !== apres.unite) out.push(modif(tr("Unité du prix"), libelleUnite(avant.unite), libelleUnite(apres.unite)));
  }
  const vus = new Set(avant?.champs || []);
  for (const cle of apres.champs) {
    const requis = apres.requis.includes(cle);
    if (!vus.has(cle)) out.push(phrase("+ ", tr("Demandé à la réservation : {champ}", { champ: nomChamp(cle, requis) })));
    else if (requis !== avant.requis.includes(cle)) out.push(modif(nomChamp(cle), oui(!requis), tr("obligatoire : {v}", { v: oui(requis) })));
  }
  for (const cle of avant?.champs || []) if (!apres.champs.includes(cle)) out.push(phrase("− ", tr("Plus demandé pour ce genre : {champ}", { champ: nomChamp(cle) })));
  return out;
}

function lignesVoucher(c, changements, noms, textesSaisis, decidee) {
  const d = c.donnees;
  const premier = changements[0].cible;
  const titre = [tr(NOMS_MODELES[premier.modele]), premier.portee.type === "entreprise" ? null : noms.portee].filter(Boolean).join(" · ");
  const langue = (reglages().voucher || {}).langue === "fr" ? "fr" : "en";
  const out = [phrase(h("strong", null, titre))];
  const etatLigne = (v) => (v.masque ? tr("masquée") : tr("affichée"));
  for (const [i, x] of d.changements.entries()) {
    const { cible, avant, apres } = x;
    if (cible.t === "ligne") {
      const nom = langueEcran((noms.lignes || {})[cible.ligne], langue) || cible.ligne;
      if (avant.masque !== apres.masque) out.push(modif(tr("Ligne « {ligne} »", { ligne: nom }), etatLigne(avant), etatLigne(apres)));
      for (const l of ["en", "fr"]) if ((avant.libelle[l] || "") !== (apres.libelle[l] || "")) out.push(modif(tr("Intitulé ({langue})", { langue: l.toUpperCase() }), avant.libelle[l] || nom, apres.libelle[l] || tr("intitulé habituel")));
      if (apres.masque && LIGNES_ESSENTIELLES[cible.ligne]) out.push(h("p", { class: "argent-alerte" }, tr("Le client ne verra plus {quoi}.", { quoi: tr(LIGNES_ESSENTIELLES[cible.ligne]) })));
    } else if (cible.t === "environ") {
      const v = (e) => (e === "toujours" ? tr("toujours") : e === "jamais" ? tr("jamais") : tr("automatique"));
      out.push(modif(tr("« around » devant l'heure de pickup"), v(avant), v(apres)));
    } else if (!apres) {
      out.push(modif(tr("Texte ajouté"), langueEcran(avant.texte, langue), tr("retiré")));
    } else {
      out.push(phrase(avant ? tr("Texte modifié") : apres.type === "ligne" ? tr("Nouvelle ligne") : tr("Nouveau texte")));
      if (avant) out.push(h("details", { class: "agent-avant" }, h("summary", null, tr("Texte actuel")), h("p", { class: "agent-texte-long" }, langueEcran(avant.texte, langue))));
      for (const l of Object.keys(apres.libelle || {})) out.push(zoneTexte(c, textesSaisis, `libelle${i}${l}`, apres.libelle[l], tr("Libellé ({langue})", { langue: l.toUpperCase() }), { rows: 1, max: LONGUEUR_LIBELLE, lecture: decidee }));
      for (const l of Object.keys(apres.texte || {})) out.push(zoneTexte(c, textesSaisis, `texte${i}${l}`, apres.texte[l], tr("Texte ({langue})", { langue: l.toUpperCase() }), { lecture: decidee }));
    }
  }
  if (!decidee) out.push(h("p", { class: "outil-actions" }, h("button", { type: "button", class: "lien", onclick: () => voirVoucher(c, textesSaisis) }, tr("Voir le voucher avec ce changement"))));
  return out;
}

function lignesRegle(c, x, noms, textesSaisis, i, decidee) {
  const { avant, apres } = x;
  const mode = noms.mode || "services";
  const nomsPhrase = { genre: () => noms.genre, typePartenaire: () => noms.typePartenaire, partenaire: () => noms.partenaire, modele: () => noms.modele };
  const out = [];
  if (avant && avant.actif !== apres.actif) out.push(modif(tr("Automatisme"), avant.actif ? tr("actif") : tr("en pause"), apres.actif ? tr("actif") : tr("en pause")), phrase(A.phraseRegle(apres, nomsPhrase, mode)));
  else {
    if (avant) out.push(modif(tr("Avant"), null, A.phraseRegle(avant, nomsPhrase, mode)));
    out.push(modif(avant ? tr("Après") : tr("Nouvel automatisme"), null, A.phraseRegle(apres, nomsPhrase, mode)));
  }
  if (apres.alors.type === "message") {
    if (!apres.alors.modele) out.push(zoneTexte(c, textesSaisis, `regle${i}`, apres.alors.texte, tr("Le message (brouillon à relire)"), { rows: 6, max: A.LONGUEUR_MESSAGE, lecture: decidee }));
    else {
      const modele = c.donnees.entite_id === etat.entiteId ? modeleMessage(apres.alors.modele, apres.alors.pour) : null;
      if (modele) out.push(h("details", { class: "agent-avant" }, h("summary", null, tr("Voir le message « {titre} »", { titre: modele.titre })), h("p", { class: "agent-texte-long" }, modele.corps)));
    }
    out.push(phrase(h("span", { class: "aide" }, tr("Le message est préparé dans « Aujourd'hui » : rien ne part tout seul."))));
  }
  if (!decidee && apres.actif && c.donnees.entite_id === etat.entiteId) {
    // Ce que la règle donnerait aujourd'hui et dans la semaine, sur les vraies réservations.
    const r = A.apercu({ regle: apres, cibles: cibles(), ajd: jourLocal(), mode: modeRegles() });
    out.push(h("p", { class: "aide", role: "status" }, `${pluriel(r.aujourdhui.length, N_("Aujourd'hui : {n} chose à faire."), N_("Aujourd'hui : {n} choses à faire."))} ${pluriel(r.aVenir.length, N_("Dans les sept jours suivants : {n}."), N_("Dans les sept jours suivants : {n}."))}`));
  }
  return out;
}

function lignesSaison(changements, noms) {
  const s = changements.find((x) => x.cible.t === "saison");
  const net = changements.find((x) => x.cible.t === "saison_net");
  const devise = reglages().devise || "";
  const argent = (v) => (v === undefined || v === null ? tr("prix habituel") : devise ? montantEnDevise(v, devise) : formatNombre(v));
  const avant = s?.avant ?? null;
  const apres = s?.apres ?? null;
  const out = [];
  if (s) {
    out.push(phrase(h("strong", null, avant ? tr("Période « {nom} »", { nom: avant.nom || datesDePeriode(avant) }) : tr("Nouvelle période « {nom} »", { nom: apres.nom || datesDePeriode(apres) })), " ", tr("sur {tarif}", { tarif: noms.tarif })));
    if (!avant) out.push(phrase(datesDePeriode(apres)));
    else if (datesDePeriode(avant) !== datesDePeriode(apres)) out.push(modif(tr("Dates"), datesDePeriode(avant), datesDePeriode(apres)));
    else out.push(phrase(datesDePeriode(apres)));
    for (const [k, l] of [["prix", tr("Prix")], ["enfant", tr("Prix enfant")]]) {
      if (apres[k] === undefined && !avant?.[k]) continue;
      if (!avant) out.push(phrase(`${l} : `, h("strong", null, argent(apres[k]))));
      else if (avant[k] !== apres[k]) out.push(modif(l, argent(avant[k]), argent(apres[k])));
    }
  }
  if (net) for (const [k, l] of [["net", tr("Net")], ["net_enfant", tr("Net enfant")]]) {
    if (net.apres[k] === undefined) continue;
    if (!net.avant) out.push(phrase(`${l} : `, h("strong", null, argent(net.apres[k]))));
    else if (net.avant[k] !== net.apres[k]) out.push(modif(l, argent(net.avant[k]), argent(net.apres[k])));
  }
  // Les prix de groupe que la période fait taire : écrits en toutes lettres, avant d'appliquer comme après.
  const groupes = (liste, cle) => liste.map((t) => `${t.periode ? `${t.periode}, ` : ""}${tr("dès {n} pers. : {prix}", { n: t.de, prix: argent(t[cle]) })}`).join(" ; ");
  if (noms.perdus?.length) out.push(h("p", { class: "argent-alerte" }, tr("Pendant ces dates, ces prix de groupe ne s'appliquent plus ({liste}) : chaque groupe paie le prix de la période.", { liste: groupes(noms.perdus, "prix") })));
  if (noms.netsPerdus?.length && peut("partenaires.nets")) out.push(h("p", { class: "argent-alerte" }, tr("Pendant ces dates, ces nets de groupe ne s'appliquent plus ({liste}) : le net de la période vaut pour tous.", { liste: groupes(noms.netsPerdus, "net") })));
  return out;
}

function corpsOutil(c, textesSaisis, decidee) {
  const d = c.donnees || {};
  const noms = d.noms || {};
  const changements = d.changements || [];
  const corps = [];
  if (d.domaine === "voucher") corps.push(...lignesVoucher(c, changements, noms, textesSaisis, decidee));
  else if (d.domaine === "saison") corps.push(...lignesSaison(changements, noms));
  else {
    const tarifs = [];
    // Le genre d'abord, puis ses champs, puis les tarifs : l'ordre de lecture, pas celui d'écriture.
    const rang = { type: 0, genre: 0, champ: 1, champ_fiche: 1, tarif_genre: 2, regle: 0 };
    for (const [x, i] of changements.map((x, i) => [x, i]).sort((a, b) => (rang[a[0].cible.t] ?? 3) - (rang[b[0].cible.t] ?? 3))) {
      const t = x.cible.t;
      if (t === "type") {
        const nom = (v) => (v ? nomType({ cle: x.cible.cle, nom: v.nom }) : "");
        if (!x.avant) corps.push(phrase(h("strong", null, tr("Nouveau type de partenaire « {nom} »", { nom: nom(x.apres) }))), x.apres.route ? phrase(tr("Trajets par la route (voucher transfert, message au chauffeur)")) : null);
        else {
          corps.push(phrase(h("strong", null, tr("Type de partenaire « {nom} »", { nom: nom(x.avant) }))));
          if (nom(x.avant) !== nom(x.apres)) corps.push(modif(tr("Nom"), nom(x.avant), nom(x.apres)));
          if (x.avant.route !== x.apres.route) corps.push(modif(tr("Trajets par la route"), oui(x.avant.route), oui(x.apres.route)));
        }
      } else if (t === "genre") corps.push(...lignesGenre(x, noms));
      else if (t === "champ" || t === "champ_fiche") corps.push(...lignesChamp(x, noms));
      else if (t === "tarif_genre") tarifs.push([x, i]);
      else if (t === "regle") corps.push(...lignesRegle(c, x, noms, textesSaisis, i, decidee));
    }
    if (tarifs.length) {
      corps.push(h("fieldset", { class: "outil-tarifs" }, h("legend", null, tr("Tarifs rangés dans ce genre")), tarifs.map(([x, i]) => {
        const coche = h("input", { type: "checkbox", checked: textesSaisis.get(`${c.id}:tarif${i}`) !== false, disabled: decidee });
        coche.addEventListener("change", () => textesSaisis.set(`${c.id}:tarif${i}`, coche.checked));
        return h("label", { class: "case" }, coche, " ", (noms.tarifs || {})[x.cible.id] || refP(x.cible.id));
      })));
    }
  }
  if (d.raison) corps.push(h("p", { class: "aide" }, d.raison));
  return corps.filter(Boolean);
}

// `ctx` : { textesSaisis, valider() }.
export function carteOutil(c, { textesSaisis, valider }) {
  poserFeuille();
  const d = c.donnees || {};
  const decidee = c.statut !== "proposee";
  const corps = corpsOutil(c, textesSaisis, decidee);
  if (decidee) return { corps, action: null };
  const autres = (c.avertissements || []).map((a) => AVERTISSEMENTS[a]).filter(Boolean);
  if (autres.length) corps.push(h("ul", { class: "assistant-avertissements" }, autres.map((a) => h("li", null, tr(a)))));
  const ailleurs = autreEntreprise(d);
  const motif = ailleurs ? tr("Ce réglage concerne {nom} : passez dans cette entreprise pour l'appliquer.", { nom: ailleurs }) : refusDroit(d.changements || []);
  if (motif) corps.push(h("p", { class: "aide" }, motif));
  return { corps, action: motif ? null : { libelle: tr("Appliquer"), faire: valider } };
}

// ---- Écrire --------------------------------------------------------------------------------------------------------------------------------
const refusMoteur = (e) => (e === "change" ? tr("Ce réglage a changé depuis la proposition : demandez à l'Assistant de la refaire.") : e === "interdit" ? tr("Ce changement ne peut pas s'appliquer.") : tr(e));
const DANS_REGLAGES = new Set(["type", "genre", "champ_fiche", "ligne", "ajout", "environ", "regle", "voix", "message", "message_champ", "reglage"]);

const ECRITS_HORS_REGLAGES = ["tarif_genre", "saison", "saison_net", "tarif"];
const horodate = () => new Date().toISOString();

// Relit avec la session les lignes qu'une carte va toucher : rien n'est réécrit depuis le cache, une modification faite ailleurs serait
// perdue. Sans réseau, la lecture échoue et rien ne s'écrit.
async function relire(changements) {
  const neuf = await etat.store.charger();
  const ids = new Set(changements.map((x) => x.cible.id).filter(Boolean));
  const poser = (table, cle, vise) => {
    if (!Array.isArray(neuf[table])) return;
    const lus = new Map(neuf[table].filter(vise).map((x) => [x[cle], x]));
    const gardees = (etat.brut[table] || []).filter((x) => !vise(x) || lus.has(x[cle])).map((x) => (vise(x) ? lus.get(x[cle]) : x));
    const connues = new Set(gardees.map((x) => x[cle]));
    etat.brut[table] = [...gardees, ...[...lus.values()].filter((x) => !connues.has(x[cle]))];
  };
  poser("prestations", "id", (x) => ids.has(x.id));
  poser("prestations_nets", "prestation_id", (x) => ids.has(x.prestation_id));
  if (changements.some((x) => x.cible.t === "type")) poser("partenaires", "id", () => true);
  const id = etat.entiteId;
  if ((neuf.reglages_maj || {})[id] !== (etat.brut.reglages_maj || {})[id]) {
    etat.brut.reglages[id] = neuf.reglages[id];
    (etat.brut.reglages_maj ||= {})[id] = neuf.reglages_maj[id];
  }
  rebatirDonnees();
}
// Une ligne relue il y a un instant : changée de nouveau entre-temps, on n'écrase pas, on le dit.
const ecrireLigne = (table, ligne, valeurs) => modifierProtege(table, ligne.id, valeurs, { base: ligne, arbitrer: () => null });
const lectureManquee = (err) => tr("Rien n'a été enregistré : la lecture a échoué ({motif}). Vérifiez la connexion et réessayez.", { motif: err.message });

// Écrit ce que le moteur a calculé : les champs d'abord (le genre les cite), puis les réglages avec le journal, puis les tarifs. Rend
// { ok } seulement quand TOUT est écrit, sinon { ok: false, motif }. Avant les réglages, un échec remet les champs comme ils étaient. Après,
// le même bouton touché de nouveau finit ce qui manque (le moteur saute ce qui est déjà en place). Annulation en plusieurs écritures :
// `journal` (« annulée ») ne part qu'à la fin, `enCours` d'abord.
async function ecrireMonde(resultat, changements, journal, { versionLue, enCours = null }) {
  const { monde: m, faits } = resultat;
  const defaire = [];
  const echec = async (motif) => {
    const restes = [];
    for (const d of defaire.reverse()) await etat.store.enregistrerChamp(d.valeurs).catch(() => restes.push(d.nom));
    return { ok: false, motif: restes.length ? tr("{motif} Ce champ est resté modifié, vérifiez-le dans les réglages : {liste}.", { motif, liste: restes.join(", ") }) : motif };
  };
  const suites = faits.some((x) => ECRITS_HORS_REGLAGES.includes(x.cible.t)) || changements.some((x) => x.cible.t === "type");
  const enDeuxTemps = !!enCours && suites;
  try {
    const defs = await chargerChamps();
    for (const x of faits.filter((y) => y.cible.t === "champ")) {
      const ancien = defs.find((d) => d.objet === x.cible.objet && d.cle === x.cible.cle);
      const neuf = m.champs.find((d) => d.objet === x.cible.objet && d.cle === x.cible.cle);
      const valeurs = { libelle: neuf.libelle, choix: neuf.choix || [], obligatoire: !!neuf.obligatoire, sur_documents: !!neuf.sur_documents, masque_le: neuf.masque_le || null };
      // Ce qu'il faudrait remettre, copié avant d'écrire (la démonstration modifie la ligne en place).
      const avant = ancien && structuredClone({ id: ancien.id, libelle: ancien.libelle, choix: ancien.choix || [], obligatoire: !!ancien.obligatoire, sur_documents: !!ancien.sur_documents, masque_le: ancien.masque_le || null });
      const ecrit = await etat.store.enregistrerChamp(ancien ? { id: ancien.id, ...valeurs } : { objet: neuf.objet, cle: neuf.cle, type: neuf.type, ordre: neuf.ordre, ...valeurs });
      if (avant) defaire.push({ nom: avant.libelle, valeurs: avant });
      else if (ecrit?.id) defaire.push({ nom: neuf.libelle, valeurs: { id: ecrit.id, masque_le: horodate() } });
    }
    // Le journal part avec les réglages, dans la même écriture : la carte sait ensuite où elle en est, sur tous les appareils.
    await enregistrerReglages(noterJournal(m.reglages, enDeuxTemps ? enCours : journal), versionLue);
  } catch (err) {
    return echec(err.message);
  }
  // Ce qui vient d'être écrit vaut tant que la relecture n'est pas arrivée : sans cela, la carte se croirait annulée le temps d'un réseau lent.
  if (faits.some((x) => x.cible.t === "champ")) champsLus = m.champs;
  chargerChamps({ forcer: true }).then((l) => l.length && (champsLus = l));
  const rates = [];
  const essayer = async (nom, f) => {
    try {
      await f();
    } catch (err) {
      rates.push(`${nom} : ${err.message}`);
    }
  };
  const tarifs = new Set(faits.filter((x) => ["tarif_genre", "saison", "tarif"].includes(x.cible.t)).map((x) => x.cible.id));
  for (const id of tarifs) {
    const p = m.prestations.find((x) => x.id === id);
    const champsTarif = faits.filter((x) => x.cible.t === "tarif" && x.cible.id === id).map((x) => x.cible.champ);
    await essayer(p.libelle, () => ecrireLigne("prestations", etat.brut.prestations.find((x) => x.id === id), { ...(champsTarif.length ? Object.fromEntries(champsTarif.map((k) => [k, p[k]])) : { details: p.details }), updated_at: horodate() }));
  }
  for (const id of new Set(faits.filter((x) => x.cible.t === "saison_net").map((x) => x.cible.id))) {
    const { details } = m.nets.find((n) => n.prestation_id === id);
    const ligne = (etat.brut.prestations_nets || []).find((n) => n.prestation_id === id);
    await essayer(tr("Net"), () => (ligne ? ecrireLigne("prestations_nets", ligne, { details }) : enregistrerLie("prestations_nets", "prestation_id", id, { details })));
  }
  // Un type qui devient (ou cesse d'être) « par la route » : les fiches qui le portent suivent, comme depuis l'écran Partenaires. Les types
  // d'avant se lisent sur la carte : à la deuxième tentative, les réglages portent déjà les nouveaux.
  const deTypes = changements.filter((x) => x.cible.t === "type");
  if (deTypes.length) {
    const types = typesPartenaires(m.reglages);
    const anciensTypes = typesPartenaires(appliquer(m, inverse(deTypes)).monde?.reglages || m.reglages);
    for (const p of [...etat.db.partenaires]) {
      if (estApporteur(p)) continue;
      const suivi = suiviCategorie(p, typeDuPartenaire(p, anciensTypes), typeDuPartenaire(p, types));
      if (suivi) await essayer(p.nom, () => modifier("partenaires", p.id, suivi));
    }
  }
  if (rates.length) return { ok: false, motif: tr("Une partie n'a pas été enregistrée ({liste}). Touchez de nouveau le bouton pour finir.", { liste: rates.join(" ; ") }) };
  if (enDeuxTemps) {
    try {
      await enregistrerReglages(noterJournal(reglages(), journal), versionReglages());
    } catch (err) {
      return { ok: false, motif: tr("Une partie n'a pas été enregistrée ({liste}). Touchez de nouveau le bouton pour finir.", { liste: err.message }) };
    }
  }
  return { ok: true };
}

const versionReglages = () => (etat.brut.reglages_maj || {})[etat.entiteId];

// La validation d'une carte de réglage de l'outil. Rend { ok } ou { ok: false, motif }.
export async function appliquerOutil(c, textesSaisis) {
  const d = c.donnees || {};
  const ailleurs = autreEntreprise(d);
  if (ailleurs) return { ok: false, motif: tr("Ce réglage concerne {nom} : passez dans cette entreprise pour l'appliquer.", { nom: ailleurs }) };
  const changements = retouches(c, textesSaisis);
  if (!changements.length) return { ok: false, motif: tr("Plus rien à appliquer : tout a été décoché.") };
  if (texteVide(changements)) return { ok: false, motif: tr("Un texte est vide : écrivez-le ou écartez la carte.") };
  const droit = refusDroit(changements);
  if (droit) return { ok: false, motif: droit };
  let avant;
  try {
    await relire(changements);
    avant = await monde({ frais: true });
  } catch (err) {
    return { ok: false, motif: lectureManquee(err) };
  }
  const r = appliquer(avant, changements);
  if (r.erreur) return { ok: false, motif: refusMoteur(r.erreur) };
  return ecrireMonde(r, changements, { carte: c.id, le: horodate(), changements: pourJournal(changements) }, { versionLue: versionReglages() });
}

// ---- Annuler -------------------------------------------------------------------------------------------------------------------------------
export { noterJournal, changementsAnciens };
export const idMessage = (c) => `perso-${String(c.id).replace(/[^a-z0-9]/gi, "").slice(0, 10)}`;
// Ce que la carte a écrit : le journal (textes retouchés compris), sinon la carte elle-même. Les nets ne sont pas au journal.
function ecritsPar(c) {
  const d = c.donnees || {};
  const entree = entreeJournal(reglages(), c.id);
  if (d.sujet !== "outil") return { entree, changements: entree?.changements || changementsAnciens(d, { nouvelId: idMessage(c) }) };
  const changements = entree?.changements ? [...entree.changements, ...(d.changements || []).filter((x) => x.cible.t === "saison_net")] : d.changements || [];
  return { entree, changements };
}
export function etatDeLaCarte(c) {
  const { entree, changements } = ecritsPar(c);
  // Un message créé par une carte d'avant le journal n'a pas d'identifiant connu : rien n'est affirmé ni proposé.
  if (!changements || (!entree && (c.donnees || {}).sujet === "message" && c.donnees.champ === "nouveau")) return "inconnu";
  if (entree?.annulee) return "annulee";
  const m = mondeLu();
  // Sans le droit des nets, on ne les voit pas : ils ne comptent pas dans l'état.
  const vus = changements.filter((x) => x.cible.t !== "saison_net" || peut("partenaires.nets"));
  // Une annulation commencée et pas finie (réseau) : chaque cible est encore d'un côté ou de l'autre, le bouton la termine.
  if (entree?.annulation_en_cours && vus.every((x) => memeValeur(x.cible, lire(m, x.cible), x.apres) || memeValeur(x.cible, lire(m, x.cible), x.avant))) return "a_finir";
  return etatCarte(m, vus);
}
// Ce que la carte redessinée doit savoir : son état, et si les champs sont lus.
export const signatureOutil = (c) => (c.statut === "validee" ? `${etatDeLaCarte(c)}:${champsLus ? 1 : 0}` : "");
const attendChamps = (c) => (c.donnees?.changements || []).some((x) => GENRES_AVEC_CHAMPS.includes(x.cible.t));

export function suiteOutil(c, { redessiner }) {
  if (c.statut !== "validee") return null;
  poserFeuille();
  const d = c.donnees || {};
  if (autreEntreprise(d)) return null;
  if (!champsLus && attendChamps(c)) {
    preparer().then(() => redessiner(c));
    return null;
  }
  const lien = d.sujet === "outil" ? { type: ["#/partenaires", N_("Voir les partenaires")], genre: ["#/tarifs", N_("Voir les tarifs")], champ: null, voucher: ["#/atelier", N_("Voir les vouchers")], automatisme: ["#/automatismes", N_("Voir mes automatismes")], saison: ["#/tarifs", N_("Voir les tarifs")] }[d.domaine] : null;
  const e = etatDeLaCarte(c);
  if (e === "inconnu") return null;
  const liens = lien ? h("p", { class: "agent-suite-liens" }, h("a", { href: lien[0] }, tr(lien[1]))) : null;
  if (e === "annulee") return h("p", { class: "agent-suite-liens" }, tr("Revenu comme avant."));
  if (e === "changee") return h("div", null, h("p", { class: "aide" }, tr("Modifié depuis : pour revenir en arrière, passez par l'écran du réglage.")), liens);
  const { changements } = ecritsPar(c);
  if (!changements || refusDroit(changements)) return liens;
  return h("div", { class: "outil-suite" }, e === "a_finir" ? h("p", { class: "argent-alerte" }, tr("L'annulation n'est pas terminée.")) : null, h("div", { class: "actions gauche" }, h("button", { type: "button", class: "secondaire", onclick: () => annulerOutil(c).then(() => redessiner(c)) }, tr("Annuler le changement"))), liens);
}

function questionAnnulation(changements) {
  const types = changements.filter((x) => x.cible.t === "type" && !x.avant).map((x) => x.cible.cle);
  const n = etat.db.partenaires.filter((p) => types.includes(p.groupe)).length;
  if (n) return pluriel(n, N_("Revenir comme avant ? {n} partenaire rangé dans ce type repasse dans « Autres »."), N_("Revenir comme avant ? {n} partenaires rangés dans ce type repassent dans « Autres »."));
  const genres = changements.filter((x) => x.cible.t === "genre" && !x.avant).map((x) => x.cible.cle);
  const r = (etat.db.reservations || []).filter((x) => genres.includes((x.details || {}).genre)).length;
  if (r) return pluriel(r, N_("Revenir comme avant ? {n} réservation de ce genre reste, sans genre."), N_("Revenir comme avant ? {n} réservations de ce genre restent, sans genre."));
  if (changements.some((x) => x.cible.t === "champ" && !x.avant)) return tr("Revenir comme avant ? Le nouveau champ est masqué : les valeurs déjà saisies restent gardées.");
  return tr("Revenir comme avant ce changement ?");
}

export async function annulerOutil(c) {
  const { changements } = ecritsPar(c);
  if (!changements) return;
  const droit = refusDroit(changements);
  if (droit) return void toast(droit, true);
  if (!(await confirmer(questionAnnulation(changements), tr("Annuler le changement"), false, tr("Garder")))) return;
  try {
    let avant;
    try {
      await relire(changements);
      avant = await monde({ frais: true });
    } catch (err) {
      return void toast(lectureManquee(err), true);
    }
    const arriere = inverse(changements);
    const r = appliquer(avant, arriere);
    if (r.erreur) return void toast(r.erreur === "change" ? tr("Ce réglage a été modifié depuis : revenez en arrière depuis l'écran du réglage.") : refusMoteur(r.erreur), true);
    const le = horodate();
    const fait = await ecrireMonde(r, arriere, { carte: c.id, le, annulee: true }, { versionLue: versionReglages(), enCours: { carte: c.id, le, changements: pourJournal(changements), annulation_en_cours: true } });
    if (!fait.ok) return void toast(fait.motif, true);
    toast(tr("Changement annulé."));
  } catch (err) {
    toast(err.message, true);
  }
}

// ---- L'aperçu du voucher tel qu'il sortira ------------------------------------------------------------------------------------------------
async function voirVoucher(c, textesSaisis) {
  const d = c.donnees;
  const { modele, portee } = d.changements[0].cible;
  const r = appliquer(await monde(), retouches(c, textesSaisis));
  if (r.erreur) return void toast(refusMoteur(r.erreur), true);
  const regl = r.monde.reglages;
  let disposition = coucheDe(regl, modele);
  if (portee.type !== "entreprise") disposition = fusionner(disposition, coucheDe(regl, modele, portee));
  const langue = (regl.voucher || {}).langue === "fr" ? "fr" : "en";
  // La même feuille à l'échelle que dans l'atelier.
  const taxi = estTaxi(regl);
  const { zone } = apercuA4(() => exempleAtelier(regl, modele, { portee, langue, disposition, defs: champsLus || [], taxi }));
  zone.classList.add("outil-apercu");
  modal(tr(NOMS_MODELES[modele]), h("div", { class: "modal-corps" }, h("p", { class: "aide" }, tr("Exemple avec des données fictives.")), zone), { large: true, protege: false });
  requestAnimationFrame(() => ajusterBooking(zone));
}
