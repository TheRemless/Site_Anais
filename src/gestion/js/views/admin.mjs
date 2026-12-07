// Administration : entreprises et accès des utilisateurs. Réservée à l'administration de l'organisation.
// Lot D (17.11.2026) : inviter une personne, lien de mot de passe, supprimer un compte, langue d'une autre personne, Administrateur calculé.
import { libelleAdmin, LIBELLE_ADMIN_NEUTRE } from "../noms-calc.mjs";
import { etat, nomRole, descriptionRole, estSuperAdmin, creerEntite, modifierEntite, organisation, modifierOrganisation, definirAcces, modifierProfil, naviguer, inserer, modifier, supprimer, invitation, installerClient, reglerContexteClient, partagerClients, changerEntite } from "../etat.mjs";
import { DEPENDANCES, completerReglages, PERMISSIONS } from "../defauts.mjs";
import { droitsProposes, droitsDuRole, droitsRetires } from "../droits.mjs";
import { accesChoisis, messageInvitation as messageInvitationDe, messageLien, objetLien, HEURES_LIEN, languesDuCompte, patchLangue } from "../compte-calc.mjs";
import { h, champ, modal, toast, confirmer, icone, saisie, erreurChamp, focusPremiereErreur } from "../ui.mjs";
import { vide, plierSections, listeClientsPlateforme } from "./commun.mjs";
import { tr, N_, LANGUES, pluriel } from "../i18n.mjs";
import { MODELES, MODELE_DEFAUT } from "../modeles-metier.mjs";
import { DEFAUTS_ORGANISATION, indicatifDuPays, indicatifValide } from "../defauts-organisation.mjs";
import { PAYS, LOCALES_PROPOSEES, devisesProposees, localeDuPays, propositionsDuPays, exempleDeFormat } from "../pays.mjs";
import { contexteOrg } from "../contexte-org.mjs";
import { sectionOptionsEditeur } from "./options-organisation.mjs";
import { sectionDonnees } from "./donnees-conservation.mjs";
import { NOM_MAX, ACTIVITES, activite, modeleDeLActivite, codeLibre, erreursEntreprise, deviseProposee, rolePropose, resumeRole, droitsOuverts, nettoyer, refusCreation, codePris, adresseConnue, emailPlausible, etatInvitation } from "../admin-calc.mjs";
import { formatDate, formatHeure } from "../contexte-org.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";

// Contrôle d'un champ à sa sortie, sans déplacer la page sous un clic en cours : un message d'erreur qui apparaît pendant l'appui
// pousserait le bouton visé et le clic tomberait à côté. Pendant un appui, le contrôle attend que le doigt ou la souris se lève.
let appui = false;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => (appui = true), true);
  document.addEventListener("pointerup", () => setTimeout(() => (appui = false), 0), true);
  document.addEventListener("pointercancel", () => (appui = false), true);
}
const apresAppui = (fn) => {
  if (!appui) return fn();
  const fin = () => (document.removeEventListener("click", fin, true), document.removeEventListener("pointercancel", fin, true), setTimeout(fn, 0));
  document.addEventListener("click", fin, true);
  document.addEventListener("pointercancel", fin, true);
};

// Feuille de l'écran (fenêtres « Nouvelle entreprise » et « Inviter une personne »), chargée une fois, comme import.css.
const feuilleAdmin = () => {
  if (typeof document === "undefined" || document.getElementById("feuille-admin")) return;
  document.head.append(h("link", { id: "feuille-admin", rel: "stylesheet", href: new URL("css/admin.css", document.baseURI).href }));
};

// Les refus d'invitation nomment le rôle d'administration comme l'organisation (L6).
const messageInvitation = (code) => messageInvitationDe(code, organisation());

const PORTEES = [
  ["toute", N_("Tous les dossiers de l'entreprise")],
  ["mes_dossiers", N_("Seulement les dossiers dont la personne est responsable ou qu'elle a créés")],
];

// MR-04, R398-01 : les droits des modules que l'entreprise n'a pas (option non prise comme Banque ou WhatsApp, module éteint comme
// Salaires) ne sont ni proposés ni nommés ; l'écran simple des vouchers seulement à l'entreprise qui s'en sert. Un droit déjà posé reste.
function droitsVisibles(entite, role = {}) {
  // Un rôle « tous droits » porte toute la liste (calculée) : il ne compte pas comme un usage réel d'un module.
  const posePar = (r) => !r.tous_droits && (r.permissions || []);
  const utilise = (code) => (posePar(role) || []).includes(code) || etat.brut.roles.some((r) => r.entite_id === entite.id && (posePar(r) || []).includes(code));
  const contexte = { reglages: completerReglages((etat.brut.reglages || {})[entite.id]), publieSite: entite.publie_site, options: (organisation() || {}).options };
  return droitsOuverts(droitsProposes(fonctionnementDe(entite)), contexte, utilise).filter((p) => p.code !== "vouchers.seul" || utilise(p.code));
}
// Fonctionnement d'une entreprise (sur_mesure, excursions, taxi) d'après ses réglages, même quand ce n'est pas l'entreprise ouverte.
const fonctionnementDe = (entite) => completerReglages((etat.brut.reglages || {})[entite.id]).fonctionnement;

// La description du rôle « Éditeur » créé avec l'entreprise parle de devis : chaque entreprise lit la sienne.
const DESCRIPTION_EDITEUR = {
  excursions: N_("Clients, dossiers, factures, vouchers et paiements. Ni réglages ni suppression."),
  taxi: N_("Clients, dossiers et vouchers. Ni réglages ni suppression."),
};
const descriptionAffichee = (entite, r) => (r.systeme && r.nom === "Éditeur" && DESCRIPTION_EDITEUR[fonctionnementDe(entite)] ? tr(DESCRIPTION_EDITEUR[fonctionnementDe(entite)]) : descriptionRole(r));

// Éditeur d'un rôle : nom, portée et une case à cocher par droit, avec leurs dépendances.
// Seuls les droits qui servent dans l'entreprise du rôle sont proposés ; un droit déjà posé et masqué reste dans « choisis » et s'enregistre tel quel.
function roleModal(entite, role, apres) {
  const proposes = droitsVisibles(entite, role);
  const nouveau = !role.id;
  // L'Administrateur a tous les droits, calculés (migration 38) : ses cases sont toutes cochées et ne se décochent pas.
  const verrou = !!role.tous_droits || (role.systeme && role.nom === "Administrateur");
  const nom = h("input", { id: "rl-nom", value: role.nom || "", required: true, disabled: role.systeme });
  const description = h("input", { id: "rl-desc", value: role.description || "" });
  const portee = h("select", { id: "rl-portee", disabled: verrou }, PORTEES.map(([v, l]) => h("option", { value: v }, tr(l))));
  portee.value = role.portee || "toute";
  const choisis = new Set(verrou ? droitsDuRole({ ...role, tous_droits: true }) : role.permissions || []);
  const cases = new Map();
  const majCases = () => cases.forEach((c, code) => (c.checked = choisis.has(code)));
  // Décocher un droit retire aussi ceux qui en dépendent : on le dit tout de suite (audit n° 40, « vouchers.seul » partait en silence).
  const aussiRetires = h("p", { class: "bandeau-info", role: "status", hidden: true });
  const libelleDroit = (code) => tr((PERMISSIONS.find((p) => p.code === code) || { libelle: code }).libelle);
  const basculer = (code, coche) => {
    if (coche) {
      choisis.add(code);
      (DEPENDANCES[code] || []).forEach((d) => choisis.add(d));
      aussiRetires.hidden = true;
    } else {
      choisis.delete(code);
      const partis = [];
      for (const [autre, requis] of Object.entries(DEPENDANCES)) if (requis.includes(code) && choisis.has(autre)) (choisis.delete(autre), partis.push(autre));
      aussiRetires.textContent = partis.length ? tr("Retiré aussi, car il en dépend : {liste}.", { liste: partis.map(libelleDroit).join(", ") }) : "";
      aussiRetires.hidden = !partis.length;
    }
    majCases();
  };
  const groupes = [...new Set(proposes.map((p) => p.groupe))];
  const blocs = groupes.map((g) =>
    h(
      "fieldset",
      null,
      h("legend", null, tr(g)),
      proposes.filter((p) => p.groupe === g).map((p) => {
        const c = h("input", { type: "checkbox", id: `perm-${p.code}`, disabled: verrou, onchange: (e) => basculer(p.code, e.target.checked) });
        cases.set(p.code, c);
        return h("div", null, h("label", { class: "case", for: `perm-${p.code}` }, c, tr(p.libelle)), p.aide ? h("p", { class: "aide decale" }, tr(p.aide)) : null);
      })
    )
  );
  majCases();
  const fermer = modal(
    nouveau ? tr("Nouveau rôle pour {nom}", { nom: entite.nom }) : tr("Rôle « {nom} »", { nom: role.nom }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          const valeurs = { nom: nom.value.trim(), description: description.value.trim(), portee: portee.value, permissions: [...choisis] };
          if (etat.brut.roles.some((r) => r.entite_id === entite.id && r.id !== role.id && r.nom.toLowerCase() === valeurs.nom.toLowerCase())) return toast(tr("Ce nom de rôle existe déjà."), true);
          // Un rôle déjà donné qui perd des droits : la confirmation les nomme, l'écran simple en premier (audit n° 40).
          const retires = nouveau ? [] : droitsRetires(role.permissions, valeurs.permissions);
          if (retires.length) {
            const n = etat.brut.membres.filter((m) => m.role_id === role.id).length;
            const ecranSimple = retires.some((p) => p.code === "vouchers.seul");
            const texte = [
              tr("Le rôle « {nom} » perd : {liste}.", { nom: nomRole(role), liste: retires.map((p) => tr(p.libelle)).join(" ; ") }),
              ecranSimple ? tr("Sans l'écran simple, la personne passe à l'outil complet, dans la langue de son compte.") : "",
              n ? pluriel(n, N_("Cela s'applique tout de suite à la personne qui a ce rôle."), N_("Cela s'applique tout de suite aux {n} personnes qui ont ce rôle.")) : "",
            ].filter(Boolean).join(" ");
            if (!(await confirmer(texte, tr("Retirer ces droits"), true))) return;
          }
          try {
            if (nouveau) await inserer("roles", { ...valeurs, entite_id: entite.id, systeme: false });
            else await modifier("roles", role.id, valeurs);
            fermer();
            toast(tr("Rôle enregistré. Il s'applique tout de suite."));
            apres();
          } catch (err) {
            toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
          }
        },
      },
      champ(tr("Nom du rôle"), nom),
      champ(tr("Description"), description, tr("Pour s'y retrouver dans la liste.")),
      champ(tr("Dossiers visibles"), portee, verrou ? tr("L'administrateur a tous les droits, ce rôle n'est pas modifiable.") : null),
      verrou ? h("p", { class: "aide" }, tr("Tous les droits, calculés : un droit ajouté plus tard à l'outil arrive seul dans ce rôle, sans rien régler.")) : h("p", { class: "aide" }, tr("Chaque case ajoute un droit. Un droit en suppose d'autres : « modifier » coche automatiquement « voir ».")),
      aussiRetires,
      ...blocs,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), verrou ? null : h("button", { type: "submit", class: "principal" }, tr("Enregistrer le rôle")))
    ),
    { large: true }
  );
}

// Fuseaux proposés pour l'organisation : la liste du navigateur (ou une liste courte s'il ne la donne pas), plus le fuseau actuel.
const FUSEAUX_COURTS = ["UTC", "Europe/Zurich", "Europe/Paris", "Europe/Lisbon", "Europe/London", "Europe/Madrid", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "America/Toronto", "America/Mexico_City", "America/Sao_Paulo", "Pacific/Auckland", "Asia/Singapore", "Asia/Makassar", "Australia/Sydney"];
const fuseaux = (actuel = "") => {
  const liste = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : FUSEAUX_COURTS;
  return [...new Set(liste.concat(FUSEAUX_COURTS, actuel ? [actuel] : []))].sort();
};
// Le fuseau d'un pays (V-15) : le seul du pays, sinon celui de la liste courte. Un navigateur qui ne sait pas le dire laisse le fuseau affiché.
const fuseauDuPays = (code) => {
  try {
    const l = new Intl.Locale("und", { region: code });
    const zones = (typeof l.getTimeZones === "function" ? l.getTimeZones() : l.timeZones) || [];
    return zones.length === 1 ? zones[0] : zones.find((z) => FUSEAUX_COURTS.includes(z)) || "";
  } catch {
    return "";
  }
};
// Pays proposés (lot L4) : nom dans la langue de l'outil, indicatif entre parenthèses.
const nomPays = (code) => {
  try {
    return new Intl.DisplayNames([document.documentElement.lang || "en"], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
};
// « français (France) » : la langue et le pays d'un format, dans la langue de l'outil.
const nomLocale = (l) => {
  try {
    return new Intl.DisplayNames([document.documentElement.lang || "en"], { type: "language", languageDisplay: "standard" }).of(l) || l;
  } catch {
    return l;
  }
};
const entiteDevise = () => ((etat.db && etat.db.reglages) || {}).devise || "";
// Ce qu'« Enregistrer » écrit pour le pays et l'indicatif : seulement ce qui a changé par rapport à la ligne lue. Un champ laissé tel quel
// n'est jamais réécrit, donc jamais remis à null (R375-06). Un pays choisi sans indicatif tapé prend l'indicatif du pays.
const champsOrganisationModifies = (o, saisie) => {
  const patch = {};
  const pays = String(saisie.pays || "").trim();
  if (pays !== String(o.pays || "")) patch.pays = pays || null;
  const indicatif = indicatifValide(String(saisie.indicatif || "")) || (pays !== String(o.pays || "") ? indicatifDuPays(pays) : "") || "";
  if (indicatif !== String(o.indicatif || "") && (indicatif || String(saisie.indicatif || "").trim() === "")) patch.indicatif = indicatif || null;
  return patch;
};
// Le pays enregistré reste proposé même s'il n'est pas dans la liste (posé par l'éditeur) : « Enregistrer » sans rien toucher le garde (R375-06).
const optionsPays = (actuel) => [...new Set([...Object.keys(PAYS), ...(actuel ? [actuel] : [])])]
  .map((c) => ({ code: c, nom: PAYS[c] ? `${nomPays(c)} (${PAYS[c].indicatif})` : nomPays(c) })).sort((a, b) => a.nom.localeCompare(b.nom));

// Organisation (migration 42) : le client du logiciel. Son administrateur règle le nom, le fuseau des rappels et la langue de départ des comptes.
function blocOrganisation(rafraichir) {
  const o = organisation();
  if (!o) return null;
  const nom = h("input", { id: "org-nom", value: o.nom || "", required: true });
  const fuseau = h("select", { id: "org-fuseau" }, ...fuseaux(o.fuseau).map((z) => h("option", { value: z }, z)));
  fuseau.value = o.fuseau || DEFAUTS_ORGANISATION.fuseau;
  const langue = h("select", { id: "org-langue" }, ...LANGUES.map((l) => h("option", { value: l.code }, l.nom)));
  langue.value = o.langue || "en";
  // Migration 44 : le libellé du rôle d'administration (« Administratrice générale »), seulement quand la base a la colonne.
  const libelleRole = "libelle_admin" in o ? h("input", { id: "org-libelle-admin", value: o.libelle_admin || "", maxlength: 60, placeholder: tr(LIBELLE_ADMIN_NEUTRE) }) : null;
  // Migration 157 : pays et indicatif, seulement quand la base a les colonnes. L'indicatif complète les numéros de partenaires écrits
  // sans indicatif (liens WhatsApp et d'appel). Choisir un pays propose son indicatif.
  const avecPays = "pays" in o && "indicatif" in o;
  const pays = avecPays ? h("select", { id: "org-pays" }, h("option", { value: "" }, tr("Choisir")), ...optionsPays(o.pays).map((p) => h("option", { value: p.code }, p.nom))) : null;
  const indicatif = avecPays ? h("input", { id: "org-indicatif", value: o.indicatif || "", maxlength: 5, inputmode: "tel", pattern: "\\+[1-9][0-9]{0,3}" }) : null;
  // Lot V0 (V-04) : la façon d'écrire les montants et les dates, partout dans l'outil et sur les documents. Choisir un pays la propose.
  const format = avecPays ? h("select", { id: "org-format" }, ...[...new Set([...LOCALES_PROPOSEES, contexteOrg().locale])].sort().map((l) => h("option", { value: l }, nomLocale(l)))) : null;
  const deviseOrg = avecPays ? h("select", { id: "org-devise" }, h("option", { value: "" }, tr("Choisir")), ...devisesProposees(o.devise).map((d) => h("option", { value: d }, d))) : null;
  const exempleFormat = h("output", { class: "aide", id: "org-format-exemple", for: "org-format org-devise" });
  const montrerFormat = () => (exempleFormat.textContent = tr("Exemple : {exemple}", { exemple: exempleDeFormat(format.value, deviseOrg.value || entiteDevise()) }));
  if (format) {
    format.value = contexteOrg().locale;
    deviseOrg.value = o.devise || "";
    for (const s of [format, deviseOrg]) s.addEventListener("change", montrerFormat);
    montrerFormat();
  }
  if (pays) {
    pays.value = o.pays || "";
    pays.addEventListener("change", () => (indicatif.value = indicatifDuPays(pays.value) || indicatif.value));
    // Revenir au pays enregistré rend le format enregistré : un format choisi à la main ne se perd pas dans un aller-retour.
    pays.addEventListener("change", () => ((format.value = pays.value === (o.pays || "") ? contexteOrg().locale : localeDuPays(pays.value, langue.value)), montrerFormat()));
    indicatif.placeholder = contexteOrg().indicatif || "+…";
  }
  return h(
    "section",
    null,
    h("h2", null, tr("Organisation")),
    h("p", { class: "aide" }, tr("L'organisation regroupe vos entreprises et votre équipe. Personne en dehors d'elle ne voit vos données.")),
    h(
      "form",
      {
        class: "formulaire",
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            if (indicatif && indicatif.value.trim() && !indicatifValide(indicatif.value)) throw new Error(tr("Indicatif à écrire avec le plus, par exemple +41."));
            await modifierOrganisation({ nom: nom.value.trim(), fuseau: fuseau.value, langue: langue.value, ...(libelleRole ? { libelle_admin: libelleRole.value } : {}) });
            if (pays) {
              const patch = champsOrganisationModifies(o, { pays: pays.value, indicatif: indicatif.value });
              // Comme le pays : seulement ce qui a changé. Sans format enregistré, celui affiché est le format par défaut, jamais écrit seul.
              if (format.value !== contexteOrg().locale) patch.locale = format.value;
              if (deviseOrg.value !== String(o.devise || "")) patch.devise = deviseOrg.value || null;
              if (Object.keys(patch).length) await modifier("organisations", o.id, patch);
            }
            toast(tr("Organisation enregistrée."));
            rafraichir();
          } catch (err) {
            toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
            // Le nom, le fuseau ou la langue ont pu partir avant l'erreur (deux écritures) : le formulaire relit ce qui est en base.
            if (pays) rafraichir();
          }
        },
      },
      champ(tr("Nom de l'organisation"), nom),
      champ(tr("Fuseau horaire"), fuseau, tr("Les rappels partent à l'heure de ce fuseau, changements d'heure compris.")),
      champ(tr("Langue de départ"), langue, tr("Langue de l'interface pour les nouveaux comptes. Chacun peut ensuite choisir la sienne.")),
      pays ? champ(tr("Pays"), pays) : null,
      indicatif ? champ(tr("Indicatif téléphonique"), indicatif, tr("Ajouté aux numéros de partenaires écrits sans indicatif, pour les liens d'appel et de messagerie. Les numéros des clients ne sont jamais complétés.")) : null,
      format ? h("div", { class: "champ" }, h("label", { for: "org-format" }, tr("Montants et dates")), format, exempleFormat, h("p", { class: "aide" }, tr("Le même format partout : écrans, devis, factures et vouchers. Un document déjà envoyé le suit aussi."))) : null,
      deviseOrg ? champ(tr("Devise proposée"), deviseOrg, tr("Pour une nouvelle entreprise. La devise d'une entreprise se change dans ses Réglages.")) : null,
      libelleRole ? champ(tr("Nom du rôle d'administration"), libelleRole, tr("Affiché à côté du nom des personnes qui administrent l'organisation. Vide : « {neutre} ».", { neutre: tr(LIBELLE_ADMIN_NEUTRE) })) : null,
      h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))
    )
  );
}

// Nouvelle entreprise (MR-13) : le nom, ce que vend l'entreprise (avec ce que cela change), la devise. Aucun terme interne : le code de
// l'entreprise est calculé depuis le nom et jamais montré. Chaque champ dit son erreur sous lui, à la sortie du champ puis à l'envoi ;
// le bouton n'est jamais grisé : s'il manque quelque chose, l'envoi le dit au champ concerné. Une clé d'envoi tirée à l'ouverture rend
// la création idempotente en base (migration 230) : double clic, Entrée répétée ou renvoi après une coupure donnent une seule entreprise.
export function nouvelleEntiteModal(apres = () => {}) {
  feuilleAdmin();
  const o = organisation() || {};
  const entites = etat.brut.entites || [];
  // Première entreprise : le nom de l'organisation, sauf s'il est déjà pris.
  const nomDepart = !entites.length && o.nom && !entites.some((x) => x.nom === o.nom) ? String(o.nom).slice(0, NOM_MAX) : "";
  const nom = saisie(h("input", { id: "ne-nom", maxlength: NOM_MAX, value: nomDepart, required: true, "aria-required": "true", "data-autofocus": true }), "nom");
  const devise = h("select", { id: "ne-devise", required: true, "aria-required": "true" }, h("option", { value: "" }, tr("Choisir")), ...devisesProposees(o.devise).map((d) => h("option", { value: d }, d)));
  devise.value = deviseProposee({ organisation: o, entites, reglages: etat.brut.reglages || {}, proposees: devisesProposees(o.devise) });
  const cle = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : null;
  // Ce que vend l'entreprise : quatre choix, aucun coché d'office. L'aperçu dit ce que le choix met en place.
  const groupe = "ne-activite";
  const libelles = ACTIVITES.map((a) => h("label", { class: "case ne-choix", for: `ne-activite-${a.id}` }, h("input", { type: "radio", name: groupe, id: `ne-activite-${a.id}`, value: a.id }), h("span", { class: "ne-choix-texte" }, h("strong", null, tr(a.titre)), h("span", null, tr(a.exemple)))));
  const radios = libelles.map((l) => l.querySelector("input"));
  const apercu = h("div", { class: "ne-apercu", "aria-live": "polite" });
  const choix = h(
    "fieldset",
    { class: "ne-activites", id: "ne-activite", tabindex: "-1" },
    h("legend", null, tr("Ce que vend cette entreprise")),
    h("div", { class: "ne-grille" }, libelles)
  );
  const activiteChoisie = () => (radios.find((r) => r.checked) || {}).value || "";
  const montrerApercu = () => {
    const a = activite(activiteChoisie());
    apercu.replaceChildren(...(a ? [h("p", { class: "ne-apercu-titre" }, tr("Ce qui sera prêt à l'ouverture")), h("ul", null, a.apercu.map((t) => h("li", null, tr(t))))] : [h("p", { class: "aide" }, tr("Choisissez une activité pour voir ce qui sera prêt. Vous pourrez tout changer ensuite dans Réglages."))]));
  };
  const bandeau = h("p", { class: "bandeau-erreur", role: "alert", hidden: true });
  const valeurs = () => ({ nom: nom.value, activite: activiteChoisie(), devise: devise.value });
  // Erreur d'un champ, montrée seulement après qu'on l'a quitté (ou à l'envoi) : rien de rouge pendant la frappe.
  const vus = new Set();
  const cible = { nom, activite: radios[0], devise };
  const verifier = (champs = vus) => {
    const err = erreursEntreprise(valeurs(), entites);
    for (const k of Object.keys(cible)) erreurChamp(k === "activite" ? choix : cible[k], champs.has(k) && err[k] ? tr(err[k]) : null);
    // R398-13 : l'erreur du groupe est aussi reliée à chaque choix, qu'un lecteur d'écran l'entende sur le bouton radio lui-même.
    const erreurActivite = champs.has("activite") && err.activite;
    radios.forEach((r) => (erreurActivite ? (r.setAttribute("aria-describedby", `${choix.id}-erreur`), r.setAttribute("aria-invalid", "true")) : (r.removeAttribute("aria-describedby"), r.removeAttribute("aria-invalid"))));
    return err;
  };
  nom.addEventListener("blur", () => (vus.add("nom"), apresAppui(() => verifier())));
  nom.addEventListener("input", () => vus.has("nom") && verifier());
  devise.addEventListener("change", () => (vus.add("devise"), verifier()));
  radios.forEach((r) => r.addEventListener("change", () => (vus.add("activite"), montrerApercu(), verifier())));
  montrerApercu();
  let envoi = null;
  const fermer = modal(
    tr("Nouvelle entreprise"),
    h(
      "form",
      {
        class: "modal-corps",
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          // Un seul envoi à la fois : un second clic ou une seconde touche Entrée attendent le premier.
          if (envoi) return envoi;
          const err = verifier(new Set(["nom", "activite", "devise"]));
          ["nom", "activite", "devise"].forEach((k) => vus.add(k));
          if (Object.keys(err).length) {
            focusPremiereErreur(e.target);
            return;
          }
          bandeau.hidden = true;
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            bandeau.textContent = tr("Pas de connexion : rien n'est créé. Vos réponses restent là, recommencez quand le réseau revient.");
            bandeau.hidden = false;
            return;
          }
          envoi = (async () => {
            // R398-07 : le nom part nettoyé (contrôle, direction, largeur nulle), comme il s'imprimera sur les devis.
            const n = nettoyer(nom.value);
            const options = { modele: modeleDeLActivite(activiteChoisie()), devise: devise.value, cle };
            try {
              // R398-11 : un code pris entre-temps (autre onglet) relance avec un suffixe tiré au hasard, trois fois au plus, même clé.
              let e2 = null;
              for (let essai = 0; !e2; essai++) {
                try {
                  e2 = await creerEntite(n, essai ? codeLibre(n, etat.brut.entites, Math.random().toString(36).slice(2)) : codeLibre(n, etat.brut.entites), options);
                } catch (err) {
                  if (!codePris(err) || essai >= 2) throw err;
                }
              }
              fermer();
              toast(tr("« {nom} » est créée et ouverte. L'accueil dit ce qu'il reste à régler.", { nom: n }));
              apres(e2);
            } catch (err) {
              const reseau = !err.code && /fetch|network|réseau|Failed/i.test(err.message || "");
              const refus = reseau ? null : refusCreation(err);
              if (refus && refus.champ) {
                erreurChamp(cible[refus.champ], tr(refus.texte));
                cible[refus.champ].focus();
                return;
              }
              bandeau.textContent = reseau ? tr("La connexion a coupé : l'entreprise n'est peut-être pas créée. Renvoyez : si elle l'a été, vous la retrouverez sans doublon.") : tr(refus.texte);
              bandeau.hidden = false;
            } finally {
              envoi = null;
            }
          })();
          return envoi;
        },
      },
      champ(tr("Nom de l'entreprise"), nom, tr("Tel qu'il s'imprime sur vos devis et factures. Vous pourrez le changer.")),
      h("div", { class: "champ" }, choix),
      apercu,
      champ(tr("Devise des devis et factures"), devise, devise.value ? tr("Proposée d'après votre agence. Elle se change ensuite dans Réglages, sans convertir les montants déjà saisis.") : tr("Elle se change ensuite dans Réglages, sans convertir les montants déjà saisis.")),
      bandeau,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Créer l'entreprise")))
    ),
    { large: true }
  );
}

function modifierEntiteModal(e, apres) {
  const nom = h("input", { id: "me-nom", value: e.nom, required: true });
  const actif = h("input", { id: "me-actif", type: "checkbox", checked: e.actif });
  const ordre = h("input", { id: "me-ordre", type: "number", value: e.ordre });
  const fermer = modal(
    tr("Modifier {nom}", { nom: e.nom }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (ev) => {
          ev.preventDefault();
          try {
            await modifierEntite(e.id, { nom: nom.value.trim(), actif: actif.checked, ordre: Number(ordre.value) || 0 });
            fermer();
            toast(tr("Entreprise modifiée."));
            apres();
          } catch (err) {
            toast(tr("Modification impossible : {message}", { message: err.message }), true);
          }
        },
      },
      champ(tr("Nom"), nom),
      champ(tr("Position dans la liste"), ordre),
      h("label", { class: "case", for: "me-actif" }, actif, tr("Entreprise active (une entreprise désactivée disparaît des listes mais garde ses données)")),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))
    )
  );
}

// Un lien d'invitation ou de mot de passe à envoyer soi-même : copier, partager depuis l'appareil ou e-mail.
// Nouveau client (éditeur du logiciel, pendant l'appel de mise en route) : l'organisation, son administrateur et sa première entreprise,
// prête depuis un modèle métier (migration 45). Le lien rendu s'envoie au client : il choisit son mot de passe et arrive dans son outil.
// Si l'installation échoue, le client crée lui-même sa première entreprise depuis l'écran d'accueil (rien n'est perdu).
// `pre` (PR 393, demande d'essai) : valeurs proposées par une demande d'un prospect, donc hostiles. Chaque valeur est une chaîne,
// nettoyée des caractères de contrôle et de direction, coupée à sa longueur, posée par .value (jamais en HTML). Un modèle ou une langue
// inconnus sont ignorés. Rien ne part sans le clic de l'éditeur sur « Créer le client ».
const propre = nettoyer;
export function nouveauClientModal(apres = () => {}, pre = {}) {
  pre = pre && typeof pre === "object" ? pre : {};
  // Saisi pendant l'appel : le curseur va directement au nom, au doigt aussi.
  const organisationNom = h("input", { id: "nc-organisation", required: true, maxlength: 120, "data-autofocus": true });
  const choixModele = h("select", { id: "nc-modele" }, ...MODELES.map((m) => h("option", { value: m.id }, tr(m.nom))));
  choixModele.value = MODELE_DEFAUT;
  const aideModele = h("p", { class: "aide" });
  const decrire = () => (aideModele.textContent = tr(MODELES.find((m) => m.id === choixModele.value).description));
  choixModele.addEventListener("change", decrire);
  decrire();
  const devise = h("select", { id: "nc-devise", required: true }, h("option", { value: "" }, tr("Choisir")), ...devisesProposees().map((d) => h("option", { value: d }, d)));
  const nom = h("input", { id: "nc-nom", maxlength: 120 });
  const email = h("input", { id: "nc-email", type: "email", required: true });
  const fuseau = h("select", { id: "nc-fuseau" }, ...fuseaux().map((z) => h("option", { value: z }, z)));
  try {
    fuseau.value = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAUTS_ORGANISATION.fuseau;
  } catch {
    fuseau.value = DEFAUTS_ORGANISATION.fuseau;
  }
  const langue = h("select", { id: "nc-langue" }, ...LANGUES.map((l) => h("option", { value: l.code }, l.nom)));
  langue.value = "en";
  // V-15 : le pays remplit ce qui en découle (devise, fuseau, indicatif, format). Chaque valeur reste modifiable avant et après la création.
  const pays = h("select", { id: "nc-pays" }, h("option", { value: "" }, tr("Autre pays")), ...optionsPays().map((p) => h("option", { value: p.code }, p.nom)));
  const proposer = () => {
    const p = propositionsDuPays(pays.value, langue.value);
    if (p.devise) devise.value = p.devise;
    fuseau.value = fuseauDuPays(pays.value) || fuseau.value;
  };
  pays.addEventListener("change", proposer);
  organisationNom.value = propre(pre.organisation, 120);
  if (MODELES.some((m) => m.id === pre.modele)) (choixModele.value = pre.modele), decrire();
  nom.value = propre(pre.nom, 120);
  const emailPre = propre(pre.email, 254);
  if (emailPlausible(emailPre)) email.value = emailPre;
  if (LANGUES.some((l) => l.code === pre.langue)) langue.value = pre.langue;
  if (PAYS[pre.pays]) (pays.value = pre.pays), proposer();
  const erreur = h("p", { class: "erreur", role: "alert" });
  const fermer = modal(
    tr("Nouveau client"),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          erreur.textContent = "";
          const bouton = e.submitter || e.target.querySelector("button[type=submit]");
          if (bouton) bouton.disabled = true;
          const nomOrg = organisationNom.value.trim();
          const r = await invitation({ action: "creer_client", organisation: nomOrg, nom: nom.value.trim(), email: email.value.trim(), fuseau: fuseau.value, langue: langue.value });
          if (r.erreur) {
            if (bouton) bouton.disabled = false;
            return void (erreur.textContent = tr(messageInvitation(r.erreur)));
          }
          // Première entreprise, au nom de l'organisation, depuis le modèle choisi.
          let rate = "";
          let sansPays = false;
          if (pays.value) sansPays = !(await reglerContexteClient(r.organisation_id, { ...propositionsDuPays(pays.value, langue.value), devise: devise.value }).catch(() => false));
          try {
            await installerClient(r.organisation_id, { nom: nomOrg, modele: choixModele.value, devise: devise.value });
          } catch (err) {
            rate = tr("L'organisation et le compte sont créés, mais pas l'entreprise ({message}). « Reprendre » dans la liste des clients l'installe, tant que le client ne s'est pas connecté.", { message: err.message });
          }
          fermer();
          apres();
          if (sansPays) toast(tr("Client créé, mais son pays n'a pas pu être enregistré. Son administrateur le choisit dans Administration, Organisation."), true);
          lienModal({
            titre: tr("Client créé"),
            intro: rate
              ? tr("Envoyez ce message à {nom}. En ouvrant le lien, la personne choisit son mot de passe, puis crée sa première entreprise.", { nom: nom.value.trim() || email.value.trim() })
              : tr("Envoyez ce message à {nom}. En ouvrant le lien, la personne choisit son mot de passe et trouve son entreprise prête : il lui reste ses coordonnées, son logo et ses prix.", { nom: nom.value.trim() || email.value.trim() }),
            lien: r.lien,
            email: email.value.trim(),
            nom: nom.value.trim(),
            langue: langue.value,
            type: "invite",
            erreur: rate,
            pourClient: true,
          });
        },
      },
      champ(tr("Nom de l'organisation"), organisationNom, tr("C'est aussi le nom de sa première entreprise. Le client le change ensuite s'il le souhaite.")),
      champ(tr("Type d'activité"), choixModele),
      aideModele,
      champ(tr("Pays"), pays, tr("Il propose la devise, le fuseau, l'indicatif et la façon d'écrire les montants. Tout se change ensuite.")),
      champ(tr("Devise des documents"), devise),
      champ(tr("Fuseau horaire"), fuseau),
      champ(tr("Langue de départ"), langue),
      champ(tr("Nom de l'administrateur"), nom),
      champ(tr("E-mail de l'administrateur"), email),
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Créer le client")))
    )
  );
}

// Reprendre un client créé à moitié (éditeur, migration 45) : tant que personne du client ne s'est connecté, on installe sa première
// entreprise si elle manque, puis on produit un nouveau lien pour sa première administratrice.
export function reprendreClientModal(client, apres = () => {}) {
  const sansEntreprise = !client.entreprises;
  const deviseClient = ((etat.brut.organisations || []).find((o) => o.id === client.id) || {}).devise || "";
  const choixModele = h("select", { id: "rc-modele" }, ...MODELES.map((m) => h("option", { value: m.id }, tr(m.nom))));
  choixModele.value = MODELE_DEFAUT;
  const devise = h("select", { id: "rc-devise", required: true }, h("option", { value: "" }, tr("Choisir")), ...devisesProposees(deviseClient).map((d) => h("option", { value: d }, d)));
  devise.value = deviseClient;
  const erreur = h("p", { class: "erreur", role: "alert" });
  const fermer = modal(
    tr("Reprendre {nom}", { nom: client.nom }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          erreur.textContent = "";
          const bouton = e.submitter || e.target.querySelector("button[type=submit]");
          if (bouton) bouton.disabled = true;
          try {
            if (sansEntreprise) await installerClient(client.id, { nom: client.nom, modele: choixModele.value, devise: devise.value });
          } catch (err) {
            if (bouton) bouton.disabled = false;
            return void (erreur.textContent = tr("Installation impossible : {message}", { message: err.message }));
          }
          const r = await invitation({ action: "reprendre_client", organisation_id: client.id });
          if (r.erreur) {
            if (bouton) bouton.disabled = false;
            return void (erreur.textContent = tr(messageInvitation(r.erreur)));
          }
          fermer();
          apres();
          lienModal({ titre: tr("Nouveau lien pour {nom}", { nom: client.nom }), intro: tr("Envoyez ce message à {nom}. Il remplace le lien précédent.", { nom: r.nom || r.email }), lien: r.lien, email: r.email, nom: r.nom, langue: r.langue, type: "recovery", pourClient: true });
        },
      },
      h("p", null, sansEntreprise ? tr("Personne de ce client ne s'est encore connecté et sa première entreprise n'est pas installée. Choisissez son type d'activité et sa devise, puis envoyez-lui le nouveau lien.") : tr("Personne de ce client ne s'est encore connecté. Un nouveau lien remplace le précédent pour {email}.", { email: client.admin_email || "" })),
      sansEntreprise ? champ(tr("Type d'activité"), choixModele) : null,
      sansEntreprise ? champ(tr("Devise des documents"), devise) : null,
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, sansEntreprise ? tr("Installer et créer le lien") : tr("Créer un nouveau lien")))
    )
  );
}

// `expire` : fin de validité du lien rendue par la fonction « invitation » (migration 230), montrée quand elle est connue.
// Partager : la feuille de partage de l'appareil (messagerie, e-mail…) quand le navigateur l'offre, sinon copier ou e-mail.
function lienModal({ titre, intro, lien, email, nom, langue, type, erreur, pourClient = false, expire = null }) {
  const langueOrganisation = (organisation() || {}).langue;
  const message = messageLien({ lien, langue, type, nom, langueOrganisation });
  const zone = h("textarea", { id: "lien-texte", rows: 7, readonly: true });
  zone.value = message;
  const objet = objetLien({ langue, type, langueOrganisation });
  let fermer;
  fermer = modal(
    titre,
    h(
      "div",
      { class: "modal-corps" },
      erreur ? h("p", { class: "bandeau-info", role: "alert" }, erreur) : null,
      h("p", null, intro),
      champ(tr("Message à envoyer, lien compris"), zone),
      // Lien d'un client (éditeur) : l'ouvrir soi-même connecterait l'éditeur au compte du client et compterait comme sa première connexion.
      pourClient ? h("p", { class: "bandeau-info", role: "note" }, tr("À envoyer au client sans l'ouvrir vous-même : ce lien connecte à son compte.")) : null,
      expire ? h("p", { class: "aide" }, tr("Valable jusqu'au {date} à {heure}.", { date: formatDate(expire), heure: formatHeure(expire) })) : null,
      h("p", { class: "aide" }, pourClient ? tr("Le lien ne sert qu'une fois : envoyez-le tout de suite. Expiré ? « Reprendre » dans la liste des clients en crée un nouveau, tant que le client ne s'est pas connecté.") : type === "invite" ? tr("Le lien ne sert qu'une fois : envoyez-le tout de suite. Expiré ? « Renvoyer le lien » dans la liste des personnes.") : tr("Le lien ne sert qu'une fois : envoyez-le tout de suite. Expiré ? « Gérer l'accès », puis « Lien pour choisir un mot de passe ».")),
      h(
        "div",
        { class: "actions" },
        h("a", { class: "bouton secondaire", href: `mailto:${encodeURIComponent(email || "")}?subject=${encodeURIComponent(objet)}&body=${encodeURIComponent(message)}` }, tr("Par e-mail")),
        typeof navigator !== "undefined" && navigator.share ? h("button", { class: "secondaire", type: "button", "data-sans-attente": true, onclick: () => { navigator.share({ text: message }).catch(() => null); } }, tr("Partager")) : null,
        h("button", { class: "principal", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(message); toast(tr("Message copié.")); } catch { zone.select(); toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true); } } }, icone("copier"), tr("Copier")),
        h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Fermer"))
      )
    )
  );
}

// Choix de la langue de l'outil d'une personne : français, anglais, thaï (lot L16), ou celle de son navigateur (vide). Les sélecteurs
// d'organisation gardent LANGUES (français, anglais).
const selectLangue = (id, valeur) => {
  const sel = h("select", { id }, h("option", { value: "" }, tr("Celle de son navigateur")), languesDuCompte(valeur).map((l) => h("option", { value: l.code, lang: l.code }, l.nom)));
  sel.value = valeur || "";
  return sel;
};
// Un sélecteur de rôle par entreprise (« Aucun accès » par défaut).
const selectsAcces = (prefixe, profil) =>
  etat.brut.entites.map((e) => {
    const m = profil && etat.brut.membres.find((x) => x.user_id === profil.user_id && x.entite_id === e.id);
    const sel = h("select", { id: `${prefixe}-${e.id}` }, h("option", { value: "" }, tr("Aucun accès")), etat.brut.roles.filter((r) => r.entite_id === e.id).map((r) => h("option", { value: r.id }, nomRole(r))));
    sel.value = m ? m.role_id : "";
    return [e, sel];
  });

// Inviter une personne (audit n° 1) : le compte, son nom, sa langue et ses accès d'un coup, puis un lien à lui envoyer.
// Ce que voit et ne voit pas un rôle, en une ligne, lu dans ses permissions réelles (MR-16).
function ligneResume(entite, role) {
  if (!role) return "";
  const r = resumeRole(role, droitsVisibles(entite, role));
  if (r.tout) return tr("Tout dans cette entreprise, réglages compris.");
  const liste = (g) => g.map((x) => tr(x)).join(", ");
  return [
    r.voit.length ? tr("Accède à : {liste}.", { liste: liste(r.voit) }) : tr("N'accède à rien dans cette entreprise."),
    r.pas.length ? tr("Pas d'accès à : {liste}.", { liste: liste(r.pas) }) : "",
    r.montants ? "" : tr("Les montants sont masqués."),
    r.sesDossiers ? tr("Seulement ses propres dossiers.") : "",
  ].filter(Boolean).join(" ");
}

// Invitation sans aucun accès (R398-05) : « Choisir un accès » est le bouton principal et a le focus, Entrée ou Échap reviennent au choix.
// Seul un clic (ou Espace) sur « Créer sans accès » crée le compte vide.
const confirmerSansAcces = () =>
  new Promise((fin) => {
    let rendu = false;
    const rendre = (v) => { if (!rendu) (rendu = true), fin(v); };
    const fermer = modal(
      tr("Confirmation"),
      h(
        "div",
        { class: "modal-corps" },
        h("p", null, tr("Aucune entreprise n'est cochée : la personne pourra se connecter mais ne verra rien. Créer ce compte sans accès ?")),
        h(
          "div",
          { class: "actions" },
          h("button", { type: "button", class: "secondaire", "data-sans-attente": true, onclick: () => (rendre(true), fermer()) }, tr("Créer sans accès")),
          h("button", { type: "button", class: "principal", "data-autofocus": true, "data-sans-attente": true, onclick: () => (rendre(false), fermer()) }, tr("Choisir un accès"))
        )
      ),
      { protege: false, ferme: () => rendre(false) }
    );
  });

// Inviter une personne (audit n° 1, MR-16) : le compte, son nom, sa langue et ses accès d'un coup, puis un lien à lui envoyer.
// Chaque entreprise a sa case et son rôle, proposé d'après l'équipe (le rôle le plus porté), avec ce qu'il ouvre. Une seule entreprise :
// cochée d'office. Plusieurs : celle qui est ouverte est cochée, les autres se cochent une à une. Aucun accès : confirmation explicite.
function inviterModal(apres, attente = []) {
  feuilleAdmin();
  const email = saisie(h("input", { id: "inv-email", type: "email", required: true, "aria-required": "true", autocomplete: "off", maxlength: 254, "data-autofocus": true }), "email");
  const nom = saisie(h("input", { id: "inv-nom", autocomplete: "off", maxlength: 120 }), "nom");
  const langue = selectLangue("inv-langue", "");
  const actives = etat.brut.entites.filter((e) => e.actif).sort((x, y) => x.ordre - y.ordre);
  const lignes = actives.map((e) => {
    const roles = etat.brut.roles.filter((r) => r.entite_id === e.id).sort((x, y) => (y.systeme - x.systeme) || nomRole(x).localeCompare(nomRole(y)));
    const propose = rolePropose(e.id, roles, etat.brut.membres);
    const coche = h("input", { type: "checkbox", id: `inv-e-${e.id}`, checked: actives.length === 1 || e.id === etat.entiteId });
    const sel = h("select", { id: `inv-r-${e.id}`, "aria-label": tr("Rôle dans {nom}", { nom: e.nom }) }, roles.map((r) => h("option", { value: r.id }, nomRole(r))));
    if (propose) sel.value = propose.id;
    const resume = h("p", { class: "inv-resume", id: `inv-s-${e.id}`, "aria-live": "polite" });
    sel.setAttribute("aria-describedby", resume.id);
    const maj = () => {
      sel.disabled = !coche.checked;
      resume.textContent = coche.checked ? ligneResume(e, roles.find((r) => r.id === sel.value)) : tr("Aucun accès à cette entreprise.");
    };
    coche.addEventListener("change", maj);
    sel.addEventListener("change", maj);
    maj();
    return { e, coche, sel, el: h("div", { class: "inv-ligne" }, h("label", { class: "case", for: coche.id }, coche, e.nom), sel, resume) };
  });
  const acces = h("fieldset", { class: "inv-acces", tabindex: "-1" }, h("legend", null, actives.length > 1 ? tr("Entreprises auxquelles la personne aura accès") : tr("Accès")), lignes.map((l) => l.el));
  const bandeau = h("p", { class: "bandeau-erreur", role: "alert", hidden: true });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Créer le compte et le lien"));
  // L'adresse : contrôlée à la sortie du champ. Une personne de l'équipe ou une invitation en attente le disent tout de suite.
  const erreurEmail = () => {
    const v = email.value.trim();
    if (!v) return tr("Indiquez l'adresse e-mail de la personne.");
    if (!emailPlausible(v)) return tr("Adresse incomplète : vérifiez le @ et la fin (.com, .fr…).");
    const connue = adresseConnue(v, etat.brut.profils, attente);
    if (connue && connue.etat === "en_attente") return tr("Une invitation attend déjà cette adresse. Renvoyez-la depuis la liste des personnes.");
    if (connue) return tr("Cette personne fait déjà partie de l'équipe. Changez ses accès avec « Gérer l'accès ».");
    return null;
  };
  let vu = false;
  email.addEventListener("blur", () => ((vu = true), apresAppui(() => erreurChamp(email, erreurEmail()))));
  email.addEventListener("input", () => vu && erreurChamp(email, erreurEmail()));
  let envoi = null;
  let fermer;
  fermer = modal(
    tr("Inviter une personne"),
    h(
      "form",
      {
        class: "modal-corps",
        novalidate: true,
        onsubmit: (ev) => {
          ev.preventDefault();
          if (envoi) return envoi;
          vu = true;
          erreurChamp(email, erreurEmail());
          if (focusPremiereErreur(ev.target)) return;
          bandeau.hidden = true;
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            bandeau.textContent = tr("Pas de connexion : aucun compte n'est créé. Vos réponses restent là, recommencez quand le réseau revient.");
            bandeau.hidden = false;
            return;
          }
          envoi = (async () => {
            try {
              const choisis = accesChoisis(lignes.map((l) => ({ entite_id: l.e.id, role_id: l.coche.checked ? l.sel.value : "" })));
              if (!choisis.length && !(await confirmerSansAcces())) {
                acces.focus();
                return;
              }
              const v = email.value.trim();
              const r = await invitation({ action: "inviter", email: v, nom: nom.value.trim(), langue: langue.value || null, acces: choisis });
              if (r.erreur && !r.lien) {
                // Adresse refusée par le serveur : même phrase qu'elle soit inconnue ailleurs ou déjà prise ailleurs (rien n'est révélé).
                if (r.erreur === "deja_inscrit") return void (erreurChamp(email, tr("Cette adresse ne peut pas recevoir d'invitation de votre agence. Demandez à la personne une autre adresse.")), email.focus());
                if (r.erreur === "email_invalide") return void (erreurChamp(email, tr(messageInvitation(r.erreur))), email.focus());
                // R398-12 : quota d'invitations de l'agence atteint (50 en 24 heures).
                if (r.erreur === "trop_invitations") return void ((bandeau.textContent = tr("Votre agence a envoyé {n} invitations en 24 heures, la limite. Réessayez demain.", { n: r.limite || 50 })), (bandeau.hidden = false));
                bandeau.textContent = tr(messageInvitation(r.erreur));
                bandeau.hidden = false;
                return;
              }
              fermer();
              apres();
              lienModal({ titre: tr("Compte créé"), intro: tr("Envoyez ce message à {nom}. En ouvrant le lien, la personne choisit son mot de passe et arrive dans l'outil.", { nom: nom.value.trim() || v }), lien: r.lien, email: v, nom: nom.value.trim(), langue: langue.value, type: "invite", erreur: r.erreur ? tr(messageInvitation(r.erreur)) : null, expire: r.expire_le });
            } finally {
              envoi = null;
            }
          })();
          return envoi;
        },
      },
      champ(tr("Adresse e-mail"), email, tr("Elle sert d'identifiant pour se connecter.")),
      champ(tr("Nom affiché"), nom, tr("Facultatif. Sinon, l'adresse est affichée.")),
      champ(tr("Langue de l'outil"), langue, tr("Les écrans qui n'ont pas de textes dans cette langue s'affichent en anglais. La personne peut la changer ensuite dans « Mon compte ».")),
      actives.length ? acces : h("p", { class: "aide" }, tr("L'agence n'a encore aucune entreprise active : la personne n'aura accès à rien.")),
      h("p", { class: "aide" }, tr("L'outil n'envoie pas d'e-mail : il vous donne un message avec un lien, à envoyer vous-même. Le lien ne sert qu'une fois et reste valable {n} heures.", { n: HEURES_LIEN })),
      bandeau,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
    ),
    { large: true }
  );
}

function accesModal(profil, apres) {
  const moi = profil.user_id === etat.session.id;
  const nom = h("input", { id: "ua-nom", value: profil.nom || "" });
  // Langue de l'outil de cette personne (audit n° 87) : l'administratrice la règle, la personne peut encore la changer dans « Mon compte ».
  const langue = selectLangue("ua-langue", profil.langue);
  const actif = h("input", { id: "ua-actif", type: "checkbox", checked: profil.actif, disabled: moi });
  const superAdmin = h("input", { id: "ua-super", type: "checkbox", checked: profil.super_admin, disabled: moi });
  const selects = selectsAcces("ua", profil);
  const grille = h("div", { class: "acces-grille" }, selects.map(([e, sel]) => champ(e.actif ? e.nom : tr("{nom} (désactivée)", { nom: e.nom }), sel)));
  const majSuper = () => (grille.hidden = superAdmin.checked);
  superAdmin.addEventListener("change", majSuper);
  majSuper();
  const fermer = modal(
    profil.email || tr("Utilisateur"),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (ev) => {
          ev.preventDefault();
          try {
            await modifierProfil(profil.user_id, { nom: nom.value.trim() || null, actif: moi ? true : actif.checked, super_admin: moi ? true : superAdmin.checked, ...patchLangue(langue.value, profil.langue) });
            for (const [e, sel] of selects) {
              const avant = etat.brut.membres.find((x) => x.user_id === profil.user_id && x.entite_id === e.id);
              if ((avant ? avant.role_id : "") !== sel.value) await definirAcces(profil.user_id, e.id, sel.value || null);
            }
            fermer();
            toast(tr("Accès enregistrés."));
            apres();
          } catch (err) {
            // La base garde toujours un compte d'administration (migration 230) : le refus est dit en clair.
            toast(/derniere_administratrice/.test(err.message || "") ? tr(messageInvitation("derniere_administratrice")) : /geste_simultane/.test(err.message || "") ? tr(messageInvitation("geste_simultane")) : tr("Enregistrement impossible : {message}", { message: err.message }), true);
          }
        },
      },
      champ(tr("Nom affiché"), nom),
      champ(tr("Langue de l'outil"), langue, tr("Les écrans qui n'ont pas de textes dans cette langue s'affichent en anglais. La personne peut la changer ensuite dans « Mon compte ».")),
      h("label", { class: "case", for: "ua-actif" }, actif, tr("Compte actif (décochez pour couper tout accès sans supprimer le compte)")),
      h("label", { class: "case", for: "ua-super" }, superAdmin, tr("{role} : voit toutes les entreprises et gère les accès", { role: tr(libelleAdmin(organisation())) })),
      moi ? h("p", { class: "aide" }, tr("Vous ne pouvez pas modifier votre propre statut.")) : null,
      grille,
      // Mot de passe oublié, invitation expirée : un lien à envoyer soi-même. Supprimer : seulement un autre compte que le sien.
      h(
        "div",
        { class: "actions gauche" },
        h("button", { type: "button", class: "secondaire petit", onclick: async () => {
          const r = await invitation({ action: "lien_mot_de_passe", user_id: profil.user_id });
          if (r.erreur) return toast(tr(messageInvitation(r.erreur)), true);
          lienModal({ titre: tr("Lien pour choisir un mot de passe"), intro: tr("Envoyez ce message à {nom}. Le lien ouvre l'outil et demande un nouveau mot de passe.", { nom: profil.nom || profil.email }), lien: r.lien, email: profil.email, nom: profil.nom || "", langue: profil.langue, type: "recovery" });
        } }, tr("Lien pour choisir un mot de passe")),
        moi ? null : h("button", { type: "button", class: "lien danger-texte", onclick: async () => {
          const dossiers = etat.brut.dossiers.filter((d) => d.responsable_id === profil.user_id).length;
          const texte = tr("Supprimer définitivement le compte de {nom} ? La personne ne pourra plus se connecter et perd tous ses accès. Ses dossiers, factures et paiements restent.", { nom: profil.nom || profil.email }) + (dossiers ? ` ${pluriel(dossiers, N_("Un dossier n'aura plus de responsable."), N_("{n} dossiers n'auront plus de responsable."))}` : "") + ` ${tr("Pour une simple pause, décochez plutôt « Compte actif ».")}`;
          if (!(await confirmer(texte, tr("Supprimer le compte"), true))) return;
          const r = await invitation({ action: "supprimer", user_id: profil.user_id });
          if (r.erreur) return toast(tr(messageInvitation(r.erreur)), true);
          fermer();
          toast(tr("Compte supprimé."));
          apres();
        } }, tr("Supprimer le compte"))
      ),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))
    )
  );
}

// Fiches clients partagées (migration 46) : une entreprise « partage ses clients avec » d'autres de l'organisation. Sens unique : la cible
// trouve et utilise les fiches de la source, jamais l'inverse. Seule l'administration s'en sert ; l'assistante ne voit que le nom du client
// sur ses dossiers. Rien d'autre ne passe d'une entreprise à l'autre.
function blocPartageClients(entites) {
  const partages = etat.brut.partages_clients || [];
  const coche = (source, cible) => partages.some((p) => p.source_id === source.id && p.cible_id === cible.id);
  const changer = async (source, cible, actif, input) => {
    input.disabled = true;
    try {
      await partagerClients(source.id, cible.id, actif);
      toast(actif ? tr("{cible} trouve maintenant les clients de {source}.", { source: source.nom, cible: cible.nom }) : tr("{cible} ne trouve plus les clients de {source}. Les dossiers déjà créés gardent leur client.", { source: source.nom, cible: cible.nom }));
    } catch (err) {
      input.checked = !actif;
      toast(/partages_clients|does not exist|PGRST205/i.test(err.message) ? tr("La base n'a pas encore le partage des clients : la migration 46 doit d'abord être appliquée.") : tr("Réglage impossible : {message}", { message: err.message }), true);
    } finally {
      input.disabled = false;
    }
  };
  return h(
    "section",
    { class: "bloc-partage-clients" },
    h("h2", null, tr("Fiches clients partagées")),
    h("p", { class: "aide" }, tr("Une entreprise peut partager ses fiches clients avec une autre : la même fiche sert alors dans les dossiers des deux, sans copie, et un changement se voit des deux côtés. Le partage va dans un seul sens. Seule l'administration choisit ces clients ; les autres rôles voient seulement le nom du client sur leurs dossiers. Les dossiers, montants et réglages restent à chaque entreprise.")),
    h(
      "div",
      { class: "liste-partages" },
      entites.map((source) =>
        h(
          "fieldset",
          { class: "partage-source" },
          h("legend", null, tr("{source} partage ses clients avec", { source: source.nom })),
          entites
            .filter((cible) => cible.id !== source.id)
            .map((cible) => {
              const input = h("input", { type: "checkbox", checked: coche(source, cible) });
              input.addEventListener("change", () => changer(source, cible, input.checked, input));
              // Un partage dans les deux sens mélangerait les clients des deux entreprises : on le signale.
              const inverse = coche(cible, source);
              return h("label", { class: "case" }, input, cible.nom, inverse ? h("span", { class: "aide" }, " " + tr("(partage déjà ses clients avec {source})", { source: source.nom })) : null);
            })
        )
      )
    )
  );
}

// Dernière liste des invitations en attente lue (gardée d'un affichage à l'autre : pas de clignotement au retour sur l'écran).
let attenteLue = null;
const resumeAcces = (p) => {
  if (p.super_admin) return tr("Toute l'agence, avec l'administration");
  const l = etat.brut.membres.filter((m) => m.user_id === p.user_id).map((m) => {
    const r = etat.brut.roles.find((x) => x.id === m.role_id);
    return `${(etat.brut.entites.find((e) => e.id === m.entite_id) || { nom: "?" }).nom} (${r ? nomRole(r) : "?"})`;
  });
  return l.length ? l.join(", ") : tr("Aucun accès");
};
// Statut d'une personne : active, désactivée, ou invitation en attente (valable jusqu'à, expirée).
function statutPersonne(p, attente) {
  const a = attente.find((x) => x.user_id === p.user_id);
  if (!p.actif) return { texte: tr("Désactivé") };
  if (!a) return { texte: tr("Actif") };
  const etatA = etatInvitation(a);
  if (etatA === "expiree") return { a, texte: tr("Invitation expirée"), detail: tr("Lien expiré le {date} à {heure}. Renvoyez-en un.", { date: formatDate(a.expire_le), heure: formatHeure(a.expire_le) }), expiree: true };
  if (etatA === "valable") return { a, texte: tr("Invitation en attente"), detail: tr("Envoyée le {date}, valable jusqu'au {fin} à {heure}.", { date: formatDate(a.envoye_le), fin: formatDate(a.expire_le), heure: formatHeure(a.expire_le) }) };
  return { a, texte: tr("Invitation en attente"), detail: a.envoye_le ? tr("Envoyée le {date}.", { date: formatDate(a.envoye_le) }) : null };
}
// Renvoyer : un nouveau lien remplace le précédent. Message et aide d'une invitation (R398-03) : le lien reste un lien de mot de passe côté serveur. Annuler : le compte jamais ouvert est retiré, ses accès avec lui.
async function renvoyerInvitation(p, rafraichir) {
  const r = await invitation({ action: "lien_mot_de_passe", user_id: p.user_id });
  if (r.erreur) return toast(tr(messageInvitation(r.erreur)), true);
  rafraichir();
  lienModal({ titre: tr("Nouveau lien pour {nom}", { nom: p.nom || p.email }), intro: tr("Envoyez ce message à {nom}. Il remplace le lien précédent, qui ne marche plus.", { nom: p.nom || p.email }), lien: r.lien, email: p.email, nom: p.nom || "", langue: p.langue, type: "invite", expire: r.expire_le });
}
async function annulerInvitation(p, rafraichir) {
  if (!(await confirmer(tr("Annuler l'invitation de {nom} ? Le lien envoyé ne marchera plus et le compte, jamais ouvert, est retiré.", { nom: p.nom || p.email }), tr("Annuler l'invitation"), true, tr("Garder l'invitation")))) return;
  const r = await invitation({ action: "annuler_invitation", user_id: p.user_id });
  if (r.erreur === "deja_connecte") return toast(tr("{nom} vient d'ouvrir son lien : ce n'est plus une invitation, rien n'est supprimé. Réglez son compte avec « Gérer l'accès ».", { nom: p.nom || p.email }), true), rafraichir();
  if (r.erreur) return toast(tr(messageInvitation(r.erreur)), true);
  toast(tr("Invitation annulée."));
  rafraichir();
}
function dessinerUtilisateurs(zone, attente, rafraichir) {
  const ligne = (p) => {
    const st = statutPersonne(p, attente);
    return h(
      "tr",
      null,
      h("td", { "data-label": tr("Personne") }, h("strong", null, p.nom || p.email), p.nom ? h("span", { class: "sous-ligne" }, p.email) : null),
      h("td", { "data-label": tr("Accès") }, resumeAcces(p)),
      h("td", { "data-label": tr("Statut") }, st.texte, st.detail ? h("span", { class: `inv-attente${st.expiree ? " expiree" : ""}` }, st.detail) : null),
      h(
        "td",
        { class: "action-cellule" },
        st.a ? h("button", { class: st.expiree ? "principal petit" : "secondaire petit", type: "button", onclick: () => renvoyerInvitation(p, rafraichir) }, tr("Renvoyer le lien")) : null,
        h("button", { class: "secondaire petit", type: "button", onclick: () => accesModal(p, rafraichir) }, tr("Gérer l'accès")),
        st.a && p.user_id !== etat.session.id ? h("button", { class: "lien danger-texte", type: "button", onclick: () => annulerInvitation(p, rafraichir) }, tr("Annuler l'invitation")) : null
      )
    );
  };
  zone.replaceChildren(h("table", { class: "tableau simple" }, h("thead", null, h("tr", null, [tr("Personne"), tr("Accès"), tr("Statut"), ""].map((t) => h("th", { scope: "col" }, t)))), h("tbody", null, etat.brut.profils.map(ligne))));
}

// Sommaire (audit du 07.12.2026 : la page faisait 6 000 px sans repère) : un lien par section, celle qu'on lit est marquée, comme dans les
// Réglages. Au téléphone les sections sont repliées et leurs titres servent de sommaire. `#/admin?s=utilisateurs` (palette « / ») vise l'une d'elles.
function sommaireAdmin(corps) {
  const nav = h("nav", { class: "adm-sommaire", "aria-label": tr("Sommaire") });
  let gele = 0;
  let monte = false;
  const entrees = [...corps.querySelectorAll(":scope > section")].map((section) => {
    const titre = section.querySelector(":scope > h2, :scope > .petit-entete > h2, h2");
    if (!titre) return null;
    const bouton = h("button", { type: "button", class: "reg-lien", "aria-current": "false", onclick: () => aller(section) }, h("span", null, titre.textContent.trim()));
    nav.append(bouton);
    return { section, bouton };
  }).filter(Boolean);
  const marquer = (section) => entrees.forEach((e) => e.bouton.setAttribute("aria-current", e.section === section ? "true" : "false"));
  function aller(section) {
    if (section._repli && !section._repli.estOuvert()) section._repli.ouvrir(true);
    // Le défilement demandé ne doit pas déplacer la marque : les dernières sections n'atteignent pas le haut de la page.
    gele = Date.now() + 600;
    marquer(section);
    section.style.scrollMarginTop = "72px";
    section.scrollIntoView({ block: "start" });
  }
  const suivre = () => {
    // Quitté : l'écoute part avec l'écran. Pas avant qu'il ait été affiché (le code arrive parfois avant lui).
    if (!nav.isConnected) return void (monte && window.removeEventListener("scroll", suivre));
    monte = true;
    if (Date.now() < gele || !entrees.length) return;
    const aLaFin = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    const lues = entrees.filter((e) => e.section.getBoundingClientRect().top <= 140);
    marquer((aLaFin ? entrees[entrees.length - 1] : lues[lues.length - 1] || entrees[0]).section);
  };
  window.addEventListener("scroll", suivre, { passive: true });
  if (entrees.length) marquer(entrees[0].section);
  return { nav, aller };
}

export function vueAdmin() {
  if (!estSuperAdmin()) return vide(tr("Accès réservé"), tr("Cet écran est réservé à l'administration de l'agence."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  chargerFeuillePilotage();
  feuilleAdmin();
  const rafraichir = () => naviguer(location.hash);
  const entites = [...etat.brut.entites].sort((a, b) => a.ordre - b.ordre);
  const nbMembres = (id) => etat.brut.membres.filter((m) => m.entite_id === id).length;
  const zoneUtilisateurs = h("div", { class: "zone-utilisateurs" });

  const organisationBloc = blocOrganisation(rafraichir);
  if (organisationBloc) organisationBloc.dataset.section = "organisation";
  const corps = h(
    "div",
    { class: "adm-corps" },
    organisationBloc,
    h(
      "section",
      { "data-section": "entreprises" },
      h("div", { class: "entete petit-entete" }, h("h2", null, tr("Entreprises")), h("div", { class: "entete-actions" }, etat.moi && etat.moi.plateforme ? h("button", { class: "secondaire", type: "button", onclick: () => nouveauClientModal(rafraichir) }, tr("Nouveau client")) : null, h("button", { class: "secondaire", type: "button", onclick: () => nouvelleEntiteModal((e) => (e && e.id ? changerEntite(e.id) : rafraichir())) }, tr("Nouvelle entreprise")))),
      h("p", { class: "aide" }, tr("Chaque entreprise a ses propres clients, dossiers, paiements, catalogue, réglages, logo et devise. Personne ne voit une entreprise sans y avoir accès.")),
      h(
        "table",
        { class: "tableau simple" },
        h("thead", null, h("tr", null, [tr("Entreprise"), tr("Personnes"), tr("Statut"), ""].map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", null, entites.map((e) => h("tr", null, h("td", { "data-label": tr("Entreprise") }, e.nom), h("td", { "data-label": tr("Personnes") }, nbMembres(e.id)), h("td", { "data-label": tr("Statut") }, e.actif ? tr("Active") : tr("Désactivée")), h("td", { class: "action-cellule" }, h("button", { class: "secondaire petit", type: "button", onclick: () => modifierEntiteModal(e, rafraichir) }, tr("Modifier"))))))
      )
    ),
    entites.length > 1 ? blocPartageClients(entites) : null,
    etat.moi && etat.moi.plateforme ? listeClientsPlateforme({ apres: rafraichir, admin: true }) : null,
    // Options payantes des organisations (lot L8) : l'éditeur seul.
    sectionOptionsEditeur(rafraichir),
    h(
      "section",
      { "data-section": "roles" },
      h("h2", null, tr("Rôles et droits")),
      h("p", { class: "aide" }, tr("Un rôle est un ensemble de droits, défini pour chaque entreprise. Vous pouvez en créer autant que nécessaire (comptable, chauffeur, stagiaire…) et décider précisément ce que chacun voit et peut faire. Les droits d'un rôle s'appliquent tout de suite à toutes les personnes qui l'ont.")),
      ...entites.map((e) => {
        const roles = etat.brut.roles.filter((r) => r.entite_id === e.id).sort((a, b) => (b.systeme - a.systeme) || a.nom.localeCompare(b.nom));
        const usage = (r) => etat.brut.membres.filter((m) => m.role_id === r.id).length;
        const proposes = droitsVisibles(e);
        return h(
          "div",
          { class: "bloc-roles" },
          h("div", { class: "entete petit-entete" }, h("h3", null, e.nom), h("button", { class: "secondaire petit", type: "button", onclick: () => roleModal(e, {}, rafraichir) }, tr("Nouveau rôle"))),
          h(
            "table",
            { class: "tableau simple" },
            h("thead", null, h("tr", null, [tr("Rôle"), tr("Dossiers visibles"), tr("Droits"), tr("Personnes"), ""].map((t) => h("th", { scope: "col" }, t)))),
            h(
              "tbody",
              null,
              roles.map((r) =>
                h(
                  "tr",
                  null,
                  h("td", { "data-label": tr("Rôle") }, h("strong", null, nomRole(r)), r.description ? h("span", { class: "sous-ligne" }, descriptionAffichee(e, r)) : null),
                  h("td", { "data-label": tr("Dossiers visibles") }, r.portee === "toute" ? tr("Tous") : tr("Ses dossiers")),
                  h("td", { "data-label": tr("Droits") }, r.tous_droits ? tr("Tous (calculés)") : tr("{n} sur {n2}", { n: r.permissions.filter((c) => proposes.some((p) => p.code === c)).length, n2: proposes.length })),
                  h("td", { "data-label": tr("Personnes") }, usage(r)),
                  h(
                    "td",
                    { class: "action-cellule" },
                    h("button", { class: "secondaire petit", type: "button", onclick: () => roleModal(e, r, rafraichir) }, tr("Modifier")),
                    h("button", { class: "secondaire petit", type: "button", onclick: () => roleModal(e, { nom: tr("{nom} (copie)", { nom: nomRole(r) }), description: descriptionAffichee(e, r), portee: r.portee, permissions: droitsDuRole(r) }, rafraichir) }, tr("Dupliquer")),
                    r.systeme || usage(r) ? null : h("button", { class: "lien danger-texte", type: "button", onclick: async () => { if (await confirmer(tr("Supprimer le rôle « {nom} » ?", { nom: nomRole(r) }), tr("Supprimer"), true)) { await supprimer("roles", r.id); rafraichir(); } } }, tr("Supprimer"))
                  )
                )
              )
            )
          )
        );
      })
    ),
    h(
      "section",
      { "data-section": "utilisateurs" },
      h("div", { class: "entete petit-entete" }, h("h2", null, tr("Utilisateurs")), h("div", { class: "entete-actions" }, h("button", { class: "secondaire", type: "button", onclick: () => inviterModal(rafraichir, attenteLue || []) }, tr("Inviter une personne")))),
      h("p", { class: "aide" }, tr("« Inviter une personne » crée son compte avec ses accès et vous donne un lien à lui envoyer : elle y choisit son mot de passe. Tant qu'elle ne s'est pas connectée, l'invitation reste en attente : renvoyez un lien ou annulez-la. « Gérer l'accès » change ses rôles et sa langue, coupe ou supprime le compte.")),
      zoneUtilisateurs
    )
  );
  corps.append(sectionDonnees() || "");
  // Invitations en attente (migration 230) : la liste s'affiche tout de suite, puis se complète. Sans la fonction : comme avant.
  dessinerUtilisateurs(zoneUtilisateurs, attenteLue || [], rafraichir);
  if (etat.store.invitationsEnAttente)
    etat.store
      .invitationsEnAttente()
      .then((l) => {
        attenteLue = l || [];
        dessinerUtilisateurs(zoneUtilisateurs, attenteLue, rafraichir);
      })
      .catch(() => null);
  // Trois sections longues : repliées sur téléphone, avec le titre comme bouton.
  plierSections(corps, { cle: "admin", ouverts: new Set([tr("Entreprises")]) });
  const { nav, aller } = sommaireAdmin(corps);
  const racine = h("div", { "data-titre": tr("Administration"), "data-large": "1", class: "pil-ecran" }, h("div", { class: "entete" }, h("h1", null, tr("Administration"))), h("div", { class: "adm-grille" }, nav, corps));
  // La section visée se montre une fois l'écran en place (apresInsertion, appelé par le routeur). Depuis l'Administration, l'écran n'est
  // pas refait : une saisie en cours (Organisation) reste.
  let aMontrer = null;
  const viser = (hash) => {
    const cle = /^#\/admin\?/.test(hash) && new URLSearchParams(hash.split("?")[1]).get("s");
    const section = cle && corps.querySelector(`:scope > section[data-section="${CSS.escape(cle)}"]`);
    if (!section) return false;
    history.replaceState(history.state, "", "#/admin");
    aMontrer = section;
    return true;
  };
  viser(location.hash);
  racine.naviguer = viser;
  racine.apresInsertion = () => {
    const section = aMontrer;
    aMontrer = null;
    if (section) setTimeout(() => section.isConnected && aller(section), 30);
  };
  return racine;
}
