// Abonnement, côté agence (lot V6) : la page de son administration (statut, formule, échéance, ce qui se passe ensuite, règlements notés) et
// l'écran d'une agence suspendue ou fermée. Rien ne se règle ici : l'éditeur note les règlements, l'agence a un moyen de le joindre.
import { etat } from "../etat.mjs";
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { formatDate, formatNombre } from "../calc.mjs";
import { lireAbonnement, statutDe, suite } from "../abonnement-calc.mjs";
import { feuilleAbonnement, phrase } from "./bandeau-abonnement.mjs";
import { moduleDeLOption } from "../modules.mjs";

const lienSur = (c) => (c && /^(https:\/\/|mailto:|tel:)/i.test(String(c.lien || "")) ? c : null);
const contact = (c, classe = "bouton principal") => (lienSur(c) ? h("a", { class: classe, href: c.lien, rel: "noopener", target: c.lien.startsWith("https://") ? "_blank" : null }, c.libelle || tr("Nous contacter")) : h("p", { class: "aide" }, tr("Écrivez à la personne qui vous a ouvert l'outil.")));
export const etiquetteStatut = (id) => {
  const s = statutDe(id);
  return h("span", { class: `statut abo-statut ${s.ton}` }, h("span", { class: "point" }), tr(s.nom));
};
// L'argent de l'abonnement n'est pas celui des dossiers : le droit « montants » d'une entreprise ne le masque pas (un compte éditeur n'en a aucun).
export const argent = (n, devise) => `${Number(n) < 0 ? "- " : ""}${devise} ${formatNombre(Math.abs(Number(n)))}`;
export const montantPeriode = (A) => (A.montant === null || A.montant === undefined ? null : `${argent(A.montant, A.devise)} ${A.periode === "an" ? tr("par an") : tr("par mois")}`);

async function lire() {
  return etat.store.monAbonnement ? lireAbonnement(await etat.store.monAbonnement()) : null;
}

export async function vueAbonnement() {
  feuilleAbonnement();
  const titre = tr("Abonnement");
  const page = h("div", { class: "abonnement", "data-titre": titre });
  let A;
  try {
    A = await lire();
  } catch (err) {
    page.append(h("div", { class: "entete" }, h("h1", null, titre)), h("p", { class: "erreur-form", role: "alert" }, tr("Abonnement illisible pour l'instant : {message}", { message: err.message })));
    return page;
  }
  page.actualiser = () => true;
  if (!A) return page.append(h("div", { class: "entete" }, h("h1", null, titre)), h("p", null, tr("Votre organisation n'a pas d'abonnement à suivre ici."))), page;
  const date = { essai: A.essai_fin, actif: A.prochaine_echeance, impaye: A.grace_fin }[A.statut];
  const libelleDate = { essai: tr("Fin de l'essai"), actif: tr("Prochaine échéance"), impaye: tr("Lecture seule après le") }[A.statut];
  const ligne = (nom, valeur) => (valeur ? [h("dt", null, nom), h("dd", null, valeur)] : []);
  const options = (A.options || []).map((o) => tr((moduleDeLOption(o) || { nom: o }).nom)).join(", ");
  page.append(
    h("div", { class: "entete" }, h("div", null, h("h1", null, titre), h("p", { class: "sous" }, A.organisation))),
    h(
      "section",
      { class: "abo-etat" },
      h("p", { class: "abo-etat-titre" }, etiquetteStatut(A.statut)),
      ...suite(A).map((s) => h("p", null, phrase(s))),
      h("div", { class: "actions gauche" }, contact(A.contact))
    )
  );
  if (A.administre)
    page.append(
      h(
        "section",
        null,
        h("h2", null, tr("Votre formule")),
        h("dl", { class: "abo-faits" }, ligne(tr("Formule"), A.formule || tr("Pas encore fixée")), ligne(tr("Montant"), montantPeriode(A)), date ? ligne(libelleDate, formatDate(date)) : [], ligne(tr("Options"), options || tr("Aucune")))
      ),
      h(
        "section",
        null,
        h("h2", null, tr("Règlements reçus")),
        A.encaissements.length
          ? h(
              "table",
              { class: "tableau simple abo-reglements" },
              h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Reçu le")), h("th", { scope: "col", class: "num" }, tr("Montant")), h("th", { scope: "col" }, tr("Moyen")), h("th", { scope: "col" }, tr("Échéance suivante")))),
              h("tbody", null, A.encaissements.map((e) => h("tr", null, h("td", { "data-label": tr("Reçu le") }, formatDate(e.recu_le)), h("td", { class: "num", "data-label": tr("Montant") }, argent(e.montant, e.devise)), h("td", { "data-label": tr("Moyen") }, [e.moyen, e.reference].filter(Boolean).join(", ")), h("td", { "data-label": tr("Échéance suivante") }, e.echeance ? formatDate(e.echeance) : tr("Inchangée")))))
            )
          : h("p", { class: "aide" }, tr("Aucun règlement noté. Un règlement apparaît ici dès que nous l'avons reçu et noté."))
      ),
      A.historique.length
        ? h("section", null, h("h2", null, tr("Changements")), h("ul", { class: "abo-changements" }, A.historique.map((x) => h("li", null, h("span", { class: "abo-quand" }, formatDate(String(x.le).slice(0, 10))), " ", x.genre === "statut" ? tr(statutDe(x.apres).nom) : x.genre === "essai" ? tr("Essai prolongé jusqu'au {date}", { date: formatDate(x.apres) }) : tr("Délai donné jusqu'au {date}", { date: formatDate(x.apres) })))))
        : ""
    );
  return page;
}

// L'écran d'une agence suspendue ou fermée, à la place de l'outil. Rend null pour tout autre compte : l'appelant continue comme avant.
export async function ecranFerme({ deconnecter = null, demo = null, langues = null } = {}) {
  const A = await lire().catch(() => null);
  if (!A || A.ouverte) return null;
  etat.abonnement = A;
  feuilleAbonnement();
  const ferme = A.statut === "ferme";
  return h(
    "div",
    { class: "connexion abo-ferme" },
    langues,
    h("h1", null, ferme ? tr("Le compte de {nom} est fermé", { nom: A.organisation }) : tr("L'accès de {nom} est suspendu", { nom: A.organisation })),
    ferme ? h("p", null, tr("Les écrans ne sont plus disponibles.")) : h("p", null, tr("Les écrans sont fermés pour toute l'équipe. Vos données sont gardées et les messages WhatsApp de vos clients continuent d'être rangés.")),
    h("p", null, ferme ? tr("Pour une question sur vos données, écrivez-nous.") : tr("Contactez-nous pour rouvrir l'accès : tout revient comme avant.")),
    h("div", { class: "actions gauche" }, contact(A.contact), deconnecter ? h("button", { class: "secondaire", type: "button", onclick: deconnecter }, tr("Se déconnecter")) : null),
    demo
  );
}
