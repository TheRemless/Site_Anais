// Aujourd'hui (refonte du 06.12.2026, dessin fidèle à la maquette D le 07.12.2026). Excursions et Taxi : la journée en lignes plates sur l'axe des
// heures, la bande des sept jours, « Préparé pour vous » et « À faire ». Agence : les voyages en cours et à venir, et « À faire ». Le calcul est
// dans aujourdhui-calc.mjs ; la colonne de droite (Préparé, demandes, À faire, encaissements) arrive après l'affichage, avec son propre code
// (aujourdhui-cote.mjs : elle ne pèse pas sur le premier écran). Téléphone : pas de titre, l'entreprise, « Feuille du jour » et la loupe dans la
// barre de la coque, les onglets et les jours collés en haut. Bureau : « Aujourd'hui » et les onglets sur une ligne, la bande jointe à la liste.
import { etat, resumes, nomClient, nomPartenaire, peut, moduleActif, dossiersAnnules, modeExcursions, modeTaxi, reglages } from "../etat.mjs";
import { zonesMiseEnRoute } from "./mise-en-route.mjs";
import { h, icone } from "../ui.mjs";
import { formatMontant, formatSommes, ajouterJours, joursEntre, acompteDu } from "../calc.mjs";
import { contratsAEcheance, chiffres as numeroDe } from "../partenaires-calc.mjs";
import { personnesTexte, cleMessageReservation } from "../operations-calc.mjs";
import { pointSoirVisible, annonceDe, minutesDe } from "../point-soir-calc.mjs";
import { tr, N_, pluriel, dateLongue, langueActive } from "../i18n.mjs";
import { jourLocal, heureMinuteLocale, heureLocale } from "../contexte-org.mjs";
import { resumeTrajet } from "../trajet-calc.mjs";
import { poserOrigine } from "../fiche-origine.mjs";
import * as C from "../aujourdhui-calc.mjs";

// Ce qui survit à un aller-retour dans l'outil (retour du navigateur, fiche ouverte puis refermée) : le jour montré, l'onglet, le passé déplié.
// Un nouveau jour, ou un rechargement de la page, repart d'aujourd'hui.
const memoire = { jour: null, onglet: "jour", passes: false, depuis: null, alertes: new Map(), rappels: new Map(), preparePlie: null, groupe: null, tard: false, formTache: false };

// Un reste ne s'encaisse que sur un dossier accepté ou avec acompte (la règle de À encaisser) : un devis sans réponse n'a rien à encaisser.
const ACCEPTE = new Set(["accepte", "acompte"]);
const minutesMaintenant = () => minutesDe(heureMinuteLocale());
const dateDe = (iso) => new Date(`${iso}T12:00:00`);
const fmt = (iso, o) => new Intl.DateTimeFormat(langueActive(), o).format(dateDe(iso));
const courtDe = (iso) => fmt(iso, { weekday: "short" });
const jourMois = (iso) => Number(iso.slice(8));
const jm = (iso) => fmt(iso, { day: "numeric", month: "short" });
const heureTexte = (h) => h || "—";

// « dans 40 min », « dans 1 h 15 ».
// Deux lignes au plus dans la colonne de l'heure (« dans » / « 6 h 40 ») : le nombre et son unité ne se séparent pas.
const dansTexte = ({ h: heures, min }) => (heures ? tr("dans {h} h {min}", { h: heures, min: String(min).padStart(2, "0") }) : tr("dans {n} min", { n: min })).replace(/(\d) (h|min)\b/g, "$1\u00a0$2").replace(/\bh (\d)/, "h\u00a0$1");

const unite = (n) => (modeTaxi() ? pluriel(n, N_("course"), N_("courses")) : pluriel(n, N_("départ"), N_("départs")));

// Ce que l'écran lit une fois par affichage : dossiers, clients, restes à payer, contrats échus.
function contexte() {
  const ajd = jourLocal();
  const voirArgent = peut("finances.voir");
  const dossiers = new Map(etat.db.dossiers.map((d) => [d.id, d]));
  const clients = new Map(etat.db.clients.map((c) => [c.id, c]));
  const liste = voirArgent ? resumes() : [];
  const rs = new Map(liste.map((r) => [r.dossier.id, r]));
  const echus = peut("partenaires.lire") && moduleActif("partenaires") && !modeTaxi() ? C.partenairesEchus(contratsAEcheance(etat.db.partenaires, ajd, 0)) : new Map();
  const ecartes = dossiersAnnules();
  // Un dossier classé sans suite n'a pas de départ : ni dans la journée, ni dans la bande (un annulé reste montré, grisé).
  const sansSuite = new Set(etat.db.dossiers.filter((d) => d.sans_suite_le && !d.annule).map((d) => d.id));
  const reservations = etat.db.reservations.filter((r) => !sansSuite.has(r.dossier_id));
  const prestationDe = (id) => etat.db.prestations.find((p) => p.id === id) || null;
  return { choisirOnglet: () => {}, liste, reservations, ajd, demain: ajouterJours(ajd, 1), voirArgent, ecrireArgent: voirArgent && peut("paiements.ecrire"), dossiers, clients, rs, echus, ecartes, prestationDe, estTaxi: modeTaxi(), estExcursions: modeExcursions() };
}

// ---- Une ligne de départ -------------------------------------------------------------------------------------------------------------
function alertesDe(x, cx) {
  if (x.annule) return [];
  const r = x.r;
  const venir = !x.passe;
  const l = [];
  if (cx.estTaxi) {
    if (venir && r.date_service <= cx.demain && !annonceDe(r)) l.push(tr("Confirmation à envoyer"));
    return l;
  }
  if (venir && !r.lieu_pickup) l.push(tr("Lieu à préciser"));
  l.push(...(memoire.alertes.get(r.id) || []));
  if (venir && r.partenaire_id && cx.echus.has(r.partenaire_id)) {
    const fin = cx.echus.get(r.partenaire_id);
    l.push(fin ? tr("Contrat échu le {date}", { date: jm(fin) }) : tr("Contrat échu"));
  }
  return l;
}

// L'argent de la ligne : le geste quand il reste de l'argent à prendre ou à rendre, sinon un mot. Sans le droit de voir l'argent : rien.
function argentDe(x, cx) {
  if (!cx.voirArgent) return null;
  const r = x.r;
  if (cx.estTaxi) {
    if (x.annule) return null;
    const prix = Number(r.montant_vente);
    return prix > 0 ? h("span", { class: "aj-prix" }, h("b", null, formatMontant(prix, (cx.rs.get(r.dossier_id) || {}).devise || reglages().devise)), " ", h("span", null, tr("au chauffeur"))) : null;
  }
  const s = cx.rs.get(r.dossier_id);
  if (!s) return null;
  const lien = `#/dossier/${r.dossier_id}?paiement=1`;
  const rembourser = Number(s.dossier.a_rembourser);
  if (rembourser > 0) return cx.ecrireArgent ? h("a", { class: "bouton aj-geste rendre", href: `#/dossier/${r.dossier_id}?paiement=rembourser` }, tr("Rembourser"), " ", h("b", null, formatMontant(rembourser, s.devise))) : h("span", { class: "aj-prix alerte" }, tr("À rembourser"), " ", h("b", null, formatMontant(rembourser, s.devise)));
  if (x.annule) return null;
  if (s.reste > 0 && ACCEPTE.has(s.statut)) return cx.ecrireArgent ? h("a", { class: "bouton aj-geste", href: lien }, tr("Encaisser"), " ", h("b", null, formatMontant(s.reste, s.devise))) : h("span", { class: "aj-prix du" }, tr("Reste"), " ", h("b", null, formatMontant(s.reste, s.devise)));
  if (r.paye_sur_place) return h("span", { class: "aj-mot" }, x.passe ? tr("Payé sur place") : tr("À payer sur place"));
  if (!x.passe && s.statut === "solde") return h("span", { class: "aj-mot" }, tr("Soldé"));
  return null;
}

// WhatsApp : le message prêt d'après la date du service (rappel la veille, confirmation le jour, avis après). Pour demain, le rappel partage la trace
// du Point du soir : un client ne le reçoit jamais deux fois, et à partir de 17 h le bouton mène au Point du soir qui le prépare.
function boutonWhatsApp(x, c, cx) {
  const nom = c ? nomClient(c) : "";
  const demain = x.r.date_service === cx.demain;
  if (demain && moduleActif("reservations") && pointSoirVisible(heureLocale())) return h("button", { type: "button", class: "aj-contact", onclick: () => cx.choisirOnglet("soir"), "aria-label": tr("Rappel à {nom} dans le point du soir", { nom }), title: tr("Point du soir") }, icone("lune", 18));
  return h("button", {
    class: "aj-contact", type: "button", "aria-label": tr("WhatsApp à {nom}", { nom }), title: tr("WhatsApp"),
    onclick: async () => {
      const [reservations, soir] = await Promise.all([import("./reservations.mjs"), demain ? import("./point-soir.mjs") : null]);
      if (demain && !(await soir.confirmerNouvelEnvoi(x.r))) return;
      reservations.messageClient(x.r, cleMessageReservation(x.r, cx.ajd), demain ? { surEnvoi: () => soir.noterAnnonce(x.r, "lien") } : {});
    },
  }, icone("whatsapp", 18));
}

const appeler = (tel, nom) => h("a", { class: "aj-contact", href: `tel:${tel}`, "aria-label": tr("Appeler {nom}", { nom }), title: tr("Appeler") }, icone("telephone", 18));

function ligne(x, cx) {
  const r = x.r;
  const d = cx.dossiers.get(r.dossier_id);
  const c = d && cx.clients.get(d.client_id);
  const tel = c ? numeroDe(c.telephone) : "";
  const partenaire = nomPartenaire(r.partenaire_id);
  // Retour au point de départ, avec la durée (16.11.2026).
  const trajet = resumeTrajet(r);
  const alertes = alertesDe(x, cx);
  const argent = argentDe(x, cx);
  // Les rappels avant le départ (client, partenaire) des deux prochaines heures : la colonne les lit, la ligne mène à leur fiche.
  const rappel = !x.annule && !x.passe && memoire.rappels.get(r.id);
  return h(
    "li",
    { class: `aj-ligne${x.annule ? " annule" : ""}${x.passe ? " passe" : ""}${x.prochain ? " prochain" : ""}`, "data-resa": r.id },
    h(
      "a",
      { class: "aj-corps", href: `#/dossier/${r.dossier_id}` },
      h("span", { class: "aj-qui" }, c ? nomClient(c) : tr("Client inconnu")),
      " ",
      h("span", { class: "aj-titre" }, r.libelle),
      h("span", { class: "aj-detail" }, [personnesTexte(r.personnes, langueActive()), r.lieu_pickup].filter(Boolean).join(" · "), partenaire ? h("span", { class: "aj-part" }, ` · ${partenaire}`) : null),
      trajet ? h("span", { class: "aj-detail" }, trajet) : null,
      x.annule ? h("span", { class: "aj-al alerte" }, modeTaxi() ? tr("Annulée") : tr("Annulé")) : alertes.length ? h("span", { class: "aj-al" }, alertes.join(" · ")) : null
    ),
    rappel ? h("a", { class: "aj-rappel", href: `#/reservation/${r.id}` }, rappel, icone("chevron-droite", 14)) : null,
    argent ? h("span", { class: "aj-argent" }, argent) : null,
    // Un service annulé : seulement Appeler (le message prêt serait celui d'un service qui n'aura pas lieu).
    c && tel && !(x.annule && !argent) ? h("span", { class: "aj-boutons" }, appeler(tel, nomClient(c)), x.annule ? null : boutonWhatsApp(x, c, cx)) : null
  );
}

// ---- La journée : l'axe des heures ---------------------------------------------------------------------------------------------------
function lignePasses(passes, redessiner) {
  const dus = passes.dus;
  const somme = formatSommes(dus.map((d) => ({ montant: d.reste, devise: d.devise })), reglages().devise);
  const quoi = pluriel(passes.nActifs, modeTaxi() ? N_("passée") : N_("passé"), modeTaxi() ? N_("passées") : N_("passés"));
  return h("button", { type: "button", class: "aj-passes", "aria-expanded": String(memoire.passes), onclick: () => { memoire.passes = !memoire.passes; redessiner(); } },
    h("span", null, h("b", null, quoi), dus.length ? [", ", tr("{n} à encaisser", { n: dus.length }), ", ", h("span", { class: "du" }, somme)] : null), icone("chevron", 18));
}

const maintenantNoeud = () => h("div", { class: "aj-maintenant", role: "separator", "aria-label": `${tr("Maintenant")}, ${heureMinuteLocale()}` }, h("span", null, heureMinuteLocale()));

function axe(jour, cx, redessiner, ids) {
  const brut = C.servicesDuJour(cx.reservations, jour, { ecartes: cx.ecartes, prestationDe: cx.prestationDe });
  const maintenant = minutesMaintenant();
  const items = C.marquerJournee(brut, { jour, ajd: cx.ajd, minutesMaintenant: maintenant });
  if (!items.length) return h("p", { class: "aj-vide" }, modeTaxi() ? tr("Aucune course ce jour-là.") : tr("Aucun départ ce jour-là."));
  ids.push(...items.map((x) => x.r.dossier_id));
  const aujourdhui = jour === cx.ajd;
  const passes = aujourdhui ? C.repliPasses(items, (id) => { const s = cx.rs.get(id); return s && ACCEPTE.has(s.statut) ? { reste: s.reste, devise: s.devise } : null; }) : null;
  // Au téléphone, la journée s'ouvre sur ce qui vient : le passé est replié dans une bande qui dit son argent. Au bureau, tout est montré, pâle.
  const repli = aujourdhui && passes.n > 0;
  const noeuds = [];
  if (repli) noeuds.push(lignePasses(passes, redessiner));
  let maintenantPose = !aujourdhui;
  for (const g of C.creneaux(items)) {
    if (!maintenantPose && !g.passe) { noeuds.push(maintenantNoeud()); maintenantPose = true; }
    noeuds.push(
      h(
        "div",
        { class: `aj-creneau${g.passe ? " passe" : ""}${g.proche ? " proche" : ""}` },
        h("div", { class: "aj-heure" }, h("time", null, heureTexte(g.heure || g.items[0].r.heure_pickup)), g.proche ? h("small", null, dansTexte(C.dans(g.minutes, maintenant))) : null),
        h("ul", { class: "aj-lignes" }, g.items.map((x) => ligne(x, cx)))
      )
    );
  }
  // Un dernier séparateur quand toute la journée est passée ; replié, le téléphone le dit au lieu d'un écran vide.
  if (!maintenantPose) noeuds.push(maintenantNoeud(), h("p", { class: "aj-vide aj-fini" }, modeTaxi() ? tr("Toutes les courses du jour sont passées.") : tr("Tous les départs du jour sont passés.")));
  return h("div", { class: `aj-axe${repli && !memoire.passes ? " plie" : ""}` }, noeuds);
}

// Ordinateur (la coque d'ordinateur de app.css) : la semaine en tableau, comme la maquette.
const surOrdinateur = () => window.matchMedia("(min-width: 900px)").matches && !window.matchMedia("(orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)").matches;

// Les styles du tableau de la semaine : posés au premier tableau (ordinateur seulement), hors de la feuille du premier écran.
const CSS_SEMAINE = `.aj-sem-t{width:100%;table-layout:fixed;border-collapse:collapse;font-size:var(--texte-s)}
.aj-sem-t :is(th,td){padding:6px 8px;text-align:left;vertical-align:middle;border-top:1px solid var(--bord);overflow-wrap:anywhere}
.aj-sem-t thead th{padding-block:4px;background:var(--aj-tete);color:var(--texte-2);font-size:var(--texte-xs);font-weight:500}
.aj-st-jour th{background:var(--fond);border-top-color:var(--bord-fort);font-weight:600}
.aj-sem-t small{display:block;color:var(--texte-2);font-size:var(--texte-xs)}
.aj-sem-t :is(.aj-titre,.aj-qui){display:block;color:var(--texte);font-size:var(--texte-s);text-decoration:none}
.aj-sem-t tbody tr:not(.aj-st-jour){cursor:pointer}.aj-sem-t tbody tr:not(.aj-st-jour):hover{background:var(--fond)}
.aj-st-af{color:var(--aj-att);font-size:var(--texte-xs)}.aj-st-af.alerte{color:var(--danger)}
.aj-st-m{text-align:right!important;font-variant-numeric:tabular-nums}.aj-st-m .aj-geste{white-space:normal;text-align:center}
.aj-sem-t col.h{width:64px}.aj-sem-t col.c{width:18%}.aj-sem-t col.f{width:20%}.aj-sem-t col.m{width:128px}.aj-sem-t col.k{width:68px}
.aj-st-h{white-space:nowrap;overflow-wrap:normal!important;font-weight:600;font-variant-numeric:tabular-nums}
.aj-sem-t tr.passe :is(.aj-titre,.aj-qui,.aj-st-h){color:var(--texte-2)}
.aj-sem-t tr.annule :is(.aj-titre,.aj-qui){color:var(--texte-2);text-decoration:line-through}`;
const poserCssSemaine = () => document.getElementById("aj-sem-css") || document.head.append(h("style", { id: "aj-sem-css" }, CSS_SEMAINE));

// Une rangée du tableau de la semaine : l'heure ; le service, ses personnes, le lieu, le partenaire et le trajet ; le client ; ce qui reste à faire ;
// l'argent de la ligne (le même que la journée : Encaisser, Rembourser, À payer sur place, Soldé, au chauffeur, rien sur un annulé) ; Appeler et WhatsApp.
// Toute la rangée ouvre la fiche (le nom du client est le lien, pour le clavier).
function rangSemaine(x, cx) {
  const r = x.r;
  const d = cx.dossiers.get(r.dossier_id);
  const c = d && cx.clients.get(d.client_id);
  const tel = c ? numeroDe(c.telephone) : "";
  const alertes = alertesDe(x, cx);
  const trajet = resumeTrajet(r);
  const fiche = `#/dossier/${r.dossier_id}`;
  return h("tr", { class: `${x.annule ? "annule" : ""}${x.passe ? " passe" : ""}`, onclick: (e) => { if (!e.target.closest("a, button")) location.hash = fiche; } },
    h("td", { class: "aj-st-h" }, heureTexte(x.heure || r.heure_pickup)),
    h("td", null, h("span", { class: "aj-titre" }, r.libelle), h("small", null, [personnesTexte(r.personnes, langueActive()), r.lieu_pickup, nomPartenaire(r.partenaire_id)].filter(Boolean).join(" · ")), trajet ? h("small", null, trajet) : null),
    h("td", null, h("a", { class: "aj-qui", href: fiche }, c ? nomClient(c) : tr("Client inconnu"))),
    h("td", { class: `aj-st-af${x.annule ? " alerte" : ""}` }, x.annule ? (modeTaxi() ? tr("Annulée") : tr("Annulé")) : alertes.join(" · ") || "—"),
    cx.voirArgent ? h("td", { class: "aj-st-m" }, argentDe(x, cx)) : null,
    h("td", null, c && tel && !x.annule ? h("span", { class: "aj-boutons" }, appeler(tel, nomClient(c)), boutonWhatsApp(x, c, cx)) : c && tel ? h("span", { class: "aj-boutons" }, appeler(tel, nomClient(c))) : null)
  );
}

// La semaine : au téléphone, un bandeau par jour et les mêmes lignes ; sur ordinateur, un tableau groupé par jour.
function vueSemaine(cx, ids, largeur = 0) {
  const jours = C.semaine(cx.ajd).map((iso) => ({ iso, items: C.marquerJournee(C.servicesDuJour(cx.reservations, iso, { ecartes: cx.ecartes, prestationDe: cx.prestationDe }), { jour: iso, ajd: cx.ajd, minutesMaintenant: minutesMaintenant() }) }));
  // Le tableau seulement quand la boîte de la journée a la place de ses six colonnes (à 1024 px, la colonne de droite lui en laisse 450) ; sinon les lignes.
  if (surOrdinateur() && largeur >= 640) {
    for (const j of jours) ids.push(...j.items.map((x) => x.r.dossier_id));
    const n = cx.voirArgent ? 6 : 5;
    poserCssSemaine();
    return h("table", { class: "aj-sem-t" },
      h("colgroup", null, h("col", { class: "h" }), h("col"), h("col", { class: "c" }), h("col", { class: "f" }), cx.voirArgent ? h("col", { class: "m" }) : null, h("col", { class: "k" })),
      h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Heure")), h("th", { scope: "col" }, tr("Service, lieu, partenaire")), h("th", { scope: "col" }, tr("Client")), h("th", { scope: "col" }, tr("À faire")), cx.voirArgent ? h("th", { scope: "col", class: "aj-st-m" }, tr("Prix et reste")) : null, h("th", { scope: "col" }, h("span", { class: "visuellement-cache" }, tr("Contact"))))),
      ...jours.map(({ iso, items }) => h("tbody", null, h("tr", { class: "aj-st-jour" }, h("th", { colspan: String(n), scope: "rowgroup" }, titreJour(iso, cx), " ", h("span", { class: "aj-n" }, unite(C.resumeJour(items).departs)))), ...(items.length ? items.map((x) => rangSemaine(x, cx)) : [h("tr", null, h("td", { colspan: String(n), class: "aj-vide" }, modeTaxi() ? tr("Aucune course ce jour-là.") : tr("Aucun départ ce jour-là.")))]))));
  }
  return h("div", { class: "aj-semaine" }, jours.map(({ iso }) => {
    const items = C.marquerJournee(C.servicesDuJour(cx.reservations, iso, { ecartes: cx.ecartes, prestationDe: cx.prestationDe }), { jour: iso, ajd: cx.ajd, minutesMaintenant: minutesMaintenant() });
    ids.push(...items.map((x) => x.r.dossier_id));
    return h("section", { class: "aj-jour-sem" }, h("h3", { class: "aj-jt" }, h("span", null, titreJour(iso, cx)), h("span", null, unite(C.resumeJour(items).departs))), items.length ? h("div", { class: "aj-axe" }, C.creneaux(items).map((g) => h("div", { class: "aj-creneau" }, h("div", { class: "aj-heure" }, h("time", null, heureTexte(g.heure || g.items[0].r.heure_pickup))), h("ul", { class: "aj-lignes" }, g.items.map((x) => ligne(x, cx)))))) : h("p", { class: "aj-vide" }, modeTaxi() ? tr("Aucune course ce jour-là.") : tr("Aucun départ ce jour-là.")));
  }));
}

function titreJour(iso, cx) {
  const long = dateLongue(iso);
  return iso === cx.ajd ? tr("Aujourd'hui, {date}", { date: long }) : iso === cx.demain ? tr("Demain, {date}", { date: long }) : long;
}

// La bande : une rangée jointe de sept jours et « Semaine ». Téléphone : le jour court et son numéro. Bureau : « Aujourd'hui », « Demain » ou le jour
// court, le numéro, et le nombre de départs.
function bandeJours(choisi, cx, aller) {
  const jours = C.bande(cx.reservations, cx.ajd, { ecartes: cx.ecartes, prestationDe: cx.prestationDe });
  return h(
    "nav",
    { class: "aj-bande", "aria-label": tr("Jours de la semaine") },
    ...jours.map(({ iso, n }) => {
      const nom = iso === cx.ajd ? tr("Aujourd'hui") : iso === cx.demain ? tr("Demain") : null;
      return h("button", { type: "button", class: "aj-jour", "aria-current": choisi === iso ? "date" : null, "aria-label": `${nom ? `${nom}, ` : ""}${dateLongue(iso)}, ${unite(n)}`, onclick: () => aller(iso) },
        h("span", { class: "aj-j-nom" }, h("span", { class: "aj-j-court" }, courtDe(iso)), h("span", { class: "aj-j-long" }, nom || courtDe(iso))), h("span", { class: "aj-j-num" }, jourMois(iso)), h("span", { class: "aj-j-cpt" }, unite(n)));
    }),
    h("button", { type: "button", class: "aj-jour aj-semaine-bt", "aria-current": choisi === "semaine" ? "true" : null, onclick: () => aller("semaine") }, tr("Semaine"))
  );
}

// ---- Agence : les voyages ------------------------------------------------------------------------------------------------------------
// Ce qui est attendu, en un mot coloré ; puis l'argent. Sans le droit de voir l'argent (aucun résumé) : rien.
function echeanceVoyage(d, s) {
  if (!s) return ["", ""];
  if (s.statut === "brouillon") return [tr("Devis à envoyer"), ""];
  if (s.statut === "devis_envoye") return [tr("Devis envoyé"), ""];
  if (Number(d.a_rembourser) > 0) return [tr("À rembourser"), "alerte"];
  if (!(s.reste > 0)) return ["", ""];
  // L'acompte n'est attendu que s'il en existe un (un pourcentage nul ou un paiement entier n'en demande pas).
  const acompte = acompteDu(s.total, s.pct ?? reglages().conditions.acompte_pct);
  if (acompte > 0 && s.recu < acompte) return [tr("Acompte attendu"), "du"];
  return [tr("Solde à encaisser"), ""];
}
function voyages(cx, ids) {
  const dossiers = etat.db.dossiers.filter((d) => !d.annule && d.date_depart);
  const sans = (d) => !d.annule && !d.sans_suite_le;
  const fin = (d) => d.date_retour || d.date_depart;
  const enVoyage = dossiers.filter((d) => sans(d) && d.date_depart <= cx.ajd && fin(d) >= cx.ajd).sort((a, b) => fin(a).localeCompare(fin(b)));
  const aVenir = dossiers.filter((d) => sans(d) && d.date_depart > cx.ajd && joursEntre(cx.ajd, d.date_depart) <= 60).sort((a, b) => a.date_depart.localeCompare(b.date_depart));
  ids.push(...enVoyage.map((d) => d.id), ...aVenir.map((d) => d.id));
  const annee = (iso) => (iso.slice(0, 4) !== cx.ajd.slice(0, 4) ? ` ${iso.slice(0, 4)}` : "");
  const ligneVoyage = (d) => {
    const s = cx.rs.get(d.id);
    const c = cx.clients.get(d.client_id);
    const jours = joursEntre(cx.ajd, d.date_depart);
    const enCours = d.date_depart <= cx.ajd;
    const quand = enCours ? tr("En voyage jusqu'au {date}", { date: jm(fin(d)) }) : jours === 1 ? tr("Part demain") : tr("Part dans {n} jours", { n: jours });
    const tel = c ? numeroDe(c.telephone) : "";
    const [ech, cl] = echeanceVoyage(d, s);
    const argent = !cx.voirArgent || !s ? null : Number(d.a_rembourser) > 0 ? h("b", { class: "alerte" }, formatMontant(Number(d.a_rembourser), s.devise)) : s.statut === "brouillon" || s.statut === "devis_envoye" ? h("span", { class: "aj-mot" }, formatMontant(s.total, s.devise)) : s.reste > 0 ? h("b", { class: cl || "du" }, formatMontant(s.reste, s.devise)) : h("span", { class: "aj-mot" }, tr("Soldé"));
    return h("li", { class: "aj-ligne aj-vy" },
      h("a", { class: "aj-corps", href: `#/dossier/${d.id}` },
        h("span", { class: "aj-vy-date" }, h("b", null, jourMois(d.date_depart)), h("small", null, fmt(d.date_depart, { month: "short" }) + annee(d.date_depart))),
        h("span", { class: "aj-vy-quoi" }, h("span", { class: "aj-qui" }, c ? nomClient(c) : tr("Client inconnu")), h("span", { class: "aj-titre" }, [d.bandeau, d.pays].filter(Boolean).join(" · ") || d.ref), h("span", { class: "aj-detail" }, d.date_retour && d.date_retour !== d.date_depart ? tr("Du {debut} au {fin}", { debut: jm(d.date_depart), fin: jm(d.date_retour) + annee(d.date_retour) }) : jm(d.date_depart), " · ", h("span", { class: enCours ? "ok" : "" }, quand)))),
      ech ? h("span", { class: `aj-vy-ech ${cl}` }, ech) : null,
      argent ? h("span", { class: "aj-argent" }, argent) : null,
      tel ? h("span", { class: "aj-boutons" }, appeler(tel, nomClient(c)), h("a", { class: "aj-contact", href: `https://wa.me/${tel.replace(/\D/g, "")}`, target: "_blank", rel: "noopener", "aria-label": tr("WhatsApp à {nom}", { nom: nomClient(c) }), title: tr("WhatsApp") }, icone("whatsapp", 18))) : null);
  };
  const bloc = (titre, l) => (l.length ? h("section", { class: "aj-voyages" }, h("h2", { class: "aj-jt" }, h("span", null, titre, " ", h("span", { class: "aj-n" }, l.length))), h("ul", { class: "aj-lignes" }, l.map(ligneVoyage))) : null);
  return h("div", { class: "aj-axe" }, bloc(tr("En voyage"), enVoyage), bloc(tr("Départs dans les 60 prochains jours"), aVenir), !enVoyage.length && !aVenir.length ? h("p", { class: "aj-vide" }, tr("Aucun voyage en cours ni à venir.")) : null);
}

// « Feuille du jour » : l'écran des services d'une date par partenaire ou chauffeur (#/feuille, feuille-jour.mjs, chargé à l'ouverture).
const boutonFeuille = (classe = "aj-feuille") => h("a", { class: `bouton secondaire ${classe}`, href: "#/feuille" }, icone("doc", 16), h("span", null, tr("Feuille du jour")));

// ---- L'écran -------------------------------------------------------------------------------------------------------------------------
export async function tableauDeBord() {
  const memo = contexte();
  if (memoire.depuis !== memo.ajd) Object.assign(memoire, { jour: null, onglet: "jour", choisi: false, passes: false, depuis: memo.ajd, alertes: new Map(), rappels: new Map(), preparePlie: null, groupe: null, tard: false, formTache: false });
  const agence = !modeExcursions();
  const reservationsActives = moduleActif("reservations");
  const avecSoir = !agence && reservationsActives;
  // Une entreprise sans point du soir (Agence, ou sans réservations) ne reprend pas l'onglet d'une autre.
  if (memoire.onglet === "soir" && !avecSoir) memoire.onglet = "jour";
  // De 17 h à 6 h (heure de l'organisation) l'écran s'ouvre sur le Point du soir, comme l'accueil le montrait avant, tant que personne n'a choisi un onglet.
  if (avecSoir && !memoire.choisi && pointSoirVisible(heureLocale())) memoire.onglet = "soir";
  const miseEnRoute = zonesMiseEnRoute();
  const rafraichir = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const racine = h("div", { "data-titre": tr("Aujourd'hui"), "data-large": true, class: `aj${agence ? " agence" : ""}`, "data-onglet": memoire.onglet });
  const bandeBox = h("div", { class: "aj-bande-box" });
  // « Préparé pour vous » au téléphone, en tête de la journée (la colonne y pose le sien ; au bureau il est en tête de la colonne).
  const prepTel = h("div", { class: "aj-prep-tel" });
  const principal = h("div", { class: "aj-principal" });
  const cote = h("aside", { class: "aj-cote", "aria-label": tr("À faire") });
  const compteurs = { afaire: null, soir: null };
  const onglets = h("nav", { class: "aj-onglets", "aria-label": tr("Aujourd'hui") });
  // Étroit, l'onglet « À faire » existe ; large, la colonne est toujours là et « À faire » n'est pas un choix : il compte pour « Journée ».
  const large = () => racine.clientWidth >= 760;

  const soir = h("div", { class: "aj-soir" });
  // Le Point du soir est l'écran existant (#/soir), montré ici sous son onglet : il se redessine lui-même après chaque geste.
  const montrerSoir = () => import("./point-soir.mjs").then((m) => soir.replaceChildren(m.sectionPointSoir({ titre: false, accueil: true }))).catch((e) => soir.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Le point du soir n'a pas pu se charger : {message}", { message: e.message }))));
  const choisirOnglet = (cle, { main = true } = {}) => { memoire.onglet = cle; if (main) memoire.choisi = true; racine.dataset.onglet = cle; dessinerOnglets(); dessinerJour(); if (cle === "soir") montrerSoir(); else window.scrollTo(0, 0); };
  memo.choisirOnglet = choisirOnglet;
  const dessinerOnglets = () => {
    const actif = (cle) => memoire.onglet === cle || (cle === "jour" && memoire.onglet === "afaire" && large());
    const bouton = (cle, nom, n, classe = "") => h("button", { type: "button", class: classe, "aria-pressed": String(actif(cle)), onclick: () => choisirOnglet(cle) }, nom, n ? h("span", { class: "aj-n" }, n) : null);
    onglets.replaceChildren(
      ...[bouton("jour", agence ? tr("Voyages") : tr("Journée"), null),
      bouton("afaire", tr("À faire"), compteurs.afaire, "aj-onglet-afaire"),
      avecSoir ? bouton("soir", tr("Point du soir"), compteurs.soir) : null].filter(Boolean)
    );
  };

  const dessinerJour = () => {
    const c = memo;
    const ids = [];
    const origine = () => poserOrigine({ libelle: N_("Aujourd'hui"), href: "#/", ids });
    if (agence) { bandeBox.replaceChildren(); principal.replaceChildren(prepTel, voyages(c, ids), soir); return origine(); }
    // Sans le module des réservations, ni départ ni bande : l'entreprise n'a pas de journée à montrer.
    if (!reservationsActives) { bandeBox.replaceChildren(); return principal.replaceChildren(soir); }
    const enSoir = memoire.onglet === "soir";
    const jour = C.jourChoisi(memoire.jour, c.ajd);
    memoire.jour = jour === c.ajd ? null : jour;
    const aller = (iso) => { memoire.jour = iso === c.ajd ? null : iso; memoire.passes = false; if (memoire.onglet === "soir") return choisirOnglet("jour"); dessinerJour(); };
    // Au Point du soir (bureau), la bande montre demain : c'est le jour qu'il prépare.
    bandeBox.replaceChildren(bandeJours(enSoir ? c.demain : jour, c, aller));
    if (enSoir) return principal.replaceChildren(soir);
    const items = jour === "semaine" ? null : C.servicesDuJour(c.reservations, jour, { ecartes: c.ecartes, prestationDe: c.prestationDe });
    const r = items ? C.resumeJour(items) : null;
    principal.replaceChildren(...[
      h("div", { class: `aj-jt${jour === c.ajd ? " ajd" : ""}` }, h("h2", null, jour === "semaine" ? tr("Les sept prochains jours") : dateLongue(jour)), r ? h("p", null, r.annules ? `${unite(r.departs)}, ${pluriel(r.annules, modeTaxi() ? N_("annulée") : N_("annulé"), modeTaxi() ? N_("annulées") : N_("annulés"))}` : unite(r.departs)) : null),
      jour === c.ajd ? prepTel : null,
      jour === "semaine" ? vueSemaine(c, ids, principal.isConnected ? principal.clientWidth : window.innerWidth - 600) : axe(jour, c, dessinerJour, ids),
      soir
    ].filter(Boolean));
    origine();
  };

  const feuille = !agence && reservationsActives && peut("dossiers.lire");
  racine.append(
    ...[miseEnRoute.haut,
    h("div", { class: "aj-tete" }, h("div", { class: "aj-tete-titre" }, h("h1", null, tr("Aujourd'hui")), agence ? h("span", { class: "aj-date" }, dateLongue(memo.ajd)) : null), onglets, feuille ? h("div", { class: "aj-tete-droite" }, boutonFeuille()) : null),
    miseEnRoute.bas,
    // La journée (bande, en-tête du jour, lignes) dans une boîte, la colonne à côté au bureau ; au téléphone la colonne est l'onglet « À faire ».
    h("div", { class: "aj-grille" }, h("div", { class: "aj-boite" }, bandeBox, principal), cote)].filter(Boolean)
  );
  // Téléphone : « Feuille du jour » dans la barre du haut de la coque, entre l'entreprise et la loupe.
  if (feuille && window.G_COQUE) window.G_COQUE.actionHaut(boutonFeuille("aj-feuille-haut"));
  dessinerOnglets();
  dessinerJour();
  if (memoire.onglet === "soir") montrerSoir();
  // L'heure avance : « maintenant », le passé et « dans 40 min » se refont chaque minute tant que l'écran est là et visible ; à minuit, l'écran repart d'aujourd'hui.
  const minuteur = setInterval(() => {
    if (!racine.isConnected) return clearInterval(minuteur);
    if (document.visibilityState !== "visible") return;
    if (jourLocal() !== memo.ajd) { clearInterval(minuteur); return rafraichir(); }
    if (memoire.onglet !== "soir") dessinerJour();
  }, 60000);

  // La colonne de droite, son code arrive après l'affichage. Sans lui (coupure), la journée reste entière et l'écran le dit.
  import("./aujourdhui-cote.mjs").then(
    (m) => m.monterCote({ liste: memo.liste, cote, prepTel, racine, memoire, rafraichir, redessinerJour: dessinerJour, choisirOnglet, compteurs: (c) => { Object.assign(compteurs, c); dessinerOnglets(); } }),
    () => cote.replaceChildren(h("p", { class: "aj-vide" }, tr("La colonne « À faire » n'a pas pu se charger. Rechargez la page.")))
  ).catch((e) => cote.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("La colonne « À faire » n'a pas pu se charger : {message}", { message: e.message }))));
  return racine;
}
