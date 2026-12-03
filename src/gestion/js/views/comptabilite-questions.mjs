// Les questions du mois : l'outil a cherché l'argent, il dit ce qu'il ne trouve pas et propose des réponses. Une question à la fois au téléphone, les trois
// premières sur un ordinateur. Un seul bouton est mis en avant, quand la preuve est complète (`principal`) ; sinon les réponses sont à égalité.
// Rien ne s'écrit sans une confirmation qui dit ce qui va changer.
import { naviguer } from "../etat.mjs";
import { h, modal, toast, icone, champ, saisie } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { MOTIFS_ECART } from "../encaisser-calc.mjs";
import { tr, N_, pluriel, moisLong } from "../i18n.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { delaiCommission } from "../controles-compta-calc.mjs";
import { executer } from "../controles-compta-actions.mjs";
import { retenirQuestions } from "../comptabilite-personne.mjs";

const formatMois = (m) => moisLong(`${m}-01`);
const MONTREES = 3;
const SERVICES = 3;
const REPONSES = { rattacher: N_("C'est bien lui"), noter: N_("Noter la réception"), autrement: N_("Corriger le moyen"), moyen_especes: N_("Noter en espèces"), paye_especes: N_("Noter en espèces"), recu_especes: N_("Noter la réception"), corriger_montant: N_("Corriger le montant"), pas_recu: N_("Annuler la réception"), pas_paye: N_("Annuler le paiement"), supprimer_paiement: N_("Retirer ce paiement"), normal: N_("Ne plus demander"), attendre: N_("Pas encore"), relancer: N_("C'est envoyé") };
const FAIT = { rattacher: N_("Virement relié."), noter: N_("Réception notée."), autrement: N_("Moyen corrigé."), moyen_especes: N_("Noté en espèces."), paye_especes: N_("Noté en espèces."), recu_especes: N_("Réception notée."), corriger_montant: N_("Montant corrigé."), pas_recu: N_("Réception annulée : la commission est de nouveau attendue."), pas_paye: N_("Paiement annulé : le service est à payer."), supprimer_paiement: N_("Paiement retiré."), normal: N_("Réponse gardée."), attendre: N_("La question reviendra."), relancer: N_("La question reviendra.") };
// Après une réponse, l'écran se refait : la lecture reprend à la question qui suit, pas en haut de la page.
let reprendre = null;

export function blocQuestions({ questions, mois, ajd, sortie, adresse, plusieurs, entier, aExpliquer = 0 }) {
  const { constats, garde, erreur, plusTard, bloques } = questions;
  // Pastille du menu : celle du mois à clôturer, toutes entreprises réunies. Une recherche en échec n'efface pas ce qu'on savait.
  if (!erreur && entier && !bloques.some((b) => b.compte && b.compte.illisible)) retenirQuestions(constats.length, mois);
  const nomCompte = (b) => [(b.compte || {}).libelle || (b.compte || {}).banque, (b.compte || {}).devise].filter(Boolean).join(" ");
  const notes = [
    erreur ? h("p", { class: "compta-questions-erreur" }, tr("La recherche en banque n'a pas pu se faire : {message}", { message: erreur }), " ", h("button", { class: "lien", type: "button", onclick: () => naviguer(location.hash) }, tr("Réessayer"))) : null,
    ...bloques.map((b) => h("p", null, b.debut ? tr("{compte} n'a pas de relevé avant ce mois : les virements des tout premiers jours ne sont pas vérifiés.", { compte: nomCompte(b) }) : b.compte && b.compte.illisible ? tr("{compte} n'a pas pu être lu : ses virements ne sont pas vérifiés.", { compte: nomCompte(b) }) : tr("Le relevé de {compte} manque ou s'arrête trop tôt pour {mois} : ses virements ne sont pas vérifiés.", { compte: nomCompte(b), mois: formatMois(b.periode) }))),
    plusTard.n ? h("p", null, pluriel(plusTard.n, N_("{n} montant de la fin du mois, à partir du {date}, sera vérifié avec le relevé suivant."), N_("{n} montants de la fin du mois, à partir du {date}, seront vérifiés avec le relevé suivant."), { date: formatDate(plusTard.depuis) })) : null,
  ].filter(Boolean);
  const dire = notes.length ? h("div", { class: "compta-questions-notes", role: "status" }, notes) : null;
  if (!constats.length) return dire;

  const texte = (x, cx) => tr(x.texte, Object.fromEntries(Object.entries(x.vars || {}).map(([k, v]) => [k, v && typeof v === "object" ? cx.formatMontant(v.montant, v.devise) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v])));
  const contexteDe = (c) => {
    const cx = contexteEntreprise(c.entite_id);
    const lignes = c.fiches.map((f) => {
      const dossier = f.dossier_id && cx.dossierDe(f.dossier_id);
      const client = dossier && cx.clientDe(dossier.client_id);
      return { f, dossier, service: f.reservation_id && cx.db.reservations.find((r) => r.id === f.reservation_id), qui: (client && [client.prenom, client.nom].filter(Boolean).join(" ")) || (dossier && dossier.ref) || "" };
    });
    return { cx, lignes, partenaire: c.partenaire_id ? cx.nomPartenaire(c.partenaire_id) : "" };
  };

  // ---- La confirmation : ce qui va être écrit, et rien d'autre ---------------------------------------------------------------------------------
  const NATURES = { commission: N_("commission"), net: N_("payé au partenaire"), paiement: N_("paiement du client"), autre: N_("autre"), rembourse_recu: N_("remboursement à reverser"), erreur: N_("virement par erreur") };
  function repondre(c, s, rang) {
    const { cx, lignes, partenaire } = contexteDe(c);
    const argent = (n) => cx.formatMontant(n, c.devise);
    const quiEst = new Map(lignes.map((l) => [l.f.fiche_id, l.qui]));
    const libellePart = (p) => [p.libelle || tr(NATURES[p.cible] || p.cible), quiEst.get(p.cible_id)].filter(Boolean).join(", ");
    const champs = {};
    const corps = [h("p", null, texte(s.raison, cx))];
    for (const m of s.mouvements || [])
      corps.push(
        h("dl", { class: "compta-decoupe" },
          h("div", null, h("dt", null, tr("Virement du {date}", { date: formatDate(m.date) })), h("dd", null, h("span", null, [argent(m.montant), m.nom].filter(Boolean).join(", ")), m.avant.length ? m.avant.map((p) => h("span", null, `${argent(p.montant)}, ${libellePart(p)}`)) : h("span", null, tr("à expliquer")))),
          h("div", null, h("dt", null, tr("Après")), h("dd", null, m.apres.map((p) => h("span", null, `${argent(p.montant)}, ${libellePart(p)}`)))))
      );
    const notees = (s.valeurs || []).filter((v) => v.valeurs.commission_recue !== undefined && s.code === "rattacher");
    if (notees.length) corps.push(h("p", { class: "aide" }, pluriel(notees.length, N_("La commission se note aussi reçue, à la date du virement."), N_("Les {n} commissions se notent aussi reçues, à la date du virement."))));
    if (s.code === "supprimer_paiement") {
      const ligne = (x, mot) => h("div", null, h("dt", null, mot), h("dd", null, h("span", null, [argent(x.montant), formatDate(x.date), lignes[0].qui].filter(Boolean).join(", "))));
      corps.push(h("dl", { class: "compta-decoupe" }, ligne({ montant: c.autre.montant, date: c.autre.date }, tr("Reste")), ligne({ montant: c.montant, date: c.date }, tr("Retiré"))));
    }
    if (s.code === "autrement") {
      const moyens = (cx.reglages().listes.moyens || []).filter((m) => !m.archive && m.id !== "virement" && m.id !== c.fiches[0].moyen);
      champs.moyen = h("select", { id: "cq-moyen", required: true }, moyens.map((m) => h("option", { value: m.id }, tr(m.label))));
      corps.push(champ(tr("Moyen de paiement"), champs.moyen));
    }
    if (s.code === "recu_especes") {
      const attendu = c.fiches[0].attendu;
      champs.montant = saisie(h("input", { id: "cq-montant", type: "number", min: "0.01", step: "0.01", inputmode: "decimal", required: true, value: attendu, oninput: () => suivre() }), "montant");
      champs.date = h("input", { id: "cq-date", type: "date", required: true, value: c.date <= ajd ? c.date : ajd, max: ajd });
      champs.suite = h("select", { id: "cq-suite", onchange: () => suivre() }, h("option", { value: "plus_tard" }, tr("Le reste viendra plus tard")), h("option", { value: "solder" }, tr("C'est tout ce qu'on recevra")));
      champs.motif_ecart = h("select", { id: "cq-ecart" }, MOTIFS_ECART.map(([k, t]) => h("option", { value: k }, tr(t))));
      const blocSuite = champ(tr("Moins que prévu"), champs.suite);
      const blocMotif = champ(tr("Pourquoi le montant est différent"), champs.motif_ecart);
      const suivre = () => {
        const m = Math.round(Number(champs.montant.value) * 100) / 100;
        blocSuite.hidden = !(m < attendu);
        blocMotif.hidden = m === attendu || (m < attendu && champs.suite.value !== "solder");
      };
      suivre();
      corps.push(h("div", { class: "grille-form" }, champ(tr("Montant reçu"), champs.montant, tr("Prévu : {montant}", { montant: argent(attendu) })), champ(tr("Reçu le"), champs.date)), blocSuite, blocMotif);
    }
    if (s.code === "normal" && !s.motif) {
      champs.motif = h("input", { id: "cq-motif", type: "text", maxlength: 300, required: true });
      corps.push(champ(tr("Pourquoi c'est en ordre"), champs.motif, tr("Par exemple « compensé avec un autre service ».")));
    }
    if (s.code === "relancer") {
      // En anglais, la langue des partenaires : la personne corrige avant de copier. Rien ne part tout seul.
      const message = h("textarea", { id: "cq-message", rows: Math.min(12, 4 + lignes.length) });
      const ligne = (l) => `${(l.service && l.service.libelle) || "Service"}, ${l.f.date.split("-").reverse().join("/")}${l.dossier ? ` (booking ${l.dossier.ref})` : ""}: ${argent(l.f.montant)}`;
      message.value = lignes.length > 1 ? `Hello ${partenaire}, could you please confirm these commissions?\n\n${lignes.map((l) => `- ${ligne(l)}`).join("\n")}\n\nTotal: ${argent(c.montant)}. Thank you.` : `Hello ${partenaire}, could you please confirm the commission for ${ligne(lignes[0])}? Thank you.`;
      corps.push(champ(tr("Message à copier"), message), h("button", { class: "secondaire", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(message.value); toast(tr("Message copié.")); } catch { message.select(); toast(tr("Sélectionnez le message pour le copier."), true); } } }, tr("Copier le message")));
    }
    const bouton = s.copie ? null : h("button", { class: ["supprimer_paiement", "pas_recu", "pas_paye"].includes(s.code) ? "danger" : "principal", type: "submit" }, tr(REPONSES[s.code]));
    const fermer = modal(
      texte(s.titre, cx),
      h("form", {
        class: "modal-corps compta-reponse",
        onsubmit: async (e) => {
          e.preventDefault();
          if (!bouton || bouton.disabled) return;
          const manque = Object.values(champs).find((x) => x.required && !String(x.value).trim());
          if (manque) return manque.focus();
          if (champs.montant && !(Number(champs.montant.value) > 0)) return champs.montant.focus();
          bouton.disabled = true;
          const lu = (k) => champs[k] && champs[k].value;
          try {
            await executer(c, s, { ajd, garde, saisie: { moyen: lu("moyen"), date: lu("date"), suite: lu("suite"), motif_ecart: lu("motif_ecart"), montant: champs.montant && Math.round(Number(champs.montant.value) * 100) / 100, motif: lu("motif") } });
            reprendre = rang;
            fermer();
            toast(tr(FAIT[s.code]));
            naviguer(location.hash);
          } catch (err) {
            if (!err.perime) bouton.disabled = false;
            toast(err.message, true);
            if (!err.perime) return;
            reprendre = rang;
            fermer();
            naviguer(location.hash);
          }
        },
      }, corps, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, s.copie ? tr("Fermer") : tr("Annuler")), bouton))
    );
  }

  // ---- Une question ----------------------------------------------------------------------------------------------------------------------------
  const carte = (c, i, actuelle = 0) => {
    const { cx, lignes, partenaire } = contexteDe(c);
    const service = (l) => h("li", null, l.dossier ? h("a", { href: sortie(cx, `#/dossier/${l.f.dossier_id}`) }, l.qui || tr("Ouvrir le dossier")) : null, h("span", null, [(l.service && l.service.libelle) || l.f.libelle, l.f.date && c.fiches.length > 1 ? formatDate(l.f.date) : "", c.fiches.length > 1 ? cx.formatMontant(l.f.montant, c.devise) : ""].filter(Boolean).join(", ")));
    const trouve = c.solutions.find((s) => s.code === "rattacher");
    const geste = (s) =>
      s.code === "banque"
        ? h("a", { class: "bouton secondaire", title: texte(s.raison, cx), href: adresse({ onglet: "banque", entite: null, extra: s.compte_id ? { compte: s.compte_id } : {} }) }, texte(s.titre, cx))
        : s.code === "avoir"
          ? h("a", { class: "bouton secondaire", title: texte(s.raison, cx), href: adresse({ onglet: "fiduciaire", entite: c.entite_id }) }, texte(s.titre, cx))
          : h("button", { class: s.principal ? "principal" : "secondaire", type: "button", title: texte(s.raison, cx), onclick: () => repondre(c, s, i) }, texte(s.titre, cx));
    return h(
      "li",
      { class: "compta-question", "data-constat": c.id, "data-type": c.type, tabindex: "-1", "data-actuelle": i === actuelle ? "1" : null },
      h("div", { class: "compta-question-quoi" },
        h("h3", null, texte(c.pourquoi, cx)),
        partenaire || plusieurs ? h("p", null, [partenaire, plusieurs ? cx.nom() : ""].filter(Boolean).join(", ")) : null,
        h("ul", null, lignes.slice(0, SERVICES).map(service)),
        lignes.length > SERVICES ? h("details", null, h("summary", null, tr("Voir les {n} autres", { n: lignes.length - SERVICES }), icone("chevron", 16)), h("ul", null, lignes.slice(SERVICES).map(service))) : null),
      c.solutions.length
        ? h("div", { class: "compta-question-reponses" },
            trouve ? h("p", null, texte(trouve.raison, cx)) : null,
            h("div", { class: "compta-question-autres" }, c.solutions.map(geste)))
        : h("p", { class: "aide" }, tr("Vos droits ne permettent pas de répondre ici."))
    );
  };
  const n = constats.length;
  const depart = reprendre === null ? 0 : Math.min(reprendre, n - 1);
  const montrees = Math.max(MONTREES, reprendre === null ? 0 : depart + 1);
  const liste = h("ul", { class: "compta-questions-liste" }, constats.slice(0, montrees).map((c, i) => carte(c, i, depart)));
  const compteur = h("p", { class: "compta-question-rang", "aria-live": "polite" }, tr("{i} sur {n}", { i: depart + 1, n }));
  let rang = depart;
  // Téléphone : la suivante remplace celle-ci.
  const aller = (pas) => {
    rang = (rang + pas + n) % n;
    liste.replaceChildren(...constats.map((c, i) => carte(c, i, rang)));
    compteur.textContent = tr("{i} sur {n}", { i: rang + 1, n });
    liste.children[rang].focus({ preventScroll: true });
  };
  const suite = n > montrees ? h("button", { class: "lien compta-questions-suite", type: "button", onclick: () => (liste.append(...constats.slice(liste.children.length).map((c, i) => carte(c, i + montrees, -1))), suite.remove()) }, n - montrees === 1 ? tr("Voir l'autre") : tr("Voir les {n} autres", { n: n - montrees })) : null;
  const titre = h("h2", { id: "compta-questions" }, pluriel(n, N_("{n} question"), N_("{n} questions")));
  const pas = n > 1 ? h("div", { class: "compta-question-pas" }, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Question précédente"), onclick: () => aller(-1) }, icone("chevron-gauche", 20)), compteur, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Question suivante"), onclick: () => aller(1) }, icone("chevron-droite", 20))) : null;
  if (reprendre !== null) {
    reprendre = null;
    // Après l'insertion et le retour en haut que fait la coque.
    requestAnimationFrame(() => requestAnimationFrame(() => { const li = liste.children[depart]; if (li && li.isConnected) (li.focus({ preventScroll: true }), li.scrollIntoView({ block: "center" })); }));
  }
  const dedans = [dire, pas, liste, suite];
  if (!aExpliquer) return h("section", { class: "compta-questions", "aria-labelledby": "compta-questions" }, h("div", { class: "compta-questions-tete" }, titre, pas), dire, liste, suite);
  return h(
    "section",
    { class: "compta-questions", "aria-labelledby": "compta-questions" },
    h("div", { class: "compta-questions-tete" }, titre),
    h("p", { class: "aide" }, pluriel(aExpliquer, N_("Expliquez d'abord le mouvement de la banque qui reste : une partie de ces questions tombera d'elle-même."), N_("Expliquez d'abord les {n} mouvements de la banque : une bonne part de ces questions tombera d'elle-même."))),
    h("details", { class: "compta-questions-replie", open: ouvertes, ontoggle: (e) => (ouvertes = e.target.open) }, h("summary", null, tr("Voir les questions quand même"), icone("chevron", 18)), dedans)
  );
}
let ouvertes = false;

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
