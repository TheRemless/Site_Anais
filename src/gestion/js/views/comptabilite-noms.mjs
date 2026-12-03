// Le nom d'un moyen de paiement, dans les réglages de l'entreprise de la ligne.
import { tr } from "../i18n.mjs";
import { MOYEN_SORTIE_BANQUE } from "../paiements-partenaire-calc.mjs";
export function nomMoyenDe(cx, id) {
  if (!id) return "";
  if (id === MOYEN_SORTIE_BANQUE) return tr("Banque");
  const m = ((cx.reglages().listes || {}).moyens || []).find((x) => x.id === id);
  return m ? tr(m.label) : id;
}
