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

const nomMoisLong = (m) => `${moisLong(`${m}-01`)} ${m.slice(0, 4)}`;
// Un mouvement signé ; sans le droit de voir les montants, le montant masqué reste seul (« — », jamais « + — »).
const signe = (n, texte) => (/\d/.test(texte) ? `${n < 0 ? "−" : "+"} ${texte}` : texte);
import { NOMS_ETAPES, texteEtape, precisions, motifsReplies, deMois, TEXTES_POSTES, TEXTES_APART, TEXTES_ECARTS, MANQUES } from "../comptabilite-textes.mjs";
import { nomMoyenDe } from "./comptabilite-noms.mjs";
import { blocQuestions, ligneDelai } from "./comptabilite-questions.mjs";
import { retenirQuestions, accesDeLaPersonne } from "../comptabilite-personne.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { remplacer, nomOnglet } from "./comptabilite-vues.mjs";
import { departDe } from "../comptabilite-calc.mjs";
import { vide } from "./commun.mjs";

const LIGNES_MONTREES = 12;
const ONGLET = { import: "banque", expliquer: "banque", clients: "encaisser", commissions: "encaisser", du: "du", factures: "fiduciaire", envoi: "fiduciaire", releves: "releves" };

export async function vueMois({ acces, mois, ajd, adresse, sortie, entite, tous = acces }) {
  const d = await chargerMois({ acces, mois, ajd, tous });
  const questions = await chargerQuestions(d);
  const c = cloture(d, questions);
  const nbQuestions = questions.constats.length;
  // Expliquer la banque fait tomber une bonne part des questions : tant qu'il en reste, elles viennent après et repliées.
  const aExpliquer = c.entreprises.filter((e) => e.id === entite).reduce((s, e) => s + e.etapes.filter((x) => x.cle === "expliquer").reduce((t, x) => t + x.n, 0), 0);
  const nom = moisLong(`${mois}-01`);
  // Une seule entreprise détaillée : celle du menu.
  const plusieurs = false;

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
    return adresse({ onglet: o, extra: { ...(x.compte ? { compte: x.compte.id } : plusieurs ? { vers: e.id } : {}), ...(x.cle === "envoi" ? { voir: "envoi" } : {}), ...(x.cle === "commissions" ? { vue: "commissions" } : {}) } });
  };
  const nomEtEtat = (x) => tr("{etape} : {etat}", { etape: tr(NOMS_ETAPES[x.cle]), etat: texteEtape(x).toLowerCase() });
  // Maquette D : chaque étape a un corps (trois exemples, ce qui reste à savoir, le geste). Au téléphone il se déplie sous la ligne ; au bureau il
  // passe dans le panneau de droite (placerCorps, plus bas). Le corps est un seul nœud, déplacé : ses gestes et ses dépliés restent vivants.
  const corps = new Map();
  const VUE = (x) => (x.cle === "salaires" ? tr("Salaires") : nomOnglet(ONGLET[x.cle]));
  const exemples = (e, x) => {
    const cx = contexteEntreprise(e.id);
    const ligne = (titre, sous, montant) => h("li", null, h("span", { class: "compta-d-t" }, titre, sous ? h("small", null, sous) : null), montant ? h("b", null, montant) : null);
    const somme = (n, devise) => (Number(n) ? cx.formatMontant(Number(n), devise || cx.devise()) : "");
    const dossier = (id) => {
      const dos = id && cx.dossierDe(id);
      const client = dos && cx.clientDe(dos.client_id);
      const qui = (client && [client.prenom, client.nom].filter(Boolean).join(" ")) || (dos && dos.ref) || tr("Dossier");
      return dos ? h("a", { href: sortie(cx, `#/dossier/${dos.id}`) }, qui) : h("strong", null, qui);
    };
    // Le dû du plus ancien ; les factures prêtes d'abord (le total de l'étape ne compte qu'elles).
    const tri = x.cle === "du" ? [...(x.lignes || [])].sort((p1, p2) => String(p1.mois || "").localeCompare(String(p2.mois || ""))) : x.cle === "factures" ? [...(x.lignes || [])].sort((p1, p2) => Number(!!p1.cause) - Number(!!p2.cause)) : x.lignes || [];
    const l = tri.slice(0, 3);
    // Les mouvements qui attendent une explication, les plus anciens d'abord : l'interlocuteur, jamais le libellé brut (numéros de compte).
    if (x.cle === "expliquer" && x.compte) {
      const lu = (d.comptes.valeur || []).find((k) => k.compte && k.compte.id === x.compte.id);
      const mvts = ((lu && lu.valeur && lu.valeur.mouvements) || []).filter((m) => !["rapproche", "ignore"].includes(m.statut)).slice(0, 3);
      return mvts.map((m) => {
        const cp = m.contrepartie || {};
        const qui = m.masque ? tr("Salaire") : cp.nom || (cp.compte ? `${tr("compte")} …${String(cp.compte).slice(-4)}` : cp.frais ? tr("frais bancaires") : tr("Mouvement"));
        return ligne(h("strong", null, qui), [m.date ? formatDate(m.date) : "", m.statut === "propose" ? tr("proposé, à relire") : tr("à expliquer")].filter(Boolean).join(", "), signe(Number(m.montant), cx.formatMontant(Math.abs(Number(m.montant)), x.compte.devise)));
      });
    }
    if (x.cle === "clients") return l.map((r) => ligne(dossier(r.dossier && r.dossier.id), [r.dossier && r.dossier.ref, departDe(r) ? formatDate(departDe(r)) : ""].filter(Boolean).join(", "), somme(r.reste, r.devise)));
    if (x.cle === "commissions") return l.map((g) => ligne(h("strong", null, cx.nomPartenaire(g.partenaire_id) || tr("Sans partenaire")), pluriel((g.dossiers || []).length, N_("{n} dossier"), N_("{n} dossiers")), somme((g.dossiers || []).reduce((t, d2) => t + (Number(d2.reste) || 0), 0))));
    if (x.cle === "du") return l.map((g) => ligne(h("strong", null, cx.nomPartenaire(g.partenaire_id) || tr("Sans partenaire")), /^\d{4}-\d{2}$/.test(g.mois || "") ? nomMoisLong(g.mois) : "", somme(g.reste)));
    if (x.cle === "factures") return l.map((f) => ligne(h("strong", null, cx.nomPartenaire(f.partenaire_id) || f.libelle || tr("Sans partenaire")), [f.partenaire_id ? f.libelle : "", f.date_service ? formatDate(f.date_service) : ""].filter(Boolean).join(", "), somme(f.montant, f.devise)));
    if (x.cle === "envoi") return l.map((f) => ligne(h("strong", null, f.numero || tr("Facture")), f.date ? formatDate(f.date) : "", somme(f.montant, f.devise)));
    if (x.cle === "releves") return l.map((r) => ligne(h("strong", null, r.nom || tr("Sans partenaire")), "", ""));
    if (x.cle === "salaires") return l.map((p2) => ligne(h("strong", null, [p2.prenom, p2.nom].filter(Boolean).join(" ") || tr("Sans nom")), "", ""));
    return [];
  };
  const corpsEtape = (e, x, details) => {
    const cx = contexteEntreprise(e.id);
    // Des services à compléter sont à plusieurs endroits : toute la liste, chaque ligne mène à son dossier.
    if (x.cle === "introuvables" && x.etat === "a_faire") {
      const ecrit = cx.peut("dossiers.ecrire");
      const sans = x.lignes.filter((l) => l.sans);
      const noter = (lignes) => async () => (await import("./comptabilite-gestes.mjs")).noterMoyen(lignes, () => naviguer(location.hash));
      return h("div", { class: "compta-detail" },
        h("p", { class: "aide" }, tr("Notés reçus ou payés, mais aucun mouvement de la banque ne leur est relié. Cherchez le mouvement, ou corrigez le moyen de paiement.")),
        h("div", { class: "compta-gestes" }, h("a", { href: adresse({ onglet: "banque", extra: {} }) }, tr("Ouvrir la Banque")), ecrit && sans.length > 1 ? h("button", { class: "lien", type: "button", onclick: noter(sans) }, tr("Noter le moyen des {n} qui n'en ont pas", { n: sans.length })) : null),
        listeCourte(x.lignes, (l) => h("li", { class: "avec-geste" }, lienService(l.reservation), h("em", null, [l.sens === "commission" ? tr("commission") : tr("payé au partenaire"), l.sans ? tr("sans moyen de paiement") : nomMoyenDe(cx, l.moyen), l.date ? formatDate(l.date) : ""].filter(Boolean).join(", ")), ecrit ? h("button", { class: "lien", type: "button", onclick: noter([l]) }, l.sans ? tr("Noter le moyen") : tr("Changer le moyen")) : null, h("b", null, cx.prix(l.manque)))));
    }
    if (["services", "sans_date"].includes(x.cle) && x.etat === "a_faire")
      return h("div", { class: "compta-detail" }, details.length ? h("p", { class: "aide" }, details.join(", ")) : null, listeCourte(x.lignes, (l) => h("li", null, lienService(l.reservation || l.dossier, l.manques ? l.manques[0] : l.reservation ? "date" : null), l.manques ? h("em", null, l.manques.map((m) => tr(MANQUES[m], { n: "" }).trim()).join(", ")) : null)));
    const ex = exemples(e, x);
    const replies = motifsReplies(x);
    // Les exemples sont des lignes (un partenaire par mois pour le dû) : le reste se compte en lignes, et se dit.
    const lignes = x.cle === "expliquer" ? x.n || 0 : (x.lignes || []).length;
    const n = lignes || x.n;
    if (ex.length && n > ex.length) ex.push(h("li", { class: "compta-exemples-reste" }, pluriel(n - ex.length, N_("et {n} autre ligne"), N_("et {n} autres lignes"))));
    return h(
      "div",
      { class: "compta-detail" },
      ex.length ? h("ul", { class: "compta-exemples" }, ex) : null,
      details.length ? h("ul", { class: "compta-precisions" }, details.map((t) => h("li", null, t))) : null,
      replies.length ? h("details", { class: "compta-motifs" }, h("summary", null, tr("Ce qui n'est pas encore à facturer"), icone("chevron", 16)), h("ul", null, replies.map((t) => h("li", null, t)))) : null,
      h("p", { class: "compta-detail-pied" }, h("a", { class: "bouton secondaire petit", href: destination(e, x) }, ex.length && n > ex.filter((li) => !li.classList.contains("compta-exemples-reste")).length ? tr("Voir les {n} dans {vue}", { n, vue: VUE(x) }) : tr("Ouvrir {vue}", { vue: VUE(x) })))
    );
  };
  const ligneEtape = (e, x) => {
    const cx = contexteEntreprise(e.id);
    const total = x.montants.some((m) => Number(m.montant)) ? cx.formatSommes(x.montants) : "";
    const details = precisions(x, { nomMois: nom, sommes: (m) => cx.formatSommes(m) });
    if (x.compte) details.unshift([x.compte.libelle || x.compte.banque, x.compte.devise].filter(Boolean).join(" "));
    if (x.erreur) details.push(x.erreur);
    // Maquette D : le geste à faire en titre, une ligne courte en petit, le montant (ou le nombre) à droite ; le reste est dans le corps.
    const aFaire = x.etat === "a_faire";
    const titre = aFaire && ACTIONS[x.cle] ? tr(ACTIONS[x.cle]) : nomEtEtat(x);
    const contenu = [
      h("span", { class: "compta-e-t" }, h("strong", { class: "compta-quoi" }, titre), h("small", { class: "compta-precision" }, aFaire && ACTIONS[x.cle] ? texteEtape(x) : x.erreur || "")),
      h("span", { class: "compta-somme" }, total || (x.n ? h("span", { class: "compta-n" }, String(x.n)) : "")),
    ];
    return ligneDepliable(x.cle, `compta-etape ${x.etat}`, contenu, corpsEtape(e, x, details), titre, x.n);
  };
  // Une ligne d'étape : un dépli dont le corps peut partir dans le panneau de droite.
  const ligneDepliable = (cle, classe, contenu, corpsNoeud, titre, n) => {
    const details = h("details", { open: !bureau() && ouvertes.has(cle) ? true : null, ontoggle: (ev) => (ev.target.open ? ouvertes.add(cle) : ouvertes.delete(cle)) }, h("summary", { class: "compta-ligne", "data-etape": cle }, contenu, icone("chevron", 18), icone("chevron-droite", 18)), corpsNoeud);
    corps.set(cle, { details, corps: corpsNoeud, titre, n });
    return h("li", { class: classe, "data-etape": cle }, details);
  };
  // ---- L'entreprise du menu : une liste plate d'étapes (maquette D) ----------------------------------------------------------------------------
  const ici = c.entreprises.find((e) => e.id === entite) || c.entreprises[0];
  // L'état de la banque de l'entreprise du menu seule : ce que les autres ne prouvent pas ne la regarde pas.
  const cIci = cloture({ ...d, acces: d.acces.filter((a) => a.id === ici.id) }, questions);
  const autres = c.entreprises.filter((e) => e !== ici);
  const etapesIci = utiles(ici ? ici.etapes : []);
  const ouvertesIci = etapesIci.filter((x) => x.etat !== "fait");
  const faitesIci = etapesIci.filter((x) => x.etat === "fait");
  const faitLigne = faitesIci.length
    ? h("li", { class: "compta-faite", "aria-label": tr("Déjà fait") }, h("span", { class: "compta-rond", "aria-hidden": "true" }, icone("coche", 12)), h("span", { class: "compta-e-t" }, faitesIci.map((x, k) => [k ? ", " : "", h("a", { href: x.cle === "services" ? sortie(contexteEntreprise(ici.id), "#/reservations") : destination(ici, x) }, k ? tr(FAITES[x.cle] || NOMS_ETAPES[x.cle]).toLowerCase() : tr(FAITES[x.cle] || NOMS_ETAPES[x.cle]))])))
    : null;
  // Les questions de la banque sont une étape comme les autres : la ligne se déplie sur elles (au bureau : le panneau).
  const ligneQuestions = (bloc) =>
    ligneDepliable("questions", "compta-etape a_faire compta-etape-questions", [h("span", { class: "compta-e-t" }, h("strong", { class: "compta-quoi" }, tr("Répondre aux questions de la banque")), aExpliquer ? h("small", { class: "compta-precision" }, tr("Expliquez d'abord les mouvements : une bonne part tombera d'elle-même")) : null), h("span", { class: "compta-somme" }, h("span", { class: "compta-n" }, String(nbQ)))], h("div", { class: "compta-detail" }, bloc), tr("Répondre aux questions de la banque"), nbQ);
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
    // « Moyen pas noté » : le même moyen pour tous d'un geste, la fenêtre le dit avant d'écrire.
    const toutNoter = (liste) => {
      const visees = liste.filter((l) => l.geste && l.reservation && contexteDeLaLigne(l.reservation).peut("dossiers.ecrire"));
      return visees.length > 1 ? h("button", { class: "bouton secondaire petit compta-tout-noter", type: "button", onclick: async () => (await import("./comptabilite-gestes.mjs")).noterMoyen(visees.map((l) => ({ ...l, sens: x.sens, sans: true })), () => naviguer(location.hash)) }, tr("Noter le même moyen pour les {n}", { n: visees.length })) : null;
    };
    const ligne = (libelle, valeur, { classe = "", liste = null } = {}) =>
      h("li", { class: classe }, liste && liste.length ? h("details", null, h("summary", null, h("span", null, libelle, icone("chevron", 16)), h("strong", null, valeur)), listeCourte(liste, (l) => h("li", null, l.reservation ? lienService(l.reservation) : h("span", null, tr("Service supprimé ou hors de vos droits")), l.geste && l.reservation && contexteDeLaLigne(l.reservation).peut("dossiers.ecrire") ? h("button", { class: "lien", type: "button", onclick: async () => (await import("./comptabilite-gestes.mjs")).noterMoyen([{ ...l, sens: x.sens, sans: true }], () => naviguer(location.hash)) }, tr("Noter le moyen")) : null, h("b", null, l.texte || argent(l.montant)))), toutNoter(liste)) : h("div", null, h("span", null, libelle), h("strong", null, valeur)));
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
  const passages = recoupements(d, [ici.id]);
  // Maquette D : un sujet par ligne (Partenaires, Commissions), ce qui a bougé et ce qui est retrouvé en banque, l'écart à droite ; le calcul se déplie.
  const sujet = (g, x) => {
    const argent = (n) => contexteEntreprise(g.ids[0]).formatMontant(n, g.devise);
    const phrase =
      x.sens === "commission"
        ? x.banque === null ? tr("{total} reçues", { total: argent(x.total) }) : tr("{total} reçues, {banque} retrouvées en banque", { total: argent(x.total), banque: argent(x.banque) })
        : x.banque === null ? tr("{total} versés", { total: argent(x.total) }) : tr("{total} versés, {banque} retrouvés en banque", { total: argent(x.total), banque: argent(x.banque) });
    // Un montant sans moyen noté n'est comparé à rien : « Tout est retrouvé » serait faux (audit argent du 07.12.2026).
    const sansMoyen = x.apart.filter((p) => p.cle === "sans").reduce((s, p) => s + Math.abs(p.montant), 0);
    const etatSujet = x.ecart
      ? h("span", { class: "compta-attention" }, tr("Écart {montant}", { montant: argent(Math.abs(x.ecart)) }))
      : x.banque === null ? h("span", { class: "compta-doux" }, tr("Rien à comparer"))
      : sansMoyen ? h("span", { class: "compta-attention" }, tr("{montant} sans moyen noté", { montant: argent(sansMoyen) }))
      : x.banque ? h("span", { class: "compta-ok" }, tr("Tout est retrouvé"))
      : h("span", { class: "compta-doux" }, tr("Rien à retrouver"));
    return h("li", null, h("details", { class: "compta-sujet", open: sujetsOuverts.has(x.sens) || null, ontoggle: (ev) => (ev.target.open ? sujetsOuverts.add(x.sens) : sujetsOuverts.delete(x.sens)) }, h("summary", null, h("span", { class: "compta-s-t" }, h("b", null, x.sens === "commission" ? tr("Commissions") : tr("Partenaires")), h("span", null, phrase)), h("span", { class: "compta-s-e" }, etatSujet), icone("chevron", 18)), tableau(g, x)));
  };
  const titrePassages = tr("{mois} comparé à la banque", { mois: nom.charAt(0).toUpperCase() + nom.slice(1) });
  const blocPassages = passages.length
    ? h("section", { class: "compta-comparaison", "aria-labelledby": "compta-passages" }, h("h2", { id: "compta-passages", class: "compta-h" }, titrePassages), passages.map((g) => [passages.length > 1 ? h("p", { class: "compta-devise-nom" }, g.devise) : null, h("ul", { class: "compta-boite compta-sujets", "aria-label": tr("Le mois comparé à la banque") }, sujet(g, g.net), sujet(g, g.commission)), h("p", { class: "aide compta-pourquoi" }, tr("Les relevés et le dû suivent la date du service, les statistiques la date de réception, la banque la date du mouvement. Voici le passage de l'un à l'autre."))]))
    : null;

  // ---- Ce qui a bougé depuis l'envoi -----------------------------------------------------------------------------------------------------------
  const bouge = [ici].filter((e) => e && e.bouge.length);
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

  // Les questions de l'entreprise du menu ; la pastille du menu compte celles de toutes les entreprises de la personne. Un relevé manquant
  // se dit dans chaque entreprise de sa devise : un compte rangé sous l'une reçoit les commissions de l'autre.
  const qIci = { ...questions, constats: questions.constats.filter((q) => q.entite_id === ici.id), plusTard: questions.plusTard.filter((q) => q.entite_id === ici.id), repondues: (questions.repondues || []).filter((q) => q.entite_id === ici.id), bloques: questions.bloques.filter((b) => !b.compte || !b.compte.devise || b.compte.devise === ici.devise) };
  const nbQ = qIci.constats.length;
  // Ce qui empêche de dire « tout est fait » : une question, une recherche en échec, un relevé qui manque pour vérifier.
  const manqueIci = qIci.bloques.some((b) => !b.debut);
  const entier = mois === moisVoisin(ajd.slice(0, 7), -1);
  if (!questions.erreur && entier && !questions.bloques.some((b) => b.compte && b.compte.illisible)) retenirQuestions(nbQuestions, mois);
  const blocQ = blocQuestions({ questions: qIci, mois, ajd, sortie, adresse, plusieurs: false, entier: false, aExpliquer: 0 });
  const reste = ici.reste + (nbQ ? 1 : 0);
  const titreListe = !c.fini
    ? reste ? pluriel(reste, N_("Avant de boucler {mois}, il reste {n} étape"), N_("Avant de boucler {mois}, il reste {n} étapes"), { mois: nom }) : tr("Rien à faire avant la fin du mois")
    : reste ? pluriel(reste, N_("Avant de boucler {mois}, il reste {n} étape"), N_("Avant de boucler {mois}, il reste {n} étapes"), { mois: nom })
    : !nbQ && !questions.erreur && !manqueIci && !cIci.nonVerifiable ? tr("Tout est fait pour {mois}.", { mois: nom }) : tr("Les étapes de {mois} sont faites, mais tout n'a pas pu être vérifié en banque.", { mois: nom });
  const liste = h(
    "section",
    { class: "compta-boite compta-liste", "aria-labelledby": "compta-titre" },
    h("div", { class: "compta-boite-tete" }, h("h2", { id: "compta-titre", role: "status" }, titreListe), c.fini ? null : h("span", { class: "compta-etiq" }, tr("Mois en cours"))),
    h("ul", null, ouvertesIci.map((x) => ligneEtape(ici, x)), nbQ ? ligneQuestions(blocQ) : null, faitLigne)
  );
  // Les autres entreprises de la personne, en une ligne chacune : un toucher y change l'entreprise du menu.
  const blocAutres = autres.length
    ? h("section", { class: "compta-autres", "aria-labelledby": "compta-autres" }, h("h2", { id: "compta-autres", class: "compta-h" }, tr("Autres entreprises")), h("ul", { class: "compta-boite" }, autres.map((e) => {
        // Ses questions de la banque comptent pour une étape, même quand aucune autre ne reste.
        const n = e.reste + (questions.constats.some((q) => q.entite_id === e.id) ? 1 : 0);
        const nonVerifiable = cloture({ ...d, acces: d.acces.filter((x) => x.id === e.id) }, questions).nonVerifiable;
        return h("li", null, h("a", { class: "compta-ligne", href: `${adresse({ onglet: null, extra: {} }).split("?")[0]}?entite=${e.id}`, onclick: remplacer }, h("span", { class: "compta-e-t" }, h("strong", { class: "compta-quoi" }, e.nom)), h("span", { class: "compta-somme compta-doux" }, n ? pluriel(n, N_("{n} étape à finir"), N_("{n} étapes à finir")) : utiles(e.etapes).length ? (questions.erreur || nonVerifiable ? tr("Étapes faites") : tr("Tout est fait")) : tr("Rien ce mois-ci")), icone("chevron-droite", 18)));
      })))
    : null;
  // Le document de la fiduciaire part de la banque : un accès d'ici, compte par compte, dès que le relevé du mois est importé. Jamais pour le taxi
  // (hors fiduciaire), ni pour une entreprise sans fiduciaire qui ne tient pas le compte.
  const cxIci = contexteEntreprise(ici.id);
  const comptesReleve = ici.onglets.includes("banque") && !cxIci.modeTaxi() ? (d.comptes.valeur || []).filter((x) => x.valeur && x.valeur.imp && !contexteEntreprise(x.compte.entite_id).modeTaxi() && (cxIci.moduleActif("fiduciaire") || x.compte.entite_id === ici.id)) : [];
  const blocReleve = comptesReleve.length
    ? h("section", { class: "compta-releve-fid", "aria-label": tr("Relevé pour la fiduciaire") }, h("ul", { class: "compta-boite" }, comptesReleve.map((x) => h("li", null, h("a", { class: "compta-ligne", href: adresse({ onglet: "banque", extra: { compte: x.compte.id, vue: "mois" } }) }, h("span", { class: "compta-e-t" }, h("strong", { class: "compta-quoi" }, tr("Relevé pour la fiduciaire")), comptesReleve.length > 1 ? h("small", { class: "compta-precision" }, nomCompte(x.compte)) : null), icone("chevron-droite", 18))))))
    : null;
  if (!etapesIci.length && !passages.length && !nbQ && !blocAutres && !blocReleve) return vide(tr("Rien à clôturer en {mois}", { mois: nom }), tr("Aucun service, aucun paiement et aucun relevé ne concernent ce mois."));
  // ---- Le panneau de droite (bureau) : le corps de l'étape choisie, la première ouverte par défaut. ----------------------------------------
  const cleVue = `${ici.id}|${mois}`;
  if (choix.vue !== cleVue) Object.assign(choix, { vue: cleVue, cle: null });
  const panneauTitre = h("h2", null);
  const panneauCorps = h("div", { class: "compta-cote-corps" });
  const panneau = h("aside", { class: "compta-cote", "aria-label": tr("Détail de l'étape") }, h("div", { class: "compta-boite" }, h("div", { class: "compta-boite-tete compta-cote-tete" }, panneauTitre, h("button", { class: "bouton-icone", type: "button", "aria-label": tr("Fermer le détail"), onclick: () => placerCorps("") }, icone("fermer", 18))), panneauCorps));
  const vue = h("div", { class: "compta-mois-vue" });
  let place = null;
  function placerCorps(cle) {
    // Le corps placé revient dans sa ligne, puis le nouveau part dans le panneau.
    if (place && corps.has(place)) corps.get(place).details.append(corps.get(place).corps);
    for (const li of liste.querySelectorAll("[data-etape].sel")) li.classList.remove("sel");
    place = null;
    choix.cle = cle;
    const x = cle && corps.get(cle);
    vue.classList.toggle("avec-cote", !!x && bureau());
    if (!x || !bureau()) return;
    panneauTitre.replaceChildren(x.titre, x.n ? h("span", { class: "n" }, ` ${x.n}`) : "");
    panneauCorps.replaceChildren(x.corps);
    const li = liste.querySelector(`li[data-etape="${cle}"]`);
    if (li) li.classList.add("sel");
    place = cle;
  }
  // Au bureau, toucher une étape la montre à droite ; la retoucher ferme le panneau.
  liste.addEventListener("click", (ev) => {
    const s = ev.target.closest("summary[data-etape]");
    if (!s || !bureau()) return;
    ev.preventDefault();
    placerCorps(choix.cle === s.dataset.etape && place ? "" : s.dataset.etape);
  });
  const premiere = [...corps.keys()][0] || "";
  placerCorps(choix.cle === null ? premiere : choix.cle);
  // Passer d'une largeur à l'autre remet le corps où il doit être.
  const largeur = matchMedia(LARGE);
  const changer = () => (vue.isConnected ? placerCorps(choix.cle === null ? premiere : choix.cle) : largeur.removeEventListener("change", changer));
  largeur.addEventListener("change", changer);
  vue.append(
    h(
      "div",
      { class: "compta-col" },
      !c.fini ? h("p", { class: "aide compta-etat" }, tr("Le mois n'est pas fini : les chiffres vont encore bouger.")) : null,
      etapesIci.length || nbQ ? liste : vide(tr("Rien à clôturer en {mois}", { mois: nom }), tr("Aucun service, aucun paiement et aucun relevé ne concernent ce mois.")),
      !nbQ && blocQ ? h("div", { class: "compta-questions-seules" }, blocQ) : null,
      blocReleve,
      cIci.plusTard ? h("p", { class: "aide" }, pluriel(cIci.plusTard, N_("{n} montant noté dans les derniers jours du mois se vérifiera avec le relevé suivant."), N_("{n} montants notés dans les derniers jours du mois se vérifieront avec le relevé suivant."))) : null,
      blocPassages,
      blocBouge,
      (d.comptes.valeur || []).length ? ligneDelai([ici.id]) : null,
      blocAutres
    ),
    panneau
  );
  return vue;
}

// Le panneau de droite ne s'ouvre qu'à partir de cette largeur ; en dessous, les étapes se déplient sur place.
const LARGE = "(min-width: 1180px)";
const bureau = () => matchMedia(LARGE).matches;
// L'étape montrée au bureau ({ vue: entreprise|mois, cle }) et celles dépliées au téléphone : gardées d'un rendu à l'autre.
const choix = { vue: null, cle: null };
const ouvertes = new Set();
// Les dépliés gardés d'un rendu à l'autre (une réponse à une question redessine l'écran).
const sujetsOuverts = new Set();

// Le geste de chaque étape, comme la maquette D les nomme.
const ACTIONS = {
  import: N_("Importer le relevé de banque"),
  expliquer: N_("Expliquer les mouvements de banque"),
  services: N_("Compléter les services"),
  sans_date: N_("Dater les montants"),
  introuvables: N_("Retrouver l'argent en banque"),
  clients: N_("Encaisser les clients"),
  commissions: N_("Recevoir les commissions"),
  du: N_("Payer les partenaires"),
  factures: N_("Créer les factures pour la fiduciaire"),
  envoi: N_("Envoyer les factures à la fiduciaire"),
  releves: N_("Préparer les relevés des partenaires"),
  salaires: N_("Préparer les salaires"),
};
// Les étapes faites, réunies sur une ligne cochée.
const FAITES = {
  import: N_("Relevé de banque importé"),
  expliquer: N_("Mouvements de banque expliqués"),
  services: N_("Services complets"),
  sans_date: N_("Montants datés"),
  introuvables: N_("Argent retrouvé en banque"),
  clients: N_("Clients à jour"),
  commissions: N_("Commissions reçues"),
  du: N_("Partenaires du mois payés"),
  factures: N_("Factures fiduciaire créées"),
  envoi: N_("Factures envoyées"),
  releves: N_("Relevés des partenaires envoyés"),
  salaires: N_("Salaires faits"),
};

// Toutes les entreprises (vue d'ensemble) : les étapes qui restent pour boucler le mois d'avant, par entreprise où la personne a un accès comptable.
// Les questions de la banque comptent pour une étape, comme dans « Autres entreprises ».
export async function etatsDeCloture() {
  const acces = accesDeLaPersonne();
  const ajd = jourLocal();
  const mois = moisVoisin(ajd.slice(0, 7), -1);
  if (!acces.length) return { mois, entreprises: [] };
  const d = await chargerMois({ acces, mois, ajd, tous: acces });
  const questions = await chargerQuestions(d);
  const c = cloture(d, questions);
  return { mois, entreprises: c.entreprises.map((e) => ({ id: e.id, n: e.reste + (questions.constats.some((q) => q.entite_id === e.id) ? 1 : 0), etapes: utiles(e.etapes).length })) };
}
