// Petit script à part du code de l'outil, chargé en même temps que la page : il marche même quand le reste ne se charge pas.
// 1. Le nom et l'icône de l'application. La page est neutre (produit.json) ; un appareil de l'agence d'origine garde les siens, avant même la
//    connexion, pour que son application installée ne change ni de nom ni d'icône. js/identite.mjs note ici laquelle après la connexion.
// 2. Un chargement raté se dit (constat FI-08) : avant, des blocs gris sans un mot.
(function () {
  "use strict";
  var CLE = "gestion-identite";
  var lire = function (cle) { try { return localStorage.getItem(cle); } catch (e) { return null; } };

  // `origine` : les adresses d'origine sont dans la page, à côté des neutres (data-origine). `iconeSeule` : l'onglet, pas l'application installée.
  function appliquer(identite, iconeSeule) {
    var liens = document.querySelectorAll(iconeSeule ? 'link[rel="icon"]' : "link[data-origine], link[rel=apple-touch-startup-image]");
    for (var i = 0; i < liens.length; i++) {
      var l = liens[i];
      if (l.rel === "apple-touch-startup-image") l.setAttribute("href", l.getAttribute("href").replace(/demarrage(-neutre)?\//, identite === "origine" ? "demarrage/" : "demarrage-neutre/"));
      else {
        if (!l.dataset.neutre) l.dataset.neutre = l.getAttribute("href");
        l.setAttribute("href", identite === "origine" ? l.dataset.origine : l.dataset.neutre);
      }
    }
  }
  window.gestionIdentite = appliquer;

  // Un appareil déjà connecté avant ce changement, sans note : il sert à l'agence d'origine, la seule qui utilisait l'outil jusque-là.
  var identite = lire(CLE);
  // Un appareil jamais connecté est noté neutre tout de suite : une autre agence qui se connecte ensuite n'est jamais prise pour elle.
  if (!identite) try {
    identite = "neutre";
    for (var k = 0; k < localStorage.length; k++) if (/^sb-.*-auth-token$/.test(localStorage.key(k))) identite = "origine";
    localStorage.setItem(CLE, identite);
  } catch (e) { /* stockage refusé : la page reste neutre */ }
  if (identite === "origine") appliquer(identite);

  // ---- Chargement raté ou trop long ----
  var TEXTES = {
    fr: ["L'outil ne s'est pas chargé", "Vérifiez la connexion, puis réessayez. Rien de ce qui est enregistré n'est perdu.", "Réessayer"],
    en: ["The tool did not load", "Check the connection, then try again. Nothing you saved is lost.", "Try again"]
  };
  var dit = false;
  function dire() {
    var attente = document.querySelector("#app > .chargement");
    if (dit || !attente || window.gestionDemarree) return; // le code tourne (js/identite.mjs le note) : l'outil dit ses erreurs lui-même
    dit = true;
    var t = TEXTES[/^fr/.test(lire("gestion-langue") || navigator.language || "") ? "fr" : "en"];
    var bloc = document.createElement("div");
    bloc.setAttribute("role", "alert");
    bloc.className = "chargement-rate";
    // En ligne : la feuille de style fait peut-être partie de ce qui manque.
    bloc.style.cssText = "max-width:34rem;margin:24px 16px;padding:20px;background:#fff;border:1px solid #dbe4e4;border-radius:8px;color:#1f2a2a;font:16px/1.5 system-ui,sans-serif";
    var titre = document.createElement("h1");
    titre.textContent = t[0];
    titre.style.cssText = "margin:0 0 8px;font-size:20px;line-height:1.3";
    var texte = document.createElement("p");
    texte.textContent = t[1];
    texte.style.cssText = "margin:0 0 16px";
    var bouton = document.createElement("button");
    bouton.type = "button";
    bouton.textContent = t[2];
    bouton.style.cssText = "min-height:44px;padding:0 20px;border:0;border-radius:6px;background:#086b6b;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer";
    bouton.addEventListener("click", function () { location.reload(); });
    bloc.append(titre, texte, bouton);
    var gris = attente.querySelector(".squelette");
    if (gris) gris.replaceWith(bloc);
    else attente.append(bloc);
    attente.setAttribute("aria-label", t[0]);
  }
  // Le point d'entrée refusé, introuvable ou coupé : l'erreur arrive sur sa balise.
  window.addEventListener("error", function (e) { if (e.target && e.target.tagName === "SCRIPT" && e.target.type === "module") dire(); }, true);
  // Elle a pu arriver avant ce script : une page entièrement chargée dont le code ne tourne pas a échoué aussi.
  function apresChargement() { setTimeout(dire, 1500); }
  if (document.readyState === "complete") apresChargement();
  else window.addEventListener("load", apresChargement);
  // Un réseau qui ne répond jamais n'envoie pas d'erreur : au bout de douze secondes, on le dit. L'outil peut encore arriver et prendre la place.
  setTimeout(dire, 12000);
})();
