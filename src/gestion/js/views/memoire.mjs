// Écran « Mémoire de l'assistant » (#/memoire, migration 186) : ce que l'assistant a retenu de l'entreprise (habitudes) et de ses clients,
// pour l'administratrice de l'entreprise seule (réglages.ecrire) : voir, chercher, ajouter une habitude, modifier, supprimer. Les mêmes
// refus que la base avant l'envoi (memoire-calc.mjs). Les souvenirs d'un client s'ajoutent depuis l'Assistant ; ils partent avec sa fiche.
import { etat, entiteActive, peut, enregistrerReglages } from "../etat.mjs";
import { memoireAllumee } from "../agent-memoire.mjs";
import { h, vider, toast, confirmer } from "../ui.mjs";
import { formatDate, formatNombre } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { vide } from "./commun.mjs";
import { HABITUDES_MAX, MESSAGES_REFUS, SOURCES, TEXTE_MAX, grouperMemoire, longueur, raisonErreur, refusAvantEnvoi, texteSouvenir } from "../memoire-calc.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";

const jour = (iso) => formatDate(String(iso || "").slice(0, 10));
const messageErreur = (err) => {
  const r = raisonErreur(err);
  return r ? tr(MESSAGES_REFUS[r]) : tr("Impossible d'enregistrer : {message}", { message: err.message });
};

export function vueMemoire() {
  chargerFeuillePilotage();
  const ent = entiteActive();
  if (!ent || !peut("reglages.ecrire")) return vide(tr("Accès réservé"), tr("La mémoire de l'assistant est réservée à l'administratrice de l'entreprise."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  let lignes = [];
  let filtre = "";
  // R385-12 : le corps se refait à chaque frappe de la recherche ; seule une petite région stable dit le résultat au lecteur d'écran.
  const corps = h("div", { class: "mem-corps" });
  const bilan = h("p", { class: "visuellement-cache", role: "status" });

  async function charger() {
    vider(corps).append(h("p", { class: "aide" }, tr("Chargement…")));
    try {
      const l = await etat.store.memoireLister(ent.id);
      if (!Array.isArray(l)) {
        vider(corps).append(h("p", { class: "aide" }, tr(MESSAGES_REFUS.absente)));
        return;
      }
      lignes = l;
      rendre();
    } catch (err) {
      vider(corps).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire la mémoire : {message}", { message: err.message })), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
    }
  }

  // Un champ de texte borné, avec le compte des caractères et le refus dit tout de suite.
  function champTexte({ id, valeur = "", client = false, libelle }) {
    const zone = h("textarea", { id, rows: 2, maxlength: TEXTE_MAX, class: "mem-zone" }, valeur);
    zone.value = valeur;
    const compte = h("small", { class: "mem-compte" });
    const erreur = h("p", { class: "erreur-form", role: "alert", hidden: true });
    const maj = () => {
      compte.textContent = tr("{n} sur {max} caractères", { n: zone.value.length, max: TEXTE_MAX });
      erreur.hidden = true;
    };
    zone.addEventListener("input", maj);
    maj();
    const verifier = () => {
      const r = refusAvantEnvoi(zone.value, { client });
      if (!r) return texteSouvenir(zone.value);
      erreur.textContent = tr(MESSAGES_REFUS[r]);
      erreur.hidden = false;
      zone.focus();
      return null;
    };
    const dire = (msg) => ((erreur.textContent = msg), (erreur.hidden = false));
    return { bloc: h("div", { class: "champ mem-champ" }, h("label", { for: id }, libelle), zone, compte, erreur), zone, verifier, dire };
  }

  function ligneSouvenir(l) {
    const li = h("li", { class: "mem-ligne" });
    const lecture = () => {
      vider(li).append(
        h("p", { class: "mem-texte" }, l.texte),
        h("p", { class: "mem-meta" }, h("span", null, tr(SOURCES[l.source] || SOURCES.ecran)), h("span", null, tr("le {date}", { date: jour(l.cree_le) })), l.modifie_le && l.modifie_le !== l.cree_le ? h("span", null, tr("modifié le {date}", { date: jour(l.modifie_le) })) : null),
        h("div", { class: "mem-actions" }, h("button", { class: "secondaire", type: "button", onclick: edition }, tr("Modifier")), h("button", { class: "lien danger", type: "button", onclick: supprimer }, tr("Supprimer")))
      );
    };
    const edition = () => {
      const c = champTexte({ id: `mem-${l.id}`, valeur: l.texte, client: !!l.client_id, libelle: tr("Souvenir") });
      vider(li).append(
        h(
          "form",
          {
            class: "mem-edition",
            onsubmit: async (e) => {
              e.preventDefault();
              const t = c.verifier();
              if (!t) return;
              try {
                await etat.store.memoireModifier(l.id, t);
                toast(tr("Souvenir modifié."));
                charger();
              } catch (err) {
                c.dire(messageErreur(err));
              }
            },
          },
          c.bloc,
          h("div", { class: "mem-actions" }, h("button", { class: "principal", type: "submit" }, tr("Enregistrer")), h("button", { class: "secondaire", type: "button", onclick: lecture }, tr("Annuler")))
        )
      );
      c.zone.focus();
    };
    const supprimer = async () => {
      if (!(await confirmer(tr("Supprimer ce souvenir ? L'assistant ne s'en servira plus."), tr("Supprimer"), true))) return;
      try {
        await etat.store.memoireSupprimer(l.id);
        toast(tr("Souvenir supprimé."));
        charger();
      } catch (err) {
        toast(messageErreur(err), true);
      }
    };
    lecture();
    return li;
  }

  // La place libre (R385-02) : la base refuse au-delà de 60 habitudes ou de 4 000 caractères ; l'écran le dit avant l'envoi.
  const placeDite = (p) => tr("{n} caractères sur {max}", { n: formatNombre(p.utilises), max: formatNombre(p.max) });
  function formulaireAjout(nbHabitudes, place) {
    const c = champTexte({ id: "mem-nouveau", libelle: tr("Nouvelle habitude") });
    const plein = nbHabitudes >= HABITUDES_MAX || place.utilises >= place.max;
    return h(
      "form",
      {
        class: "mem-ajout",
        onsubmit: async (e) => {
          e.preventDefault();
          const t = c.verifier();
          if (!t) return;
          if (place.utilises + longueur(t) > place.max) return c.dire(tr(MESSAGES_REFUS.plein));
          try {
            const r = await etat.store.memoireAjouter(ent.id, t);
            toast(r && r.deja ? tr("Ce souvenir existe déjà.") : tr("Habitude ajoutée."));
            charger();
          } catch (err) {
            c.dire(messageErreur(err));
          }
        },
      },
      c.bloc,
      h("p", { class: "aide" }, tr("Par exemple : « Pickup à 8 h pour l'excursion du matin » ou « Le chauffeur attend à l'entrée principale de l'hôtel du bout de la plage ».")),
      h("button", { class: "principal", type: "submit", disabled: plein }, tr("Ajouter l'habitude")),
      plein ? h("p", { class: "aide" }, tr(MESSAGES_REFUS.plein)) : null
    );
  }

  function rendre() {
    const G = grouperMemoire(lignes, { filtre });
    const trouves = G.habitudes.length + G.clients.reduce((n, g) => n + g.souvenirs.length, 0);
    bilan.textContent = filtre ? pluriel(trouves, N_("{n} souvenir trouvé"), N_("{n} souvenirs trouvés")) : "";
    const recherche = h("input", {
      id: "mem-recherche",
      type: "search",
      value: filtre,
      placeholder: tr("Un mot, un client"),
      oninput: (e) => {
        filtre = e.target.value;
        const pos = e.target.selectionStart;
        rendre();
        const r = document.getElementById("mem-recherche");
        if (r) (r.focus(), r.setSelectionRange(pos, pos));
      },
    });
    vider(corps).append(
      h("div", { class: "champ mem-recherche" }, h("label", { for: "mem-recherche" }, tr("Chercher dans la mémoire")), recherche),
      h(
        "section",
        { class: "st-bloc mem-bloc" },
        h("h2", { class: "st-titre" }, tr("Habitudes de l'entreprise"), " ", h("span", { class: "mem-nombre" }, tr("{n} sur {max}", { n: G.nbHabitudes, max: HABITUDES_MAX }))),
        h("p", { class: "mem-place" }, tr("Place utilisée : {place}. Tout ce qui est gardé ici est relu par l'assistant ; quand c'est plein, retirez d'abord une habitude.", { place: placeDite(G.placeHabitudes) })),
        h("p", { class: "aide" }, tr("Comment l'entreprise travaille d'habitude. L'assistant les relit dans chaque conversation et dans les réponses WhatsApp qu'il prépare (celles-ci n'utilisent que les faits ajoutés à la main ici) ; ce que vous lui dites sur le moment l'emporte toujours.")),
        filtre ? null : formulaireAjout(G.nbHabitudes, G.placeHabitudes),
        G.habitudes.length ? h("ul", { class: "mem-liste" }, G.habitudes.map(ligneSouvenir)) : h("p", { class: "vide-court" }, filtre ? tr("Aucune habitude ne correspond.") : tr("Aucune habitude pour l'instant. L'assistant note de lui-même ce que vous lui expliquez, et vous pouvez en ajouter ici."))
      ),
      h(
        "section",
        { class: "st-bloc mem-bloc" },
        h("h2", { class: "st-titre" }, tr("Clients"), " ", h("span", { class: "mem-nombre" }, pluriel(G.nbClients, N_("{n} client"), N_("{n} clients")))),
        h("p", { class: "aide" }, tr("Des faits utiles au service, relus seulement quand l'assistant travaille sur ce client. Ils sont effacés avec la fiche du client. Jamais de santé, de religion, de coordonnées ni de prix d'achat.")),
        G.clients.length
          ? h(
              "div",
              { class: "mem-clients" },
              G.clients.map((g) => h("div", { class: "mem-client" }, h("h3", null, g.nom ? h("a", { href: `#/client/${g.client_id}` }, g.nom) : tr("Client")), h("p", { class: "mem-place" }, placeDite(g.place)), h("ul", { class: "mem-liste" }, g.souvenirs.map(ligneSouvenir))))
            )
          : h("p", { class: "vide-court" }, filtre ? tr("Aucun souvenir de client ne correspond.") : tr("Aucun souvenir de client pour l'instant. L'assistant note de lui-même ce que vous lui dites d'un client quand il travaille sur son dossier."))
      )
    );
  }

  // L'interrupteur de l'entreprise (R385-14, réglage assistant_voix.memoire) : éteint, l'assistant ne retient plus et ne relit plus rien,
  // dans l'Assistant comme dans les réponses WhatsApp préparées ; la mémoire reste ici, intacte. Allumé : la clé est retirée (le réglage
  // d'avant la mémoire, au caractère près).
  function interrupteur() {
    const actuels = () => (etat.brut && etat.brut.reglages && etat.brut.reglages[ent.id]) || {};
    const caseMemoire = h("input", { id: "mem-active", type: "checkbox", checked: memoireAllumee(actuels()) });
    const etatTexte = h("p", { class: "aide", role: "status" });
    const dire = () => (etatTexte.textContent = caseMemoire.checked ? tr("Allumée : l'assistant retient de lui-même ce que vous lui expliquez et relit cette mémoire.") : tr("Éteinte : l'assistant ne retient plus rien et ne relit plus cette mémoire. Rien n'est effacé."));
    caseMemoire.addEventListener("change", async () => {
      const v = structuredClone(actuels());
      v.assistant_voix = { ...(v.assistant_voix && typeof v.assistant_voix === "object" ? v.assistant_voix : {}) };
      if (caseMemoire.checked) delete v.assistant_voix.memoire;
      else v.assistant_voix.memoire = false;
      caseMemoire.disabled = true;
      try {
        await enregistrerReglages(v);
        toast(caseMemoire.checked ? tr("Mémoire allumée.") : tr("Mémoire éteinte."));
      } catch (err) {
        caseMemoire.checked = !caseMemoire.checked;
        toast(tr("Impossible d'enregistrer : {message}", { message: err.message }), true);
      } finally {
        caseMemoire.disabled = false;
        dire();
      }
    });
    dire();
    return h("section", { class: "st-bloc mem-bloc" }, h("label", { class: "mem-interrupteur", for: "mem-active" }, caseMemoire, h("span", null, tr("L'assistant utilise cette mémoire"))), etatTexte);
  }

  charger();
  return h(
    "div",
    { class: "st memoire pil-ecran", "data-titre": tr("Mémoire de l'assistant") },
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Mémoire de l'assistant")), h("p", { class: "sous" }, ent.nom)), h("a", { class: "bouton secondaire petit", href: "#/reglages" }, tr("Réglages"))),
    interrupteur(),
    bilan,
    corps
  );
}
