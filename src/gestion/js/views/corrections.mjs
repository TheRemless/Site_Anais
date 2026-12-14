// Corriger ses erreurs (14.12.2026) : ce que partagent les gestes de correction (appel à la base, refus dits en mots du métier) et la
// corbeille des partenaires, tarifs et trajets. Chargé à la demande.
import { etat, peut, recharger, appliquerLignes, naviguer } from "../etat.mjs";
import { h, modal, toast } from "../ui.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { chargerFeuille } from "./liste-filtrable.mjs";

export const chargerStyle = () => chargerFeuille("corrections", "css/corrections.css");

// La base n'a pas encore la fonction (migration pas appliquée) : l'écran le dit, sans erreur technique.
export const absente = (err) => !!err && (err.code === "PGRST202" || /could not find the function|function .* does not exist/i.test(err.message || ""));

const REFUS = {
  "transfert:introuvable": N_("Cette fiche n'existe plus ou vous n'y avez pas accès."),
  "transfert:meme_entreprise": N_("La fiche est déjà dans cette entreprise."),
  "transfert:meme_partenaire": N_("Ces tarifs sont déjà chez ce partenaire."),
  "transfert:droit_cible": N_("Votre rôle ne permet pas d'ajouter des partenaires dans l'entreprise d'arrivée."),
  "transfert:droit_prix": N_("Ces tarifs ont des prix : il faut le droit « Modifier les prix de vente » dans l'entreprise d'arrivée."),
  "transfert:droit_nets": N_("Des prix nets ou des coordonnées bancaires partiraient aussi : il faut le droit « prix nets » au départ et à l'arrivée."),
  "transfert:droit_deplacer": N_("Votre rôle ne permet pas de retirer une fiche de l'entreprise de départ."),
  "transfert:droit_masquer": N_("Votre rôle ne permet pas de masquer la fiche de départ."),
  "transfert:annulation_perdue": N_("Ce changement ne peut plus être annulé : la fiche a été déplacée de nouveau, ou il date de trop longtemps."),
  "fusion:droit_nets": N_("Une des fiches a des coordonnées bancaires ou des commissions : la fusion demande le droit « prix nets »."),
  "corbeille:droit_nets": N_("Annuler cette fusion récrit des coordonnées bancaires : il faut le droit « prix nets »."),
  "corbeille:fusion_suite": N_("« {nom} », qui avait tout repris, a été fusionnée, supprimée ou déplacée depuis : annulez d'abord ce geste-là."),
  "fusion:introuvable": N_("Une des deux fiches n'existe plus : rechargez la page."),
  "fusion:droit_fusion": N_("La fusion demande le droit de supprimer un partenaire."),
  "fusion:apporteur_melange": N_("Un apporteur d'affaires ne se fusionne pas avec un prestataire."),
  "corbeille:droit": N_("Votre rôle ne permet pas d'utiliser la corbeille."),
  "corbeille:introuvable": N_("Il n'est plus dans la corbeille : quelqu'un l'a déjà récupéré ou le délai est passé."),
  "corbeille:partenaire_absent": N_("Son partenaire a été supprimé : récupérez d'abord le partenaire."),
  "corbeille:partenaire_ailleurs": N_("Son partenaire est maintenant dans une autre entreprise : changez d'entreprise, ou recréez-le ici."),
  "corbeille:deja": N_("Il a déjà été récupéré."),
  "lot:droit": N_("Votre rôle ne permet pas cette modification."),
  "lot:prix": N_("Il faut le droit « Modifier les prix de vente »."),
  "lot:introuvable": N_("Un des tarifs n'existe plus : rechargez la page."),
  "lot:change": N_("« {nom} » a changé depuis que vous avez ouvert la liste : rien n'a été modifié. Rouvrez la fenêtre."),
};

export function messageRefusCorrection(err) {
  if (absente(err)) return tr("Cette action sera disponible dès la mise à jour de la base.");
  const m = /(transfert|fusion|corbeille|lot):([a-z_]+)(?::(.*))?/.exec((err && err.message) || "");
  const texte = m && REFUS[`${m[1]}:${m[2]}`];
  return texte ? tr(texte, { nom: m[3] || "" }) : (err && err.message) || String(err);
}

// Une écriture faite par une fonction de la base, puis tout est relu : la base a pu changer des lignes de plusieurs tables.
export async function executer(nom, args) {
  const r = await appliquerLignes(() => etat.store.rpc(nom, args));
  await recharger();
  return r;
}
// Un aperçu ou une liste : rien n'est écrit.
export const lire = (nom, args) => etat.store.rpc(nom, args);

// La base connaît-elle les corrections (migrations 340 à 343, passées ensemble) ? Demandé une fois par session, sans rien écrire. Tant que
// non, leurs boutons restent cachés : aucun ne mène à un refus.
let corrections = null;
export async function correctionsDisponibles() {
  if (corrections !== null) return corrections;
  try {
    await lire("tarifs_en_lot", { p_entite: etat.entiteId, p_lignes: [], p_strict: true });
    corrections = true;
  } catch (err) {
    // Une panne passagère ne décide rien : on redemandera.
    if (!absente(err)) return false;
    corrections = false;
  }
  return corrections;
}

// Montre `noeud` (posé caché) si la base connaît les corrections.
export const montrerSiDisponible = (noeud) => correctionsDisponibles().then((oui) => (noeud.hidden = !oui));

// La corbeille existe-t-elle (migration 340) ? Demandé une fois par session, seulement à qui peut supprimer.
let presente = null;
export async function corbeilleDisponible() {
  if (!peut("partenaires.supprimer")) return false;
  if (presente !== null) return presente;
  try {
    await lire("corbeille_catalogue", { p_entite: etat.entiteId });
    presente = true;
  } catch (err) {
    if (!absente(err)) return false;
    presente = false;
  }
  return presente;
}

export async function recuperer(idCorbeille, apres = () => naviguer(location.hash)) {
  try {
    const r = await executer("restaurer_catalogue", { p_id: idCorbeille });
    toast(r.garde_modifiee ? tr("Récupéré. La fiche gardée avait été modifiée depuis : ses informations restent telles quelles.") : tr("Récupéré."), !!r.garde_modifiee);
    apres(r);
    return true;
  } catch (err) {
    toast(messageRefusCorrection(err), true);
    return false;
  }
}

// « Annuler » juste après une suppression : la ligne est cherchée dans la corbeille par son identifiant.
export function toastSupprime(message, id, apres) {
  toast(message, false, {
    action: tr("Annuler"),
    faire: async () => {
      try {
        const x = (await lire("corbeille_catalogue", { p_entite: etat.entiteId })).find((c) => c.ligne.id === id && !c.fusion);
        if (!x) return toast(tr("Il n'est plus dans la corbeille : quelqu'un l'a déjà récupéré ou le délai est passé."), true);
        await recuperer(x.id, apres);
      } catch (err) {
        toast(messageRefusCorrection(err), true);
      }
    },
  });
}

const nomLigne = (x) => (x.type === "partenaires" ? x.ligne.nom : x.type === "prestations" ? x.ligne.libelle : `${x.ligne.de} → ${x.ligne.vers}${x.ligne.depart ? ` · ${x.ligne.depart}` : ""}`);
const NOMS_TYPE = { partenaires: N_("Partenaire"), prestations: N_("Tarif"), trajets: N_("Trajet") };

export function ouvrirCorbeille(apres = () => naviguer(location.hash)) {
  chargerStyle();
  const zone = h("div", { class: "cr-corbeille" }, h("p", { class: "aide", role: "status" }, tr("Chargement…")));
  const fermer = modal(tr("Corbeille des partenaires"), h("div", { class: "modal-corps" }, h("p", { class: "aide" }, tr("Ce qui a été supprimé ou fusionné reste ici 90 jours. Les dossiers supprimés ont leur propre corbeille dans Réglages, Sauvegarde.")), zone), { large: true, protege: false });
  const dessiner = async () => {
    let liste;
    try {
      liste = await lire("corbeille_catalogue", { p_entite: etat.entiteId });
    } catch (err) {
      zone.replaceChildren(h("p", { class: "vide-court" }, messageRefusCorrection(err)));
      return;
    }
    const qui = (id) => {
      const p = (etat.brut.profils || []).find((x) => x.user_id === id);
      return p ? p.nom || p.email || "" : "";
    };
    if (!liste.length) return zone.replaceChildren(h("p", { class: "vide-court" }, tr("La corbeille est vide.")));
    zone.replaceChildren(
      h("ul", { class: "cr-liste" }, liste.map((x) => {
        const contenu = x.fusion
          ? tr("Fusionnée dans « {nom} »", { nom: x.fusion })
          : x.type === "partenaires"
            ? [x.tarifs ? pluriel(x.tarifs, N_("{n} tarif"), N_("{n} tarifs")) : "", x.trajets ? pluriel(x.trajets, N_("{n} trajet"), N_("{n} trajets")) : ""].filter(Boolean).join(", ")
            : x.partenaire;
        const bouton = h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Récupérer « {libelle} »", { libelle: nomLigne(x) }), onclick: async () => {
          if (await recuperer(x.id, () => {})) await dessiner(), apres();
        } }, x.fusion ? tr("Annuler la fusion") : tr("Récupérer"));
        return h("li", null,
          h("div", { class: "cr-quoi" }, h("strong", null, nomLigne(x)), h("span", { class: "tag" }, tr(NOMS_TYPE[x.type])), h("span", { class: "cr-sous" }, [contenu, formatDate(String(x.supprime_le).slice(0, 10)), qui(x.supprime_par)].filter(Boolean).join(" · "))),
          bouton);
      }))
    );
  };
  dessiner();
  return fermer;
}
