// Les questions de la comptabilité, en tête du mois : l'outil a cherché l'argent, il dit ce qu'il ne trouve pas et propose une réponse. Une question à la fois
// au téléphone, les trois plus utiles sur un ordinateur. Rien ne s'écrit sans une confirmation qui dit ce qui va changer.
import { naviguer } from "../etat.mjs";
import { h, modal, toast, icone, champ, saisie } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { delaiCommission } from "../controles-compta-calc.mjs";
import { executer } from "../controles-compta-actions.mjs";
import { retenirQuestions } from "../comptabilite-personne.mjs";

const MONTREES = 3;
const REPONSES = { rattacher: N_("Rattacher"), autrement: N_("Corriger le moyen"), moyen_especes: N_("Noter en espèces"), recu_especes: N_("Noter la réception"), corriger_montant: N_("Corriger le montant"), pas_recu: N_("Annuler la réception"), pas_paye: N_("Annuler le paiement"), supprimer_paiement: N_("Retirer ce paiement"), normal: N_("C'est normal"), attendre: N_("Pas encore"), relancer: N_("J'ai relancé") };
const FAIT = { rattacher: N_("Rattaché au mouvement."), autrement: N_("Moyen corrigé."), moyen_especes: N_("Noté en espèces."), recu_especes: N_("Réception notée."), corriger_montant: N_("Montant corrigé."), pas_recu: N_("Réception annulée : la commission est de nouveau attendue."), pas_paye: N_("Paiement annulé : le service est à payer."), supprimer_paiement: N_("Paiement retiré."), normal: N_("Réponse gardée."), attendre: N_("La question reviendra."), relancer: N_("La question reviendra.") };

export function blocQuestions({ questions, mois, ajd, sortie, plusieurs, entier }) {
  const { constats, garde, erreur } = questions;
  // Pastille du menu : celle du mois à clôturer, toutes entreprises réunies.
  if (!erreur && entier) retenirQuestions(constats.length);
  if (erreur) return h("p", { class: "compta-questions-erreur", role: "status" }, tr("La recherche des mouvements manquants n'a pas pu se faire : {message}", { message: erreur }));
  if (!constats.length) return null;

  const texte = (x, cx) => tr(x.texte, Object.fromEntries(Object.entries(x.vars || {}).map(([k, v]) => [k, v && typeof v === "object" ? cx.formatMontant(v.montant, v.devise) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v])));
  const contexteDe = (c) => {
    const cx = contexteEntreprise(c.entite_id);
    const dossier = cx.dossierDe(c.dossier_id);
    const client = dossier && cx.clientDe(dossier.client_id);
    const service = c.reservation_id && cx.db.reservations.find((r) => r.id === c.reservation_id);
    return { cx, dossier, service, qui: (client && [client.prenom, client.nom].filter(Boolean).join(" ")) || "", partenaire: cx.nomPartenaire(c.partenaire_id) };
  };

  // ---- La confirmation : ce qui va être écrit, et rien d'autre ---------------------------------------------------------------------------------
  const NATURES = { commission: N_("commission"), net: N_("net payé"), paiement: N_("paiement du client"), autre: N_("autre"), rembourse_recu: N_("remboursement à reverser"), erreur: N_("virement par erreur") };
  const libellePart = (p) => p.libelle || tr(NATURES[p.cible] || p.cible);
  function repondre(c, s) {
    const { cx, dossier, service, qui, partenaire } = contexteDe(c);
    const argent = (n) => cx.formatMontant(n, c.devise);
    const champs = {};
    const corps = [h("p", null, texte(s.raison, cx))];
    if (s.code === "rattacher") {
      const parts = s.rouvrir ? s.parts : [...s.avant, ...s.parts];
      corps.push(
        h("dl", { class: "compta-decoupe" },
          h("div", null, h("dt", null, tr("Mouvement du {date}", { date: formatDate(s.date) })), h("dd", null, s.avant.length ? s.avant.map((p) => h("span", null, `${argent(p.montant)}, ${libellePart(p)}`)) : tr("à expliquer"))),
          h("div", null, h("dt", null, tr("Après")), h("dd", null, parts.map((p) => h("span", null, `${argent(p.montant)}, ${p.cible_id === c.fiche_id ? [libellePart(p), qui || partenaire].filter(Boolean).join(", ") : libellePart(p)}`)))))
      );
      if (s.valeurs && s.valeurs.commission_recue) corps.push(h("p", { class: "aide" }, tr("La commission se note aussi reçue le {date}, par virement.", { date: formatDate(s.valeurs.commission_recue_le) })));
    }
    if (s.code === "autrement") {
      const moyens = (cx.reglages().listes.moyens || []).filter((m) => !m.archive && m.id !== "virement" && m.id !== c.empreinte.split("|")[3]);
      champs.moyen = h("select", { id: "cq-moyen", required: true }, moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
      corps.push(champ(tr("Moyen de paiement"), champs.moyen));
    }
    if (s.code === "recu_especes") {
      champs.montant = saisie(h("input", { id: "cq-montant", type: "number", min: "0.01", step: "0.01", inputmode: "decimal", required: true, value: c.montant }), "montant");
      champs.date = h("input", { id: "cq-date", type: "date", required: true, value: c.date <= ajd ? c.date : ajd, max: ajd });
      corps.push(h("div", { class: "grille-form" }, champ(tr("Montant reçu"), champs.montant), champ(tr("Reçu le"), champs.date)));
    }
    if (s.code === "normal") {
      champs.motif = h("input", { id: "cq-motif", type: "text", maxlength: 300, required: true });
      corps.push(champ(tr("Pourquoi c'est normal"), champs.motif, tr("Par exemple « compensé avec un autre service ». Se garde avec la fiche.")));
    }
    if (s.code === "relancer") {
      // En anglais, la langue des partenaires : la personne corrige avant de copier. Rien ne part tout seul.
      const message = h("textarea", { id: "cq-message", rows: 5 });
      message.value = `Hello ${partenaire}, could you please confirm the commission for ${(service && service.libelle) || "this service"} on ${c.date.split("-").reverse().join("/")}${dossier ? ` (booking ${dossier.ref})` : ""}: ${argent(c.montant)}? Thank you.`;
      corps.push(champ(tr("Message à copier"), message), h("button", { class: "secondaire", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(message.value); toast(tr("Message copié.")); } catch { message.select(); toast(tr("Sélectionnez le message pour le copier."), true); } } }, tr("Copier le message")));
    }
    const bouton = h("button", { class: ["supprimer_paiement", "pas_recu", "pas_paye"].includes(s.code) ? "danger" : "principal", type: "submit" }, tr(REPONSES[s.code]));
    const fermer = modal(
      texte(s.titre, cx),
      h("form", {
        class: "modal-corps compta-reponse",
        onsubmit: async (e) => {
          e.preventDefault();
          if (bouton.disabled) return;
          const manque = Object.values(champs).find((x) => x.required && !String(x.value).trim());
          if (manque) return manque.focus();
          if (champs.montant && !(Number(champs.montant.value) > 0)) return champs.montant.focus();
          bouton.disabled = true;
          try {
            await executer(c, s, { ajd, garde, saisie: { moyen: champs.moyen && champs.moyen.value, date: champs.date && champs.date.value, montant: champs.montant && Math.round(Number(champs.montant.value) * 100) / 100, motif: champs.motif && champs.motif.value } });
            fermer();
            toast(tr(FAIT[s.code]));
            naviguer(location.hash);
          } catch (err) {
            fermer();
            toast(err.message, true);
            naviguer(location.hash);
          }
        },
      }, corps, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton))
    );
  }

  // ---- Une question ----------------------------------------------------------------------------------------------------------------------------
  const carte = (c, i) => {
    const { cx, qui, partenaire, service } = contexteDe(c);
    const [premiere, ...autres] = c.solutions;
    return h(
      "li",
      { class: "compta-question", "data-constat": c.id, "data-type": c.type, tabindex: "-1", "data-actuelle": i === 0 ? "1" : null },
      h("div", { class: "compta-question-quoi" },
        h("h3", null, texte(c.pourquoi, cx)),
        h("p", null, h("a", { href: sortie(cx, `#/dossier/${c.dossier_id}`) }, qui || tr("Ouvrir le dossier")), h("span", null, [service && service.libelle, partenaire, plusieurs ? cx.nom() : ""].filter(Boolean).join(", ")))),
      c.solutions.length
        ? h("div", { class: "compta-question-reponses" },
            h("button", { class: premiere.code === "rattacher" ? "principal" : "secondaire", type: "button", onclick: () => repondre(c, premiere) }, texte(premiere.titre, cx)),
            h("p", null, texte(premiere.raison, cx)),
            autres.length ? h("div", { class: "compta-question-autres" }, autres.map((s) => h("button", { class: "secondaire", type: "button", title: texte(s.raison, cx), onclick: () => repondre(c, s) }, texte(s.titre, cx)))) : null)
        : h("p", { class: "aide" }, tr("Vos droits ne permettent pas de répondre ici."))
    );
  };
  const liste = h("ul", null, constats.slice(0, MONTREES).map(carte));
  const compteur = h("p", { class: "compta-question-rang", "aria-live": "polite" }, tr("{i} sur {n}", { i: 1, n: constats.length }));
  let rang = 0;
  // Téléphone : la suivante remplace celle-ci.
  const aller = (pas) => {
    rang = (rang + pas + constats.length) % constats.length;
    liste.replaceChildren(...constats.map(carte));
    [...liste.children].forEach((li, i) => li.toggleAttribute("data-actuelle", i === rang));
    compteur.textContent = tr("{i} sur {n}", { i: rang + 1, n: constats.length });
    liste.children[rang].focus({ preventScroll: true });
  };
  const suite = constats.length > MONTREES ? h("button", { class: "lien compta-questions-suite", type: "button", onclick: () => (liste.append(...constats.slice(liste.children.length).map((c, i) => carte(c, i + 1))), suite.remove()) }, constats.length - MONTREES === 1 ? tr("Voir l'autre") : tr("Voir les {n} autres", { n: constats.length - MONTREES })) : null;
  return h(
    "section",
    { class: "compta-questions", "aria-labelledby": "compta-questions" },
    h("div", { class: "compta-questions-tete" }, h("h2", { id: "compta-questions" }, pluriel(constats.length, N_("{n} question"), N_("{n} questions"))),
      constats.length > 1 ? h("div", { class: "compta-question-pas" }, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Question précédente"), onclick: () => aller(-1) }, icone("chevron-gauche", 20)), compteur, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Question suivante"), onclick: () => aller(1) }, icone("chevron-droite", 20))) : null),
    liste,
    suite
  );
}

// Le délai avant de demander une commission que personne n'a notée : réglé par entreprise, par qui règle l'entreprise.
export function ligneDelai(ids) {
  const concernees = ids.map((id) => contexteEntreprise(id)).filter((cx) => cx.voitNets() && cx.modeExcursions());
  if (!concernees.length) return null;
  const jours = concernees.map((cx) => delaiCommission(cx.reglages()));
  const reglables = concernees.filter((cx) => cx.peut("reglages.ecrire"));
  const ouvrir = () => {
    const champs = reglables.map((cx) => ({ cx, champ: h("input", { type: "number", id: `cq-delai-${cx.id}`, min: 1, max: 90, step: 1, inputmode: "numeric", required: true, value: delaiCommission(cx.reglages()) }) }));
    const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
    const fermer = modal(tr("Délai avant de demander une commission"), h("form", { class: "modal-corps", onsubmit: async (e) => {
      e.preventDefault();
      const faux = champs.find((x) => !(Number.isInteger(Number(x.champ.value)) && x.champ.value >= 1 && x.champ.value <= 90));
      if (faux) return faux.champ.focus();
      bouton.disabled = true;
      try {
        for (const { cx, champ: x } of champs) if (Number(x.value) !== delaiCommission(cx.reglages())) await cx.enregistrerReglages({ ...structuredClone(cx.reglages()), comptabilite: { ...(cx.reglages().comptabilite || {}), delai_commission: Number(x.value) } });
        fermer();
        naviguer(location.hash);
      } catch (err) {
        bouton.disabled = false;
        toast(err.message, true);
      }
    } }, champs.map(({ cx, champ: x }) => champ(tr("{entreprise}, jours après le service", { entreprise: cx.nom() }), x)), h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)));
  };
  const texte = new Set(jours).size === 1 ? pluriel(jours[0], N_("Une commission que personne n'a notée fait l'objet d'une question {n} jour après le service."), N_("Une commission que personne n'a notée fait l'objet d'une question {n} jours après le service.")) : concernees.map((cx, i) => pluriel(jours[i], N_("{entreprise} : question sur une commission non notée {n} jour après le service."), N_("{entreprise} : question sur une commission non notée {n} jours après le service."), { entreprise: cx.nom() })).join(" ");
  return h("p", { class: "aide compta-delai" }, texte, reglables.length ? [" ", h("button", { class: "lien", type: "button", onclick: ouvrir }, tr("Changer le délai"))] : null);
}
