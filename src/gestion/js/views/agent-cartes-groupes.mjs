// Les cartes d'annulation, d'avis de météo et de rappels de l'Assistant (refonte du 06.12.2026), leurs suites et le « Défaire » des cartes hors argent, en UN seul module chargé à la
// demande : des entrées séparées découpent le code du premier écran en plus de morceaux (budget de vitesse), et ce que views/agent.mjs garde en propre pèse sur les écrans d'avance.
// `ctx` : ce que views/agent.mjs prête (ses fonctions de redessin, de validation, d'entreprise ; voir ctxGroupes).
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { carteAnnulation, suiteAnnulation, defaireCarte, ecrireAnnulation } from "./agent-annulation.mjs";
import { carteMeteo } from "./agent-meteo.mjs";
import { carteRappels } from "./agent-rappels.mjs";
import { blocDefaire, defaireSimple, noterDefaire as noterDefaireCarte } from "./agent-defaire.mjs";

export function carteGroupe(c, ctx) {
  const base = { valider: () => ctx.valider(c), changer: (idChamp) => { ctx.redessiner(c); const champ = idChamp && document.getElementById(idChamp); if (champ) champ.focus({ preventScroll: true }); } };
  if (c.genre === "annulation") return carteAnnulation(c, base);
  if (c.genre === "meteo") return carteMeteo(c, base);
  return carteRappels(c, { valider: base.valider, ouvrir: (adresse) => ctx.naviguer(adresse) });
}
export function suiteGroupe(c, ctx) {
  if (c.genre === "rappels") return h("div", { class: "actions gauche agent-suite" }, h("a", { class: "bouton secondaire", href: "#/soir" }, tr("Ouvrir le Point du soir")));
  if (c.genre !== "annulation") return null;
  const defaire = () => defaireCarte(c, { enValidation: ctx.enValidation, finir: (x) => { const maj = ctx.toutesLesCartes().find((y) => y.id === x.id); if (maj) ctx.redessiner(Object.assign(maj, { resultat: x.resultat })); } });
  return suiteAnnulation(c, { defaire: (bouton) => ctx.agir(bouton, { faire: defaire }), redessiner: ctx.redessiner });
}
// Les services, la facture et le dossier s'écrivent ensemble dans la base (agent_annulation, migration 270) ; jamais par « Tout valider » (VALIDABLES).
export async function validerAnnulation(c, { seule, motifCarte }) {
  const r = !seule ? { ok: false, motif: tr("Cette carte se valide une par une, sur elle-même.") } : await ecrireAnnulation(c);
  return !r.ok && !r.motif ? { ...r, motif: ["decidee", "reprise", "libre"].includes(r.raison) ? motifCarte(r.refus) : tr("Rien n'a été enregistré.") } : r;
}
// Sous une modification ou un dossier créé, validé : « Annuler la modification » ou « Annuler la création » tant que c'est permis.
export function suiteDefaire(c, base, ctx) {
  const bloc = blocDefaire(c, { agir: ctx.agir, defaireSimple: (x) => defaireSimple(x, ctx) });
  return bloc ? h("div", { class: "agent-suite-defaire" }, base, bloc) : base;
}
export const noterDefaire = (c, r, ctx) => noterDefaireCarte(c, r, ctx);
