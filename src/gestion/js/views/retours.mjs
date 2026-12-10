// L'écran « Retours » (#/retours, refonte, lot Signaler, 06.12.2026) : pour tout le monde, « Mes retours » (l'état de chaque signalement, la réponse,
// ce qu'on a envoyé) et « Ce que l'outil note » (le journal d'usage, éteint tant qu'on n'a pas accepté) ; pour l'administration de l'éditeur
// seule, « Boîte » et « Usage » (le droit est celui de la base : peut_voir_retours). Chaque onglet a son adresse et se charge à la demande.
import { etat } from "../etat.mjs";
import { h, vider, toast, confirmer } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { vide } from "./commun.mjs";
import { enteteSection } from "./pilotage-tete.mjs";
import { acces, enAttente, viderLaFile, chargerStyle } from "../retours-envoi.mjs";
import { libelleEtat, classeEtat, libelleGravite, nomEcran, ligneJournal } from "../retours-calc.mjs";


// Un instant en heure locale : l'heure seule aujourd'hui, sinon le jour et l'heure.
export function quand(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const ajd = new Date();
  return d.toDateString() === ajd.toDateString() ? hm : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${hm}`;
}
export const pastilleEtat = (r) => h("span", { class: `rt-etat rt-e-${classeEtat(r)}` }, libelleEtat(r));
export const pastilleGravite = (g) => h("span", { class: `rt-grav g-${g || "x"}` }, libelleGravite(g));

// Le contexte tel qu'il est parti (des codes et des mesures), pour la personne comme pour l'éditeur.
export function contexteHtml(r) {
  const c = r.contexte || {};
  const l = [
    [tr("Écran"), nomEcran(c.ecran) + (c.feuille ? `, « ${c.feuille} »` : "")],
    [tr("Entreprise"), c.entreprise || ""],
    c.ref ? [tr("Dossier"), c.ref] : null,
    c.geste ? [tr("Dernier geste"), ligneJournal({ genre: "geste", code: c.geste })] : null,
    [tr("Appareil"), `${c.appareil === "bureau" ? tr("Ordinateur") : tr("Téléphone")}${c.taille ? ` ${c.taille}` : ""}`],
    c.langue ? [tr("Langue"), c.langue === "en" ? "English" : "Français"] : null,
    r.sans_questions ? [tr("Questions de l'assistant"), tr("aucune, parti sans son aide")] : null,
  ].filter((x) => x && x[1]);
  return h("dl", { class: "rt-dl" }, l.map(([a, b]) => h("div", null, h("dt", null, a), h("dd", null, b))));
}
// Le fil des réponses. `moi` : « auteur » ou « jeremy » (le côté de celui qui lit).
export const filHtml = (r, moi) => (r.fil && r.fil.length
  ? h("ol", { class: "rt-echange" }, r.fil.map((m) => h("li", { class: m.de === moi ? "rt-droite" : "rt-gauche" }, h("p", null, m.texte), h("small", null, `${m.de === "editeur" ? tr("L'éditeur") : r.auteur || tr("Auteur")}, `, h("span", { class: "num" }, quand(m.cree_le))))))
  : null);

// L'image jointe n'est demandée à la base que si on ouvre le détail (adresse signée, cinq minutes).
export function imageDe(r) {
  if (!r.image_chemin) return null;
  const zone = h("div", { class: "rt-v-detail" }, h("small", { class: "rt-doux" }, tr("Chargement de l'image…")));
  acces().then((a) => a.adresseImage(r.image_chemin)).then((url) => {
    vider(zone);
    zone.append(url ? h("img", { class: "rt-vignette", src: url, alt: tr("Image de l'écran"), loading: "lazy" }) : h("small", { class: "rt-doux" }, tr("Image indisponible")));
  }).catch(() => (zone.textContent = tr("Image indisponible")));
  return zone;
}

// Le compte plateforme sans entreprise à lui (page de l'éditeur) n'a ni retours à lui ni journal d'usage : seulement la boîte et l'usage.
const ONGLETS = (voit, sansEntreprise = false) => [
  ...(sansEntreprise ? [] : [["", tr("Mes retours")], ["notes", tr("Ce que l'outil note")]]),
  ...(voit ? [["boite", tr("Boîte")], ["assistant", tr("Assistant")], ["usage", tr("Utilisation de l'outil")]] : []),
];

export async function vueRetours(arg) {
  chargerStyle();
  const a = await acces();
  const voit = await a.peutVoir(etat.session.id).catch(() => false);
  const onglet = ["notes", "boite", "assistant", "usage"].includes(arg) ? arg : "";
  // Les problèmes de l'Assistant (migration 290) : leur nombre de nouveaux s'affiche sur l'onglet, et en tête de la Boîte.
  const incidents = voit ? await (await import("./retours-assistant.mjs")).lireIncidents() : null;
  const nouveaux = Array.isArray(incidents) ? incidents.filter((x) => x.etat === "nouveau").length : 0;
  const sansEntreprise = !etat.entiteId || !(etat.brut && (etat.brut.entites || []).some((e) => e.id === etat.entiteId));
  const racine = h("div", { class: "st rt-ecran", "data-titre": onglet === "boite" ? tr("Boîte des retours") : onglet === "assistant" ? tr("Problèmes de l'Assistant") : onglet === "usage" ? tr("Utilisation de l'outil") : onglet === "notes" ? tr("Ce que l'outil note") : tr("Mes retours"), "data-large": onglet === "boite" || onglet === "assistant" || onglet === "usage" ? true : null });
  const corps = h("div", { class: "rt-contenu" });
  // Maquette D : le titre moyen et les onglets sur la même ligne. « Signaler » reste à droite (la maquette l'ouvre depuis la feuille Dire seulement).
  const editeur = onglet === "boite" || onglet === "assistant" || onglet === "usage";
  racine.append(
    enteteSection({
      titre: editeur ? tr("Retours reçus") : tr("Mes retours"),
      sous: editeur ? tr("Visible de l'éditeur seul") : null,
      onglets: ONGLETS(voit, sansEntreprise).map(([id, nom]) => ({ href: id ? `#/retours/${id}` : "#/retours", libelle: nom, actif: id === onglet, n: id === "assistant" ? nouveaux : 0 })),
      droite: sansEntreprise ? null : h("button", { type: "button", class: "secondaire petit", onclick: () => window.G_SIGNALER && window.G_SIGNALER.ouvrir({ ecran: location.hash, dossierId: null }) }, tr("Signaler")),
    }),
    corps
  );
  // Le nom d'avant des onglets, que les essais et les retours de l'éditeur citent.
  const ongletsRt = racine.querySelector(".pil-onglets");
  if (ongletsRt) ongletsRt.classList.add("rt-onglets");
  if (editeur && !voit) {
    corps.append(vide(tr("Accès réservé"), tr("Cet écran est réservé au compte éditeur de l'outil.")));
    return racine;
  }
  if (onglet === "notes") corps.append(await (await import("./retours-notes.mjs")).vueNotes());
  else if (onglet === "assistant") corps.append(await (await import("./retours-assistant.mjs")).vueIncidents(incidents));
  else if (onglet === "boite") {
    if (nouveaux) corps.append(h("p", { class: "rt-bandeau rt-inc-bandeau" }, h("a", { href: "#/retours/assistant" }, nouveaux > 1 ? tr("{n} problèmes de l'Assistant à regarder", { n: nouveaux }) : tr("1 problème de l'Assistant à regarder"))));
    corps.append(await (await import("./retours-boite.mjs")).vueBoite(racine));
  }
  else if (onglet === "usage") corps.append(await (await import("./retours-usage.mjs")).vueUsage());
  else corps.append(await mesRetours(racine));
  return racine;
}

// ---- Mes retours ----
async function mesRetours(racine) {
  const a = await acces();
  await viderLaFile().catch(() => null);
  const liste = h("ul", { class: "rt-liste" });
  const haut = h("div", { class: "rt-haut" });
  const page = h("div", { class: "rt-page" }, haut, liste);
  let lignes = [];
  let saisie = null; // { id, sorte }
  const retrouver = (id) => lignes.find((r) => r.id === id);

  async function charger() {
    const l = await a.mesRetours(etat.session.id);
    if (l === null) {
      vider(page).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire vos retours pour l'instant.")), h("button", { class: "secondaire", type: "button", onclick: () => (vider(page).append(haut, liste), charger()) }, tr("Réessayer")));
      return;
    }
    const ids = new Set(l.map((r) => r.id));
    lignes = [...enAttente().filter((r) => !ids.has(r.id)), ...l];
    rendre();
    // Les réponses sont lues dès qu'elles s'affichent : la marque « nouvelle » reste le temps de ce passage.
    if (l.some((r) => !r.lu_par_auteur)) a.marquerLus().catch(() => {});
  }
  function carte(r) {
    const dernier = r.fil && r.fil[r.fil.length - 1];
    const neuf = r.lu_par_auteur === false;
    let gestes = null;
    if (r.etat === "fait" && !r.regle) gestes = [h("button", { type: "button", class: "principal", onclick: () => regle(r) }, tr("C'est réglé pour moi")), h("button", { type: "button", class: "secondaire", onclick: () => ecrire(r, "toujours") }, tr("Toujours pareil"))];
    else if (r.etat !== "fait" && r.etat !== "attente") gestes = [h("button", { type: "button", class: "secondaire", onclick: () => ecrire(r, "precision") }, tr("Ajouter une précision")), r.etat === "nouveau" && !(r.fil || []).some((m) => m.de === "editeur") ? h("button", { type: "button", class: "lien lien-danger", onclick: () => retirer(r) }, tr("Retirer")) : null];
    const formulaire = saisie && saisie.id === r.id ? precision(r) : null;
    return h("li", { class: ["rt-carte", neuf && "rt-nouv"].filter(Boolean).join(" ") },
      h("div", { class: "rt-carte-t" }, h("h2", null, r.titre), pastilleEtat(r)),
      h("p", { class: "rt-meta" }, h("span", null, h("span", { class: "num" }, quand(r.envoye_le)), (r.contexte && r.contexte.entreprise ? `, ${r.contexte.entreprise}` : ""), r.exemple ? `, ${tr("exemple")}` : ""), neuf ? h("b", { class: "rt-neuf" }, tr("Nouvelle réponse")) : null),
      dernier ? filHtml(r, "auteur") : null,
      formulaire || (gestes ? h("div", { class: "rt-gestes" }, gestes) : null),
      detail(r));
  }
  function detail(r) {
    const ouvert = h("details", { class: "rt-detail" }, h("summary", null, tr("Voir ce que vous avez envoyé")),
      h("dl", { class: "rt-dl" },
        h("div", null, h("dt", null, tr("Ce qui se passe")), h("dd", null, r.passe)),
        r.attendu ? h("div", null, h("dt", null, tr("Attendu")), h("dd", null, r.attendu)) : null,
        h("div", null, h("dt", null, tr("Gravité")), h("dd", null, libelleGravite(r.gravite))),
        r.ou ? h("div", null, h("dt", null, tr("Où")), h("dd", null, r.ou)) : null,
        h("div", null, h("dt", null, tr("Vos mots")), h("dd", null, (r.mots || []).map((m) => h("p", null, m)))),
        (r.etapes || []).length ? h("div", null, h("dt", null, tr("Gestes joints")), h("dd", null, h("ol", { class: "rt-etapes" }, r.etapes.map((e) => h("li", null, h("span", { class: "num" }, e.h || ""), ligneJournal(e)))))) : null),
      contexteHtml(r));
    let image = false;
    ouvert.addEventListener("toggle", () => {
      if (ouvert.open && !image && r.image_chemin) {
        image = true;
        ouvert.append(imageDe(r));
      }
    });
    return ouvert;
  }
  function precision(r) {
    const z = h("textarea", { name: "p", rows: "2", maxlength: "600", "aria-label": tr("Votre précision"), placeholder: saisie.sorte === "toujours" ? tr("Ce que vous voyez encore, facultatif") : tr("Votre précision") });
    const err = h("p", { class: "rt-erreur", role: "alert" });
    const f = h("form", { class: "rt-reponse", novalidate: "", onsubmit: async (e) => {
      e.preventDefault();
      const v = z.value.trim();
      const toujours = saisie.sorte === "toujours";
      if (!v && !toujours) return ((err.textContent = tr("Écrivez la précision avant d'envoyer")), z.focus());
      const res = await a.preciser(r.id, v, toujours);
      if (res && res.erreur) return (err.textContent = res.erreur === "trop_de_precisions" ? tr("Vous avez déjà beaucoup écrit sur ce retour. Réessayez dans une heure.") : tr("Pas envoyé. Réessayez dans un instant."));
      saisie = null;
      toast(tr("Envoyé à l'éditeur"));
      charger();
    } }, z, h("button", { type: "submit", class: "principal" }, tr("Envoyer à l'éditeur")), err);
    queueMicrotask(() => !matchMedia("(pointer: coarse)").matches && z.focus());
    return f;
  }
  const ecrire = (r, sorte) => ((saisie = { id: r.id, sorte }), rendre());
  async function regle(r) {
    const res = await a.regle(r.id);
    if (res && res.erreur) return toast(tr("Pas enregistré. Réessayez dans un instant."), true);
    toast(tr("Noté, l'éditeur le voit"));
    charger();
  }
  async function retirer(r) {
    if (!(await confirmer(tr("Retirer ce retour ? L'éditeur ne le verra plus."), tr("Retirer"), true))) return;
    const res = await a.retirer(r.id);
    if (res && res.erreur) return toast(tr("Ce retour a déjà été lu : il ne peut plus être retiré."), true);
    toast(tr("Retour retiré"));
    charger();
  }
  function rendre() {
    vider(haut);
    vider(liste);
    let brouillon = "";
    try {
      brouillon = localStorage.getItem(`gestion-signaler-brouillon:${etat.session.id}`) || "";
    } catch {
      brouillon = "";
    }
    if (brouillon.trim()) haut.append(h("div", { class: "rt-brouillon" }, h("p", null, h("strong", null, tr("Un retour pas encore envoyé")), h("small", null, brouillon.slice(0, 120))), h("button", { type: "button", class: "secondaire", onclick: () => window.G_SIGNALER.ouvrir({ ecran: location.hash }) }, tr("Reprendre"))));
    if (!lignes.length) return liste.append(h("li", { class: "rt-vide" }, h("p", null, tr("Aucun retour pour l'instant")), h("button", { type: "button", class: "principal", onclick: () => window.G_SIGNALER.ouvrir({ ecran: location.hash }) }, tr("Signaler"))));
    // Les réponses à lire d'abord, puis les plus récents.
    const rang = (r) => (r.lu_par_auteur === false ? 0 : 1);
    liste.append(...lignes.slice().sort((x, y) => rang(x) - rang(y) || String(y.envoye_le).localeCompare(String(x.envoye_le))).map(carte));
  }
  // Un retour envoyé pendant que l'écran est ouvert (ou parti au retour du réseau) s'ajoute à la liste.
  const maj = () => (page.isConnected ? charger() : window.removeEventListener("gestion:retour-envoye", maj));
  window.addEventListener("gestion:retour-envoye", maj);
  charger();
  return page;
}
