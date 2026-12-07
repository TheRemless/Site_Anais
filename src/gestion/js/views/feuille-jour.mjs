// Feuille du jour : les services d'une date, par partenaire ou chauffeur, dessinés comme la maquette D (07.12.2026) : le jour en segments
// (aujourd'hui, demain, après-demain, autre date), les prises en charge à compléter en tête, un bloc par partenaire avec son téléphone, ses
// personnes et « Envoyer la feuille », une ligne par service (heure, client, hôtel, service, dépose, appel). « Envoyer la feuille » montre le
// texte anglais à copier ou à partager : aucun envoi vers le prestataire depuis l'outil, Anaïs lui écrit elle-même (décision du 17.11.2026).
// Aucun montant, aucun net, aucune commission. Ouverte depuis Aujourd'hui (« Feuille du jour ») et Réservations.
import { etat, nomPartenaire, partenaireDe, dossiersAnnules, peut, modeTaxi, naviguer, dossiersSansDocuments, chargerDocumentsDe } from "../etat.mjs";
import { h, modal, toast, icone } from "../ui.mjs";
import { aujourdhui } from "../calc.mjs";
import { optionsDuService, personnesTexte } from "../operations-calc.mjs";
import { alertesFeuille, texteFeuillePartage, joursProposes, feuilleJour } from "../feuille-calc.mjs";
import { chiffres as numeroDe } from "../partenaires-calc.mjs";
import { changerReservation } from "./prestataire.mjs";
import { tr, pluriel, N_, dateLongue, langueActive } from "../i18n.mjs";
import { heureLocale, heureMinuteLocale } from "../contexte-org.mjs";
import { minutesDe } from "../point-soir-calc.mjs";

const NOMS_MANQUE = { heure: N_("heure"), hotel: N_("hôtel") };

const CSS = `
.fj-modal .modal-corps, .fj-ecran { display: flex; flex-direction: column; gap: 12px; }
.fj-tete { display: flex; flex-direction: column; gap: 4px; }
.fj-tete h1 { font-size: 20px; }
.fj-retour { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; align-self: flex-start; font-weight: 600; text-decoration: none; }
.fj-ecran .fj-sous { margin-top: -12px; }
.fj-sous { margin: 0; color: var(--texte-2); font-size: var(--texte-s); }
.fj-jours { display: flex; flex-wrap: wrap; gap: 8px; align-items: stretch; }
@media (max-width: 899px) { .fj-jours { gap: 8px; } .fj-seg { flex: 1 1 auto; } .fj-seg button { flex: 1 1 auto; padding: 0 8px; line-height: 1.2; } .fj-date { flex: none; padding: 0 8px; } }
.fj-seg { display: inline-flex; border: 1px solid var(--bord-champ); border-radius: var(--rayon-controle); overflow: hidden; }
.fj-seg button { min-height: 44px; padding: 0 12px; font-size: var(--texte-s); background: var(--surface); border: 0; border-left: 1px solid var(--bord-champ); border-radius: 0; color: var(--texte); font-weight: 600; }
.fj-seg button:first-child { border-left: 0; }
.fj-seg button[aria-pressed="true"] { background: var(--teal-100); color: var(--teal-700); }
.fj-date { position: relative; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 10px; font-size: var(--texte-s); border: 1px solid var(--bord-champ); border-radius: var(--rayon-controle); font-weight: 600; cursor: pointer; }
.fj-date.choisie { background: var(--teal-100); color: var(--teal-700); }
.fj-date input { position: absolute; inset: 0; opacity: 0; width: 100%; cursor: pointer; }
.fj-manque { padding: 10px 12px; background: #fdf0dc; border: 1px solid #e8d49a; border-radius: var(--rayon); color: #5a4300; }
.fj-manque ul { list-style: none; margin: 6px 0 0; padding: 0; }
.fj-manque li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0; }
.fj-groupes { display: grid; gap: 12px; align-items: start; }
.fj-groupe { background: var(--surface); border: 1px solid var(--bord); border-radius: var(--rayon-carte); overflow: hidden; }
.fj-groupe header { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; align-items: center; padding: 10px 14px; background: #eef4f4; border-bottom: 1px solid var(--bord); }
.fj-groupe h3 { margin: 0; font-size: var(--texte-m); }
.fj-n { color: var(--texte-2); font-size: var(--texte-xs); text-align: right; }
.fj-tel { color: var(--teal-700); font-variant-numeric: tabular-nums; }
.fj-groupe ul { list-style: none; margin: 0; padding: 0; }
.fj-groupe li { display: grid; grid-template-columns: 56px minmax(0, 1fr) auto; gap: 0 10px; padding: 10px 14px; border-top: 1px solid var(--bord); }
.fj-groupe li:first-child { border-top: 0; }
.fj-h { font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.3; }
.fj-h small { display: block; font-weight: 400; color: var(--texte-2); font-size: var(--texte-xs); }
.fj-quoi { min-width: 0; overflow-wrap: anywhere; line-height: 1.35; font-size: var(--texte-s); }
.fj-quoi a { color: var(--texte); text-decoration: none; }
.fj-quoi strong { display: block; }
.fj-quoi .fj-hotel { font-weight: 600; font-size: var(--texte-xs); }
.fj-quoi p { margin: 2px 0 0; }
.fj-quoi .doux { color: var(--texte-2); font-size: var(--texte-xs); }
.fj-appel { display: inline-grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--bord-fort); border-radius: var(--rayon-controle); color: var(--teal-700); }
.fj-li-parti .fj-h, .fj-li-parti .fj-quoi strong { color: var(--texte-2); }
.fj-envoi textarea { width: 100%; font: inherit; font-size: var(--texte-s); }
@media (min-width: 900px) { .fj-groupes { grid-template-columns: repeat(2, minmax(0, 1fr)); } .fj-groupe li { grid-template-columns: 64px minmax(0, 1fr) auto; } }`;
function poserStyles() {
  if (document.getElementById("fj-css")) return;
  document.head.append(h("style", { id: "fj-css" }, CSS));
}

// Le téléphone d'un partenaire ou d'un chauffeur, pour l'appeler (rien ne lui est envoyé d'ici).
const telPartenaire = (id) => {
  const p = partenaireDe(id);
  const t = p && p.contact && Array.isArray(p.contact.telephones) ? p.contact.telephones.find((x) => x && x.numero) : null;
  return t ? t.numero : (p && p.telephone) || "";
};
const estChauffeur = (g) => modeTaxi() || /transfert|transfer|minivan/i.test(`${g.nom || ""} ${(partenaireDe(g.partenaire_id) || {}).categorie || ""}`);

// En fenêtre (Réservations) ou en écran (#/feuille, ouvert d'Aujourd'hui et de Plus, comme la maquette D) : le même contenu.
export function ouvrirFeuilleDuJour() {
  const f = feuille();
  f.fermer = modal(tr("Feuille du jour"), h("div", { class: "modal-corps" }, ...f.noeuds), { large: true, protege: false, classe: "fj-modal" });
}

// L'écran de la Feuille du jour : « ‹ Aujourd'hui », le titre, puis le contenu. Au téléphone il remplace la barre du haut (data-tete-propre="haut") ;
// la barre du bas reste.
export function vueFeuilleDuJour() {
  const f = feuille();
  // Revenir à Aujourd'hui par le retour du navigateur quand on en vient (l'onglet et le jour y sont gardés), sinon par le lien.
  const retour = h("a", { class: "fj-retour", href: "#/", onclick: (e) => {
    const nav = window.navigation;
    const avant = nav && nav.currentEntry && typeof nav.entries === "function" ? nav.entries()[nav.currentEntry.index - 1] : null;
    if (avant && avant.url && /^#?\/?$/.test(new URL(avant.url).hash)) (e.preventDefault(), history.back());
  } }, icone("chevron-gauche", 18), h("span", null, tr("Aujourd'hui")));
  return h("div", { class: "fj-ecran", "data-titre": tr("Feuille du jour"), "data-large": "1", "data-tete-propre": "haut" }, h("div", { class: "fj-tete" }, retour, h("h1", null, tr("Feuille du jour"))), ...f.noeuds);
}

function feuille() {
  poserStyles();
  const f = { fermer: () => {}, noeuds: [] };
  const [ajd, demain, apresDemain] = joursProposes(aujourdhui());
  // Le soir, la feuille sert à préparer demain ; le jour, elle suit la journée.
  let jour = Number(heureLocale()) >= 17 ? demain : ajd;
  const sous = h("p", { class: "fj-sous" });
  const seg = h("div", { class: "fj-seg", role: "group", "aria-label": tr("Jour") });
  const autre = h("span", null);
  const date = h("input", { id: "fj-date", type: "date", value: jour, "aria-label": tr("Autre date"), onchange: () => date.value && choisir(date.value) });
  const etiquette = h("label", { class: "fj-date", for: "fj-date" }, icone("calendrier", 16), autre, date);
  const alertes = h("div", { "aria-live": "polite" });
  const corps = h("div", { class: "fj-groupes" });
  const contexte = {
    // La prestation d'une réservation : un frais de la famille « frais » ne figure pas sur la feuille.
    prestation: (id) => etat.db.prestations.find((p) => p.id === id) || null,
    client: (r) => {
      const d = etat.db.dossiers.find((x) => x.id === r.dossier_id);
      return d ? etat.db.clients.find((c) => c.id === d.client_id) || null : null;
    },
    partenaire: (id) => nomPartenaire(id),
    // Les options du service (Koh Ha extension…) : le prestataire doit savoir ce qu'il fournit.
    options: (r) => optionsDuService(r, etat.db.documents, (id) => etat.db.prestations.find((p) => p.id === id) || null),
  };

  // Les options sont sur la facture : la feuille ne part pas chez le prestataire avant de l'avoir lue. Jour dont la lecture a échoué : on le dit.
  let echec = null;
  function choisir(valeur) {
    jour = valeur;
    date.value = valeur;
    dessiner();
  }

  async function copier(texte) {
    try {
      await navigator.clipboard.writeText(texte);
      toast(tr("Feuille copiée."));
    } catch {
      toast(tr("La copie a échoué : sélectionnez le texte et copiez-le."), true);
    }
  }

  // La liste de partage du téléphone : Anaïs choisit elle-même à qui l'envoyer.
  async function partager(texte) {
    try {
      await navigator.share({ text: texte });
    } catch (err) {
      if (err.name !== "AbortError") copier(texte);
    }
  }

  // Le texte anglais d'un partenaire, modifiable, à copier ou à partager.
  function ouvrirTexte(g) {
    const zone = h("textarea", { rows: Math.min(14, 3 + g.lignes.length * 2), lang: "en", "aria-label": tr("Message, en anglais") });
    zone.value = texteFeuillePartage(g, jour);
    const trous = alertesFeuille([g]).length;
    modal(g.nom || tr("Sans partenaire"), h("div", { class: "modal-corps fj-envoi" },
      echec === jour ? h("p", { class: "fj-manque" }, tr("Les options n'ont pas pu être lues : vérifiez-les avant d'envoyer.")) : null,
      trous ? h("p", { class: "fj-manque" }, pluriel(trous, N_("{n} prise en charge incomplète, écrite « TBC »"), N_("{n} prises en charge incomplètes, écrites « TBC »"))) : null,
      h("p", { class: "aide" }, tr("Le texte est en anglais. Copiez-le ou partagez-le dans la conversation du partenaire.")),
      zone,
      h("div", { class: "actions" }, h("button", { class: navigator.share ? "secondaire" : "principal", type: "button", onclick: () => copier(zone.value) }, tr("Copier")), navigator.share ? h("button", { class: "principal", type: "button", onclick: () => partager(zone.value) }, tr("Partager")) : null)
    ), { protege: false });
  }

  function rang(l) {
    const parti = jour === ajd && !!l.heure && minutesDe(l.heure) <= minutesDe(heureMinuteLocale());
    const r = etat.db.reservations.find((x) => x.id === l.id);
    const tel = numeroDe(l.telephone);
    const pickup = !l.sorte || l.sorte === "pickup";
    return h("li", { class: parti ? "fj-li-parti" : "" },
      h("span", { class: "fj-h" }, l.sorte === "en_cours" ? "" : l.heure || h("span", { class: "attention" }, "--:--"), l.sorte === "retour" ? h("small", null, tr("retour")) : parti ? h("small", null, tr("passé")) : null),
      h("div", { class: "fj-quoi" },
        h("a", { href: r ? `#/dossier/${r.dossier_id}` : "#/", onclick: (e) => { if (!r) return; e.preventDefault(); f.fermer(); naviguer(`#/dossier/${r.dossier_id}`); } }, h("strong", null, l.client || l.libelle), l.hotel ? h("span", { class: "fj-hotel" }, [l.hotel, l.chambre ? tr("chambre {n}", { n: l.chambre }) : ""].filter(Boolean).join(", ")) : null),
        h("p", null, [l.libelle, personnesTexte(l.personnes, langueActive())].filter(Boolean).join(", ")),
        (l.options || []).length ? h("p", { class: "doux" }, l.options.map((o) => `+ ${o.libelle_en}${o.qte > 1 ? ` ×${o.qte}` : ""}`).join(" · ")) : null,
        l.precision ? h("p", { class: "doux", lang: "en" }, l.precision) : null,
        l.trajet ? h("p", { class: "doux" }, l.trajet) : null,
        pickup && !l.telephone ? h("p", { class: "doux" }, tr("Sans numéro")) : null
      ),
      tel ? h("a", { class: "fj-appel", href: `tel:${tel}`, "aria-label": tr("Appeler {nom}", { nom: l.client }), title: tr("Appeler") }, icone("telephone", 18)) : h("span", null)
    );
  }

  function dessiner() {
    for (const b of seg.children) b.setAttribute("aria-pressed", b.dataset.jour === jour ? "true" : "false");
    const autreJour = ![ajd, demain, apresDemain].includes(jour);
    etiquette.classList.toggle("choisie", autreJour);
    autre.textContent = autreJour && jour ? new Intl.DateTimeFormat(langueActive(), { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${jour}T00:00:00Z`)) : tr("Autre");
    corps.replaceChildren();
    alertes.replaceChildren();
    if (!jour) return corps.append(h("p", { class: "aide" }, tr("Choisissez une date.")));
    const groupes = feuilleJour(etat.db.reservations, jour, contexte, dossiersAnnules());
    const n = groupes.reduce((s, g) => s + g.lignes.length, 0);
    sous.textContent = `${dateLongue(jour)}, ${modeTaxi() ? pluriel(n, N_("course"), N_("courses")) : pluriel(n, N_("service"), N_("services"))}`;
    if (!groupes.length) return corps.append(h("p", { class: "vide-court" }, modeTaxi() ? tr("Aucune course ce jour-là.") : tr("Aucune réservation ce jour-là.")));

    const duJour = etat.db.reservations.filter((r) => r.date_service === jour);
    const attente = dossiersSansDocuments(duJour).length > 0;
    if (attente && echec !== jour) {
      const voulu = jour;
      chargerDocumentsDe(duJour).then(
        () => voulu === jour && dessiner(),
        () => ((echec = voulu), voulu === jour && dessiner())
      );
      alertes.append(h("p", { class: "aide", role: "status" }, tr("Lecture des options en cours…")));
    } else if (attente) {
      alertes.append(h("div", { class: "fj-manque", role: "alert" }, h("strong", null, tr("Les options n'ont pas pu être lues : vérifiez-les avant d'envoyer.")), h("button", { class: "secondaire petit", type: "button", onclick: () => ((echec = null), dessiner()) }, tr("Réessayer"))));
    }

    const aCompleter = alertesFeuille(groupes);
    if (aCompleter.length) {
      alertes.append(
        h("div", { class: "fj-manque", role: "status" },
          h("strong", null, pluriel(aCompleter.length, N_("{n} pickup à compléter avant d'envoyer"), N_("{n} pickups à compléter avant d'envoyer"))),
          h("ul", null, aCompleter.map((a) =>
            h("li", null,
              h("span", null, `${a.client || a.libelle} : ${a.manque.map((m) => tr(NOMS_MANQUE[m])).join(", ")}`),
              peut("dossiers.ecrire") ? h("button", { class: "secondaire petit", type: "button", onclick: () => { const r = etat.db.reservations.find((x) => x.id === a.id); if (r) changerReservation(r, dessiner); else dessiner(); } }, tr("Compléter")) : null
            )
          ))
        )
      );
    }

    for (const g of groupes) {
      const tel = numeroDe(telPartenaire(g.partenaire_id));
      const pers = g.adultes + g.enfants;
      corps.append(
        h("section", { class: "fj-groupe" },
          h("header", null,
            h("h3", null, g.nom || tr("Sans partenaire")),
            h("span", { class: "fj-n" }, pers ? pluriel(pers, N_("personne"), N_("personnes")) : ""),
            tel ? h("a", { class: "fj-tel", href: `tel:${tel}` }, telPartenaire(g.partenaire_id)) : h("span", null),
            h("button", { class: "secondaire petit", type: "button", disabled: attente && echec !== jour, onclick: () => ouvrirTexte(g) }, estChauffeur(g) ? tr("Envoyer au chauffeur") : tr("Envoyer la feuille"))
          ),
          h("ul", null, g.lignes.map(rang))
        )
      );
    }
  }

  for (const [valeur, libelle] of [[ajd, tr("Aujourd'hui")], [demain, tr("Demain")], [apresDemain, tr("Après-demain")]]) seg.append(h("button", { type: "button", "data-jour": valeur, onclick: () => choisir(valeur) }, libelle));
  dessiner();
  f.noeuds.push(sous, h("div", { class: "fj-jours" }, seg, etiquette), alertes, corps, h("p", { class: "aide" }, tr("Hors réservations annulées. Le texte est en anglais, prêt à coller dans WhatsApp.")));
  return f;
}
