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
    // R449-20 : après « Non, pas envoyé », la trace d'avant est remise : un nouveau tap rouvre le message (il n'est pas dit « déjà parti »).
    a.click();
    await w(900);
    note("R449-20 un tap après « Non » rouvre WhatsApp (état « ouvert »)", /Opened at|Ouvert à/.test(a.textContent), a.textContent.trim());
    note("R449-20 le bouton n'affiche pas « déjà parti »", !/already|déjà/.test(a.textContent), a.textContent.trim());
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
  // R449-21 : deux tournées de suite : l'alerte d'adultes d'Anna ne disparaît pas après le premier envoi (recharger() vide les documents).
  if (["tout", "tournees"].includes(quoi)) {
    const anna = () => [...racine().querySelectorAll(".soir-client")].find((c) => c.textContent.includes("Anna"));
    const avant = /Adults differ|Adultes différents/.test(anna().innerText);
    for (let tour = 0; tour < 2; tour++) {
      const m = await ouvrirRelecture();
      if (!m) break;
      await attendre(() => !m.querySelector(".soir-envoyer").disabled);
      m.querySelector(".soir-envoyer").click();
      await attendre(() => document.querySelector(".soir-pas-compteur") || /Everything|Tout est|done|faits|opened or shared/.test(document.querySelector(".modal-corps").innerText));
      document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
      await w(2500);
    }
    const apres = /Adults differ|Adultes différents/.test(anna().innerText);
    const vAnna = [...anna().querySelectorAll(".soir-puce")].find((b) => /Voucher/.test(b.textContent));
    note("R449-21 l'alerte d'adultes tient après deux tournées", avant && apres, `avant=${avant} après=${apres}`);
    note("R449-21 le voucher d'Anna reste décoché et bloqué", vAnna && vAnna.getAttribute("aria-checked") === "false" && vAnna.disabled);
  }

  // R449-22 : un voucher dont le résultat est inconnu reste « incertain », jamais « Prêt », et ne part pas par la sortie sans l'option.
  if (["tout", "incertain"].includes(quoi)) {
    const sauve = etat.store.whatsappEnvoyerVoucher;
    etat.store.whatsappEnvoyerVoucher = async () => ({ erreur: "verifier_whatsapp" });
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    m.querySelector(".soir-envoyer").click();
    await attendre(() => document.querySelector(".soir-pas-compteur") || bouton("Reprendre|Retry", document) || /Everything|Tout est|done|faits/.test(document.querySelector(".modal-corps").innerText));
    const sortieOuverte = !!bouton("WhatsApp on this device|WhatsApp sur cet appareil", document);
    document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
    await w(2500);
    const incertains = [...racine().querySelectorAll(".soir-puce")].filter((b) => /Voucher/.test(b.textContent) && /Maybe sent|Peut-être/.test(b.textContent));
    note("R449-22 le voucher incertain reste « incertain » dans la liste", incertains.length >= 1, `${incertains.length}`);
    // R449-29 : la trace reste sur la réservation (elle survit à un rechargement), comme pickup_annonce.
    note("R449-29 trace du voucher incertain écrite sur la réservation", etat.db.reservations.some((r) => r.details && r.details.voucher_incertain));
    note("R449-22 pas de sortie sans l'option pour un résultat incertain", !sortieOuverte);
    etat.store.whatsappEnvoyerVoucher = sauve;
  }
  // R449-28 : coexistence_inactive (le numéro n'est pas confirmé) est une panne nette : la sortie par l'appareil est offerte.
  if (["tout", "coexistence"].includes(quoi)) {
    const sauve = etat.store.whatsappEnvoyerVoucher;
    etat.store.whatsappEnvoyerVoucher = async () => ({ erreur: "coexistence_inactive" });
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    m.querySelector(".soir-envoyer").click();
    await attendre(() => bouton("WhatsApp on this device|WhatsApp sur cet appareil", document) || document.querySelector(".soir-pas-compteur"));
    note("R449-28 coexistence_inactive : la sortie par l'appareil est offerte", !!bouton("WhatsApp on this device|WhatsApp sur cet appareil", document));
    etat.store.whatsappEnvoyerVoucher = sauve;
    document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
    await w(500);
  }
  // R449-32 : une collègue a la relecture déjà ouverte ; le voucher de Tom devient « incertain » chez Nani ; panne nette chez la collègue : la file du
  // téléphone ne lui propose pas ce voucher (second envoi impossible).
  if (["tout", "incertain2"].includes(quoi)) {
    const sauve = [etat.store.whatsappEnvoyer, etat.store.whatsappEnvoyerVoucher];
    const tom = etat.db.reservations.filter((x) => x.details && x.details.soiree_type && /Phi Phi/.test(x.libelle) && x.heure_pickup === "09:00").sort((x, y) => y.date_service.localeCompare(x.date_service))[0];
    // R449-36 : le voucher de Tom est parti hier, puis modifié ce soir (heure changée) : l'écran de la collègue est ouvert APRÈS cela, avec « modifié depuis l'envoi ».
    const { noterEnvoiClient } = await import("/gestion/js/views/voucher-whatsapp.mjs");
    await noterEnvoiClient(tom);
    await modifier("reservations", tom.id, { heure_pickup: "09:15" });
    racine().querySelector(".soir-puce:not([disabled])")?.click();
    racine().querySelector(".soir-puce:not([disabled])")?.click();
    await w(1500);
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    note("R449-36 le voucher envoyé puis modifié est bien dans la relecture", /Tom/.test(m.innerText) && [...m.querySelectorAll(".soir-relecture-ligne")].some((l) => /Tom/.test(l.innerText) && /Voucher|Booking/.test(l.innerText)));
    await modifier("reservations", tom.id, { details: { ...etat.db.reservations.find((x) => x.id === tom.id).details, voucher_incertain: { le: new Date().toISOString() } } });
    etat.store.whatsappEnvoyer = async () => ({ erreur: "telnyx_refuse" });
    etat.store.whatsappEnvoyerVoucher = async () => ({ erreur: "telnyx_refuse" });
    m.querySelector(".soir-envoyer").click();
    const sortieSecours = await attendre(() => bouton("WhatsApp on this device|WhatsApp sur cet appareil", document));
    note("R449-32 la sortie est offerte après la panne", sortieSecours);
    bouton("WhatsApp on this device|WhatsApp sur cet appareil", document)?.click();
    await attendre(() => document.querySelector(".soir-pas-compteur"));
    let voucherTom = false;
    for (let pas = 0; pas < 10 && document.querySelector(".soir-pas-compteur"); pas++) {
      const corps = document.querySelector(".modal-corps");
      if (corps.querySelector("h3")?.textContent.includes("Tom") && [...corps.querySelectorAll("button.soir-gros")].length) voucherTom = true;
      const passer = bouton("Skip this client|Passer ce client", corps);
      if (!passer) break;
      passer.click();
      await w(400);
    }
    note("R449-32 le voucher incertain de Tom n'est pas proposé à la file du téléphone", !voucherTom);
    [etat.store.whatsappEnvoyer, etat.store.whatsappEnvoyerVoucher] = sauve;
    document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
    await w(500);
  }
  // R449-32 (deux onglets) : Nani et une collègue ont l'écran ouvert ; le voucher de Tom devient « incertain » chez Nani ; chez la collègue, sans aucune panne,
  // « Commencer » ne l'envoie ni ne le propose : ni appel au serveur, ni partage dans la file.
  if (["tout", "deuxonglets"].includes(quoi)) {
    const appels = [];
    const sauve = [etat.store.whatsappEnvoyer, etat.store.whatsappEnvoyerVoucher];
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    const tom = etat.db.reservations.filter((x) => x.details && x.details.soiree_type && /Phi Phi/.test(x.libelle) && x.heure_pickup === "09:00").sort((x, y) => y.date_service.localeCompare(x.date_service))[0];
    await modifier("reservations", tom.id, { details: { ...tom.details, voucher_incertain: { le: new Date().toISOString() } } });
    etat.store.whatsappEnvoyerVoucher = async (a) => (appels.push(a.reservation_id), sauve[1](a));
    m.querySelector(".soir-envoyer").click();
    await attendre(() => document.querySelector(".soir-pas-compteur") || /Everything|Tout est|done|faits|opened or shared|Nothing was sent/.test(document.querySelector(".modal-corps").innerText));
    let propose = false;
    for (let pas = 0; pas < 10 && document.querySelector(".soir-pas-compteur"); pas++) {
      const corps = document.querySelector(".modal-corps");
      if (corps.querySelector("h3")?.textContent.includes("Tom") && corps.querySelector("button.soir-gros")) propose = true;
      const passer = bouton("Skip this client|Passer ce client", corps);
      if (!passer) break;
      passer.click();
      await w(400);
    }
    note("R449-32 aucun appel serveur pour le voucher incertain", !appels.includes(tom.id), `appels=${appels.length}`);
    note("R449-32 le voucher incertain n'est pas proposé dans la file", !propose);
    etat.store.whatsappEnvoyerVoucher = sauve[1];
    document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
    await w(500);
  }
  // R449-36 (matrice) : envoyé hier, modifié ce soir ; la collègue a la relecture ouverte avec « modifié depuis l'envoi » ; Nani envoie la version modifiée ;
  // « Commencer » chez la collègue ne la renvoie pas (ni appel serveur, ni pas de file).
  if (["tout", "envoyeailleurs"].includes(quoi)) {
    const appels = [];
    const sauve = etat.store.whatsappEnvoyerVoucher;
    const tom = etat.db.reservations.filter((x) => x.details && x.details.soiree_type && /Phi Phi/.test(x.libelle) && x.heure_pickup === "09:00").sort((x, y) => y.date_service.localeCompare(x.date_service))[0];
    const { noterEnvoiClient } = await import("/gestion/js/views/voucher-whatsapp.mjs");
    await noterEnvoiClient(tom);
    await modifier("reservations", tom.id, { heure_pickup: "09:15" });
    racine().querySelector(".soir-puce:not([disabled])")?.click();
    racine().querySelector(".soir-puce:not([disabled])")?.click();
    await w(1500);
    const m = await ouvrirRelecture();
    await attendre(() => !m.querySelector(".soir-envoyer").disabled);
    await noterEnvoiClient(etat.db.reservations.find((x) => x.id === tom.id));
    etat.store.whatsappEnvoyerVoucher = async (a) => (appels.push(a.reservation_id), sauve(a));
    m.querySelector(".soir-envoyer").click();
    await attendre(() => document.querySelector(".soir-pas-compteur") || /Everything|Tout est|done|faits|opened or shared|Nothing was sent/.test(document.querySelector(".modal-corps").innerText));
    let propose = false;
    for (let pas = 0; pas < 10 && document.querySelector(".soir-pas-compteur"); pas++) {
      const corps = document.querySelector(".modal-corps");
      if (corps.querySelector("h3")?.textContent.includes("Tom") && corps.querySelector("button.soir-gros")) propose = true;
      const passer = bouton("Skip this client|Passer ce client", corps);
      if (!passer) break;
      passer.click();
      await w(400);
    }
    note("R449-36 aucun appel serveur pour la version déjà envoyée ailleurs", !appels.includes(tom.id), `appels=${appels.length}`);
    note("R449-36 la version déjà envoyée n'est pas proposée dans la file", !propose);
    etat.store.whatsappEnvoyerVoucher = sauve;
    document.querySelectorAll(".modal-tete .bouton-icone").forEach((b) => b.click());
    await w(500);
  }
  return sortie;
}
window.rejeu = rejeu;
