// Ce que « Mes automatismes » ajoutent à « À faire » d'Aujourd'hui : une ligne par chose, avec son geste (préparer le message, ou « Fait ») et
// « … » (écarter, voir le dossier, régler). Fait ou écarté, elle ne revient pas ; « Annuler » la remet. Rien ne part tout seul : un message
// s'ouvre dans la fenêtre « Copier un message », et n'est noté fait que quand il est copié ou ouvert dans WhatsApp.
import { etat, peut, estAdmin, nomClient, modifier } from "../etat.mjs";
import { h, icone, toast } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { parRegle, plusJours } from "../automatismes-calc.mjs";
import { detailsAvecAnnonce } from "../point-soir-calc.mjs";
import { choses, lireFaits, noter, reprendre, garde, noms, clientDe, partenaireDe, texteTache, message, resumeChose, jourCourt } from "../automatismes-donnees.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { menuGestes } from "./listes-commun.mjs";
import { ouvrirMessage, NOMS_VARIABLES } from "./messages.mjs";

// Un rappel de la veille noté fait laisse la même trace que le Point du soir (details.pickup_annonce) : le client n'est pas rappelé deux fois.
// Rend ce qui remet les réservations comme avant (« Annuler »).
async function noterRappel(chose, cle) {
  const a = chose.regle.alors;
  if (a.type !== "message" || a.pour !== "client" || !peut("dossiers.ecrire")) return async () => {};
  const veille = chose.regle.quand.type === "avant" && chose.regle.quand.jours === 1;
  if (!veille && cle !== "rappel") return async () => {};
  const ajd = jourLocal();
  const avant = [];
  for (const x of chose.cibles) {
    const r = x.r && etat.db.reservations.find((y) => y.id === x.id);
    // Seulement le service d'aujourd'hui ou de demain : un « rappel » écrit des jours avant ne remplace pas celui de la veille.
    if (!r || !r.date_service || r.date_service < ajd || r.date_service > plusJours(ajd, 1)) continue;
    const ancienne = (r.details || {}).pickup_annonce;
    await modifier("reservations", r.id, { details: detailsAvecAnnonce(r.details, { le: new Date().toISOString(), par: "lien", pour: r.date_service }) });
    avant.push([r.id, ancienne]);
  }
  return async () => {
    for (const [id, ancienne] of avant) {
      const details = { ...((etat.db.reservations.find((y) => y.id === id) || {}).details || {}) };
      if (ancienne) details.pickup_annonce = ancienne;
      else delete details.pickup_annonce;
      await modifier("reservations", id, { details });
    }
  };
}

const TRANCHE = 20;
// Le nom lisible de {reste} dans « À compléter dans le texte : … ».
Object.assign(NOMS_VARIABLES, { reste: N_("montant restant") });

// Le titre d'une règle dont plusieurs choses se rangent ensemble : les variables de la tâche n'ont pas de valeur commune.
function titreGroupe(regle) {
  const a = regle.alors;
  if (a.type === "tache") return a.texte.replace(/\{\w+\}/g, "…");
  const qui = a.pour === "chauffeur" ? tr("au chauffeur") : a.pour === "partenaire" ? tr("au partenaire") : tr("au client");
  const titre = a.modele ? noms(a.pour).modele(a.modele) : "";
  return titre ? tr("Message « {titre} » {qui}", { titre, qui }) : tr("Messages {qui}", { qui });
}
const CSS = `
.auto-item { display: flex; align-items: center; gap: 8px; padding: 4px 0; min-width: 0; }
.auto-item + .auto-item { border-top: 1px solid var(--bord); }
.auto-corps { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; min-height: 44px; color: var(--texte); text-decoration: none; overflow-wrap: anywhere; line-height: 1.3; }
.auto-corps small { color: var(--texte-2); font-size: var(--texte-xs); }
.auto-corps small.alerte { color: var(--danger); font-weight: 600; }
.auto-geste { flex: none; min-height: 44px; padding: 0 12px; font-size: var(--texte-s); }
.auto-plus { flex: none; display: inline-grid; place-items: center; width: 44px; height: 44px; padding: 0; background: none; border: 0; color: var(--texte); }
.auto-groupe > button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; padding: 0; background: none; border: 0; border-radius: 0; color: var(--texte); font-weight: 600; text-align: left; }
.auto-groupe > button > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.auto-groupe > button svg { flex: none; color: var(--texte-2); }
.auto-groupe > button[aria-expanded="true"] svg { transform: rotate(180deg); }
.auto-groupe > ul { list-style: none; margin: 0 0 4px; padding: 0 0 0 12px; border-left: 2px solid var(--bord); }
@container aj (min-width: 760px) {
  .auto-corps { min-height: 36px; font-size: var(--texte-s); }
  .auto-geste { min-height: 32px; padding: 2px 10px; font-size: var(--texte-xs); }
  .auto-plus { width: 32px; height: 32px; }
  .auto-groupe > button { min-height: 40px; font-size: var(--texte-s); }
}
@media (pointer: coarse) { .auto-geste, .auto-plus, .auto-groupe > button, .auto-corps { min-height: 44px; } .auto-plus { min-width: 44px; } }`;
const poserStyles = () => document.getElementById("auto-afaire-css") || document.head.append(h("style", { id: "auto-afaire-css" }, CSS));

// Ce qui reste d'un affichage à l'autre : la règle dépliée et combien de ses lignes sont montrées.
const vue = { ouvert: null, montre: TRANCHE };

// Prépare le bloc : lit ce qui est déjà fait, puis rend { rendu(redessiner) } à appeler à chaque dessin de la colonne.
export async function preparerAutomatismes(liste) {
  poserStyles();
  let toutes = choses(liste);
  // Fait ou écarté service par service : la seconde passe ne garde que ce qui ne l'est pas.
  const marques = toutes.length ? await lireFaits(toutes) : new Set();
  if (marques.size) toutes = choses(liste, marques);
  const faits = new Set();
  const ecrire = peut("dossiers.ecrire");

  return {
    rendu(redessiner) {
      const restantes = () => toutes.filter((c) => !faits.has(c.cle));

      const marquer = async (chose, statut, modeleCle = chose.regle.alors.type === "message" ? (message(chose) || {}).cle : "") => {
        faits.add(chose.cle);
        redessiner();
        let remettre;
        try {
          await noter(chose, statut);
          remettre = statut === "fait" ? await noterRappel(chose, modeleCle) : null;
        } catch (err) {
          faits.delete(chose.cle);
          redessiner();
          toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
          return;
        }
        toast(statut === "fait" ? tr("Noté fait.") : tr("Écarté."), false, {
          action: tr("Annuler"),
          faire: async () => {
            try {
              await reprendre(chose);
              if (remettre) await remettre();
              faits.delete(chose.cle);
              redessiner();
            } catch (err) {
              toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
            }
          },
        });
      };

      const preparer = (chose) => {
        const m = message(chose);
        if (!m) return toast(tr("Le modèle de ce message a été supprimé : ouvrez « Mes automatismes » pour en choisir un autre."), true);
        let note = false;
        ouvrirMessage({ titre: m.titre, pour: m.pour, cle: m.cle, langue: m.langue, telephone: m.telephone, modeles: m.modeles, vars: m.vars, surEnvoi: () => { if (!note && ecrire) (note = true), marquer(chose, "fait", m.cle); } });
      };

      const ligne = (chose) => {
        const a = chose.regle.alors;
        const tache = a.type === "tache";
        const nom = nomClient(clientDe(chose));
        const destinataire = !tache && a.pour !== "client" ? partenaireDe(chose) : null;
        const titre = tache ? texteTache(chose) : a.pour === "client" ? tr("Message à {nom}", { nom }) : destinataire ? tr("Message à {nom}", { nom: destinataire.nom }) : tr("Message au partenaire (aucun sur ce service)");
        const retard = chose.echeance < jourLocal();
        // Le client est rappelé dans la seconde ligne quand le titre ne le dit pas.
        const sous = [titre.includes(nom) ? null : nom, resumeChose(chose)].filter(Boolean).join(" · ");
        const entrees = [
          ...(ecrire && !tache ? [[tr("Marquer fait"), () => marquer(chose, "fait")]] : []),
          ...(ecrire ? [[tr("Écarter"), () => marquer(chose, "ecarte")]] : []),
          [tr("Voir le dossier"), () => (location.hash = `#/dossier/${chose.dossierId}`)],
          ...(estAdmin() ? [[tr("Régler cet automatisme"), () => (location.hash = `#/automatismes?regle=${chose.regle.id}`)]] : []),
        ];
        const geste = tache
          ? ecrire ? h("button", { class: "secondaire auto-geste", type: "button", "aria-label": tr("Marquer fait : {titre}", { titre }), onclick: () => marquer(chose, "fait") }, tr("Fait")) : null
          : h("button", { class: "secondaire auto-geste", type: "button", "aria-label": tr("Préparer : {titre}", { titre }), onclick: () => preparer(chose) }, tr("Préparer"));
        return h("li", { class: "auto-item", "data-cle": chose.cle },
          h("a", { class: "auto-corps", href: `#/dossier/${chose.dossierId}` },
            h("span", null, titre),
            h("small", null, sous),
            retard ? h("small", { class: "alerte" }, tr("À faire depuis le {date}", { date: jourCourt(chose.echeance) })) : null),
          geste,
          h("button", { class: "auto-plus", type: "button", "aria-haspopup": "menu", "aria-label": tr("Plus d'actions : {libelle}", { libelle: titre }), title: tr("Plus d'actions"), onclick: (e) => menuGestes(e.currentTarget, titre, entrees) }, icone("ellipsis", 20)));
      };

      const groupes = parRegle(restantes());
      const noeuds = groupes.map(({ regle, choses: l }) => {
        if (l.length <= 2) return h("li", { "data-groupe": `auto-${regle.id}` }, h("ul", { class: "aj-af" }, l.map(ligne)));
        const ouvert = vue.ouvert === regle.id;
        const titre = titreGroupe(regle);
        const montrees = ouvert ? l.slice(0, vue.montre) : [];
        return h("li", { class: "auto-groupe", "data-groupe": `auto-${regle.id}` },
          h("button", { type: "button", "aria-expanded": String(ouvert), onclick: () => { vue.ouvert = ouvert ? null : regle.id; vue.montre = TRANCHE; redessiner(); } }, h("span", null, `${l.length} · ${titre}`), icone("chevron", 18)),
          ouvert ? h("ul", null, montrees.map(ligne), l.length > montrees.length ? h("li", null, h("button", { class: "aj-lien", type: "button", onclick: () => { vue.montre += TRANCHE; redessiner(); } }, tr("Afficher plus ({x} restants)", { x: l.length - montrees.length }))) : null) : null);
      });
      if (garde.erreur) noeuds.push(h("li", null, h("p", { class: "aj-note", role: "status" }, tr("Ce qui était déjà fait n'a pas pu être relu. Rechargez la page."))));
      return { noeuds, n: restantes().length };
    },
  };
}
