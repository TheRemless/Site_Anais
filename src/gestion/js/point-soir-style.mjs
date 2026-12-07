// Feuille de style du Point du soir (V12), posée une seule fois avec l'écran : un fichier à part, sans toucher à css/app.css ni ajouter de feuille
// au site (la page l'autorise : style-src 'unsafe-inline'). Tout passe par les jetons de app.css.
export const CSS_POINT_SOIR = `/* Point du soir, V12 (02.12.2026). Feuille à part : chargée par views/point-soir.mjs. Tout passe par les jetons de app.css (couleurs, rayons,
   tailles de texte, cible de 44 px), donc le thème sombre, s'il existe, suit. Pas de nouvelle couleur : le teal de la marque pour « prêt »,
   le fond d'alerte existant pour ce qui demande un geste. */
.soir { --soir-espace: 12px; }
.soir-intro { margin: 0 0 var(--soir-espace); color: var(--texte-2); font-size: var(--texte-m); }
.soir-clients, .soir-services, .soir-liste-simple, .soir-relecture-liste { list-style: none; margin: 0; padding: 0; }
.soir-clients { display: grid; gap: var(--soir-espace); }

/* Dessin de la maquette D (07.12.2026) : une ligne par client sur l'axe des heures, séparée par un filet, sans carte. L'heure du premier service à
   gauche ; le nom, puis l'argent et Appeler / WhatsApp ; chaque service avec ses envois (rappel, voucher) en cases compactes. */
.soir { --soir-col: 58px; }
.soir-clients { display: block; }
.soir-client { display: grid; grid-template-columns: var(--soir-col) minmax(0, 1fr); padding: 8px 8px 8px 0; border-top: 1px solid var(--bord); }
.soir-clients > .soir-client:first-child { border-top: 0; }
.soir-h { padding: 10px 6px 0 12px; font-weight: 600; font-size: var(--texte-s); font-variant-numeric: tabular-nums; }
.soir-corps { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; }
.soir-client-tete { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.soir-nom { font-size: var(--texte-m); font-weight: 600; color: var(--texte); text-decoration: none; min-height: var(--cible); display: inline-flex; align-items: center; }
.soir-nom:hover { text-decoration: underline; }
.soir-numero { font-size: var(--texte-xs); color: #8a5200; font-weight: 600; }
.soir-pied { order: 9; display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; }
.soir-argent { font-size: var(--texte-s); font-weight: 600; font-variant-numeric: tabular-nums; }
.soir-argent.du { color: #8a5200; }
.soir-argent.ok { color: var(--teal-700); }
.soir-contact { display: flex; gap: 8px; margin-left: auto; }
.soir-ico { display: inline-grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--bord-fort); border-radius: var(--rayon-controle); background: var(--surface); color: var(--teal-700); }
.soir-service { padding: 2px 0 6px; border-top: 0; }
.soir-service-titre { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; font-size: var(--texte-s); }
.soir-heure-texte { display: none; }
.soir-service + .soir-service .soir-heure-texte { display: inline; font-size: var(--texte-s); font-variant-numeric: tabular-nums; }
.soir-service-sous { margin: 0 0 6px; color: var(--texte-2); font-size: var(--texte-xs); overflow-wrap: anywhere; }
.soir-attente { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; padding: 8px 16px; background: #fdf0dc; color: var(--texte); border-bottom: 1px solid var(--bord-fort); text-decoration: none; }
.soir-attente b { color: #8a5200; }
.soir-attention { color: #8a5200; }
.aj .soir .point-soir-bloc, .aj .soir-plus-tard { padding: 12px 16px; border-top: 1px solid var(--bord-fort); }
.soir-plus { border-top: 1px solid var(--bord-fort); }
.soir-plus > summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; padding: 4px 16px; cursor: pointer; list-style: none; font-weight: 600; }
.soir-plus > summary::-webkit-details-marker { display: none; }
.soir-plus > summary small { color: var(--texte-2); font-weight: 400; font-size: var(--texte-xs); }
.soir-plus > summary svg { flex: none; color: var(--texte-2); }
.soir-plus[open] > summary svg { transform: rotate(180deg); }
.aj .soir .soir-barre { margin: 12px 16px 16px; }

/* Les envois d'un service : des cases compactes côte à côte, 44 px au moins au téléphone. */
.soir-envois { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 6px; }
.soir-envoi { display: flex; flex-direction: column; gap: 2px; }
.soir-puce { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 48px; padding: 4px 10px; text-align: left; font-weight: 400; background: var(--surface-2); color: var(--texte); border: 1px solid var(--bord-fort); border-radius: var(--rayon); }
.soir-puce.cochee { background: var(--teal-100); border-color: var(--teal-700); }
.soir-puce.partie { background: transparent; border-style: dashed; color: var(--texte-2); }
.soir-puce:disabled { opacity: 1; cursor: default; }
.soir-puce:disabled:not(.partie) { opacity: 0.6; }
.soir-case { flex: 0 0 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; border: 2px solid var(--bord-fort); border-radius: 4px; background: var(--surface); color: #fff; }
.soir-puce.cochee .soir-case { background: var(--teal-700); border-color: var(--teal-700); }
.soir-puce-texte { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
.soir-puce-texte strong { font-size: var(--texte-s); font-weight: 600; }
.soir-puce-texte span { font-size: var(--texte-xs); color: var(--texte-2); overflow-wrap: anywhere; }
.soir-renvoyer { min-height: var(--cible); align-self: flex-start; padding: 0 4px; }

/* Une alerte dans la ligne : ce qui bloque, et le geste qui le règle juste dessous. */
.soir-alerte { margin: 8px 0 4px; padding: 10px 12px; background: #fff4d6; border: 1px solid #e8d49a; border-radius: var(--rayon); color: #5a4300; font-size: var(--texte-s); }
.soir-alerte p { margin: 0 0 8px; }
.soir-alerte p:last-child { margin-bottom: 0; }
.soir-alerte-gestes { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.soir-saisie { display: inline-flex; gap: 8px; align-items: center; }
.soir-heure { min-height: var(--cible); font: inherit; padding: 0 8px; }
.soir .petit { min-height: var(--cible); white-space: nowrap; }
.soir-saisie { flex-wrap: wrap; }

/* La barre d'envoi reste sous le pouce, juste au-dessus de la barre d'onglets. --barre-basse contient déjà la zone sûre de l'iPhone : ne pas
   l'ajouter une seconde fois. */
.soir-barre { position: sticky; bottom: calc(var(--barre-basse, 0px) + 8px); z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 16px; padding: 12px 14px; background: var(--surface); border: 1px solid var(--bord-fort); border-radius: var(--rayon-carte); box-shadow: var(--ombre-forte); }
.soir-barre-texte { margin: 0; font-weight: 600; flex: 1 1 140px; }
.soir-relire { flex: 1 1 200px; min-height: 52px; font-size: var(--texte-m); }

/* Fin de journée : quatre chiffres, chacun ouvre sa liste. */
.soir-chiffres { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.soir-chiffre { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-height: 64px; padding: 10px 12px; text-align: left; background: var(--surface); color: var(--texte); border: 1px solid var(--bord-fort); border-radius: var(--rayon); }
.soir-chiffre strong { font-size: var(--texte-l); font-variant-numeric: tabular-nums; }
.soir-chiffre span { font-size: var(--texte-s); font-weight: 400; color: var(--texte-2); }
.soir-detail { margin-top: 10px; padding: 10px 12px; background: var(--surface-2); border-radius: var(--rayon); }
.soir-detail h4 { margin: 0 0 6px; }
.soir-liste-simple li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid var(--bord); font-size: var(--texte-s); }
.soir-liste-simple li:first-child { border-top: 0; }
.soir-liste-simple li strong { font-variant-numeric: tabular-nums; white-space: nowrap; }
.soir-acompleter .soir-liste-simple li { display: block; }

/* Écran de relecture et d'envoi. */
.soir-relecture-resume { margin: 0 0 10px; font-weight: 600; }
.soir-relecture-ligne { padding: 10px 0; border-top: 1px solid var(--bord); }
.soir-relecture-ligne:first-child { border-top: 0; }
.soir-relecture-tete { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.soir-relecture-sous { margin: 2px 0; font-size: var(--texte-s); color: var(--texte-2); overflow-wrap: anywhere; }
.soir-texte summary { min-height: var(--cible); display: flex; align-items: center; cursor: pointer; font-size: var(--texte-s); color: var(--teal-700); font-weight: 600; }
.soir-texte-corps { margin: 0 0 8px; padding: 8px 12px; border-left: 3px solid var(--teal); background: var(--surface-2); border-radius: var(--rayon); font-size: var(--texte-s); white-space: pre-line; overflow-wrap: anywhere; }
.soir-edition { width: 100%; margin-top: 6px; font: inherit; font-size: var(--texte-s); }
.soir-motif { margin: 4px 0 0; }
.tag-ok { display: inline-flex; align-items: center; gap: 4px; background: var(--teal-100); color: var(--teal-700); }
.soir-envoyer, .soir-gros { min-height: 52px; font-size: var(--texte-m); }
.soir-pas h3 { margin: 4px 0; font-size: var(--texte-xl); }
.soir-pas-compteur { margin: 0; font-weight: 600; color: var(--texte-2); }
.soir-pas-envoi { display: grid; gap: 8px; margin: 12px 0; }
.soir-pas .soir-gros { display: flex; justify-content: center; align-items: center; gap: 8px; text-decoration: none; }
.soir-fin { font-size: var(--texte-l); font-weight: 600; }

/* Large (bureau) : l'argent et les contacts sur la ligne du nom, les envois à droite du service, des icônes discrètes. */
@media (min-width: 900px) { @media not all and (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse) {
  .soir { --soir-col: 84px; }
  .soir-corps { grid-template-columns: minmax(0, 1fr) auto; column-gap: 14px; }
  .soir-corps > * { grid-column: 1 / -1; }
  .soir-client-tete { grid-column: 1; }
  .soir-pied { order: 0; grid-column: 2; grid-row: 1; margin: 0; gap: 14px; }
  .soir-nom { font-size: var(--texte-s); min-height: 32px; }
  .soir-service { display: grid; grid-template-columns: minmax(0, 1fr) 320px; column-gap: 14px; align-items: start; }
  .soir-service > :not(.soir-envois) { grid-column: 1; }
  .soir-service > .soir-envois { grid-column: 2; grid-row: 1 / span 2; }
  .soir-puce { min-height: 40px; }
  .soir-ico { width: 30px; height: 30px; border-color: transparent; background: none; }
  .soir-relire { flex: 0 1 auto; min-height: 40px; font-size: var(--texte-s); }
} }
/* Hors connexion, le bandeau est posé en bas : la barre d'envoi passe au-dessus de lui. */
@media not all and (min-width: 900px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse) {
  html.synchro-visible:not(.clavier) .soir-barre { bottom: calc(var(--barre-basse, 0px) + var(--haut-synchro, 32px) + 8px); }
}
/* Sans barre d'onglets (la même requête que la coque d'ordinateur de app.css : pas dès 720 px, ni sur un grand téléphone couché). */
@media (min-width: 900px) { @media not all and (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse) {
  .soir-barre { bottom: 12px; }
  html.synchro-visible .soir-barre { bottom: calc(24px + var(--haut-synchro, 32px) + 8px); }
} }
@media (prefers-reduced-motion: reduce) { .soir * { transition: none !important; animation: none !important; } }

.soir-vignette { margin: 6px 0; }
.soir-vignette-img { display: block; width: min(100%, 420px); height: auto; border: 1px solid var(--bord); border-radius: var(--rayon); background: #fff; }
.soir-guider { margin-left: 8px; }
.soir-question { margin: 8px 0; padding: 10px 12px; background: var(--surface-2); border: 1px solid var(--bord-fort); border-radius: var(--rayon); }
.soir-question p { margin: 0 0 8px; }
.soir-plus-tard { margin-top: 16px; }
.soir-plus-tard summary { min-height: var(--cible); display: flex; align-items: center; cursor: pointer; font-weight: 600; }
.soir-vignette-bouton { display: block; padding: 0; min-height: var(--cible); background: transparent; border: 0; cursor: zoom-in; }
.soir-image-grande { display: block; width: 100%; height: auto; }
`;
