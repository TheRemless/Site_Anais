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
// Par le bouchon du canal (charge utile Realtime simulée, store-local.mjs) :
//   await WA_MESURE.latences({ n: 20, ecrire: true })             // événement → bulle visible, médiane et p95, curseur dans la réponse
//   await WA_MESURE.rafale({ n: 20, ms: 2000 })                   // 20 messages en 2 s
//   await WA_MESURE.statuts()                                     // envoyé, remis, lu sur place
//   await WA_MESURE.coupure()                                     // canal coupé : message perdu rattrapé par le repli, puis retour
//   await WA_MESURE.fuites({ tours: 50 })                         // écouteurs et minuteries stables après 50 allers-retours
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
    // Décalages de mise en page (CLS) et temps de calcul des mises à jour sur place (repère « wa-maj » de views/whatsapp.mjs).
    let decalage = 0;
    const pl = new PerformanceObserver((l) => l.getEntries().forEach((e) => (decalage += e.hadRecentInput ? 0 : e.value)));
    try { pl.observe({ type: "layout-shift", buffered: false }); } catch {}
    const calcul = [];
    const pm = new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name === "wa-maj" && calcul.push(Math.round(e.duration * 10) / 10)));
    try { pm.observe({ type: "measure", buffered: false }); } catch {}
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
    pl.disconnect();
    pm.disconnect();
    suivre = false;
    const r2 = avant.repere && [...document.querySelectorAll(".wa-bulle[data-message]")].find((x) => x.dataset.message === avant.repere.id);
    return {
      ms: Math.round(performance.now() - t0),
      res,
      tachesLongues: longues,
      imageLaPlusLongueMs: Math.round(ecartMax),
      decalageMiseEnPage: Math.round(decalage * 1000) / 1000,
      calculMajMs: calcul,
      noeudsAjoutes: ajoutes,
      noeudsRetires: retires,
      zoneRemplacee: !!avant.noeudZone && avant.noeudZone !== zone(),
      sautRepere: avant.repere && r2 ? Math.round(r2.getBoundingClientRect().top) - avant.repere.top : null,
      focusAvant: avant.focus,
      focusApres: document.activeElement && (document.activeElement.id || document.activeElement.className),
    };
  }

  const store = async () => (await import(new URL("js/etat.mjs", location.origin + location.pathname).href)).etat.store;

  const quantile = (l, q) => { const t = [...l].sort((a, b) => a - b); return t.length ? t[Math.min(t.length - 1, Math.floor(q * t.length))] : null; };
  const ouverte = () => document.querySelector("#principal > .wa").dataset.conversation;
  const attendreBulle = async (id, t0, max = 8000) => {
    while (!document.querySelector(`.wa-bulle[data-message="${id}"]`)) {
      if (performance.now() - t0 > max) return null;
      await attendre(4);
    }
    return Math.round(performance.now() - t0);
  };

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
    // Événement temps réel → bulle visible, n fois, par le bouchon du canal (relecture par identifiant). `ecrire` : curseur dans la réponse.
    async latences({ n = 20, ecrire = true } = {}) {
      const s = await store();
      const zone = document.getElementById("wa-reponse");
      if (ecrire && zone) (zone.focus(), zone.setSelectionRange(3, 3));
      const t = [];
      const r = await sonde(async () => {
        for (let i = 0; i < n; i++) {
          const t0 = performance.now();
          const m = await s.simulerMessageWhatsApp(ouverte(), { texte: `Latence ${i + 1}`, photo: false, direct: true });
          t.push(await attendreBulle(m.id, t0));
          await attendre(150);
        }
      }, { delai: 300 });
      const z2 = document.getElementById("wa-reponse");
      return { mediane: quantile(t.filter((x) => x !== null), 0.5), p95: quantile(t.filter((x) => x !== null), 0.95), manques: t.filter((x) => x === null).length, focusGarde: !ecrire || document.activeElement === z2, curseur: z2 && z2.selectionStart, ...r, calculMajMs: { mediane: quantile(r.calculMajMs, 0.5), max: Math.max(0, ...r.calculMajMs) } };
    },
    async rafale({ n = 20, ms = 2000 } = {}) {
      const s = await store();
      const ids = [];
      const r = await sonde(async () => {
        for (let i = 0; i < n; i++) {
          ids.push((await s.simulerMessageWhatsApp(ouverte(), { texte: `Rafale ${i + 1}`, photo: i % 7 === 3, direct: true })).id);
          await attendre(ms / n);
        }
      }, { delai: 1200 });
      const vus = ids.filter((id) => document.querySelectorAll(`.wa-bulle[data-message="${id}"]`).length === 1).length;
      return { envoyes: n, visiblesUneFois: vus, ...r, calculMajMs: { mediane: quantile(r.calculMajMs, 0.5), max: Math.max(0, ...r.calculMajMs), passages: r.calculMajMs.length } };
    },
    // Un message sortant passe envoyé → remis → lu ; la bulle change sur place (même nœud).
    async statuts() {
      const s = await store();
      const d = lire();
      const m = d.whatsapp_messages.filter((x) => x.conversation_id === ouverte() && x.sens === "sortant").pop();
      const avant = document.querySelector(`.wa-bulle[data-message="${m.id}"]`);
      const etapes = [];
      const r = await sonde(async () => {
        for (const st of ["envoye", "remis", "lu"]) {
          await s.simulerStatutWhatsApp(m.id, st);
          await attendre(500);
          const b = document.querySelector(`.wa-bulle[data-message="${m.id}"]`);
          etapes.push(`${st}:${(b.querySelector(".wa-statut") || {}).textContent || "?"}`);
        }
      }, { delai: 200 });
      return { etapes, memeEmplacement: !!avant && avant.isConnected === false ? "bulle refaite (statut changé)" : "même nœud", ...r };
    },
    // Canal coupé : la pastille « Mise à jour toutes les 5 s » apparaît, un message envoyé pendant la coupure (perdu par le canal) arrive par le
    // repli ; au retour du canal, une seule relecture de rattrapage, pastille retirée.
    async coupure() {
      const s = await store();
      s.simulerCanalWhatsApp("coupe");
      await attendre(300);
      const pastille = !document.querySelector(".wa-direct").hidden;
      const t0 = performance.now();
      const m = await s.simulerMessageWhatsApp(ouverte(), { texte: "Pendant la coupure", photo: false, direct: true });
      const parRepli = await attendreBulle(m.id, t0, 7000);
      s.simulerCanalWhatsApp("abonne");
      await attendre(800);
      return { pastilleAffichee: pastille, messagePerduRattrapeMs: parRepli, pastilleRetiree: document.querySelector(".wa-direct").hidden, unSeulExemplaire: document.querySelectorAll(`.wa-bulle[data-message="${m.id}"]`).length === 1 };
    },
    // Écouteurs et minuteries : comptés pendant `tours` allers-retours (conversation A, conversation B, liste, autre écran, retour).
    async fuites({ tours = 50 } = {}) {
      const ET = EventTarget.prototype;
      const ajout = ET.addEventListener;
      const retrait = ET.removeEventListener;
      const actifs = new Map();
      const cle = (cible, type, fn) => `${type}`;
      let net = 0;
      const parType = {};
      ET.addEventListener = function (type, fn, o) { if (this === window || this === document) { net++; parType[type] = (parType[type] || 0) + 1; } return ajout.call(this, type, fn, o); };
      ET.removeEventListener = function (type, fn, o) { if (this === window || this === document) { net--; parType[type] = (parType[type] || 0) - 1; } return retrait.call(this, type, fn, o); };
      const si = window.setInterval;
      const ci = window.clearInterval;
      const intervalles = new Set();
      window.setInterval = (...a) => { const id = si(...a); intervalles.add(id); return id; };
      window.clearInterval = (id) => (intervalles.delete(id), ci(id));
      const d = lire();
      const [a, b] = d.whatsapp_conversations.filter((c) => c.charge).slice(1, 3).map((c) => c.id);
      const aller = async (h) => { location.hash = h; await attendre(120); };
      try {
        for (let i = 0; i < tours; i++) {
          await aller(`#/whatsapp?c=${a}`);
          await aller(`#/whatsapp?c=${b}`);
          await aller("#/whatsapp");
          await aller("#/dossiers");
          await aller("#/whatsapp");
        }
        // Les écouteurs posés par un défilement (fil, lecture) partent au défilement suivant sur une zone retirée.
        window.dispatchEvent(new Event("scroll"));
        await attendre(300);
      } finally {
        ET.addEventListener = ajout;
        ET.removeEventListener = retrait;
        window.setInterval = si;
        window.clearInterval = ci;
      }
      return { tours, ecouteursFenetreNets: net, parType: Object.fromEntries(Object.entries(parType).filter(([, v]) => v)), intervallesCreesNonArretes: intervalles.size };
    },
    // États à capturer : « chargement » (fil jamais lu, réponse qui tarde), « erreur » (lecture refusée), « vide » (filtre sans conversation),
    // « vide » (conversation sans message gardé), « direct » (canal coupé), « horsligne » (réseau coupé). `langue` : « fr » ou « en ».
    async etat(nom, { langue = "fr" } = {}) {
      const base = location.origin + location.pathname;
      const E = await import(new URL("js/etat.mjs", base).href);
      const I = await import(new URL("js/i18n.mjs", base).href);
      const s = E.etat.store;
      if (!s.__lecture) s.__lecture = s.whatsappMessages.bind(s);
      s.whatsappMessages = s.__lecture;
      s.simulerCanalWhatsApp("abonne");
      if (s.mode !== "demo") (s.mode = "demo"), window.dispatchEvent(new Event("online"));
      if (I.langueActive() !== langue) I.definirLangue(langue);
      const d = lire();
      const convs = d.whatsapp_conversations.filter((c) => c.charge && c.entite_id === E.etat.entiteId);
      this.__k = (this.__k || 40) + 1;
      const aller = async (h) => {
        location.hash = h;
        await attendre(150);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        await attendre(500);
      };
      if (nom === "chargement") (s.whatsappMessages = () => new Promise(() => {})), await aller(`#/whatsapp?c=${convs[this.__k].id}`);
      else if (nom === "erreur") (s.whatsappMessages = async () => { throw new Error(I.langueActive() === "en" ? "network unavailable" : "réseau indisponible"); }), await aller(`#/whatsapp?c=${convs[this.__k].id}`);
      else if (nom === "vide") (s.whatsappMessages = async () => []), await aller(`#/whatsapp?c=${convs[this.__k].id}`);
      else if (nom === "direct") (await aller(`#/whatsapp?c=${convs[1].id}`)), s.simulerCanalWhatsApp("coupe"), await attendre(300);
      else if (nom === "horsligne") (await aller(`#/whatsapp?c=${convs[1].id}`)), (s.mode = "supabase"), window.dispatchEvent(new Event("offline")), await attendre(300);
      window.scrollTo(0, 0);
      return { nom, langue: I.langueActive(), puces: [...document.querySelectorAll(".wa-liste .puce")].map((b) => b.textContent).join(" | ") };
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
