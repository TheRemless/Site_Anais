// Mesure de fluidité de l'écran WhatsApp en démonstration (29.11.2026). À coller dans la console de /gestion/?demo#/whatsapp
// (ou à injecter par l'outil de navigation). Rien ne part sur le réseau : tout reste dans le navigateur de démo.
// Données inventées : « Contact 001 »… et des numéros de la plage de fiction +44 7700 900xxx. Aucun vrai client.
//
//   await WA_MESURE.semer({ conversations: 300, messages: 500 })   // remplit la démo puis recharge la page
//   await WA_MESURE.ouvrir()                                      // temps d'ouverture de la grande conversation
//   await WA_MESURE.arrivee()                                     // un message entrant dans la conversation ouverte
//   await WA_MESURE.arriveeAilleurs()                             // un message entrant dans une autre conversation
//   await WA_MESURE.statut()                                      // le dernier message sortant passe « lu »
//   WA_MESURE.repartir()                                          // retire la charge et recharge
(() => {
  const CLE = "gestion-zwald-demo-v13";
  const lire = () => JSON.parse(localStorage.getItem(CLE));
  const ecrire = (d) => localStorage.setItem(CLE, JSON.stringify(d));
  const uid = () => crypto.randomUUID();
  const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
  const image = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  // Tâches longues (> 50 ms) et nœuds touchés dans #principal pendant `fn`, plus le saut de défilement de la zone lue.
  async function sonde(fn, { delai = 1500 } = {}) {
    const longues = [];
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => longues.push(Math.round(e.duration))));
    try { po.observe({ type: "longtask", buffered: false }); } catch {}
    // Écart maximal entre deux images (ms) : une saccade visible au-delà de 50 ms.
    let ecartMax = 0;
    let derniere = performance.now();
    let suivre = true;
    const boucle = (t) => { ecartMax = Math.max(ecartMax, t - derniere); derniere = t; if (suivre) requestAnimationFrame(boucle); };
    requestAnimationFrame((t) => ((derniere = t), requestAnimationFrame(boucle)));
    let ajoutes = 0;
    let retires = 0;
    const principal = document.getElementById("principal");
    const mo = new MutationObserver((ms) => ms.forEach((m) => {
      const compter = (n) => (n.nodeType === 1 ? 1 + n.querySelectorAll("*").length : 0);
      m.addedNodes.forEach((n) => (ajoutes += compter(n)));
      m.removedNodes.forEach((n) => (retires += compter(n)));
    }));
    mo.observe(principal, { childList: true, subtree: true });
    const zone = () => document.querySelector(".wa-messages");
    const pos = () => { const z = zone(); return z && getComputedStyle(z).overflowY !== "visible" ? z.scrollTop : window.scrollY; };
    const repere = () => { const b = [...document.querySelectorAll(".wa-bulle[data-message]")].find((x) => x.getBoundingClientRect().top > 80); return b ? { id: b.dataset.message, top: Math.round(b.getBoundingClientRect().top) } : null; };
    const avant = { pos: pos(), repere: repere(), focus: document.activeElement && (document.activeElement.id || document.activeElement.className), noeudZone: zone() };
    const t0 = performance.now();
    const res = await fn();
    await attendre(delai);
    mo.disconnect();
    po.disconnect();
    suivre = false;
    const r2 = avant.repere && [...document.querySelectorAll(".wa-bulle[data-message]")].find((x) => x.dataset.message === avant.repere.id);
    return {
      ms: Math.round(performance.now() - t0),
      res,
      tachesLongues: longues,
      imageLaPlusLongueMs: Math.round(ecartMax),
      noeudsAjoutes: ajoutes,
      noeudsRetires: retires,
      zoneRemplacee: !!avant.noeudZone && avant.noeudZone !== zone(),
      sautRepere: avant.repere && r2 ? Math.round(r2.getBoundingClientRect().top) - avant.repere.top : null,
      focusAvant: avant.focus,
      focusApres: document.activeElement && (document.activeElement.id || document.activeElement.className),
    };
  }

  const store = async () => (await import(new URL("js/etat.mjs", location.origin + location.pathname).href)).etat.store;

  window.WA_MESURE = {
    async semer({ conversations = 300, messages = 500 } = {}) {
      const d = lire();
      const taxi = d.entites.find((e) => e.slug === "taxi");
      const secret = d.entites.find((e) => ["excursions", "secret"].includes(e.slug));
      d.whatsapp_conversations = d.whatsapp_conversations.filter((c) => !c.charge);
      d.whatsapp_messages = d.whatsapp_messages.filter((m) => !m.charge);
      const maintenant = Date.now();
      const iso = (min) => new Date(maintenant - min * 60000).toISOString();
      for (let i = 0; i < conversations; i++) {
        const n = String(i + 1).padStart(3, "0");
        const grande = i === 0;
        const c = { id: uid(), charge: true, created_at: iso(60 * 24 * 30), updated_at: iso(i * 7 + 10), organisation_id: d.whatsapp_conversations[0].organisation_id, nom: grande ? "Contact long" : `Contact ${n}`, telephone: `+44770090${String(1000 + i).slice(-4)}`, entite_id: i % 3 === 0 ? null : i % 3 === 1 ? taxi.id : secret.id, entite_source: "auto", client_id: null, dossier_id: null, non_lus: i % 5 === 0 ? 1 : 0, reponses: "auto", tri: {}, dernier_message_le: iso(i * 7 + 10), dernier_sens: i % 2 ? "sortant" : "entrant", dernier_texte: `Message de test ${n}`, dernier_type: "text", attend_depuis: i % 2 ? null : iso(i * 7 + 10) };
        d.whatsapp_conversations.push(c);
        const total = grande ? messages : 3;
        for (let k = 0; k < total; k++) {
          const t = iso(i * 7 + 10 + (total - 1 - k) * (grande ? 13 : 2));
          const photo = grande && k % 25 === 7;
          d.whatsapp_messages.push({ id: uid(), charge: true, conversation_id: c.id, sens: k % 3 ? "entrant" : "sortant", origine: k % 3 ? "client" : "app", type: photo ? "image" : "text", texte: photo ? null : `Message de test ${k + 1} : texte de longueur moyenne pour remplir la bulle ${"et un peu plus ".repeat(k % 4)}`, medias: photo ? [{ type: "image", mime: "image/jpeg", nom: `photo-${k}.jpg`, chemin: `demo/photos/${k}-1200x900.svg`, statut: "copie", largeur: 1200, hauteur: 900 }] : [], envoye_le: t, recu_le: t, modifie_le: null, supprime_le: null, ...(k % 3 ? {} : { statut_envoi: "remis", statut_le: t }) });
        }
      }
      // Une réponse préparée sur la grande conversation : pour mesurer l'arrivée d'un message pendant que Nani retouche la réponse.
      d.whatsapp_propositions = d.whatsapp_propositions.filter((p) => !p.charge);
      const g = d.whatsapp_conversations.find((c) => c.charge && c.nom === "Contact long");
      const dernier = d.whatsapp_messages.filter((m) => m.conversation_id === g.id).pop();
      d.whatsapp_propositions.push({ id: uid(), charge: true, cree_le: new Date().toISOString(), conversation_id: g.id, message_id: dernier.id, entite_id: g.entite_id, statut: "a_faire", texte: "Réponse de test préparée.", langue: "fr", avertissements: [], entreprise_proposee: null, erreur: null, traitee_le: null, traitee_par: null, traitee_par_quoi: null });
      ecrire(d);
      location.hash = "#/whatsapp";
      location.reload();
    },
    repartir() {
      const d = lire();
      d.whatsapp_conversations = d.whatsapp_conversations.filter((c) => !c.charge);
      d.whatsapp_messages = d.whatsapp_messages.filter((m) => !m.charge);
      ecrire(d);
      location.reload();
    },
    grande: () => lire().whatsapp_conversations.find((c) => c.nom === "Contact long"),
    async ouvrir(id = window.WA_MESURE.grande().id) {
      return sonde(async () => {
        const t0 = performance.now();
        location.hash = `#/whatsapp?c=${id}`;
        while (![...document.querySelectorAll(".wa-bulle")].length || (document.querySelector("#principal > .wa") || { dataset: {} }).dataset.conversation !== id) await attendre(2);
        // Écran en place (sans attendre l'image suivante : un panneau caché ralentit requestAnimationFrame à une image par seconde).
        return { ouvertureMs: Math.round(performance.now() - t0) };
      }, { delai: 800 });
    },
    async arrivee({ texte = "Nouveau message de test", photo = false } = {}) {
      const id = document.querySelector("#principal > .wa").dataset.conversation;
      const s = await store();
      return sonde(async () => {
        const t0 = performance.now();
        const m = await s.simulerMessageWhatsApp(id, { texte, photo });
        while (!document.querySelector(`.wa-bulle[data-message="${m.id}"]`)) {
          if (performance.now() - t0 > 6000) return { affichageMs: "absent après 6 s" };
          await attendre(5);
        }
        return { affichageMs: Math.round(performance.now() - t0) };
      });
    },
    // Nani lit plus haut : rien ne doit bouger, la pastille « Nouveaux messages » apparaît.
    async arriveeEnLisant() {
      const z = document.querySelector(".wa-messages");
      const fen = getComputedStyle(z).overflowY === "visible";
      if (fen) window.scrollTo(0, Math.max(0, window.scrollY - 1500));
      else z.scrollTop = Math.max(0, z.scrollTop - 1500);
      window.dispatchEvent(new WheelEvent("wheel"));
      await attendre(300);
      const r = await window.WA_MESURE.arrivee({ texte: "Arrivé pendant la lecture" });
      const b = document.querySelector(".wa-nouveaux");
      return { ...r, pastille: !!b && !b.hidden };
    },
    // Nani retouche la réponse préparée (curseur au milieu) : le message doit apparaître, le texte, le curseur et le focus rester.
    async arriveeEnEcrivant() {
      const zone = document.getElementById("wa-reponse");
      if (!zone) return "pas de réponse préparée";
      const apercu = document.querySelector(".wa-apercu");
      if (apercu && apercu.offsetParent) apercu.click();
      zone.focus();
      zone.value = "Brouillon en cours de frappe";
      zone.dispatchEvent(new Event("input", { bubbles: true }));
      zone.setSelectionRange(5, 5);
      const r = await window.WA_MESURE.arrivee({ texte: "Arrivé pendant la frappe" }).catch((e) => ({ erreur: String(e) }));
      const z2 = document.getElementById("wa-reponse");
      return { ...r, memeChamp: z2 === zone, valeur: z2 && z2.value, curseur: z2 && z2.selectionStart, focus: document.activeElement === z2 };
    },
    async arriveeAilleurs() {
      const ouverte = document.querySelector("#principal > .wa").dataset.conversation;
      const autre = lire().whatsapp_conversations.find((c) => c.charge && c.id !== ouverte && c.nom === "Contact 150");
      const s = await store();
      return sonde(async () => { await s.simulerMessageWhatsApp(autre.id, { texte: "Ailleurs", photo: false }); });
    },
    async statut() {
      const id = document.querySelector("#principal > .wa").dataset.conversation;
      const d = lire();
      const m = d.whatsapp_messages.filter((x) => x.conversation_id === id && x.sens === "sortant").pop();
      m.statut_envoi = "lu";
      m.statut_le = new Date().toISOString();
      ecrire(d);
      return sonde(async () => window.dispatchEvent(new StorageEvent("storage", { key: CLE })));
    },
  };
  return "WA_MESURE prêt";
})();
