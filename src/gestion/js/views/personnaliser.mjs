// « Personnaliser » : le seul endroit où l'agence range ses écrans (menu, Aujourd'hui, listes et vues, formulaires, noms des statuts).
// La même fenêtre s'ouvre depuis l'écran concerné. Deux portées : l'entreprise (reglages.ecrans, pour qui règle l'entreprise) et la personne,
// sur cet appareil, qui passe devant. Chaque partie montre un aperçu avant d'enregistrer et sait revenir « comme au départ ».
import { etat, reglages, peut, moduleActif, modeTaxi, modeExcursions, enregistrerReglages, resumes, naviguer, poserGarde, entiteActive } from "../etat.mjs";
import { h, champ, modal, confirmer, toast, icone } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { STATUTS, CHEZ_NOUS, SUR_PLACE } from "../calc.mjs";
import { STATUTS_RESERVATION } from "../operations-calc.mjs";
import { STATUTS_DEMANDE } from "../demandes-site-calc.mjs";
import { FAMILLES, UNITES, libelleUnite } from "../partenaires-calc.mjs";
import { typesPartenaires, nomType } from "../types-partenaires-calc.mjs";
import { lireEntreprise, lirePerso, ecrirePerso, disposerMenu, ordreBlocs, BLOCS_COTE, ENTREES_FIXES } from "../ecrans-calc.mjs";
import { NOMS_LISTES, colonnesDe, choisirColonnes, trisDe, vuesDe, choisirVue, poserDans, nouvelId } from "../ecrans-listes-calc.mjs";
import { FORMULAIRES, nettoyerRegles, LONGUEUR_NOM_CHAMP } from "../ecrans-formulaires-calc.mjs";
import { contexteListes, cleListe, chargerStyleEcrans } from "./ecrans-listes.mjs";
import { chargerChamps } from "./champs.mjs";

const admin = () => peut("reglages.ecrire");
const copie = (x) => structuredClone(x ?? {});
const egal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const LONGUEUR_NOM_ECRAN = 24;
const LONGUEUR_NOM_STATUT = 30;
const LONGUEUR_NOM_VUE = 30;

// Les réglages de l'entreprise s'écrivent avec la version lue à l'ouverture : si quelqu'un d'autre a enregistré entre-temps, on le dit.
const versionDe = () => ({ v: (etat.brut.reglages_maj || {})[etat.entiteId] });
async function ecrireCouche(portee, transformer, version) {
  if (portee === "entreprise") {
    const ecrans = transformer(copie(reglages().ecrans));
    const suite = { ...reglages(), ecrans };
    if (!Object.keys(ecrans).length) delete suite.ecrans;
    await enregistrerReglages(suite, version.v);
    version.v = (etat.brut.reglages_maj || {})[etat.entiteId];
  } else if (!ecrirePerso(transformer(copie(lirePerso())))) toast(tr("Ce navigateur refuse de garder le réglage : il vaudra jusqu'à la fermeture de l'onglet."), true);
}
const coucheDe = (portee) => copie(portee === "entreprise" ? lireEntreprise() : lirePerso());

// ---- Briques -------------------------------------------------------------------------------------------------------------------------
const fleche = (libelle, sens, inactif, faire, cle) =>
  h("button", { type: "button", class: "secondaire", "data-ordre": cle, "data-geste": sens < 0 ? "haut" : "bas", "aria-label": sens < 0 ? tr("Monter « {libelle} »", { libelle }) : tr("Descendre « {libelle} »", { libelle }), disabled: inactif, onclick: faire },
    (() => { const i = icone("chevron", 18); if (sens < 0) i.classList.add("ec-haut"); return i; })());
function deplacer(liste, i, sens) {
  const j = i + sens;
  if (j >= 0 && j < liste.length) [liste[i], liste[j]] = [liste[j], liste[i]];
}
const fleches = (liste, i, libelle, apres, cle) => h("span", { class: "ec-ordre" }, fleche(libelle, -1, i === 0, () => (deplacer(liste, i, -1), apres(cle, "haut")), cle), fleche(libelle, 1, i === liste.length - 1, () => (deplacer(liste, i, 1), apres(cle, "bas")), cle));
const caseACocher = (texte, coche, surChangement, { inactif = false, id = null } = {}) =>
  h("label", { class: "ec-case" }, h("input", { type: "checkbox", id, checked: coche, disabled: inactif, onchange: (e) => surChangement(e.target.checked) }), h("span", null, texte));
const groupe = (titre, lignes, vide = null) => h("div", { class: "ec-groupe", role: "group", "aria-label": titre }, h("h3", null, titre), lignes.length ? h("ul", { class: "ec-lignes" }, lignes) : h("p", { class: "aide" }, vide || tr("Rien ici.")));
const choix = (id, libelle, options, valeur, surChangement) => {
  const s = h("select", { id, "aria-label": libelle, onchange: () => surChangement(s.value) }, options.map(([v, t, off]) => h("option", { value: v, disabled: off || null }, t)));
  s.value = valeur;
  return s;
};

// Le squelette commun : portée, contenu redessinable, aperçu, « Enregistrer » et « Comme au départ ».
//   charger(portee) → état de travail ; dessiner(etat, { change, redessiner }) → nœuds ; apercu(etat) → nœud
//   enregistrer(couche, etat) → couche ; oublier(couche) → couche (« comme au départ ») ; dejaPerso() : un réglage personnel existe déjà
function editeur({ charger, dessiner, apercu, enregistrer, oublier, dejaPerso = () => false, sansPerso = false, apres, verifier = () => "" }) {
  chargerStyleEcrans();
  const version = versionDe();
  let portee = sansPerso ? "entreprise" : admin() && !dejaPerso() ? "entreprise" : "perso";
  let travail = charger(portee);
  let modifie = false;
  const contenu = h("div", { class: "ec-editeur" });
  const zoneApercu = h("div", { class: "ec-apercu", "aria-live": "polite" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const majApercu = () => zoneApercu.replaceChildren(h("h3", null, tr("Aperçu")), apercu(travail));
  const change = () => {
    modifie = true;
    erreur.textContent = "";
    majApercu();
  };
  const redessiner = (cle, geste) => {
    const actif = document.activeElement && contenu.contains(document.activeElement) ? document.activeElement.id : "";
    contenu.replaceChildren(...dessiner(travail, { change, redessiner, portee }).filter(Boolean));
    if (cle) {
      const b = contenu.querySelector(`[data-ordre="${cle}"][data-geste="${geste}"]`);
      const autre = contenu.querySelector(`[data-ordre="${cle}"][data-geste="${geste === "haut" ? "bas" : "haut"}"]`);
      (b && !b.disabled ? b : autre || b)?.focus();
    } else if (actif) contenu.querySelector(`#${CSS.escape(actif)}`)?.focus();
    majApercu();
  };
  const radios = () => {
    if (sansPerso) return h("p", { class: "aide" }, tr("Ce réglage vaut pour toute l'entreprise {nom}.", { nom: entiteActive().nom }));
    if (!admin()) return h("p", { class: "aide" }, tr("Ce réglage vaut pour vous, sur cet appareil."));
    const radio = (v, t) => h("label", { class: "case" }, h("input", { type: "radio", name: "ec-portee", value: v, checked: portee === v, onchange: async () => {
      if (modifie && !(await confirmer(tr("Changer de portée sans enregistrer ?"), tr("Changer"), false, tr("Rester")))) return void (portees.querySelector(`input[value="${portee}"]`).checked = true);
      portee = v;
      travail = charger(portee);
      modifie = false;
      redessiner();
      majNote();
    } }), h("span", null, t));
    return h("fieldset", { class: "ec-portee" }, h("legend", null, tr("Pour qui")), radio("entreprise", tr("Toute l'entreprise {nom}", { nom: entiteActive().nom })), radio("perso", tr("Moi seulement, sur cet appareil")));
  };
  const portees = radios();
  const note = h("p", { class: "aide", role: "status" });
  const majNote = () => {
    note.textContent = !sansPerso && portee === "entreprise" && dejaPerso() ? tr("Vous avez un réglage à vous sur cet appareil : il passe devant celui de l'entreprise, ici.") : "";
    note.hidden = !note.textContent;
  };
  const finir = (message) => {
    modifie = false;
    toast(message);
    apres();
  };
  const bouton = h("button", { type: "button", class: "principal", onclick: async () => {
    const refus = verifier(travail);
    if (refus) return (erreur.textContent = refus);
    bouton.disabled = true;
    try {
      // « Moi seulement » se compare à ce que l'entreprise montre : revenu au même, le réglage personnel s'efface ; différent, il est écrit
      // en entier, même s'il ressemble à l'affichage de départ (il doit passer devant celui de l'entreprise).
      const commeEntreprise = portee === "perso" ? egal(travail, charger("entreprise")) : null;
      await ecrireCouche(portee, (c) => enregistrer(c, travail, { portee, commeEntreprise }), version);
      finir(tr("Enregistré."));
    } catch (err) {
      erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message });
    }
    bouton.disabled = false;
  } }, tr("Enregistrer"));
  const depart = h("button", { type: "button", class: "secondaire ec-depart", onclick: async () => {
    const question = portee === "perso" ? tr("Retirer votre réglage de cet appareil et reprendre celui de l'entreprise ?") : tr("Revenir à l'affichage de départ pour toute l'entreprise ?");
    if (!(await confirmer(question, tr("Comme au départ")))) return;
    try {
      await ecrireCouche(portee, oublier, version);
      travail = charger(portee);
      redessiner();
      finir(tr("Remis comme au départ."));
    } catch (err) {
      erreur.textContent = tr("Enregistrement impossible : {message}", { message: err.message });
    }
  } }, tr("Comme au départ"));
  redessiner();
  majNote();
  const noeud = h("div", { class: "ec-editeur" }, portees, note, contenu, zoneApercu, erreur, h("div", { class: "ec-actions" }, depart, bouton));
  return { noeud, contenu, modifie: () => modifie, portee: () => portee, travail: () => travail, version, redessiner };
}

// ---- Menu et barre du bas -----------------------------------------------------------------------------------------------------------
function editeurMenu(apres) {
  const base = window.G_COQUE.menuDeDepart();
  const entrees = [...base.principales, ...base.autres.flatMap((g) => g.items), ...(base.reglages ? [base.reglages] : [])];
  const par = new Map(entrees.map((e) => [e.cle, e]));
  const connu = (c) => par.has(c);
  const nomDe = (c) => (par.get(c) || {}).defaut || (par.get(c) || {}).libelle || c;
  const depart = { haut: base.principales.map((e) => e.cle), plus: base.autres.flatMap((g) => g.items.map((e) => e.cle)) };
  const barreDepart = [base.barre[0], base.barre[1], base.barre[3]];

  const charger = (portee) => {
    const couche = coucheDe(portee);
    const menu = couche.menu || (portee === "perso" ? lireEntreprise().menu : null) || {};
    const barre = couche.barre || (portee === "perso" ? lireEntreprise().barre : null) || barreDepart;
    const d = disposerMenu(base, { ...menu, masques: [] });
    const masques = (menu.masques || []).filter((c) => connu(c) && !ENTREES_FIXES.includes(c));
    const sans = (l) => l.filter((c) => !masques.includes(c));
    return { haut: sans(d.principales.map((e) => e.cle)), plus: sans(d.autres.flatMap((g) => g.items.map((e) => e.cle))), masques, noms: { ...(menu.noms || {}) }, barre: barreDepart.map((x, i) => (barre[i] === "" ? "" : connu(barre[i]) ? barre[i] : x)) };
  };
  const nom = (t, c) => (t.noms[c] || "").trim() || nomDe(c);
  const PLACES = () => [["haut", tr("En haut")], ["plus", tr("Dans « Plus »")], ["masques", tr("Masqué")]];

  const dessiner = (t, { change, redessiner }) => {
    const champNom = (c) => h("input", { type: "text", id: `ec-nom-${c}`, value: t.noms[c] || "", maxlength: LONGUEUR_NOM_ECRAN, placeholder: tr("Renommer"), "aria-label": tr("Autre nom pour « {libelle} »", { libelle: nomDe(c) }), oninput: (e) => { if (e.target.value) t.noms[c] = e.target.value; else delete t.noms[c]; change(); } });
    const ligne = (liste, place) => liste.map((c, i) =>
      h("li", { class: place === "masques" ? "ec-eteint" : null, "data-entree": c },
        place === "masques" ? null : fleches(liste, i, nomDe(c), (k, g) => (change(), redessiner(k, g)), c),
        h("span", { class: "ec-nom" }, nomDe(c)),
        champNom(c),
        choix(`ec-place-${c}`, tr("Place de « {libelle} »", { libelle: nomDe(c) }), PLACES().map(([v, x]) => [v, x, v === "masques" && ENTREES_FIXES.includes(c)]), place, (v) => {
          liste.splice(liste.indexOf(c), 1);
          t[v].push(c);
          change();
          redessiner();
        })));
    const options = [["", tr("Rien")], ...[...depart.haut, ...depart.plus].map((c) => [c, nom(t, c)])];
    return [
      h("p", { class: "aide" }, tr("Un écran masqué reste ouvert par la recherche et par les liens. Aujourd'hui et Réglages ne se masquent pas.")),
      groupe(tr("En haut du menu"), ligne(t.haut, "haut")),
      groupe(tr("Dans « Plus »"), ligne(t.plus, "plus")),
      t.masques.length ? groupe(tr("Masqués"), ligne(t.masques, "masques")) : null,
      base.reglages ? groupe(tr("Toujours à leur place"), [h("li", null, h("span", { class: "ec-nom" }, nomDe("reglages")), champNom("reglages"))]) : null,
      h("div", { class: "ec-groupe", role: "group", "aria-label": tr("Barre du bas au téléphone") }, h("h3", null, tr("Barre du bas au téléphone")),
        h("p", { class: "aide" }, tr("« Dire » reste au milieu et « Plus » à la fin.")),
        h("div", { class: "grille-form" }, [[0, tr("Première place")], [1, tr("Deuxième place")], [2, tr("Quatrième place")]].map(([i, libelle]) =>
          champ(libelle, choix(`ec-barre-${i}`, libelle, options, t.barre[i] || "", (v) => {
            // La même entrée ne prend pas deux places : l'autre se libère.
            if (v) t.barre.forEach((x, j) => x === v && j !== i && (t.barre[j] = ""));
            t.barre[i] = v;
            change();
            redessiner();
          }))))),
    ];
  };

  const apercu = (t) => h("div", null,
    h("ul", { class: "ec-menu-apercu ec-deux" },
      t.haut.map((c) => h("li", null, nom(t, c))),
      h("li", { class: "ec-trait" }),
      base.reglages ? h("li", null, nom(t, "reglages")) : null,
      h("li", { class: "ec-titre" }, tr("Plus")),
      t.plus.map((c) => h("li", null, nom(t, c)))),
    h("div", { class: "ec-barre-apercu" }, [t.barre[0], t.barre[1], "dire", t.barre[2], "plus"].filter(Boolean).map((c) => h("span", null, c === "dire" ? tr("Dire") : c === "plus" ? tr("Plus") : nom(t, c)))));

  const enregistrer = (couche, t, { portee, commeEntreprise }) => {
    const sortie = { ...couche };
    if (portee === "perso") {
      if (commeEntreprise) return (delete sortie.menu, delete sortie.barre, sortie);
      sortie.menu = { haut: t.haut, plus: t.plus, masques: t.masques, noms: Object.fromEntries(Object.entries(t.noms).map(([c, v]) => [c, String(v).trim()]).filter(([, v]) => v)) };
      sortie.barre = t.barre;
      return sortie;
    }
    const avant = couche.menu || {};
    // Les écrans que cette personne ne voit pas gardent ce qui était réglé pour eux.
    const gardes = (l) => (l || []).filter((c) => !connu(c));
    const noms = Object.fromEntries([...Object.entries(avant.noms || {}).filter(([c]) => !connu(c)), ...Object.entries(t.noms).map(([c, v]) => [c, String(v).trim()]).filter(([, v]) => v)]);
    const range = !egal(t.haut, depart.haut) || !egal(t.plus, depart.plus) || t.masques.length || gardes(avant.haut).length || gardes(avant.plus).length || gardes(avant.masques).length;
    const menu = { ...(range ? { haut: [...t.haut, ...gardes(avant.haut)], plus: [...t.plus, ...gardes(avant.plus)], masques: [...t.masques, ...gardes(avant.masques)] } : {}), ...(Object.keys(noms).length ? { noms } : {}) };
    if (Object.keys(menu).length) sortie.menu = menu;
    else delete sortie.menu;
    if (!egal(t.barre, barreDepart)) sortie.barre = t.barre;
    else delete sortie.barre;
    return sortie;
  };
  return editeur({ charger, dessiner, apercu, enregistrer, apres, oublier: (c) => (delete c.menu, delete c.barre, c), dejaPerso: () => !!(lirePerso().menu || lirePerso().barre) });
}

// ---- Aujourd'hui ----------------------------------------------------------------------------------------------------------------------
function blocsPossibles() {
  const agence = !modeExcursions();
  const argent = peut("finances.voir") && !modeTaxi();
  const cote = [
    agence ? ["prepare", tr("Préparé pour vous")] : null,
    moduleActif("demandes_site") ? ["demandes", tr("Demandes du site")] : null,
    ["afaire", tr("À faire")],
    moduleActif("reservations") ? ["locations", tr("Locations en cours")] : null,
  ].filter(Boolean);
  const autres = [
    moduleActif("commissions") ? ["commissions", tr("Commissions à demander (dans « À faire »)")] : null,
    argent ? ["boucler", tr("Avant de boucler le mois")] : null,
    argent ? ["encaisse", tr("Encaissé aujourd'hui")] : null,
    argent ? ["aencaisser", tr("À encaisser")] : null,
    !agence && moduleActif("reservations") ? ["feuille", tr("Bouton « Feuille du jour »")] : null,
  ].filter(Boolean);
  return { cote, autres };
}

function editeurAccueil(apres) {
  const { cote, autres } = blocsPossibles();
  const titres = new Map([...cote, ...autres]);
  const charger = (portee) => {
    const a = coucheDe(portee).accueil || (portee === "perso" ? lireEntreprise().accueil : null) || {};
    return { ordre: ordreBlocs(a).filter((b) => cote.some(([c]) => c === b)), masques: [...(a.masques || [])], depart: a.depart === "afaire" ? "afaire" : "jour" };
  };
  const montrer = (t, b, oui) => (t.masques = oui ? t.masques.filter((x) => x !== b) : [...t.masques.filter((x) => x !== b), b]);
  const dessiner = (t, { change, redessiner }) => [
    h("p", { class: "aide" }, modeExcursions() ? tr("La journée reste toujours à sa place. Réglez ce qui l'entoure.") : tr("Les voyages restent toujours à leur place. Réglez ce qui les entoure.")),
    groupe(tr("La colonne « À faire », dans l'ordre"), t.ordre.map((b, i) => h("li", { class: t.masques.includes(b) ? "ec-eteint" : null, "data-bloc": b },
      fleches(t.ordre, i, titres.get(b), (k, g) => (change(), redessiner(k, g)), b),
      h("span", { class: "ec-nom" }, titres.get(b)),
      caseACocher(tr("Montrer"), !t.masques.includes(b), (oui) => (montrer(t, b, oui), change(), redessiner()), { id: `ec-bloc-${b}` })))),
    autres.length ? groupe(tr("Le reste de l'écran"), autres.map(([b, titre]) => h("li", { class: t.masques.includes(b) ? "ec-eteint" : null, "data-bloc": b }, h("span", { class: "ec-nom" }, titre), caseACocher(tr("Montrer"), !t.masques.includes(b), (oui) => (montrer(t, b, oui), change(), redessiner()), { id: `ec-bloc-${b}` })))) : null,
    h("div", { class: "grille-form" }, champ(tr("Au téléphone, ouvrir sur"), choix("ec-depart", tr("Au téléphone, ouvrir sur"), [["jour", modeExcursions() ? tr("Journée") : tr("Voyages")], ["afaire", tr("À faire")]], t.depart, (v) => ((t.depart = v), change())))),
  ];
  const apercu = (t) => {
    const vus = [...t.ordre, ...autres.map(([b]) => b)].filter((b) => !t.masques.includes(b));
    return h("ul", { class: "ec-menu-apercu" }, h("li", { class: "ec-titre" }, modeExcursions() ? tr("Journée") : tr("Voyages")), h("li", { class: "ec-trait" }), vus.length ? vus.map((b) => h("li", null, titres.get(b))) : h("li", null, tr("Rien d'autre.")));
  };
  const enregistrer = (couche, t, { portee, commeEntreprise }) => {
    if (portee === "perso") {
      if (commeEntreprise) delete couche.accueil;
      else couche.accueil = { ordre: t.ordre, masques: t.masques, depart: t.depart };
      return couche;
    }
    const avant = (couche.accueil || {}).masques || [];
    const masques = [...t.masques.filter((b) => titres.has(b)), ...avant.filter((b) => !titres.has(b))];
    const ordreDepart = BLOCS_COTE.filter((b) => cote.some(([c]) => c === b));
    const a = { ...(egal(t.ordre, ordreDepart) ? {} : { ordre: t.ordre }), ...(masques.length ? { masques } : {}), ...(t.depart === "afaire" ? { depart: "afaire" } : {}) };
    if (Object.keys(a).length) couche.accueil = a;
    else delete couche.accueil;
    return couche;
  };
  return editeur({ charger, dessiner, apercu, enregistrer, apres, oublier: (c) => (delete c.accueil, c), dejaPerso: () => !!lirePerso().accueil });
}

// ---- Listes et vues --------------------------------------------------------------------------------------------------------------------
const listesOuvertes = () => ["dossiers", "clients", ...(moduleActif("partenaires") && peut("partenaires.lire") ? ["partenaires", "tarifs"] : []), ...(moduleActif("reservations") ? ["reservations"] : []), ...(moduleActif("trajets") && peut("partenaires.lire") ? ["trajets"] : [])];
const exempleDe = (liste) => {
  if (liste === "dossiers") { const r = resumes()[0]; return r ? { r } : null; }
  if (liste === "clients") { const c = etat.db.clients.find((x) => !x.nom_seul); return c ? { c } : null; }
  return { partenaires: etat.db.partenaires[0], tarifs: etat.db.prestations[0], reservations: etat.db.reservations[0], trajets: etat.db.trajets[0] }[liste] || null;
};

function editeurListe(liste, { apres, filtres = null }) {
  const cx = contexteListes();
  const spec = colonnesDe(liste, cx);
  const par = new Map(spec.map((c) => [c.cle, c]));
  const cartes = liste === "reservations";
  const tris = trisDe(liste, cx);
  const reglageDe = (portee) => ((coucheDe(portee).listes || {})[liste]) || (portee === "perso" ? (lireEntreprise().listes || {})[liste] : null) || {};
  const charger = (portee) => {
    const conf = reglageDe(portee);
    return { colonnes: choisirColonnes(spec, conf).map((c) => c.cle), tri: conf.tri && tris.some((x) => x.cle === conf.tri.cle) ? conf.tri.cle : "", inverse: !!(conf.tri && conf.tri.sens < 0) };
  };
  const depart = choisirColonnes(spec, {}).map((c) => c.cle);
  const ligne = (t, c, i, { change, redessiner }) => {
    const montre = i !== null;
    return h("li", { class: montre ? null : "ec-eteint", "data-colonne": c.cle },
      montre ? fleches(t.colonnes, i, c.titre, (k, g) => (change(), redessiner(k, g)), c.cle) : null,
      h("span", { class: "ec-nom" }, c.titre, c.fixe ? h("small", null, tr("Toujours montrée.")) : null),
      caseACocher(tr("Montrer"), montre, (oui) => { if (oui) t.colonnes.push(c.cle); else t.colonnes.splice(t.colonnes.indexOf(c.cle), 1); change(); redessiner(); }, { inactif: !!c.fixe, id: `ec-col-${c.cle.replace(":", "-")}` }));
  };
  const dessiner = (t, outils) => [
    h("p", { class: "aide" }, cartes ? tr("Ce que chaque réservation montre en plus, sous le service.") : tr("Au téléphone, chaque ligne garde son dessin : les colonnes ajoutées s'affichent dessous, les colonnes retirées restent.")),
    groupe(cartes ? tr("Lignes ajoutées, dans l'ordre") : tr("Colonnes montrées, dans l'ordre"), t.colonnes.map((k, i) => ligne(t, par.get(k), i, outils))),
    groupe(tr("Non montrées"), spec.filter((c) => !t.colonnes.includes(c.cle)).map((c) => ligne(t, c, null, outils))),
    cartes ? null : h("div", { class: "grille-form" },
      champ(tr("Tri à l'ouverture"), choix("ec-tri", tr("Tri à l'ouverture"), [["", tr("Comme d'habitude")], ...tris.map((x) => [x.cle, x.titre])], t.tri, (v) => ((t.tri = v), outils.change()))),
      caseACocher(tr("Trier dans l'autre sens"), t.inverse, (v) => ((t.inverse = v), outils.change()), { id: "ec-inverse" })),
  ];
  const apercu = (t) => {
    const x = exempleDe(liste);
    const vues = t.colonnes.map((k) => par.get(k));
    if (cartes) return h("p", null, vues.length ? vues.map((c) => (x && c.texte(x) ? tr("{champ} : {valeur}", { champ: c.titre, valeur: c.texte(x) }) : c.titre)).join(" · ") : tr("Rien en plus."));
    return h("table", { class: "ec-table-apercu" }, h("thead", null, h("tr", null, vues.map((c) => h("th", { scope: "col" }, c.titre)))), h("tbody", null, h("tr", null, vues.map((c) => h("td", null, (c.extra && x && c.texte(x)) || "…")))));
  };
  const enregistrer = (couche, t, { portee, commeEntreprise }) => {
    if (portee === "perso") return poserDans(couche, "listes", liste, commeEntreprise ? null : { colonnes: t.colonnes, connues: spec.map((c) => c.cle), tri: { cle: t.tri, sens: t.inverse ? -1 : 1 } });
    const avant = ((couche.listes || {})[liste]) || {};
    const inconnues = (l) => (l || []).filter((k) => !par.has(k));
    const colonnes = [...t.colonnes, ...inconnues(avant.colonnes)];
    const conf = {
      ...(egal(t.colonnes, depart) && !inconnues(avant.colonnes).length ? {} : { colonnes, connues: [...new Set([...spec.map((c) => c.cle), ...(avant.connues || [])])] }),
      ...(t.tri ? { tri: { cle: t.tri, sens: t.inverse ? -1 : 1 } } : {}),
    };
    return poserDans(couche, "listes", liste, Object.keys(conf).length ? conf : null);
  };
  // Enregistrer (ou remettre au départ) quitte la vue choisie : sinon elle garderait ses colonnes devant et rien ne semblerait changer.
  const fini = (o) => {
    if (!(o && o.vues)) choisirVue(cleListe(), liste, "");
    apres(o);
  };
  const ed = editeur({ charger, dessiner, apercu, enregistrer, apres: fini, oublier: (c) => poserDans(c, "listes", liste, null), dejaPerso: () => !!(lirePerso().listes || {})[liste] });

  // Les vues nommées : ce que l'écran montre (filtres, tri, colonnes), rappelé d'un toucher.
  const vuesZone = h("div", { class: "ec-groupe ec-vues-gestion", role: "group", "aria-label": tr("Vues enregistrées") });
  const changerVues = async (portee, suite, message) => {
    try {
      await ecrireCouche(portee, (c) => poserDans(c, "vues", liste, suite((c.vues || {})[liste] || [])), ed.version);
      toast(message);
      dessinerVues();
      apres({ vues: true });
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  // La vue telle que l'écran et l'éditeur la montrent en ce moment.
  const vueDuMoment = () => {
    const t = ed.travail();
    const { tri: triEcran, ...f } = filtres || {};
    return { filtres: f, tri: triEcran && triEcran.cle ? triEcran : t.tri ? { cle: t.tri, sens: t.inverse ? -1 : 1 } : null, colonnes: [...t.colonnes], connues: spec.map((c) => c.cle) };
  };
  function dessinerVues() {
    const vues = vuesDe(liste);
    const nom = h("input", { type: "text", id: "ec-vue-nom", maxlength: LONGUEUR_NOM_VUE, placeholder: tr("Départs de la semaine…") });
    const garder = () => {
      const n = nom.value.trim();
      if (!n) return toast(tr("Donnez un nom à la vue."), true);
      if (vuesDe(liste).some((v) => v.nom.toLowerCase() === n.toLowerCase())) return toast(tr("Une vue porte déjà ce nom."), true);
      const vue = { id: nouvelId(), nom: n, ...vueDuMoment() };
      choisirVue(cleListe(), liste, vue.id);
      changerVues(ed.portee(), (l) => [...l, vue], tr("Vue enregistrée."));
    };
    nom.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), garder()));
    vuesZone.replaceChildren(
      h("h3", null, tr("Vues enregistrées")),
      vues.length ? h("ul", { class: "ec-lignes" }, vues.map((v) => {
        const mienne = v.portee === "perso" || admin();
        const champNom = h("input", { type: "text", value: v.nom, maxlength: LONGUEUR_NOM_VUE, disabled: !mienne, "aria-label": tr("Nom de la vue « {nom} »", { nom: v.nom }), onchange: (e) => {
          const n = e.target.value.trim();
          if (!n) return void (e.target.value = v.nom);
          changerVues(v.portee, (l) => l.map((x) => (x.id === v.id ? { ...x, nom: n } : x)), tr("Vue renommée."));
        } });
        return h("li", { "data-vue": v.id }, champNom, h("span", { class: "tag" }, v.portee === "perso" ? tr("moi") : tr("entreprise")),
          mienne && filtres ? h("button", { type: "button", class: "lien", "aria-label": tr("Remplacer « {libelle} » par l'écran actuel", { libelle: v.nom }), onclick: async () => {
            if (!(await confirmer(tr("La vue « {nom} » prendra les filtres, le tri et les colonnes d'en ce moment.", { nom: v.nom }), tr("Remplacer")))) return;
            choisirVue(cleListe(), liste, v.id);
            changerVues(v.portee, (l) => l.map((x) => (x.id === v.id ? { id: x.id, nom: x.nom, ...vueDuMoment() } : x)), tr("Vue enregistrée."));
          } }, tr("Remplacer")) : null,
          mienne ? h("button", { type: "button", class: "lien danger-texte", "aria-label": tr("Supprimer « {libelle} »", { libelle: v.nom }), onclick: async () => {
            if (!(await confirmer(tr("Supprimer la vue « {nom} » ? Les données ne changent pas.", { nom: v.nom }), tr("Supprimer"), true))) return;
            choisirVue(cleListe(), liste, "");
            changerVues(v.portee, (l) => l.filter((x) => x.id !== v.id), tr("Vue supprimée."));
          } }, tr("Supprimer")) : null);
      })) : h("p", { class: "aide" }, tr("Aucune vue pour l'instant.")),
      filtres ? h("div", { class: "ec-champ" }, champ(tr("Garder ce que l'écran montre (filtres, tri, colonnes) sous ce nom"), nom), h("div", null, h("button", { type: "button", class: "secondaire", onclick: garder }, tr("Enregistrer la vue"))))
        : h("p", { class: "aide" }, tr("Pour créer une vue, réglez les filtres sur la liste puis touchez « Personnaliser » là-bas.")));
  }
  dessinerVues();
  ed.noeud.insertBefore(vuesZone, ed.contenu);
  return ed;
}

// ---- Formulaires ------------------------------------------------------------------------------------------------------------------------
const formulairesOuverts = () => ["client", "dossier", ...(moduleActif("partenaires") ? ["partenaire", "tarif"] : []), ...(moduleActif("reservations") ? ["reservation"] : [])];
function choixDe(form, cle) {
  const r = reglages();
  const listes = r.listes || {};
  if (cle === "civilite") return (listes.civilites || []).map((x) => [x, tr(x)]);
  if (cle === "type") return typesPartenaires(r).map((t) => [t.cle, nomType(t)]);
  if (cle === "reglement") return [[CHEZ_NOUS, tr("Chez nous : le client règle l'agence")], [SUR_PLACE, tr("Sur place : le client paie le prestataire")]];
  if (cle === "famille") return FAMILLES.map(([v, l]) => [v, tr(l)]);
  if (cle === "unite") return Object.keys(UNITES).filter(Boolean).map((k) => [k, libelleUnite(k)]);
  if (cle === "pays") return (listes.pays || []).map((x) => [x, x]);
  if (cle === "type_document") return [["devis", tr("Un devis")], ["facture", tr("Directement une facture")]];
  if (cle === "partenaire" && form === "reservation") return etat.db.partenaires.filter((p) => p.actif !== false).map((p) => [p.id, p.nom]);
  return [];
}

function editeurFormulaire(form, apres) {
  const def = FORMULAIRES[form];
  const charger = () => {
    const conf = (lireEntreprise().formulaires || {})[form] || {};
    return Object.fromEntries(def.champs.map((c) => [c.cle, { ...(conf[c.cle] || {}) }]));
  };
  const dessiner = (t, { change, redessiner }) => [
    h("p", { class: "aide" }, tr("« Obligatoire » est exigé dans ces formulaires. L'Assistant, WhatsApp et l'import peuvent créer une fiche sans le champ. Un champ masqué qui porte déjà une valeur reste visible sur cette fiche.")),
    h("ul", { class: "ec-lignes" }, def.champs.map((c) => {
      const r = t[c.cle];
      const nom = tr(c.nom);
      let defaut = null;
      if (c.defaut) {
        const options = c.defaut === "choix" ? choixDe(form, c.cle) : null;
        const libelle = tr("Valeur de départ de « {libelle} »", { libelle: nom });
        defaut = options
          ? choix(`ec-def-${c.cle}`, libelle, [["", tr("Valeur de départ habituelle")], ...options], options.some(([v]) => v === r.defaut) ? r.defaut : "", (v) => ((r.defaut = v), change()))
          : h("input", { type: "text", inputmode: c.defaut === "nombre" ? "numeric" : null, id: `ec-def-${c.cle}`, value: r.defaut || "", placeholder: tr("Valeur de départ"), "aria-label": libelle, oninput: (e) => ((r.defaut = c.defaut === "nombre" ? e.target.value.replace(/[^0-9]/g, "") : e.target.value), change()) });
      }
      return h("li", { class: `ec-champ${r.masque ? " ec-eteint" : ""}`, "data-champ": c.cle },
        h("span", { class: "ec-nom" }, nom, c.fixe ? h("small", null, tr("Toujours affiché. {raison}", { raison: tr(c.fixe) })) : null),
        h("div", { class: "ec-champ-options" },
          h("input", { type: "text", id: `ec-lib-${c.cle}`, value: r.nom || "", maxlength: LONGUEUR_NOM_CHAMP, placeholder: tr("Renommer"), "aria-label": tr("Autre nom pour « {libelle} »", { libelle: nom }), oninput: (e) => ((r.nom = e.target.value), change()) }),
          c.fixe ? null : caseACocher(tr("Masquer"), !!r.masque, (v) => ((r.masque = v), v && (r.requis = false), change(), redessiner()), { id: `ec-masque-${c.cle}` }),
          caseACocher(tr("Obligatoire"), !!r.requis, (v) => ((r.requis = v), change()), { id: `ec-requis-${c.cle}`, inactif: !!r.masque }),
          defaut));
    })),
  ];
  const apercu = (t) => h("ul", { class: "ec-menu-apercu" }, def.champs.filter((c) => !t[c.cle].masque).map((c) => {
    const r = t[c.cle];
    const nom = (r.nom || "").trim() || tr(c.nom);
    const valeur = r.defaut ? ((c.defaut === "choix" ? choixDe(form, c.cle) : []).find(([v]) => v === r.defaut) || [])[1] || r.defaut : "";
    return h("li", null, r.requis ? tr("{libelle} (obligatoire)", { libelle: nom }) : nom, valeur ? ` = ${valeur}` : "");
  }));
  const enregistrer = (couche, t) => poserDans(couche, "formulaires", form, Object.keys(nettoyerRegles(form, t)).length ? nettoyerRegles(form, t) : null);
  return editeur({ charger, dessiner, apercu, enregistrer, apres, oublier: (c) => poserDans(c, "formulaires", form, null), sansPerso: true });
}

// ---- Statuts : les noms seulement ----------------------------------------------------------------------------------------------------
function famillesStatuts() {
  return [
    ["dossier", tr("Dossiers"), STATUTS],
    moduleActif("reservations") ? ["reservation", tr("Réservations"), STATUTS_RESERVATION] : null,
    moduleActif("demandes_site") ? ["demande", tr("Demandes du site"), STATUTS_DEMANDE] : null,
  ].filter(Boolean);
}
function editeurStatuts(apres) {
  const familles = famillesStatuts();
  const charger = () => {
    const s = lireEntreprise().statuts || {};
    return Object.fromEntries(familles.map(([f]) => [f, { ...(s[f] || {}) }]));
  };
  const nom = (t, f, code, libelle) => (t[f][code] || "").trim() || tr(libelle);
  const dessiner = (t, { change }) => [
    h("p", { class: "aide" }, tr("Seul le nom change : un dossier soldé renommé « Payé » reste soldé, et les calculs ne bougent pas. Les factures, les vouchers et l'Assistant gardent les noms d'origine.")),
    ...familles.map(([f, titre, codes]) => groupe(titre, Object.entries(codes).map(([code, libelle]) => h("li", { "data-statut": code },
      h("span", { class: "ec-nom" }, tr(libelle)),
      h("input", { type: "text", id: `ec-st-${f}-${code}`, value: t[f][code] || "", maxlength: LONGUEUR_NOM_STATUT, placeholder: tr("Renommer"), "aria-label": tr("Autre nom pour « {libelle} »", { libelle: tr(libelle) }), oninput: (e) => ((t[f][code] = e.target.value), change()) }))))),
  ];
  const apercu = (t) => h("div", null, familles.map(([f, , codes]) => h("p", { class: "ec-pastilles" }, Object.entries(codes).map(([code, libelle]) => h("span", null, nom(t, f, code, libelle))))));
  // Deux statuts au même nom ne se distingueraient plus à l'écran.
  const verifier = (t) => {
    for (const [f, , codes] of familles) {
      const vus = new Set();
      for (const [code, libelle] of Object.entries(codes)) {
        const n = nom(t, f, code, libelle).toLowerCase();
        if (vus.has(n)) return tr("Deux statuts porteraient le même nom « {nom} ».", { nom: nom(t, f, code, libelle) });
        vus.add(n);
      }
    }
    return "";
  };
  const enregistrer = (couche, t) => {
    const statuts = { ...(couche.statuts || {}) };
    for (const [f] of familles) {
      const x = Object.fromEntries(Object.entries(t[f]).map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v));
      if (Object.keys(x).length) statuts[f] = x;
      else delete statuts[f];
    }
    if (Object.keys(statuts).length) couche.statuts = statuts;
    else delete couche.statuts;
    return couche;
  };
  return editeur({ charger, dessiner, apercu, enregistrer, verifier, apres, oublier: (c) => (delete c.statuts, c), sansPerso: true });
}

// ---- Fenêtres ouvertes depuis un écran ------------------------------------------------------------------------------------------------
function fenetre(titre, ed) {
  return modal(titre, h("div", { class: "modal-corps" }, ed.noeud), { large: true, protege: false, retenue: { attend: ed.modifie, demander: () => confirmer(tr("Fermer sans enregistrer ?"), tr("Fermer sans enregistrer"), true, tr("Continuer")) } });
}
export async function ouvrirListe(liste, { filtres = null, apres = () => {}, surVues = () => {} } = {}) {
  await chargerChamps();
  let fermer = () => {};
  // Créer ou supprimer une vue laisse la fenêtre ouverte ; « Enregistrer » la ferme.
  const ed = editeurListe(liste, { filtres, apres: (o) => (o && o.vues ? surVues() : (fermer(), apres())) });
  fermer = fenetre(tr("Personnaliser : {nom}", { nom: tr(NOMS_LISTES[liste]) }), ed);
}
export function ouvrirFormulaire(form, apres = () => {}) {
  let fermer = () => {};
  const ed = editeurFormulaire(form, () => (fermer(), apres()));
  fermer = fenetre(tr("Personnaliser : {nom}", { nom: tr(FORMULAIRES[form].nom) }), ed);
}

// ---- L'écran « Personnaliser » --------------------------------------------------------------------------------------------------------
const PARTIES = [["menu", N_("Menu")], ["accueil", N_("Aujourd'hui")], ["listes", N_("Listes")], ["formulaires", N_("Formulaires"), true], ["statuts", N_("Statuts"), true]];
export async function vuePersonnaliser() {
  chargerStyleEcrans();
  await chargerChamps();
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const parties = PARTIES.filter(([, , reserve]) => !reserve || admin());
  const partie = parties.some(([k]) => k === params.get("s")) ? params.get("s") : "menu";
  const listes = listesOuvertes();
  const formulaires = formulairesOuverts();
  const liste = listes.includes(params.get("l")) ? params.get("l") : listes[0];
  const formulaire = formulaires.includes(params.get("f")) ? params.get("f") : formulaires[0];
  const adresse = (p) => `#/personnaliser?${new URLSearchParams(p)}`;
  // Après un enregistrement, l'écran se redessine : le menu et les noms suivent.
  let courant = null;
  const apres = (o) => (o && o.vues ? null : naviguer(location.hash));
  courant = partie === "menu" ? editeurMenu(apres) : partie === "accueil" ? editeurAccueil(apres) : partie === "listes" ? editeurListe(liste, { apres }) : partie === "formulaires" ? editeurFormulaire(formulaire, apres) : editeurStatuts(apres);
  const garde = () => courant.modifie();
  poserGarde(garde);
  const selecteur = partie === "listes"
    ? champ(tr("Quelle liste"), choix("ec-liste", tr("Quelle liste"), listes.map((l) => [l, tr(NOMS_LISTES[l])]), liste, (v) => naviguer(adresse({ s: "listes", l: v }))))
    : partie === "formulaires"
      ? champ(tr("Quel formulaire"), choix("ec-formulaire", tr("Quel formulaire"), formulaires.map((f) => [f, tr(FORMULAIRES[f].nom)]), formulaire, (v) => naviguer(adresse({ s: "formulaires", f: v }))))
      : null;
  return h("div", { class: "ec-ecran", "data-titre": tr("Personnaliser") },
    h("h1", null, tr("Personnaliser")),
    h("p", { class: "sous" }, tr("Rangez l'outil à votre façon. Rien ne se perd : « Comme au départ » défait chaque réglage.")),
    h("nav", { class: "ec-onglets", "aria-label": tr("Ce que vous personnalisez") }, parties.map(([k, l]) => h("button", { type: "button", "aria-pressed": String(k === partie), onclick: () => naviguer(adresse({ s: k })) }, tr(l)))),
    selecteur,
    courant.noeud);
}
