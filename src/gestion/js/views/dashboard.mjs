// Aujourd'hui (refonte du 06.12.2026). Excursions et Taxi : la journée en créneaux, la bande des sept jours, « Préparé pour vous » et « À faire ».
// Agence : les voyages en cours et à venir, et « À faire ». Le calcul est dans aujourdhui-calc.mjs ; la colonne de droite (Préparé, demandes, À faire,
// encaissements) arrive après l'affichage, avec son propre code (aujourdhui-cote.mjs : elle ne pèse pas sur le premier écran).
import { etat, resumes, nomClient, nomPartenaire, peut, moduleActif, dossiersAnnules, modeExcursions, modeTaxi, reglages } from "../etat.mjs";
import { zonesMiseEnRoute } from "./mise-en-route.mjs";
import { boutonAssistant } from "./commun.mjs";
import { h, icone } from "../ui.mjs";
import { formatMontant, formatSommes, ajouterJours, joursEntre } from "../calc.mjs";
import { contratsAEcheance, chiffres as numeroDe } from "../partenaires-calc.mjs";
import { personnesTexte, cleMessageReservation } from "../operations-calc.mjs";
import { pointSoirVisible, annonceDe, minutesDe } from "../point-soir-calc.mjs";
import { tr, N_, pluriel, dateLongue, langueActive } from "../i18n.mjs";
import { jourLocal, heureMinuteLocale, heureLocale } from "../contexte-org.mjs";
import { resumeTrajet } from "../trajet-calc.mjs";
import * as C from "../aujourdhui-calc.mjs";

// Ce qui survit à un aller-retour dans l'outil (retour du navigateur, fiche ouverte puis refermée) : le jour montré, l'onglet, le passé déplié.
// Un nouveau jour, ou un rechargement de la page, repart d'aujourd'hui.
const memoire = { jour: null, onglet: "jour", passes: false, depuis: null, alertes: new Map(), preparePlie: null, groupe: null };

// Un reste ne s'encaisse que sur un dossier accepté ou avec acompte (la règle de À encaisser) : un devis sans réponse n'a rien à encaisser.
const ACCEPTE = new Set(["accepte", "acompte"]);
const minutesMaintenant = () => minutesDe(heureMinuteLocale());
const dateDe = (iso) => new Date(`${iso}T12:00:00`);
const courtDe = (iso) => new Intl.DateTimeFormat(langueActive(), { weekday: "short" }).format(dateDe(iso)).replace(/\.$/, "");
const jourMois = (iso) => Number(iso.slice(8));
const heureTexte = (h) => h || "—";

// « dans 40 min », « dans 1 h 15 ».
const dansTexte = ({ h: heures, min }) => (heures ? tr("dans {h} h {min}", { h: heures, min: String(min).padStart(2, "0") }) : tr("dans {n} min", { n: min }));

const unite = (n) => (modeTaxi() ? pluriel(n, N_("course"), N_("courses")) : pluriel(n, N_("départ"), N_("départs")));

// Ce que l'écran lit une fois par affichage : dossiers, clients, restes à payer, contrats échus.
function contexte(choisirOnglet = () => {}) {
  const ajd = jourLocal();
  const voirArgent = peut("finances.voir");
  const dossiers = new Map(etat.db.dossiers.map((d) => [d.id, d]));
  const clients = new Map(etat.db.clients.map((c) => [c.id, c]));
  const liste = voirArgent ? resumes() : [];
  const rs = new Map(liste.map((r) => [r.dossier.id, r]));
  const echus = peut("partenaires.lire") && moduleActif("partenaires") && !modeTaxi() ? C.partenairesEchus(contratsAEcheance(etat.db.partenaires, ajd, 0)) : new Set();
  const ecartes = dossiersAnnules();
  // Un dossier classé sans suite n'a pas de départ : ni dans la journée, ni dans la bande (un annulé reste montré, grisé).
  const sansSuite = new Set(etat.db.dossiers.filter((d) => d.sans_suite_le && !d.annule).map((d) => d.id));
  const reservations = etat.db.reservations.filter((r) => !sansSuite.has(r.dossier_id));
  const prestationDe = (id) => etat.db.prestations.find((p) => p.id === id) || null;
  return { choisirOnglet, liste, reservations, ajd, demain: ajouterJours(ajd, 1), voirArgent, ecrireArgent: voirArgent && peut("paiements.ecrire"), dossiers, clients, rs, echus, ecartes, prestationDe, estTaxi: modeTaxi(), estExcursions: modeExcursions() };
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
  if (venir && r.partenaire_id && cx.echus.has(r.partenaire_id)) l.push(tr("Contrat échu"));
  return l;
}

// L'argent de la ligne : le geste quand il reste de l'argent à prendre ou à rendre, sinon un mot. Sans le droit de voir l'argent : rien.
function argentDe(x, cx) {
  if (!cx.voirArgent || x.annule) return null;
  const r = x.r;
  if (cx.estTaxi) {
    const prix = Number(r.montant_vente);
    return prix > 0 ? h("span", { class: "aj-prix" }, h("b", null, formatMontant(prix, (cx.rs.get(r.dossier_id) || {}).devise || reglages().devise)), " ", h("span", null, tr("au chauffeur"))) : null;
  }
  const s = cx.rs.get(r.dossier_id);
  if (!s) return null;
  const lien = `#/dossier/${r.dossier_id}?paiement=1`;
  const rembourser = Number(s.dossier.a_rembourser);
  if (rembourser > 0) return cx.ecrireArgent ? h("a", { class: "bouton secondaire aj-geste", href: lien }, tr("Rembourser"), " ", h("b", null, formatMontant(rembourser, s.devise))) : h("span", { class: "aj-prix attention" }, tr("À rembourser"), " ", h("b", null, formatMontant(rembourser, s.devise)));
  if (s.reste > 0 && ACCEPTE.has(s.statut)) return cx.ecrireArgent ? h("a", { class: "bouton principal aj-geste", href: lien }, tr("Encaisser"), " ", h("b", null, formatMontant(s.reste, s.devise))) : h("span", { class: "aj-prix" }, tr("Reste"), " ", h("b", null, formatMontant(s.reste, s.devise)));
  if (r.paye_sur_place) return h("span", { class: "aj-mot" }, tr("Payé sur place"));
  if (!x.passe && s.statut === "solde") return h("span", { class: "aj-mot" }, tr("Soldé"));
  return null;
}

// WhatsApp : le message prêt d'après la date du service (rappel la veille, confirmation le jour, avis après). Pour demain, le rappel partage la trace
// du Point du soir : un client ne le reçoit jamais deux fois, et à partir de 17 h le bouton mène au Point du soir qui le prépare.
function boutonWhatsApp(x, c, cx) {
  const nom = c ? nomClient(c) : "";
  const demain = x.r.date_service === cx.demain;
  if (demain && moduleActif("reservations") && pointSoirVisible(heureLocale())) return h("button", { type: "button", class: "secondaire aj-contact", onclick: () => cx.choisirOnglet("soir"), "aria-label": tr("Rappel à {nom} dans le point du soir", { nom }), title: tr("Point du soir") }, icone("lune", 20));
  return h("button", {
    class: "secondaire aj-contact", type: "button", "aria-label": tr("WhatsApp à {nom}", { nom }), title: tr("WhatsApp"),
    onclick: async () => {
      const [reservations, soir] = await Promise.all([import("./reservations.mjs"), demain ? import("./point-soir.mjs") : null]);
      if (demain && !(await soir.confirmerNouvelEnvoi(x.r))) return;
      reservations.messageClient(x.r, cleMessageReservation(x.r, cx.ajd), demain ? { surEnvoi: () => soir.noterAnnonce(x.r, "lien") } : {});
    },
  }, icone("whatsapp", 20));
}

function ligne(x, cx) {
  const r = x.r;
  const d = cx.dossiers.get(r.dossier_id);
  const c = d && cx.clients.get(d.client_id);
  const tel = c ? numeroDe(c.telephone) : "";
  const detail = [personnesTexte(r.personnes, langueActive()), r.lieu_pickup, nomPartenaire(r.partenaire_id)].filter(Boolean).join(" · ");
  // Retour au point de départ, avec la durée (16.11.2026).
  const trajet = resumeTrajet(r);
  const alertes = x.annule ? [tr("Annulé")] : alertesDe(x, cx);
  const argent = argentDe(x, cx);
  return h(
    "li",
    { class: `aj-ligne${x.annule ? " annule" : ""}${x.passe ? " passe" : ""}${x.prochain ? " prochain" : ""}`, "data-resa": r.id },
    h(
      "a",
      { class: "aj-corps", href: `#/dossier/${r.dossier_id}` },
      h("span", { class: "aj-qui" }, c ? nomClient(c) : tr("Client inconnu")),
      h("span", { class: "aj-titre" }, r.libelle),
      detail ? h("span", { class: "aj-detail" }, detail) : null,
      trajet ? h("span", { class: "aj-detail" }, trajet) : null,
      alertes.length ? h("span", { class: `aj-al${x.annule ? " alerte" : ""}` }, alertes.join(" · ")) : null
    ),
    argent ? h("span", { class: "aj-argent" }, argent) : null,
    !x.annule && c ? h("span", { class: "aj-boutons" }, tel ? h("a", { class: "bouton secondaire aj-contact", href: `tel:${tel}`, "aria-label": tr("Appeler {nom}", { nom: nomClient(c) }), title: tr("Appeler") }, icone("telephone", 20)) : null, tel ? boutonWhatsApp(x, c, cx) : null) : null
  );
}

// ---- La journée : l'axe des heures ---------------------------------------------------------------------------------------------------
function lignePasses(passes, cx, redessiner) {
  const dus = passes.dus;
  const somme = formatSommes(dus.map((d) => ({ montant: d.reste, devise: d.devise })), reglages().devise);
  const quoi = pluriel(passes.nActifs, modeTaxi() ? N_("passée") : N_("passé"), modeTaxi() ? N_("passées") : N_("passés"));
  const texte = [quoi, dus.length ? tr("{n} à encaisser", { n: dus.length }) : null, dus.length ? somme : null].filter(Boolean).join(", ");
  return h("button", { type: "button", class: "aj-passes", "aria-expanded": String(memoire.passes), onclick: () => { memoire.passes = !memoire.passes; redessiner(); } }, h("span", null, texte), icone("chevron", 18));
}

function axe(jour, cx, redessiner) {
  const brut = C.servicesDuJour(cx.reservations, jour, { ecartes: cx.ecartes, prestationDe: cx.prestationDe });
  const maintenant = minutesMaintenant();
  const items = C.marquerJournee(brut, { jour, ajd: cx.ajd, minutesMaintenant: maintenant });
  if (!items.length) return h("p", { class: "aj-axe aj-vide" }, modeTaxi() ? tr("Aucune course ce jour-là.") : tr("Aucun départ ce jour-là."));
  const aujourdhui = jour === cx.ajd;
  const passes = aujourdhui ? C.repliPasses(items, (id) => { const s = cx.rs.get(id); return s && ACCEPTE.has(s.statut) ? { reste: s.reste, devise: s.devise } : null; }) : null;
  const repli = aujourdhui && passes.n > 0;
  const visibles = repli && !memoire.passes ? items.filter((x) => !x.passe) : items;
  const noeuds = [];
  if (repli) noeuds.push(lignePasses(passes, cx, redessiner));
  let maintenantPose = !aujourdhui || !items.some((x) => x.passe) || !visibles.some((x) => x.passe);
  const groupes = C.creneaux(visibles);
  for (const g of groupes) {
    if (!maintenantPose && !g.passe) { noeuds.push(h("div", { class: "aj-maintenant", role: "separator", "aria-label": tr("Maintenant") }, h("span", null, heureMinuteLocale()))); maintenantPose = true; }
    noeuds.push(
      h(
        "div",
        { class: `aj-creneau${g.passe ? " passe" : ""}${g.proche ? " proche" : ""}` },
        h("div", { class: "aj-heure" }, h("time", null, heureTexte(g.heure || g.items[0].r.heure_pickup)), g.proche ? h("small", null, dansTexte(C.dans(g.minutes, maintenant))) : null),
        h("ul", { class: "aj-lignes" }, g.items.map((x) => ligne(x, cx)))
      )
    );
  }
  // Un dernier séparateur quand tout ce qui reste est passé ou que la journée est finie.
  if (aujourdhui && !maintenantPose) noeuds.push(h("div", { class: "aj-maintenant", role: "separator", "aria-label": tr("Maintenant") }, h("span", null, heureMinuteLocale())));
  return h("div", { class: "aj-axe" }, noeuds);
}

// La semaine : un bloc par jour, les mêmes lignes.
function vueSemaine(cx) {
  return h("div", { class: "aj-semaine" }, C.semaine(cx.ajd).map((iso) => {
    const items = C.marquerJournee(C.servicesDuJour(cx.reservations, iso, { ecartes: cx.ecartes, prestationDe: cx.prestationDe }), { jour: iso, ajd: cx.ajd, minutesMaintenant: minutesMaintenant() });
    return h("section", { class: "aj-jour-sem" }, h("h3", null, titreJour(iso, cx), h("span", { class: "tag" }, C.resumeJour(items).departs)), items.length ? h("ul", { class: "aj-lignes" }, items.map((x) => h("li", { class: "aj-sem-creneau" }, h("time", { class: "aj-sem-heure" }, heureTexte(x.heure || x.r.heure_pickup)), h("ul", { class: "aj-lignes" }, ligne(x, cx))))) : h("p", { class: "aj-vide" }, modeTaxi() ? tr("Aucune course ce jour-là.") : tr("Aucun départ ce jour-là.")));
  }));
}

function titreJour(iso, cx) {
  const long = dateLongue(dateDe(iso));
  return iso === cx.ajd ? tr("Aujourd'hui, {date}", { date: long }) : iso === cx.demain ? tr("Demain, {date}", { date: long }) : long;
}

function bandeJours(choisi, cx, aller) {
  const jours = C.bande(cx.reservations, cx.ajd, { ecartes: cx.ecartes, prestationDe: cx.prestationDe });
  return h(
    "nav",
    { class: "aj-bande", "aria-label": tr("Jours de la semaine") },
    ...jours.map(({ iso, n }) => {
      const nom = iso === cx.ajd ? tr("Aujourd'hui") : iso === cx.demain ? tr("Demain") : null;
      return h("button", { type: "button", class: `aj-jour${nom ? " nomme" : ""}`, "aria-current": choisi === iso ? "date" : null, "aria-label": `${nom ? `${nom}, ` : ""}${dateLongue(dateDe(iso))}, ${unite(n)}`, onclick: () => aller(iso) }, h("span", { class: "aj-j-nom" }, courtDe(iso)), nom ? h("span", { class: "aj-j-long" }, nom) : null, h("span", { class: "aj-j-num" }, jourMois(iso)), h("span", { class: "aj-j-cpt" }, h("b", null, n), h("span", { class: "aj-unite" }, ` ${unite(n).replace(/^\d+\s*/, "")}`)));
    }),
    h("button", { type: "button", class: "aj-jour aj-semaine-bt", "aria-current": choisi === "semaine" ? "true" : null, onclick: () => aller("semaine") }, h("span", { class: "aj-j-nom" }, tr("Semaine")))
  );
}

// ---- Agence : les voyages ------------------------------------------------------------------------------------------------------------
function voyages(cx) {
  const dossiers = etat.db.dossiers.filter((d) => !d.annule && d.date_depart);
  const rs = cx.rs;
  const sans = (d) => !d.annule && !d.sans_suite_le;
  const fin = (d) => d.date_retour || d.date_depart;
  const enVoyage = dossiers.filter((d) => sans(d) && d.date_depart <= cx.ajd && fin(d) >= cx.ajd).sort((a, b) => fin(a).localeCompare(fin(b)));
  const aVenir = dossiers.filter((d) => sans(d) && d.date_depart > cx.ajd && joursEntre(cx.ajd, d.date_depart) <= 60).sort((a, b) => a.date_depart.localeCompare(b.date_depart));
  const ligneVoyage = (d) => {
    const s = rs.get(d.id);
    const c = cx.clients.get(d.client_id);
    const jours = joursEntre(cx.ajd, d.date_depart);
    const quand = d.date_depart <= cx.ajd ? tr("En voyage jusqu'au {date}", { date: formatDateCourte(fin(d)) }) : jours === 1 ? tr("Part demain") : tr("Part dans {n} jours", { n: jours });
    const tel = c ? numeroDe(c.telephone) : "";
    return h("li", { class: "aj-ligne aj-voyage" },
      h("a", { class: "aj-corps", href: `#/dossier/${d.id}` }, h("span", { class: "aj-qui" }, c ? nomClient(c) : tr("Client inconnu")), h("span", { class: "aj-titre" }, [d.bandeau, d.pays].filter(Boolean).join(" · ") || d.ref), h("span", { class: "aj-detail" }, `${formatDateCourte(d.date_depart)} · ${quand}`)),
      cx.voirArgent && s && s.reste > 0 && ACCEPTE.has(s.statut) ? h("span", { class: "aj-argent" }, cx.ecrireArgent ? h("a", { class: "bouton principal aj-geste", href: `#/dossier/${d.id}?paiement=1` }, tr("Encaisser"), " ", h("b", null, formatMontant(s.reste, s.devise))) : h("span", { class: "aj-prix" }, tr("Reste"), " ", h("b", null, formatMontant(s.reste, s.devise)))) : null,
      tel ? h("span", { class: "aj-boutons" }, h("a", { class: "bouton secondaire aj-contact", href: `tel:${tel}`, "aria-label": tr("Appeler {nom}", { nom: nomClient(c) }), title: tr("Appeler") }, icone("telephone", 20)), h("a", { class: "bouton secondaire aj-contact", href: `https://wa.me/${tel.replace(/\D/g, "")}`, target: "_blank", rel: "noopener", "aria-label": tr("WhatsApp à {nom}", { nom: nomClient(c) }), title: tr("WhatsApp") }, icone("whatsapp", 20))) : null);
  };
  const bloc = (titre, l) => (l.length ? h("section", { class: "aj-voyages" }, h("h2", null, titre, h("span", { class: "tag" }, l.length)), h("ul", { class: "aj-lignes" }, l.map(ligneVoyage))) : null);
  return h("div", { class: "aj-axe" }, bloc(tr("En voyage"), enVoyage), bloc(tr("Départs dans les 60 prochains jours"), aVenir), !enVoyage.length && !aVenir.length ? h("p", { class: "aj-vide" }, tr("Aucun voyage en cours ni à venir.")) : null);
}
const formatDateCourte = (iso) => new Intl.DateTimeFormat(langueActive(), { day: "numeric", month: "short" }).format(dateDe(iso));

// ---- L'écran -------------------------------------------------------------------------------------------------------------------------
export async function tableauDeBord() {
  const memo = contexte();
  if (memoire.depuis !== memo.ajd) Object.assign(memoire, { jour: null, onglet: "jour", choisi: false, passes: false, depuis: memo.ajd, alertes: new Map(), preparePlie: null, groupe: null });
  const agence = !modeExcursions();
  const reservationsActives = moduleActif("reservations");
  const avecSoir = !agence && reservationsActives;
  // Une entreprise sans point du soir (Agence, ou sans réservations) ne reprend pas l'onglet d'une autre.
  if (memoire.onglet === "soir" && !avecSoir) memoire.onglet = "jour";
  // De 17 h à 6 h (heure de l'organisation) l'écran s'ouvre sur le Point du soir, comme l'accueil le montrait avant, tant que personne n'a choisi un onglet.
  if (avecSoir && !memoire.choisi && pointSoirVisible(heureLocale())) memoire.onglet = "soir";
  const miseEnRoute = zonesMiseEnRoute();
  const rafraichir = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const racine = h("div", { "data-titre": tr("Aujourd'hui"), "data-large": true, class: "aj", "data-onglet": memoire.onglet });
  const bandeBox = h("div", { class: "aj-bande-box" });
  const principal = h("div", { class: "aj-principal" });
  const cote = h("aside", { class: "aj-cote", "aria-label": tr("À faire") });
  const compteurs = { afaire: null, soir: null };
  const onglets = h("nav", { class: "aj-onglets", "aria-label": tr("Aujourd'hui") });
  // Étroit, l'onglet « À faire » existe ; large, la colonne est toujours là et « À faire » n'est pas un choix : il compte pour « Journée ».
  const large = () => racine.clientWidth >= 760;

  const soir = h("div", { class: "aj-soir" });
  // Le Point du soir est l'écran existant (#/soir), montré ici sous son onglet : il se redessine lui-même après chaque geste.
  const montrerSoir = () => import("./point-soir.mjs").then((m) => soir.replaceChildren(m.sectionPointSoir({ titre: false }))).catch((e) => soir.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Le point du soir n'a pas pu se charger : {message}", { message: e.message }))));
  const choisirOnglet = (cle, { main = true } = {}) => { memoire.onglet = cle; if (main) memoire.choisi = true; racine.dataset.onglet = cle; dessinerOnglets(); if (cle === "soir") montrerSoir(); else window.scrollTo(0, 0); };
  memo.choisirOnglet = choisirOnglet;
  const cx = () => memo;
  const dessinerOnglets = () => {
    const actif = (cle) => memoire.onglet === cle || (cle === "jour" && memoire.onglet === "afaire" && large());
    const bouton = (cle, nom, n, classe = "") => h("button", { type: "button", class: classe, "aria-pressed": String(actif(cle)), onclick: () => choisirOnglet(cle) }, nom, n ? h("span", { class: "tag" }, n) : null);
    onglets.replaceChildren(
      ...[bouton("jour", agence ? tr("Voyages") : tr("Journée"), null),
      bouton("afaire", tr("À faire"), compteurs.afaire, "aj-onglet-afaire"),
      avecSoir ? bouton("soir", tr("Point du soir"), compteurs.soir) : null].filter(Boolean)
    );
  };

  const dessinerJour = () => {
    const c = cx();
    if (agence) { bandeBox.replaceChildren(); return principal.replaceChildren(voyages(c), soir); }
    // Sans le module des réservations, ni départ ni bande : l'entreprise n'a pas de journée à montrer.
    if (!reservationsActives) { bandeBox.replaceChildren(); return principal.replaceChildren(soir); }
    const jour = C.jourChoisi(memoire.jour, c.ajd);
    memoire.jour = jour === c.ajd ? null : jour;
    const aller = (iso) => { memoire.jour = iso === c.ajd ? null : iso; memoire.passes = false; dessinerJour(); };
    const items = jour === "semaine" ? null : C.servicesDuJour(c.reservations, jour, { ecartes: c.ecartes, prestationDe: c.prestationDe });
    const r = items ? C.resumeJour(items) : null;
    bandeBox.replaceChildren(bandeJours(jour, c, aller));
    principal.replaceChildren(
      h("div", { class: "aj-jour-tete" }, h("h2", null, jour === "semaine" ? tr("Les sept prochains jours") : titreJour(jour, c)), r ? h("p", null, r.annules ? `${unite(r.departs)}, ${pluriel(r.annules, modeTaxi() ? N_("annulée") : N_("annulé"), modeTaxi() ? N_("annulées") : N_("annulés"))}` : unite(r.departs)) : null),
      jour === "semaine" ? vueSemaine(c) : axe(jour, c, dessinerJour),
      soir
    );
  };

  racine.append(
    ...[miseEnRoute.haut,
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Aujourd'hui")), h("p", { class: "sous" }, dateLongue())), peut("dossiers.ecrire") ? h("div", { class: "entete-actions" }, boutonAssistant(), h("a", { class: "bouton principal seulement-bureau", href: "#/dossiers/nouveau" }, tr("Nouveau dossier"))) : null),
    miseEnRoute.bas,
    onglets,
    // La bande, la colonne puis la journée : l'ordre du document est celui de l'écran étroit ; large, la grille les place côte à côte.
    h("div", { class: "aj-grille" }, bandeBox, cote, principal)].filter(Boolean)
  );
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
    (m) => m.monterCote({ liste: memo.liste, cote, racine, memoire, rafraichir, redessinerJour: dessinerJour, choisirOnglet, compteurs: (c) => { Object.assign(compteurs, c); dessinerOnglets(); } }),
    () => cote.replaceChildren(h("p", { class: "aj-vide" }, tr("La colonne « À faire » n'a pas pu se charger. Rechargez la page.")))
  ).catch((e) => cote.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("La colonne « À faire » n'a pas pu se charger : {message}", { message: e.message }))));
  return racine;
}
