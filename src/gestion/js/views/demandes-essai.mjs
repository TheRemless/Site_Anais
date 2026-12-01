// Demandes d'essai (migration 194) : l'écran de l'éditeur seul (profils.plateforme). Liste, état, note interne, effacement, et le passage à
// « Nouveau client » de l'écran Clients avec les champs préremplis. Les réglages du formulaire public (ouvert, délai annoncé, plafond du jour,
// clés Turnstile) sont en bas. La base refuse tout aux autres comptes (RLS est_plateforme()) ; l'écran le dit aussi.
// Tout ce que le prospect a saisi est posé en texte (h(), textContent), jamais en HTML.
import { etat } from "../etat.mjs";
import { h, champ, toast, confirmer } from "../ui.mjs";
import { tr, localeActive, LANGUES } from "../i18n.mjs";
import { ETATS, nomEtat, aTraiter, activites, preremplissage, lienAppel, lienWhatsApp, lienEmail, AUTRE_PAYS } from "../essai-calc.mjs";

let filtre = "a_traiter";

function feuilleDeStyle() {
  if (document.getElementById("css-essai")) return;
  document.head.append(h("link", { id: "css-essai", rel: "stylesheet", href: new URL("css/essai.css", document.baseURI).href }));
}
const nomPays = (code) => {
  if (code === AUTRE_PAYS) return tr("Autre pays");
  try {
    return new Intl.DisplayNames([localeActive()], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
};
const dateHeure = (iso) => {
  try {
    return new Date(iso).toLocaleString(localeActive(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return String(iso || "");
  }
};
const nomActivite = (id) => tr((activites().find((a) => a.id === id) || { nom: id }).nom);

// Ouvre « Nouveau client » (views/admin.mjs, inchangé) puis remplit ses champs par leur identifiant. Rend false si le formulaire n'a pas
// les champs attendus (admin.mjs modifié) : l'éditeur les remplit alors à la main, rien n'est perdu.
export async function ouvrirNouveauClient(d, apres) {
  const { nouveauClientModal } = await import("./admin.mjs");
  nouveauClientModal(apres);
  const pre = preremplissage(d);
  let tout = true;
  for (const [id, v] of [["nc-organisation", pre.organisation], ["nc-modele", pre.modele], ["nc-nom", pre.nom], ["nc-email", pre.email], ["nc-langue", pre.langue]]) {
    const el = document.getElementById(id);
    if (!el) {
      tout = false;
      continue;
    }
    if (!v) continue;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return tout;
}

function carte(d, rafraichir) {
  const etatChoix = h("select", { id: `essai-etat-${d.id}` }, ...ETATS.map((e) => h("option", { value: e.id }, tr(e.nom))));
  etatChoix.value = d.etat;
  const note = h("textarea", { id: `essai-note-${d.id}`, maxlength: 2000, rows: 2 }, d.note || "");
  const enregistrer = h("button", { class: "secondaire", type: "button" }, tr("Enregistrer"));
  enregistrer.addEventListener("click", async () => {
    enregistrer.disabled = true;
    try {
      const r = await etat.store.suivreDemandeEssai(d.id, { etat: etatChoix.value, note: note.value });
      Object.assign(d, r);
      toast(tr("Demande mise à jour."));
      rafraichir();
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    } finally {
      enregistrer.disabled = false;
    }
  });
  const creer = h("button", { class: "principal", type: "button" }, tr("Créer l'organisation"));
  creer.addEventListener("click", async () => {
    const complet = await ouvrirNouveauClient(d, async () => {
      try {
        Object.assign(d, await etat.store.suivreDemandeEssai(d.id, { etat: "essai_ouvert" }));
      } catch (err) {
        toast(tr("Organisation créée, mais l'état de la demande n'a pas changé : {message}", { message: err.message }), true);
      }
      rafraichir();
    });
    if (!complet) toast(tr("Certains champs n'ont pas pu être préremplis : complétez-les depuis la demande."), true);
  });
  const effacer = h("button", { class: "lien danger-texte", type: "button" }, tr("Effacer la demande"));
  effacer.addEventListener("click", async () => {
    if (!(await confirmer(tr("Effacer cette demande et les coordonnées du prospect ? Rien ne pourra être récupéré."), tr("Effacer"), true))) return;
    try {
      await etat.store.effacerDemandeEssai(d.id);
      toast(tr("Demande effacée."));
      rafraichir({ relire: true });
    } catch (err) {
      toast(tr("Effacement impossible : {message}", { message: err.message }), true);
    }
  });
  const contact = (href, texte) => (href ? h("a", { href, target: href.startsWith("https:") ? "_blank" : null, rel: href.startsWith("https:") ? "noopener" : null }, texte) : texte);
  return h(
    "article",
    { class: "essai-carte", "aria-labelledby": `essai-titre-${d.id}` },
    h("div", { class: "essai-carte-tete" }, h("strong", { id: `essai-titre-${d.id}` }, d.agence), h("span", { class: `essai-etat ${d.etat}` }, tr(nomEtat(d.etat))), h("span", { class: "date" }, dateHeure(d.cree_le))),
    h(
      "dl",
      { class: "essai-infos" },
      h("dt", null, tr("Nom")), h("dd", null, d.nom),
      h("dt", null, tr("E-mail")), h("dd", null, contact(lienEmail(d.email), d.email)),
      h("dt", null, tr("Téléphone")), h("dd", null, contact(lienAppel(d.telephone), d.telephone), d.whatsapp ? [" · ", contact(lienWhatsApp(d.telephone), tr("WhatsApp"))] : null),
      h("dt", null, tr("Pays")), h("dd", null, nomPays(d.pays)),
      h("dt", null, tr("Activité")), h("dd", null, nomActivite(d.activite)),
      h("dt", null, tr("Personnes")), h("dd", null, String(d.personnes)),
      h("dt", null, tr("Langue")), h("dd", null, (LANGUES.find((l) => l.code === d.langue) || LANGUES[0]).nom)
    ),
    d.message ? h("p", { class: "essai-message" }, d.message) : null,
    h("div", { class: "essai-suivi" }, champ(tr("État"), etatChoix), champ(tr("Note interne"), note)),
    h("div", { class: "actions" }, effacer, enregistrer, d.etat !== "essai_ouvert" ? creer : null)
  );
}

function reglages(r) {
  const ouvert = h("input", { id: "essai-r-ouvert", type: "checkbox", checked: r.ouvert !== false });
  const delai = h("input", { id: "essai-r-delai", type: "number", min: 1, max: 15, step: 1, value: r.delai_jours || 2 });
  const plafond = h("input", { id: "essai-r-plafond", type: "number", min: 1, max: 500, step: 1, value: r.plafond_jour || 30 });
  const enregistrer = h("button", { class: "secondaire", type: "button" }, tr("Enregistrer les réglages"));
  enregistrer.addEventListener("click", async () => {
    enregistrer.disabled = true;
    try {
      await etat.store.reglerEssai({ ouvert: ouvert.checked, delai_jours: Number(delai.value), plafond_jour: Number(plafond.value) });
      toast(tr("Réglages enregistrés."));
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    } finally {
      enregistrer.disabled = false;
    }
  });
  // Refus silencieux de la fenêtre de 24 heures en cours (R393-02, R393-14) : le formulaire n'écrit rien, l'éditeur les voit ici.
  const fenetre = r.compteurs_depuis && Date.now() - Date.parse(r.compteurs_depuis) < 24 * 3600 * 1000;
  const refus = fenetre
    ? tr("Depuis le {date} : {plafond} refusées par le plafond du jour, {leurres} avec le champ caché rempli (robot ou remplissage automatique).", { date: dateHeure(r.compteurs_depuis), plafond: r.refus_plafond || 0, leurres: r.leurres || 0 })
    : tr("Aucune demande refusée par le plafond ni par le champ caché depuis 24 heures.");
  const pose = !!(r.turnstile_cle_site && r.turnstile_secret_id);
  const etatCle = h("p", { class: "aide", role: "status" }, pose ? tr("Vérification anti-robot : clés posées.") : tr("Vérification anti-robot : aucune clé. Le formulaire public reste fermé tant que les deux clés ne sont pas posées."));
  const cleSite = h("input", { id: "essai-r-site", type: "text", autocomplete: "off", spellcheck: "false", value: r.turnstile_cle_site || "" });
  const cleSecrete = h("input", { id: "essai-r-secret", type: "password", autocomplete: "new-password", spellcheck: "false" });
  const poser = h("button", { class: "secondaire", type: "button" }, tr("Enregistrer les clés"));
  poser.addEventListener("click", async () => {
    // Les deux clés ensemble : une seule vide retirerait les deux (essai_poser_turnstile), ce qui fermerait le formulaire public.
    if (!cleSite.value.trim() || !cleSecrete.value.trim()) return void toast(tr("Collez les deux clés pour enregistrer."), true);
    poser.disabled = true;
    try {
      const ok = await etat.store.poserTurnstileEssai(cleSite.value.trim(), cleSecrete.value.trim());
      cleSecrete.value = "";
      etatCle.textContent = ok ? tr("Vérification anti-robot : clés posées.") : tr("Vérification anti-robot : aucune clé. Le formulaire public reste fermé tant que les deux clés ne sont pas posées.");
      toast(tr("Clés enregistrées."));
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    } finally {
      poser.disabled = false;
    }
  });
  const retirer = h("button", { class: "lien danger-texte", type: "button" }, tr("Retirer les clés"));
  retirer.addEventListener("click", async () => {
    if (!(await confirmer(tr("Sans clés, le formulaire public refuse toute demande. Retirer les clés ?"), tr("Retirer"), true))) return;
    try {
      await etat.store.poserTurnstileEssai("", "");
      cleSite.value = "";
      etatCle.textContent = tr("Vérification anti-robot : aucune clé. Le formulaire public reste fermé tant que les deux clés ne sont pas posées.");
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  });
  return h(
    "section",
    { class: "essai-reglages", "aria-labelledby": "essai-r-titre" },
    h("h2", { id: "essai-r-titre" }, tr("Réglages du formulaire")),
    h("label", { class: "case" }, ouvert, tr("Formulaire ouvert")),
    champ(tr("Délai de rappel annoncé (jours ouvrés)"), delai, tr("Le prospect lit ce délai après l'envoi.")),
    champ(tr("Demandes acceptées par 24 heures, toutes adresses confondues"), plafond),
    h("p", { class: "aide", role: "status" }, refus),
    h("div", { class: "actions gauche" }, enregistrer),
    h("h3", null, tr("Vérification anti-robot (Cloudflare Turnstile)")),
    etatCle,
    champ(tr("Clé du site (publique)"), cleSite),
    champ(tr("Clé secrète"), cleSecrete, tr("Gardée chiffrée dans la base, jamais réaffichée.")),
    h("div", { class: "actions gauche" }, retirer, poser)
  );
}

export async function vueDemandesEssai() {
  feuilleDeStyle();
  const racine = h("div", { class: "demandes-essai" });
  if (!(etat.moi && etat.moi.plateforme)) {
    racine.append(h("h1", null, tr("Demandes d'essai")), h("p", null, tr("Cet écran est réservé au compte éditeur.")), h("p", null, h("a", { class: "essai-lien", href: "#/" }, tr("Retour"))));
    return racine;
  }
  let liste = [];
  let reglage = null;
  const corps = h("div", { "aria-live": "polite" });
  const filtres = h("div", { class: "filtres-essai", role: "group", "aria-label": tr("Filtrer les demandes") });
  const dessiner = () => {
    const visibles = filtre === "a_traiter" ? liste.filter(aTraiter) : liste;
    filtres.replaceChildren(
      ...[["a_traiter", tr("À traiter ({n})", { n: liste.filter(aTraiter).length })], ["toutes", tr("Toutes ({n})", { n: liste.length })]].map(([cle, texte]) =>
        h("button", { type: "button", class: filtre === cle ? "principal" : "secondaire", "aria-pressed": filtre === cle ? "true" : "false", onclick: () => ((filtre = cle), dessiner()) }, texte)
      )
    );
    corps.replaceChildren(...(visibles.length ? visibles.map((d) => carte(d, rafraichir)) : [h("p", { class: "aide" }, filtre === "a_traiter" ? tr("Aucune demande à traiter.") : tr("Aucune demande pour l'instant."))]));
  };
  const rafraichir = async ({ relire = false } = {}) => {
    if (relire) liste = await etat.store.demandesEssai();
    dessiner();
  };
  racine.append(
    h("p", null, h("a", { class: "essai-lien", href: "#/" }, tr("Retour aux clients"))),
    h("h1", null, tr("Demandes d'essai")),
    h("p", { class: "sous" }, tr("Les demandes envoyées par le formulaire « Demander un essai ». Seul le compte éditeur les voit. Elles sont effacées 90 jours après « Essai ouvert » ou « Sans suite » et au plus tard 180 jours après leur arrivée.")),
    filtres,
    corps
  );
  try {
    [liste, reglage] = await Promise.all([etat.store.demandesEssai(), etat.store.reglagesEssai()]);
  } catch (err) {
    corps.append(h("p", { class: "erreur-form", role: "alert" }, tr("Lecture impossible : {message}", { message: err.message })));
    return racine;
  }
  dessiner();
  if (reglage) racine.append(reglages(reglage));
  return racine;
}
