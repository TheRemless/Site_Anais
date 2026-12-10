// Écran « Procédures de l'assistant » (#/procedures, migration 310) : comment l'équipe traite un cas, pour l'administratrice de
// l'entreprise seule (réglages.ecrire) : voir, ajouter, modifier, activer, désactiver, supprimer. L'assistant ne reçoit que le titre et la
// ligne « quand l'utiliser » des procédures actives ; il lit le texte quand le cas se présente.
import { etat, entiteActive, peut } from "../etat.mjs";
import { h, vider, toast, confirmer } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { vide } from "./commun.mjs";
import { ACTIVES_MAX } from "../procedures-calc.mjs";
import { messageProcedure, champsProcedure } from "./procedures-champs.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";

const jour = (iso) => formatDate(String(iso || "").slice(0, 10));

export function vueProcedures() {
  chargerFeuillePilotage();
  const ent = entiteActive();
  if (!ent || !peut("reglages.ecrire")) return vide(tr("Accès réservé"), tr("Les procédures de l'assistant sont réservées à l'administratrice de l'entreprise."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  let lignes = [];
  const corps = h("div", { class: "mem-corps" });

  async function charger() {
    vider(corps).append(h("p", { class: "aide" }, tr("Chargement…")));
    try {
      const l = await etat.store.proceduresLister(ent.id);
      if (!Array.isArray(l)) {
        vider(corps).append(h("p", { class: "aide" }, tr("Les procédures ne sont pas encore installées dans la base.")));
        return;
      }
      lignes = l;
      rendre();
    } catch (err) {
      vider(corps).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire les procédures : {message}", { message: err.message })), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
    }
  }

  function ligne(p) {
    const li = h("li", { class: "mem-ligne" });
    const bascule = async (bouton) => {
      bouton.disabled = true;
      try {
        await etat.store.procedureModifier(p.id, { actif: !p.actif }, p.modifie_le);
        toast(p.actif ? tr("Procédure désactivée.") : tr("Procédure activée."));
        charger();
      } catch (err) {
        toast(messageProcedure(err), true);
        bouton.disabled = false;
      }
    };
    const lecture = () => {
      vider(li).append(
        h("p", { class: "mem-texte" }, h("strong", null, p.titre), p.actif ? null : h("span", { class: "mem-nombre" }, ` · ${tr("désactivée")}`)),
        h("p", { class: "mem-meta" }, h("span", null, p.quand)),
        h("details", null, h("summary", null, tr("Lire le texte")), h("p", { class: "proc-texte" }, p.corps)),
        h("p", { class: "mem-meta" }, h("span", null, p.source === "assistant" ? tr("Proposée par l'assistant") : tr("Écrite dans cet écran")), h("span", null, tr("modifié le {date}", { date: jour(p.modifie_le) }))),
        h("div", { class: "mem-actions" }, h("button", { class: "secondaire", type: "button", onclick: edition }, tr("Modifier")), h("button", { class: "secondaire", type: "button", onclick: (e) => bascule(e.currentTarget) }, p.actif ? tr("Désactiver") : tr("Activer")), h("button", { class: "lien danger", type: "button", onclick: supprimer }, tr("Supprimer")))
      );
    };
    const edition = () => vider(li).append(formulaire(p, lecture));
    const supprimer = async () => {
      if (!(await confirmer(tr("Supprimer la procédure « {titre} » ? L'assistant ne la suivra plus. Pour la garder sans qu'il s'en serve, désactivez-la.", { titre: p.titre }), tr("Supprimer"), true))) return;
      try {
        await etat.store.procedureSupprimer(p.id);
        toast(tr("Procédure supprimée."));
        charger();
      } catch (err) {
        toast(messageProcedure(err), true);
      }
    };
    lecture();
    return li;
  }

  // Le formulaire d'ajout (p absent) ou de modification. La version lue part avec l'enregistrement : changée entre-temps, rien n'est écrasé.
  function formulaire(p, annuler) {
    const c = champsProcedure(p ? p.id : "nouvelle", p || {});
    const bouton = h("button", { class: "principal", type: "submit" }, p ? tr("Enregistrer") : tr("Ajouter la procédure"));
    return h(
      "form",
      {
        class: p ? "mem-edition" : "mem-ajout",
        onsubmit: async (e) => {
          e.preventDefault();
          const v = c.verifier();
          if (!v || bouton.disabled) return;
          bouton.disabled = true;
          try {
            if (p) await etat.store.procedureModifier(p.id, v, p.modifie_le);
            else await etat.store.procedureCreer(ent.id, v);
            toast(p ? tr("Procédure modifiée.") : tr("Procédure ajoutée."));
            charger();
          } catch (err) {
            c.dire(messageProcedure(err));
            bouton.disabled = false;
          }
        },
      },
      c.bloc,
      h("div", { class: "mem-actions" }, bouton, annuler ? h("button", { class: "secondaire", type: "button", onclick: annuler }, tr("Annuler")) : null)
    );
  }

  function rendre() {
    const actives = lignes.filter((p) => p.actif).length;
    const nouveau = h("details", { class: "mem-ajout-pli" }, h("summary", { class: "bouton secondaire" }, tr("Nouvelle procédure")), formulaire(null, null));
    vider(corps).append(
      h(
        "section",
        { class: "st-bloc mem-bloc" },
        h("h2", { class: "st-titre" }, tr("Procédures"), " ", h("span", { class: "mem-nombre" }, pluriel(actives, N_("{n} active"), N_("{n} actives")))),
        h("p", { class: "aide" }, tr("Comment l'équipe traite un cas. L'assistant voit le titre et la ligne « Quand l'utiliser » des procédures actives, {max} au plus, et lit le texte quand le cas se présente. Une procédure ne lui permet jamais d'écrire sans votre clic. Jamais de nom de client, de numéro de compte ou de téléphone, ni de net ou de commission chiffrés.", { max: ACTIVES_MAX })),
        nouveau,
        lignes.length ? h("ul", { class: "mem-liste" }, lignes.map(ligne)) : h("p", { class: "vide-court" }, tr("Aucune procédure pour l'instant. Ajoutez-en une ici, ou expliquez un cas à l'assistant : il vous proposera de le garder."))
      )
    );
  }

  charger();
  return h(
    "div",
    { class: "st memoire pil-ecran", "data-titre": tr("Procédures de l'assistant") },
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Procédures de l'assistant")), h("p", { class: "sous" }, ent.nom)), h("a", { class: "bouton secondaire petit", href: "#/reglages" }, tr("Réglages"))),
    corps
  );
}
