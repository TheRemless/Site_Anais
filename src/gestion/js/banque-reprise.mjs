// Banque : deux gestes au même instant sur le même relevé (valider pendant qu'un collègue l'annule) peuvent s'interbloquer. La base annule alors
// l'un des deux EN ENTIER (40P01) : rien n'est écrit, le geste peut se rejouer (relecture R465-D01).
import { conflitPassager } from "./paiements-partenaire-calc.mjs";
import { N_ } from "./i18n.mjs";

export const RELEVE_PARTI = N_("Ce relevé vient d'être remplacé ou annulé : rechargez la Banque");
export const RELEVE_OCCUPE = N_("Quelqu'un modifie ce relevé au même instant : rien n'a été enregistré, recommencez.");

// Joue `geste`. Sur un conflit passager : relit (`relire` rend vrai si le relevé affiché est toujours celui en place), puis rejoue UNE fois.
// Second conflit ou reprise sans effet (`vide`) : l'erreur dit de recommencer ; relevé parti entre-temps : de recharger. Toute autre erreur passe telle quelle.
// `rejouer: false` (rouvrir) : le geste vise un mouvement, pas ce que la personne a vu. Un collègue a pu le classer autrement pendant le conflit, le
// rejeu déferait son travail (R465-E03). L'erreur porte `relu` : l'écran se relit et la personne refait le geste si elle le veut encore.
export async function avecReprise(geste, { relire = async () => true, vide = () => false, rejouer = true } = {}) {
  try {
    return await geste();
  } catch (err) {
    if (!conflitPassager(err)) throw err;
  }
  const occupe = () => Object.assign(new Error(RELEVE_OCCUPE), { code: "40P01" });
  if (!rejouer) throw Object.assign(occupe(), { relu: true });
  if (!(await relire())) throw new Error(RELEVE_PARTI);
  let r;
  try {
    r = await geste();
  } catch (err) {
    throw conflitPassager(err) ? occupe() : err;
  }
  if (vide(r)) throw occupe();
  return r;
}
