// La liste derrière un chiffre de « Toutes les entreprises » (08.12.2026, audit argent n° 19). Chargée au premier toucher. Les lignes viennent des
// mêmes faits que les Statistiques, avec les règles de la vue d'ensemble (lignesGroupe) : le total de la liste est le chiffre touché.
import { etat } from "../etat.mjs";
import { h, modal } from "../ui.mjs";
import { formatDate, montantEnDevise } from "../calc.mjs";
import { lignesGroupe, partDuClassement, sommeConvertie } from "../groupe.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

const PAR_PAGE = 100;
const montant = (n, dev) => montantEnDevise(Math.round(Number(n) || 0), dev, { centimes: false });

// `societes` : [{ entite, mode }] ; `mesure` : voir lignesGroupe ; `filtre` : { client } ou { pays }.
export function ouvrirListeGroupe({ titre, mesure, societes, du, au, jour, cible, taux, filtre = null }) {
  const corps = h("div", { class: "modal-corps gr-liste", "aria-live": "polite" }, h("p", { class: "aide" }, tr("Chargement…")));
  const fermer = modal(titre, corps, { feuille: true, large: true, protege: false });
  const source = mesure === "encaisse" || mesure === "ecarts" ? "paiements" : "dossiers";
  const periode = mesure === "impayes" || mesure === "pipeline" ? tr("à ce jour") : du === au ? formatDate(du) : tr("du {du} au {au}", { du: formatDate(du), au: formatDate(au) });

  async function charger() {
    try {
      const blocs = await Promise.all(
        societes.map(async ({ entite, mode }) => {
          const faits = await etat.store.analyseFaits({ entiteId: entite.id, debut: du, fin: au, jour, parties: [source] });
          return { entite, lignes: lignesGroupe(mesure, faits, { du, au, jour, mode, filtre }) };
        })
      );
      dessiner(blocs.filter((b) => b.lignes.length));
    } catch (err) {
      corps.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Lecture impossible : {message}", { message: err.message })), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
    }
  }

  function ligne(l, entite) {
    return h("li", null,
      h("div", null,
        h("a", { href: `#/dossier/${l.dossier_id}?entite=${entite.id}`, onclick: () => fermer() }, [l.ref, l.client].filter(Boolean).join(" · ") || tr("Dossier")),
        h("span", { class: "aide" }, [l.date ? formatDate(l.date) : tr("Sans date"), l.accepte === true ? tr("accepté") : l.accepte === false ? tr("pas accepté") : ""].filter(Boolean).join(", "))),
      h("strong", null, montant(l.montant, l.devise)));
  }

  function dessiner(lus) {
    // Une barre « Meilleurs clients » ne compte que ses rangs : les autres dossiers du même nom se montrent à part, hors du total.
    const parts = lus.map((b) => ({ entite: b.entite, ...partDuClassement(b.lignes, filtre && filtre.comptes) }));
    const autres = parts.flatMap((b) => b.autres.map((l) => ({ l, entite: b.entite })));
    const blocs = parts.map((b) => ({ entite: b.entite, lignes: b.comptees })).filter((b) => b.lignes.length);
    const toutes = blocs.flatMap((b) => b.lignes);
    const total = sommeConvertie(toutes, cible, taux);
    // replaceChildren écrirait « null » : les blocs absents sont retirés.
    const blocsEcran = [
      h("p", { class: "gr-liste-somme" }, h("strong", null, montant(total.montant, cible)), h("span", null, `${pluriel(toutes.length, N_("{n} ligne"), N_("{n} lignes"))}, ${periode}`)),
      total.manquantes.length ? h("p", { class: "bandeau-info" }, tr("Les montants en {liste} ne sont pas convertis en {cible} (taux manquant) et n'entrent pas dans les totaux.", { liste: total.manquantes.join(", "), cible })) : null,
      !toutes.length ? h("p", { class: "vide-court" }, tr("Aucune donnée sur la période.")) : null,
      ...blocs.map((b) => {
        const ul = h("ul", { class: "a-rendre" }, b.lignes.slice(0, PAR_PAGE).map((l) => ligne(l, b.entite)));
        let vues = PAR_PAGE;
        const suite = b.lignes.length > PAR_PAGE ? h("button", { class: "lien", type: "button", onclick: () => {
          ul.append(...b.lignes.slice(vues, vues + PAR_PAGE).map((l) => ligne(l, b.entite)));
          vues += PAR_PAGE;
          if (vues >= b.lignes.length) suite.remove();
        } }, tr("Voir la suite ({n})", { n: b.lignes.length - PAR_PAGE })) : null;
        return h("section", null, societes.length > 1 ? h("h3", null, `${b.entite.nom}, ${montant(sommeConvertie(b.lignes, cible, taux).montant, cible)}`) : null, ul, suite);
      }),
      autres.length ? h("section", null, h("h3", null, tr("Hors de ce classement : autre fiche du même nom ou autre devise")), h("ul", { class: "a-rendre" }, autres.map((x) => ligne(x.l, x.entite)))) : null,
    ];
    corps.replaceChildren(...blocsEcran.filter(Boolean));
  }

  charger();
}
