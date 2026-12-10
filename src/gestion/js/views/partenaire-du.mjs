// Payer depuis la fiche du partenaire (refonte D17, 06.12.2026) : « Dû à ce partenaire » et « Payer », qui ouvre la fenêtre de l'écran Dû (du-fenetre.mjs)
// sur les services de ce partenaire seulement. Chargé après l'ouverture de la fiche : la fiche n'en porte rien (budget du premier écran).
// Rien quand la personne ne voit pas les nets, en Taxi (le chauffeur est payé par le client), pour un apporteur, ou quand rien n'attend.
// « Payer » demande en plus le droit d'écrire les dossiers ; sans lui, « Détail » montre la même liste sans case à cocher.
import { contexteEntreprise, contexteDeLaLigne } from "../contexte-entreprise.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { h, toast } from "../ui.mjs";
import { payable } from "../paiements-partenaire-calc.mjs";
import { servicesADuPartenaire, gesteDu, servicePasse } from "../paiement-selection-calc.mjs";
import { voitAPayer, peutPayer, netAvecSortie, chargerSortisBanque } from "./paiement-partenaire.mjs";
import { estApporteur } from "../apporteurs-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { chargerListesCss } from "./listes-css.mjs";

// Le bloc, ou null quand il n'y a rien à montrer. `apres` : redessiner la fiche.
export function blocDuPartenaire(p, apres, cx = contexteEntreprise()) {
  if (cx.modeTaxi() || estApporteur(p) || !voitAPayer(cx)) return null;
  // Les sorties en banque se relisent, la fiche se redessine si elles ont changé : le dû affiché est celui de « Payer ».
  chargerSortisBanque(apres, cx);
  const lire = () => servicesADuPartenaire(cx.db.reservations, netAvecSortie, p.id, cx.dossiersAnnules());
  const lignes = lire();
  const geste = gesteDu(lignes);
  if (!geste) return null;
  const ajd = jourLocal();
  const aPayer = lignes.filter((l) => l.reste > 0);
  // Le titre dit ce qui est dû (les services passés), l'à venir vient dessous : le même chiffre qu'Argent (audit argent, n° 18).
  const passes = aPayer.filter((l) => servicePasse(l.reservation, ajd));
  const venir = aPayer.filter((l) => !servicePasse(l.reservation, ajd));
  // Par devise : « CHF 550 · THB 1 200 », jamais une addition entre devises.
  const somme = (liste) => cx.formatSommes(liste.map((l) => ({ devise: contexteDeLaLigne(l.reservation).devise(), montant: l.reste })));
  const sous = !aPayer.length ? tr("Une sortie en banque attend votre réponse.") : passes.length ? pluriel(passes.length, N_("{n} service passé à payer"), N_("{n} services passés à payer")) : tr("Aucun service passé à payer");
  const ecrit = peutPayer(cx);
  const libelle = geste === "payer" && ecrit ? tr("Payer") : geste === "repondre" && ecrit ? tr("Répondre") : tr("Détail");
  // Un second appui pendant le chargement de la fenêtre n'en ouvre pas une deuxième.
  let ouverture = false;
  const ouvrir = async () => {
    if (ouverture) return;
    ouverture = true;
    try {
      (await import("./du-fenetre.mjs")).ouvrirDetailDu({ lignes: lire(), titre: tr("Payer {partenaire}", { partenaire: p.nom }), cx, ecrit, apres });
    } catch {
      toast(tr("Impossible d'ouvrir la fenêtre. Vérifiez la connexion, puis réessayez."), true);
    } finally {
      ouverture = false;
    }
  };
  return h(
    "section",
    { class: "pf-du", "aria-label": tr("Dû à ce partenaire") },
    h("div", { class: "pf-du-chiffre" }, h("span", { class: "pf-du-libelle" }, tr("Dû à ce partenaire")), h("strong", { class: "pf-du-somme" }, passes.length ? somme(passes) : "—"), h("span", { class: "pf-du-sous" }, sous), venir.length ? h("span", { class: "pf-du-venir" }, pluriel(venir.length, N_("Puis {montant} pour {n} service à venir"), N_("Puis {montant} pour {n} services à venir"), { montant: somme(venir) })) : null),
    h(
      "div",
      { class: "pf-du-gestes" },
      h("button", { class: geste !== "detail" && ecrit ? "principal" : "secondaire", type: "button", "aria-label": `${libelle}, ${p.nom}`, onclick: ouvrir }, libelle),
      cx.moduleActif("du") ? h("a", { href: `#/du?partenaire=${p.id}` }, tr("Voir son dû mois par mois")) : null
    )
  );
}

// Pose le bloc dans la zone réservée de la fiche (partenaires.mjs). La zone peut ne pas être encore dans la page quand ce module arrive (l'écran la
// pose juste après) : on la laisse un instant. Si la personne a quitté la fiche (zone plus dans la page), rien n'est lancé : ni lecture de la banque,
// ni redessin de l'écran ouvert depuis.
export async function remplirDuPartenaire(zone, p, apres) {
  if (!zone.isConnected) await new Promise((fini) => setTimeout(fini, 300));
  if (!zone.isConnected) return;
  chargerListesCss();
  const bloc = blocDuPartenaire(p, () => zone.isConnected && apres());
  if (bloc) zone.replaceChildren(bloc);
}

// Le dû de chaque partenaire pour la liste des partenaires (refonte fidèle, 07.12.2026) : même calcul que « Dû à ce partenaire » (sans relire
// la banque : la liste se contente de ce qui est déjà chargé). Rend { par: Map(id → texte), total: texte } ; rien sans le droit de voir les nets.
// `apres` : redessiner la liste quand les sorties en banque sont lues (le dû affiché est alors celui de « Payer » de la fiche).
export function duParPartenaire(apres = () => {}, cx = contexteEntreprise()) {
  const par = new Map();
  // L'à venir de chaque partenaire, à part : le dû de la liste est celui de la fiche (services passés).
  const venir = new Map();
  if (cx.modeTaxi() || !voitAPayer(cx)) return { par, venir, valeurs: new Map(), total: "", somme: () => "" };
  chargerSortisBanque(apres, cx);
  const toutes = [];
  const valeurs = new Map();
  const ajd = jourLocal();
  for (const p of cx.db.partenaires || []) {
    if (estApporteur(p)) continue;
    const lignes = servicesADuPartenaire(cx.db.reservations, netAvecSortie, p.id, cx.dossiersAnnules()).filter((l) => l.reste > 0).map((l) => ({ devise: contexteDeLaLigne(l.reservation).devise(), montant: l.reste, passe: servicePasse(l.reservation, ajd) }));
    const aPayer = lignes.filter((l) => l.passe);
    const apresAujourdhui = lignes.filter((l) => !l.passe);
    if (apresAujourdhui.length) venir.set(p.id, cx.formatSommes(apresAujourdhui));
    if (!aPayer.length) continue;
    par.set(p.id, cx.formatSommes(aPayer));
    // Pour le tri : la devise puis le montant de cette devise, jamais des devises additionnées.
    const parDevise = new Map();
    for (const x of aPayer) parDevise.set(x.devise, Math.round(((parDevise.get(x.devise) || 0) + x.montant) * 100) / 100);
    const [d0, m0] = [...parDevise].sort((a, b) => String(a[0]).localeCompare(String(b[0])))[0];
    valeurs.set(p.id, `${d0} ${m0.toFixed(2).padStart(14, "0")}`);
    toutes.push(...aPayer.map((x) => ({ ...x, pid: p.id })));
  }
  // `somme(ids)` : le dû des seuls partenaires demandés (la liste affichée), jamais celui des autres.
  return { par, venir, valeurs, total: toutes.length ? cx.formatSommes(toutes) : "", somme: (ids) => { const l = toutes.filter((x) => ids.has(x.pid)); return l.length ? cx.formatSommes(l) : ""; } };
}
