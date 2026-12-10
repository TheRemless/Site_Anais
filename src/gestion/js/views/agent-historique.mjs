// L'écran « Ce que l'Assistant a fait » (#/agent/historique, refonte du 06.12.2026) : les cartes validées, du plus récent au plus ancien, avec « Défaire » tant que c'est permis.
// Chargé à la demande depuis views/agent.mjs (vueHistorique), qui lui prête enregistrerReservation (la fiche cachée d'une modification) sans que cet écran l'importe lui-même.
import { etat, changerEntite, permissionsDe, reglagesDe, entitesAccessibles } from "../etat.mjs";
import { agentActif } from "../agent-calc.mjs";
import { h, icone, toast } from "../ui.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { prenomEquipe } from "../agent-equipe-calc.mjs";
import { groupesParJour, defairePermis, etatCarte } from "../agent-historique-calc.mjs";
import { poserFeuille } from "./agent-feuille.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";

poserFeuille();

const GENRES = { dossier: N_("Nouveau dossier"), reservation: N_("Service à ajouter"), modification: N_("Modification"), reponse: N_("Réponse au client"), temps: N_("Temps de trajet"), reglage: N_("Réglage"), amelioration: N_("Amélioration de l'outil"), brochure: N_("Brochure à importer"), argent: N_("Argent"), annulation: N_("Annulation"), meteo: N_("Avis de météo"), rappels: N_("Rappels de demain"), correction: N_("Correction"), rattachement: N_("Rattachement"), fusion_clients: N_("Fusion de deux fiches"), procedure: N_("Procédure") };
const heure = (iso) => {
  try {
    return new Intl.DateTimeFormat(localeActive(), { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return String(iso).slice(11, 16);
  }
};
const resume = (c) => {
  const d = c.donnees || {};
  if (c.genre === "annulation") return [d.dossier_ref, pluriel((d.services || []).length, N_("{n} service"), N_("{n} services"))].filter(Boolean).join(", ");
  if (c.genre === "modification") return [d.libelle, [d.avant, d.valeur].filter((x) => x !== undefined && x !== "").join(" → ")].filter(Boolean).join(" : ");
  if (c.genre === "meteo" || c.genre === "rappels") return d.date ? formatDate(d.date) : "";
  if (c.genre === "correction" || c.genre === "rattachement") return [d.libelle, c.titre].filter(Boolean).join(", ");
  return c.titre || "";
};

// `aides.enregistrerReservation` : la fiche cachée d'une réservation (views/agent-valider.mjs), pour défaire une modification.
export async function vueHistorique(aides = {}) {
  chargerFeuillePilotage();
  const racine = h("div", { class: "agent-historique pil-ecran","data-titre": tr("Ce que l'Assistant a fait") });
  const liste = h("div", { class: "historique-liste" });
  racine.append(
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Ce que l'Assistant a fait")), h("p", { class: "sous" }, tr("Les cartes validées, de la plus récente à la plus ancienne. « Défaire » reste possible dans l'heure, tant que rien n'est parti au client."))), h("a", { class: "bouton secondaire", href: "#/agent" }, tr("Retour à l'Assistant"))),
    liste
  );
  const moi = (etat.moi && etat.moi.user_id) || "";
  const equipe = (etat.store.equipe ? await etat.store.equipe(etat.entiteId).catch(() => []) : []) || [];
  const enCours = new Set();
  // Un « Défaire » lancé : le bouton reste grisé jusqu'à la fin, confirmation comprise (deux touchers ne donnent pas deux retours en arrière).
  const lances = new Set();
  const nomDe = (id) => (id && id !== moi ? prenomEquipe(equipe, id) || tr("une personne de l'équipe") : "");

  // « Défaire » : chaque genre passe par le code de sa carte dans l'Assistant, avec sa confirmation et ses refus (rien n'est réécrit ici).
  async function defaire(c) {
    if (enCours.has(c.id) || lances.has(c.id)) return;
    lances.add(c.id);
    dessiner();
    try {
      if (c.genre === "annulation") {
        const m = await import("./agent-annulation.mjs");
        await m.defaireCarte(c, { enValidation: enCours, finir: () => {} });
      } else if (["correction", "rattachement", "fusion_clients"].includes(c.genre)) {
        enCours.add(c.id);
        const m = await import("./agent-corrections.mjs");
        await m.defaireCorrection(c, { motifCarte: () => tr("Rien n'a été défait.") });
      } else if (c.genre === "argent") {
        enCours.add(c.id);
        const m = await import("./agent-argent.mjs");
        const r = await m.defaireArgent(c);
        if (r) toast(r.ok ? tr("Écriture annulée.") : r.motif || (r.raison === "ecran" ? tr("Pour revenir en arrière, passez par l'écran.") : tr("Rien n'a été défait.")), !r.ok);
      } else {
        const m = await import("./agent-defaire.mjs");
        // Écrire dans l'entreprise de la carte le temps de la fiche, puis revenir ; refus sans rien écrire sans le droit.
        const dansEntreprise = async (id, fn) => {
          const origine = etat.entiteId;
          if (!id || id === origine) return fn();
          if (!permissionsDe(id).includes("dossiers.ecrire")) return { ok: false, motif: tr("Votre rôle ne permet pas de modifier un dossier ici. Rien n'a été enregistré.") };
          changerEntite(id, { naviguer: false });
          try {
            return await fn();
          } finally {
            if (etat.entiteId !== origine) changerEntite(origine, { naviguer: false });
          }
        };
        const entiteVisee = (carte) => ((etat.brut.reservations || []).find((x) => x.id === (carte.donnees || {}).reservation_id) || {}).entite_id || (carte.donnees || {}).entite_id || null;
        await m.defaireSimple(c, { dansEntreprise, entiteVisee, enValidation: enCours, majOccupe: () => dessiner(), toutesLesCartes: () => cartes, redessiner: () => {}, enregistrerReservation: aides.enregistrerReservation });
      }
    } finally {
      enCours.delete(c.id);
      lances.delete(c.id);
      await relire();
    }
  }

  let cartes = [];
  let plusieurs = false;
  function dessiner() {
    const jours = groupesParJour(cartes);
    if (!jours.length) return void liste.replaceChildren(h("p", { class: "vide" }, tr("Rien de validé pour l'instant : les cartes que vous validez dans l'Assistant apparaissent ici.")));
    liste.replaceChildren(
      ...jours.map(({ jour, cartes: du }) =>
        h(
          "section",
          { class: "historique-jour" },
          h("h2", null, formatDate(jour)),
          h(
            "ul",
            { class: "agent-services historique-cartes" },
            du.map((c) => {
              const defaite = etatCarte(c) === "defaite";
              const par = nomDe(c.decide_par);
              return h(
                "li",
                { class: `historique-carte${defaite ? " defaite" : ""}` },
                h("span", null, h("strong", null, tr(GENRES[c.genre] || N_("Proposition"))), h("small", null, [heure(c.decide_le || c.cree_le), plusieurs ? c.entreprise : "", resume(c), par ? tr("par {prenom}", { prenom: par }) : ""].filter(Boolean).join(", ")), defaite ? h("small", { class: "tag" }, icone("coche", 14), tr("Défaite")) : null),
                h(
                  "span",
                  { class: "actions gauche" },
                  defairePermis(c) ? h("button", { class: "secondaire", type: "button", disabled: enCours.has(c.id) || lances.has(c.id), onclick: () => defaire(c) }, tr("Défaire")) : null,
                  h("a", { class: "bouton secondaire", href: `#/agent/${c.conversation_id}` }, tr("Ouvrir"))
                )
              );
            })
          )
        )
      )
    );
  }
  // Les entreprises où l'Assistant travaille pour cette personne (espace unifié Secret et Taxi : les deux), l'entreprise active à défaut.
  const entreprises = () => {
    const l = entitesAccessibles().filter((e) => permissionsDe(e.id).includes("dossiers.ecrire") && agentActif(reglagesDe(e.id)));
    return l.length ? l : entitesAccessibles().filter((e) => e.id === etat.entiteId);
  };
  async function relire() {
    try {
      const lues = await Promise.all(entreprises().map(async (e) => ((await etat.store.agentHistorique(e.id)) || []).map((c) => ({ ...c, entreprise: e.nom }))));
      cartes = lues.flat();
      plusieurs = lues.filter((l) => l.length).length > 1;
    } catch (err) {
      console.error("agent : historique", err);
      liste.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("L'historique n'a pas pu être lu : réessayez.")));
      return;
    }
    dessiner();
  }
  await relire();
  return racine;
}
