// Ce qui a changé entre un relevé envoyé et les données d'aujourd'hui, ligne par ligne : « avant » barré, « après ». Utilisé par l'écran Relevés
// et par le mois de la Comptabilité.
import { h } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { tr } from "../i18n.mjs";

export const CHAMPS = {
  date_service: () => tr("Date du service"),
  dossier: () => tr("Dossier"),
  libelle: () => tr("Service"),
  annule: () => tr("Annulé"),
  sur_place: () => tr("Payé sur place"),
  vente: () => tr("Vente"),
  net_prevu: () => tr("Net prévu"),
  net_paye: () => tr("Net payé"),
  paiements: () => tr("Versements"),
  commission_prevue: () => tr("Commission prévue"),
  commission_recue: () => tr("Commission reçue"),
  commission_recue_le: () => tr("Commission reçue le"),
  part: () => tr("Part de l'agence"),
  factures: () => tr("Factures et avoirs"),
};
const MONTANTS = new Set(["vente", "net_prevu", "net_paye", "commission_prevue", "commission_recue", "part"]);
// `argent` : met en forme un montant dans la devise de l'entreprise.
export const valeurChangee = (champ, v, argent) => {
  if (v === null || v === "") return tr("rien");
  if (typeof v === "boolean") return v ? tr("oui") : tr("non");
  if (MONTANTS.has(champ)) return argent(v);
  if (champ === "date_service" || champ === "commission_recue_le") return formatDate(v);
  // Listes écrites par comparer() : « numéro montant » pour les factures, « date montant » pour les versements, séparés par « + ».
  if (champ === "factures" || champ === "paiements") return v.split(" + ").map((x) => { const [a, montant] = x.split(" "); return `${champ === "paiements" ? formatDate(a) : a} (${argent(Number(montant))})`.trim(); }).join(" + ");
  return String(v);
};

export const listeChangements = (changements, argent) =>
  h(
    "ul",
    null,
    changements.map((c) =>
      h(
        "li",
        null,
        h("strong", null, [c.ligne.dossier, c.ligne.libelle].filter(Boolean).join(", ")),
        c.type === "ajoute" ? h("p", null, tr("Ajouté au relevé")) : c.type === "retire" ? h("p", null, tr("Retiré du relevé")) : h("ul", null, c.champs.map((x) => h("li", null, tr("{champ} :", { champ: CHAMPS[x.champ]() }), " ", h("s", null, valeurChangee(x.champ, x.avant, argent)), " ", h("span", { class: "sr-seulement" }, tr("devient")), h("b", null, valeurChangee(x.champ, x.apres, argent)))))
      )
    )
  );
