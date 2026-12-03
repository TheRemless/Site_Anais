// Comptabilité, le mois d'un coup d'œil : pour chaque entreprise, ce qu'il reste à faire avant de clôturer, calculé et jamais coché à la main ; puis le
// passage « du service à la banque », et ce qui a changé depuis l'envoi des relevés.
import { h, icone } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { tr, N_, pluriel, moisLong } from "../i18n.mjs";
import { naviguer } from "../etat.mjs";
import { contexteEntreprise, contexteDeLaLigne } from "../contexte-entreprise.mjs";
import { chargerMois, chargerQuestions, cloture, recoupements } from "../comptabilite-donnees.mjs";
import { moisVoisin } from "../releves-calc.mjs";
import { utiles } from "../comptabilite-calc.mjs";
import { NOMS_ETAPES, texteEtape, precisions, motifsReplies, deMois, TEXTES_POSTES, TEXTES_APART, TEXTES_ECARTS, MANQUES } from "../comptabilite-textes.mjs";
import { nomMoyenDe } from "./comptabilite-noms.mjs";
import { blocQuestions, ligneDelai } from "./comptabilite-questions.mjs";
import { vide } from "./commun.mjs";

const LIGNES_MONTREES = 12;
const ONGLET = { import: "banque", expliquer: "banque", clients: "encaisser", commissions: "encaisser", du: "du", factures: "fiduciaire", envoi: "fiduciaire", releves: "releves" };

export async function vueMois({ acces, mois, ajd, adresse, sortie, entite, tous = acces }) {
  const d = await chargerMois({ acces, mois, ajd, tous });
  const questions = await chargerQuestions(d);
  const c = cloture(d, questions);
  const nbQuestions = questions.constats.length;
  // Expliquer la banque fait tomber une bonne part des questions : tant qu'il en reste, elles viennent après et repliées.
  const aExpliquer = c.entreprises.reduce((s, e) => s + e.etapes.filter((x) => x.cle === "expliquer").reduce((t, x) => t + x.n, 0), 0);
  // Ce qui empêche de dire « tout est fait » : une question, une recherche en échec, un relevé qui manque pour vérifier.
  const manque = questions.bloques.some((b) => !b.debut);
  const verifie = !nbQuestions && !questions.erreur && !manque && !c.nonVerifiable;
  const nom = moisLong(`${mois}-01`);
  const plusieurs = c.entreprises.length > 1;

  // Un service en une ligne, avec son dossier : on l'ouvre dans son entreprise et la coque ramène ici.
  // `champ` : ce qui manque au service. La fiche s'ouvre dessus et l'écran revient une fois enregistré.
  const lienService = (r, champ = null) => {
    const cx = contexteDeLaLigne(r);
    const dossier = cx.dossierDe(r.dossier_id || r.id);
    const client = dossier && cx.clientDe(dossier.client_id);
    const qui = (client && [client.prenom, client.nom].filter(Boolean).join(" ")) || (dossier && dossier.ref) || tr("Dossier");
    return [h("a", { href: sortie(cx, `#/dossier/${r.dossier_id || r.id}${r.dossier_id ? `?service=${r.id}${champ && cx.peut("dossiers.ecrire") ? `&modifier=${champ}` : ""}` : ""}`) }, qui), h("span", null, [r.date_service ? formatDate(r.date_service) : tr("Sans date"), r.libelle, cx.nomPartenaire(r.partenaire_id)].filter(Boolean).join(", "))];
  };
  const listeCourte = (lignes, rendre) => {
    const ul = h("ul", { class: "compta-lignes" }, lignes.slice(0, LIGNES_MONTREES).map(rendre));
    if (lignes.length <= LIGNES_MONTREES) return ul;
    const reste = h("button", { class: "lien", type: "button", onclick: () => (ul.append(...lignes.slice(LIGNES_MONTREES).map(rendre)), reste.remove()) }, tr("Voir la suite ({n})", { n: lignes.length - LIGNES_MONTREES }));
    return [ul, reste];
  };

  // ---- La clôture --------------------------------------------------------------------------------------------------------------------------
  const destination = (e, x) => {
    if (x.cle === "salaires") return sortie(contexteEntreprise(e.id), "#/salaires");
    const o = ONGLET[x.cle];
    return adresse({ onglet: o, extra: { ...(x.compte ? { compte: x.compte.id } : plusieurs ? { vers: e.id } : {}), ...(x.cle === "envoi" ? { voir: "envoi" } : {}) } });
  };
  const nomEtEtat = (x) => tr("{etape} : {etat}", { etape: tr(NOMS_ETAPES[x.cle]), etat: texteEtape(x).toLowerCase() });
  const ligneEtape = (e, x) => {
    const cx = contexteEntreprise(e.id);
    const total = x.montants.some((m) => Number(m.montant)) ? cx.formatSommes(x.montants) : "";
    const details = precisions(x, { nomMois: nom, sommes: (m) => cx.formatSommes(m) });
    if (x.compte) details.unshift([x.compte.libelle || x.compte.banque, x.compte.devise].filter(Boolean).join(" "));
    if (x.erreur) details.push(x.erreur);
    const contenu = [
      h("strong", { class: "compta-quoi" }, x.etat === "a_faire" ? texteEtape(x) : nomEtEtat(x)),
      h("span", { class: "compta-precision" }, details.map((t) => h("span", null, t))),
      h("span", { class: "compta-somme" }, total),
    ];
    // Des services à compléter sont à plusieurs endroits : la liste s'ouvre ici, chaque ligne mène à son dossier.
    if (x.cle === "introuvables" && x.etat === "a_faire") {
      const ecrit = cx.peut("dossiers.ecrire");
      const sans = x.lignes.filter((l) => l.sans);
      const noter = (lignes) => async () => (await import("./comptabilite-gestes.mjs")).noterMoyen(lignes, () => naviguer(location.hash));
      return h("li", { class: "compta-etape a_faire" }, h("details", null, h("summary", { class: "compta-ligne" }, contenu, icone("chevron", 18)),
        h("p", { class: "aide" }, tr("Notés reçus ou payés, mais aucun mouvement de la banque ne leur est relié. Cherchez le mouvement, ou corrigez le moyen de paiement.")),
        h("div", { class: "compta-gestes" }, h("a", { href: adresse({ onglet: "banque", extra: {} }) }, tr("Ouvrir la Banque")), ecrit && sans.length > 1 ? h("button", { class: "lien", type: "button", onclick: noter(sans) }, tr("Noter le moyen des {n} qui n'en ont pas", { n: sans.length })) : null),
        listeCourte(x.lignes, (l) => h("li", { class: "avec-geste" }, lienService(l.reservation), h("em", null, [l.sens === "commission" ? tr("commission") : tr("payé au partenaire"), l.sans ? tr("sans moyen de paiement") : nomMoyenDe(cx, l.moyen), l.date ? formatDate(l.date) : ""].filter(Boolean).join(", ")), ecrit ? h("button", { class: "lien", type: "button", onclick: noter([l]) }, l.sans ? tr("Noter le moyen") : tr("Changer le moyen")) : null, h("b", null, cx.prix(l.manque))))));
    }
    if (["services", "sans_date"].includes(x.cle) && x.etat === "a_faire")
      return h("li", { class: "compta-etape a_faire" }, h("details", null, h("summary", { class: "compta-ligne" }, contenu, icone("chevron", 18)), listeCourte(x.lignes, (l) => h("li", null, lienService(l.reservation || l.dossier, l.manques ? l.manques[0] : l.reservation ? "date" : null), l.manques ? h("em", null, l.manques.map((m) => tr(MANQUES[m], { n: "" }).trim()).join(", ")) : null))));
    const replies = motifsReplies(x);
    return h(
      "li",
      { class: `compta-etape ${x.etat}` },
      h("a", { class: "compta-ligne", href: destination(e, x) }, contenu, icone("chevron-droite", 18)),
      replies.length ? h("details", { class: "compta-motifs" }, h("summary", null, tr("Ce qui n'est pas encore à facturer"), icone("chevron", 16)), h("ul", null, replies.map((t) => h("li", null, t)))) : null
    );
  };
  const siennes = (e) => questions.constats.filter((q) => q.entite_id === e.id).length;
  const blocEntreprise = (e) => {
    const etapes = utiles(e.etapes);
    const ouvertes = etapes.filter((x) => x.etat !== "fait");
    const faites = etapes.filter((x) => x.etat === "fait");
    return h(
      "section",
      { class: "compta-entreprise", "aria-labelledby": `compta-${e.id}` },
      h("div", { class: "compta-marge" }, h("h2", { id: `compta-${e.id}` }, e.nom), h("p", null, e.reste ? pluriel(e.reste, N_("{n} étape à finir"), N_("{n} étapes à finir")) : ouvertes.length ? tr("Rien à faire avant la fin du mois") : siennes(e) ? pluriel(siennes(e), N_("{n} question"), N_("{n} questions")) : etapes.length ? (questions.erreur || manque || c.nonVerifiable ? tr("Étapes faites") : tr("Tout est fait")) : tr("Rien ce mois-ci"))),
      h(
        "div",
        { class: "compta-etapes" },
        ouvertes.length ? h("ul", null, ouvertes.map((x) => ligneEtape(e, x))) : null,
        faites.length ? h("ul", { class: "compta-faites", "aria-label": tr("Déjà fait") }, faites.map((x) => h("li", null, icone("coche", 16), h("a", { href: x.cle === "services" ? sortie(contexteEntreprise(e.id), "#/reservations") : destination(e, x) }, nomEtEtat(x))))) : null
      )
    );
  };

  // ---- Du service à la banque -----------------------------------------------------------------------------------------------------------------
  const vars = { mois: nom, demois: deMois(nom) };
  const nomCompte = (c) => [c.libelle || c.banque, c.devise].filter(Boolean).join(" ");
  const versBanque = (c, texte) => h("a", { href: adresse({ onglet: "banque", extra: c ? { compte: c.id } : {} }) }, texte);
  const manquant = ({ compte, pourquoi }) =>
    pourquoi === "illisible" ? tr("Sans {compte}, qui n'a pas pu être lu.", { compte: nomCompte(compte) })
    : pourquoi === "absent" ? [tr("Sans {compte}, pas encore importé.", { compte: nomCompte(compte) }), " ", versBanque(compte, tr("Importer le relevé"))]
    : tr("{compte} a été importé avant la fin du mois : il peut manquer des lignes.", { compte: nomCompte(compte) });
  // Une lecture en échec n'est jamais « pas de relevé » : la personne irait réimporter un relevé déjà là.
  const sansBanque = (g) =>
    g.banque === "droits" ? tr("Non vérifiable avec vos droits : un compte en {devise} peut être rangé sous une entreprise que vous ne voyez pas.", { devise: g.devise })
    : g.banque === "illisible" ? [tr("La banque n'a pas pu être lue : rien n'est comparé."), " ", h("button", { class: "lien", type: "button", onclick: () => naviguer(location.hash) }, tr("Réessayer"))]
    : g.banque === "sans_compte" ? tr("Aucun compte bancaire en {devise} dans Gestion : rien à comparer.", { devise: g.devise })
    : [tr("Pas de relevé importé en {devise} pour {mois} : rien à comparer.", { devise: g.devise, mois: nom }), " ", versBanque(g.manquants[0] && g.manquants[0].compte, tr("Importer le relevé"))];
  const tableau = (g, x) => {
    const textes = TEXTES_POSTES[x.sens];
    const argent = (n) => contexteEntreprise(g.ids[0]).formatMontant(n, g.devise);
    const signe = (n) => (n < 0 ? `− ${argent(-n)}` : `+ ${argent(n)}`);
    const ligne = (libelle, valeur, { classe = "", liste = null } = {}) =>
      h("li", { class: classe }, liste && liste.length ? h("details", null, h("summary", null, h("span", null, libelle, icone("chevron", 16)), h("strong", null, valeur)), listeCourte(liste, (l) => h("li", null, l.reservation ? lienService(l.reservation) : h("span", null, tr("Service supprimé ou hors de vos droits")), l.geste && l.reservation && contexteDeLaLigne(l.reservation).peut("dossiers.ecrire") ? h("button", { class: "lien", type: "button", onclick: async () => (await import("./comptabilite-gestes.mjs")).noterMoyen([{ ...l, sens: x.sens, sans: true }], () => naviguer(location.hash)) }, tr("Noter le moyen")) : null, h("b", null, l.texte || argent(l.montant))))) : h("div", null, h("span", null, libelle), h("strong", null, valeur)));
    const ecarts = x.lignes.map((l) => ({ ...l, texte: signe(l.ecart), quoi: tr(TEXTES_ECARTS[x.sens][l.type]) }));
    const restants = x.sens === "commission" ? g.aExpliquer.entrees : g.aExpliquer.sorties;
    const provisoire = g.manquants.length > 0;
    return h(
      "section",
      { class: "compta-passage" },
      h("h3", null, x.sens === "commission" ? tr("Commissions") : tr("Payé aux partenaires")),
      h(
        "ul",
        null,
        ligne(tr(textes.prevu, vars), argent(x.prevu), { classe: "depart" }),
        x.postes.map((p) => ligne(tr(textes[p.cle], vars), signe(p.montant), { liste: p.lignes.map((l) => ({ ...l, texte: argent(l.montant) })) })),
        ligne(tr(textes.total, vars), argent(x.total), { classe: "total" }),
        g.banque === "sans"
          ? null
          : x.banque === null
          ? h("li", { class: "sans-banque" }, h("p", null, sansBanque(g)))
          : [
              x.apart.map((p) => ligne(tr(TEXTES_APART[x.sens][p.cle], vars), signe(p.montant), { liste: p.lignes.map((l) => ({ ...l, texte: argent(l.montant), geste: p.cle === "sans" })) })),
              x.apart.length ? ligne(tr(TEXTES_APART[x.sens].retrouver), argent(x.aRetrouver), { classe: "total" }) : null,
              ligne(tr(textes.banque, vars), argent(x.banque), { classe: "banque" }),
              ligne(x.ecart ? provisoire ? tr("Différence provisoire") : tr("Différence") : provisoire ? tr("Aucune différence pour l'instant") : x.apart.some((p) => p.cle === "sans" || p.cle === "plusieurs") ? tr("Aucune différence sur le reste") : x.lignes.length ? tr("Aucune différence au total, mais des lignes diffèrent") : tr("Aucune différence"), x.ecart ? signe(x.ecart) : argent(0), { classe: x.ecart || x.lignes.length ? "ecart" : "egal", liste: null }),
              provisoire ? h("li", { class: "sans-banque" }, g.manquants.map((m) => h("p", null, manquant(m)))) : null,
            ]
      ),
      ecarts.length
        ? ["pas_vu", "pas_note", "different"].filter((t) => ecarts.some((l) => l.type === t)).map((t) => {
            const liste = ecarts.filter((l) => l.type === t);
            return h("details", { class: "compta-ecarts" }, h("summary", null, h("span", null, `${tr(TEXTES_ECARTS[x.sens][t])} (${liste.length})`, icone("chevron", 16)), h("strong", null, signe(Math.round(liste.reduce((s, l) => s + l.ecart * 100, 0)) / 100))), listeCourte(liste, (l) => h("li", null, l.reservation ? lienService(l.reservation) : h("span", null, tr("Service supprimé ou hors de vos droits")), l.moyen ? h("em", null, nomMoyenDe(contexteDeLaLigne(l.reservation), l.moyen)) : null, h("b", null, l.texte))));
          })
        : null,
      x.banque !== null && restants ? h("p", { class: "aide" }, h("a", { href: adresse({ onglet: "banque", extra: { compte: g.comptes[0].id } }) }, x.sens === "commission" ? pluriel(restants, N_("{n} entrée de banque reste à expliquer"), N_("{n} entrées de banque restent à expliquer")) : pluriel(restants, N_("{n} sortie de banque reste à expliquer"), N_("{n} sorties de banque restent à expliquer"))), ".") : null
    );
  };
  const passages = recoupements(d, acces.map((a) => a.id));
  const blocPassages = passages.length
    ? h("section", { class: "compta-bloc", "aria-labelledby": "compta-passages" }, h("h2", { id: "compta-passages" }, tr("Le mois comparé à la banque")), h("p", { class: "aide" }, tr("Les relevés et le dû suivent la date du service, les statistiques la date de réception, la banque la date du mouvement. Voici le passage de l'un à l'autre.")), passages.map((g) => h("div", { class: "compta-devise" }, passages.length > 1 ? h("p", { class: "compta-devise-nom" }, g.devise) : null, h("div", { class: "compta-passages" }, tableau(g, g.commission), tableau(g, g.net)))))
    : null;

  // ---- Ce qui a bougé depuis l'envoi -----------------------------------------------------------------------------------------------------------
  const bouge = c.entreprises.filter((e) => e.bouge.length);
  let blocBouge = null;
  if (bouge.length) {
    const { listeChangements } = await import("./releves-changements.mjs");
    blocBouge = h(
      "section",
      { class: "compta-bloc", "aria-labelledby": "compta-bouge" },
      h("h2", { id: "compta-bouge" }, tr("Changé depuis l'envoi des relevés")),
      bouge.flatMap((e) => e.bouge.map((b) => h("details", { class: "compta-bouge", open: bouge.length === 1 && e.bouge.length === 1 }, h("summary", null, h("span", null, h("strong", null, b.nom), " ", h("span", null, [plusieurs ? e.nom : "", tr("envoyé le {date}", { date: formatDate(b.envoye_le) }), pluriel(b.changements.length, N_("{n} ligne changée"), N_("{n} lignes changées"))].filter(Boolean).join(", "))), icone("chevron", 18)), listeChangements(b.changements, contexteEntreprise(e.id).formatMontant), h("p", null, h("a", { href: adresse({ onglet: "releves", detail: b.cle, extra: entite ? {} : { r: e.id } }) }, tr("Ouvrir le relevé"))))))
    );
  }

  const etatDuMois = () => {
    if (!c.fini) return tr("Le mois n'est pas fini : les chiffres vont encore bouger.");
    const etapes = c.reste ? pluriel(c.reste, N_("{n} étape"), N_("{n} étapes")) : "";
    const qs = nbQuestions ? pluriel(nbQuestions, N_("{n} question"), N_("{n} questions")) : "";
    if (etapes || qs) return tr("Avant de clôturer {mois}, il reste {quoi}.", { mois: nom, quoi: etapes && qs ? tr("{a} et {b}", { a: etapes, b: qs }) : etapes || qs });
    return verifie ? tr("Tout est fait pour {mois}.", { mois: nom }) : tr("Les étapes de {mois} sont faites, mais tout n'a pas pu être vérifié en banque.", { mois: nom });
  };
  const blocQ = blocQuestions({ questions, mois, ajd, sortie, adresse, plusieurs, entier: !entite && mois === moisVoisin(ajd.slice(0, 7), -1), aExpliquer });
  if (!c.entreprises.some((e) => utiles(e.etapes).length) && !passages.length && !questions.constats.length) return vide(tr("Rien à clôturer en {mois}", { mois: nom }), tr("Aucun service, aucun paiement et aucun relevé ne concernent ce mois."));
  return h(
    "div",
    { class: "compta-mois-vue" },
    h("p", { class: "compta-etat", role: "status" }, etatDuMois()),
    aExpliquer ? null : blocQ,
    c.plusTard ? h("p", { class: "aide" }, pluriel(c.plusTard, N_("{n} montant noté dans les derniers jours du mois se vérifiera avec le relevé suivant."), N_("{n} montants notés dans les derniers jours du mois se vérifieront avec le relevé suivant."))) : null,
    h("div", { class: "compta-registre" }, c.entreprises.map(blocEntreprise)),
    aExpliquer ? blocQ : null,
    blocBouge,
    blocPassages,
    (d.comptes.valeur || []).length ? ligneDelai(acces.map((a) => a.id)) : null
  );
}
