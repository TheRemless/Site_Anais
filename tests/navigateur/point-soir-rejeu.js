// Rejeu du Point du soir dans le navigateur (PR 449, relecture R449). À exécuter dans la console de /gestion/?demo, entreprise « Excursions démo »,
// après avoir posé la soirée type (docs : soiree-type.js, données fictives) et rechargé la page sur #/soir. Chaque scénario rend { nom, ok, detail }.
// Usage : copier ce fichier et soiree-type.js sous src/gestion/ (_rejeu.js, _seed.js, non versionnés), évaluer le second dans la console, recharger, puis `await rejeu("guidee")`. Un scénario par soirée posée : poser la soirée de nouveau entre deux scénarios (panne, guidee, renvoi, annule, echap, relecture).
// Ce rejeu n'envoie rien de réel : la démo range les messages dans son stockage local, et window.open est neutralisé.
async function rejeu(quoi = "tout") {
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  const { etat, modifier } = await import("/gestion/js/etat.mjs");
  let ouvertures = 0;
  window.open = () => (ouvertures++, {});
  const sortie = [];
  const note = (nom, ok, detail = "") => sortie.push({ nom, ok: !!ok, detail });
  const racine = () => document.querySelector(".soir");
  // `txt` : le libellé français ou anglais, séparés par « | ».
  const bouton = (txt, dans = document) => [...dans.querySelectorAll("button, a.bouton")].find((b) => txt.split("|").some((t) => b.textContent.includes(t)) && !b.hidden);
  const attendre = async (fn, ms = 15000) => {
    for (let t = 0; t < ms; t += 250) {
      if (fn()) return true;
      await w(250);
    }
    return false;
  };
  const ouvrirRelecture = async () => {
    racine().querySelector(".soir-relire").click();
    await attendre(() => document.querySelector(".soir-relecture"));
    return document.querySelector(".soir-relecture");
  };

  // R449-04 : l'image réelle et le texte réel de chaque envoi, sans dépliage, avant le bouton.
  if (["tout", "relecture"].includes(quoi)) {
    const m = await ouvrirRelecture();
    const vouchers = [...m.querySelectorAll(".soir-relecture-ligne")].filter((l) => l.textContent.includes("Voucher") || l.textContent.includes("Booking"));
    const bouton0 = m.querySelector(".soir-envoyer");
    const grise = bouton0.disabled;
    await attendre(() => m.querySelectorAll("img.soir-vignette-img").length === vouchers.length);
    note("R449-04 une image par voucher dans la relecture", m.querySelectorAll("img.soir-vignette-img").length === vouchers.length, `${m.querySelectorAll("img.soir-vignette-img").length}/${vouchers.length}`);
    note("R449-04 textes visibles sans dépliage", [...m.querySelectorAll("details.soir-texte")].every((d) => d.open));
    note("R449-04 bouton éteint tant que les images ne sont pas prêtes, allumé ensuite", grise && !bouton0.disabled);
    note("R449-07 aucun « null » à l'écran", !/null/.test(m.innerText));
    bouton("Annuler|Cancel", m).click();
    await w(600);
  }

  // R449-03 : le fournisseur refuse (compte coupé) : une seule tentative, puis la sortie « WhatsApp sur cet appareil » est offerte aussitôt.
  if (["tout", "panne"].includes(quoi)) {
    const sauve = [etat.store.whatsappEnvoyer, etat.store.whatsappEnvoyerVoucher];
    let appels = 0;
    etat.store.whatsappEnvoyer = async () => (appels++, { erreur: "telnyx_refuse" });
    etat.store.whatsappEnvoyerVoucher = async () => (appels++, { erreur: "telnyx_refuse" });
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    m.querySelector(".soir-envoyer").click();
    await attendre(() => bouton("WhatsApp on this device|WhatsApp sur cet appareil", m));
    const sortieSecours = bouton("WhatsApp on this device|WhatsApp sur cet appareil", m);
    note("R449-03 une seule tentative puis arrêt", appels === 1, `appels=${appels}`);
    note("R449-03 la sortie sans l'option est offerte", !!sortieSecours);
    note("R449-03 les autres envois disent « pas essayé »", /Not tried|Pas essayé/.test(m.innerText));
    if (sortieSecours) {
      sortieSecours.click();
      await attendre(() => document.querySelector(".soir-pas-compteur"));
      note("R449-03 la file guidée s'ouvre pour ces envois", !!document.querySelector(".soir-pas-compteur"));
    }
    [etat.store.whatsappEnvoyer, etat.store.whatsappEnvoyerVoucher] = sauve;
    document.querySelector(".modal-tete .bouton-icone")?.click();
    await w(800);
  }

  // R449-01 : un rappel ouvert change d'état tout de suite, demande « envoyé ? » au retour, et ne se rouvre que par un geste distinct.
  if (["tout", "guidee"].includes(quoi)) {
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    m.querySelector(".soir-envoyer").click();
    await attendre(() => document.querySelector(".soir-pas-compteur"));
    const modal = document.querySelector(".modal-corps");
    const a = modal.querySelector("a.soir-gros");
    a.addEventListener("click", (e) => e.preventDefault());
    a.click();
    await w(500);
    note("R449-01 le bouton change d'état au tap", /Opened at|Ouvert à/.test(a.textContent) && a.classList.contains("secondaire"), a.textContent.trim());
    document.dispatchEvent(new Event("visibilitychange"));
    await w(300);
    const q = modal.querySelector(".soir-question:not([hidden])");
    note("R449-01 « envoyé ? » demandé au retour", !!q);
    const avant = ouvertures;
    a.click();
    await w(600);
    // Une confirmation s'ouvre : rien n'est rouvert tant qu'elle n'est pas acceptée.
    note("R449-01 un second tap ne rouvre pas sans confirmation", ouvertures === avant, `ouvertures=${ouvertures - avant}`);
    const refus = [...document.querySelectorAll(".modal button")].reverse().find((b) => /Cancel|Annuler|Non|No/.test(b.textContent));
    if (refus) refus.click();
    await w(400);
    if (q) bouton("No, not sent|Non, pas envoyé", q).click();
    await w(300);
    note("R449-01 « Non, pas envoyé » réarme le bouton par un geste distinct", a.classList.contains("principal"));
    document.querySelector(".modal-tete .bouton-icone")?.click();
    await w(800);
  }

  // R449-06 : un service annulé après la relecture n'est jamais envoyé (la base est relue au moment d'envoyer).
  if (["tout", "annule"].includes(quoi)) {
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    const cible = etat.db.reservations.filter((x) => x.details && x.details.soiree_type && /Phi Phi/.test(x.libelle) && x.heure_pickup === "09:00").sort((x, y) => y.date_service.localeCompare(x.date_service))[0];
    const dossier = etat.db.dossiers.find((d) => d.id === cible.dossier_id);
    const conv = (etat.brut.whatsapp_conversations || []).find((c) => c.client_id === dossier.client_id);
    const compte = async () => (conv ? (await etat.store.whatsappMessages(conv.id)).length : 0);
    const avant = await compte();
    await modifier("reservations", cible.id, { statut: "annule" });
    m.querySelector(".soir-envoyer").click();
    await attendre(() => document.querySelector(".soir-pas-compteur") || /Everything|Tout est|done|faits/.test(document.querySelector(".modal-corps").innerText));
    const apres = await compte();
    note("R449-06 aucun message pour le service annulé", apres === avant, `messages ${avant} → ${apres}`);
    await modifier("reservations", cible.id, { statut: "confirme" });
    document.querySelector(".modal-tete .bouton-icone")?.click();
    await w(500);
  }

  // R449-02 : « Renvoyer » vaut pour UNE fois : la question se pose, puis l'envoi est désarmé dès qu'il est lancé.
  if (["tout", "renvoi"].includes(quoi)) {
    const puce = () => [...racine().querySelectorAll(".soir-envoi")].find((e) => e.querySelector(".soir-renvoyer"));
    const e0 = puce();
    const cle = e0.querySelector("[data-cle]").dataset.cle;
    e0.querySelector(".soir-renvoyer").click();
    await w(400);
    const oui = [...document.querySelectorAll(".modal button")].reverse().find((b) => /Send anyway|Resend|Renvoyer|Envoyer quand même/.test(b.textContent));
    note("R449-02 « Renvoyer » demande confirmation", !!oui);
    if (oui) oui.click();
    await w(1500);
    const rearme = racine().querySelector(`[data-cle]`) && [...racine().querySelectorAll(".soir-puce")].some((b) => b.getAttribute("aria-checked") === "true" && b.textContent.includes("Ready"));
    note("R449-02 après confirmation, l'envoi est prêt", !!rearme);
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    m.querySelector(".soir-envoyer").click();
    await attendre(() => document.querySelector(".soir-pas-compteur") || /Everything|Tout est|done|faits/.test(document.querySelector(".modal-corps").innerText));
    document.querySelector(".modal-tete .bouton-icone")?.click();
    await w(1200);
    const encoreCoche = [...racine().querySelectorAll(".soir-puce")].some((b) => b.dataset.cle === cle && b.getAttribute("aria-checked") === "true");
    note("R449-02 le renvoi ne revient pas coché à la tournée suivante", !encoreCoche);
  }

  // R449-17 : Échap pendant l'envoi groupé ne ferme pas la fenêtre.
  if (["tout", "echap"].includes(quoi)) {
    const sauve = etat.store.whatsappEnvoyer;
    etat.store.whatsappEnvoyer = async (a) => (await w(1500), sauve(a));
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    m.querySelector(".soir-envoyer").click();
    await w(400);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await w(400);
    note("R449-17 Échap ne ferme pas la fenêtre pendant l'envoi", !!document.querySelector(".soir-relecture, .soir-pas-compteur, .soir-fin"));
    etat.store.whatsappEnvoyer = sauve;
    await w(6000);
    document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
  }
  return sortie;
}
window.rejeu = rejeu;
