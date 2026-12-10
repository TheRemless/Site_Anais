// Créer depuis n'importe quel écran (audit du 07.12.2026) : les actions de la palette « / » et la touche « n ». Chargé à la demande, rien ici
// ne pèse sur le premier écran. Chaque action suit les droits et les modules de l'entreprise ouverte ; le formulaire est celui de l'écran.
import { peut, moduleActif, modeTaxi, naviguer } from "./etat.mjs";
import { toast } from "./ui.mjs";
import { tr } from "./i18n.mjs";

const echec = (err) => (console.error(err), toast(tr("L'action n'a pas pu s'ouvrir. Réessayez."), true));

// La ligne « Nouvelle tâche » est en tête de l'écran Tâches : on y va et on pose le curseur dedans, dès qu'elle est là.
function nouvelleTache() {
  // Déjà sur Tâches : rien à redessiner, ce qui est tapé reste.
  if (!/^#\/taches/.test(location.hash) || !document.getElementById("t-titre-libre")) naviguer("#/taches");
  const fin = Date.now() + 8000;
  const viser = () => {
    if (!/^#\/taches/.test(location.hash)) return;
    const champ = document.getElementById("t-titre-libre");
    if (champ && champ.isConnected) {
      champ.scrollIntoView({ block: "center" });
      champ.focus({ preventScroll: true });
      // L'écran place son focus sur le titre en arrivant : on revient au champ une fois qu'il a fini.
      return void setTimeout(() => champ.isConnected && /^#\/taches/.test(location.hash) && champ.focus({ preventScroll: true }), 80);
    }
    if (Date.now() < fin) setTimeout(viser, 60);
  };
  setTimeout(viser, 60);
}

// Dans l'ordre de la palette. `mots` : ce qu'on tape pour la trouver, en plus de son nom.
export function actionsPossibles() {
  return [
    peut("dossiers.ecrire") ? { cle: "dossier", icone: "ajouter", titre: modeTaxi() ? tr("Nouvelle course") : tr("Nouveau dossier"), mots: modeTaxi() ? tr("créer ajouter nouveau nouvelle dossier course") : tr("créer ajouter nouveau nouvelle dossier"), faire: () => naviguer("#/dossiers/nouveau") } : null,
    peut("clients.ecrire") ? { cle: "client", icone: "ajouter", titre: tr("Nouveau client"), mots: tr("créer ajouter nouveau nouvelle client"), faire: () => import("./views/clients.mjs").then((m) => m.ouvrirNouveauClient()).catch(echec) } : null,
    peut("partenaires.lire") && peut("partenaires.ecrire") && moduleActif("partenaires") ? { cle: "partenaire", icone: "ajouter", titre: tr("Nouveau partenaire"), mots: tr("créer ajouter nouveau nouvelle partenaire prestataire"), faire: () => import("./views/partenaires.mjs").then((m) => m.ouvrirNouveauPartenaire()).catch(echec) } : null,
    peut("taches.ecrire") ? { cle: "tache", icone: "taches", titre: tr("Nouvelle tâche"), mots: tr("créer ajouter nouveau nouvelle tâche rappel"), faire: nouvelleTache } : null,
  ].filter(Boolean);
}

// La touche « n » : ce que l'écran ouvert liste. Sur la fiche d'un client, un dossier à son nom. Sans le droit de créer cela, rien : mieux
// vaut ne rien faire qu'ouvrir autre chose que ce qu'on regarde.
export function nouveauDeLEcran(hash) {
  const possibles = actionsPossibles();
  const client = /^#\/client\/([\w-]+)/.exec(hash);
  if (client && possibles.some((a) => a.cle === "dossier")) return naviguer(`#/dossiers/nouveau?client=${client[1]}`);
  const cle = /^#\/clients?\b/.test(hash) ? "client" : /^#\/partenaires?\b/.test(hash) ? "partenaire" : /^#\/taches\b/.test(hash) ? "tache" : "dossier";
  const action = possibles.find((a) => a.cle === cle);
  if (action) action.faire();
}
