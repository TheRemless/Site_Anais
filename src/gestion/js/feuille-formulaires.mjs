// La feuille de style des formulaires et des tâches, chargée une seule fois par les modules qui s'en servent (app.css n'est pas touchée).
// L'adresse est relative à la page, comme dans index.html : le regroupement du build déplace les modules, pas les feuilles de style.
if (typeof document !== "undefined" && document.head && !document.getElementById("css-formulaires-taches")) {
  const lien = document.createElement("link");
  lien.id = "css-formulaires-taches";
  lien.rel = "stylesheet";
  lien.href = "css/formulaires-taches.css";
  document.head.append(lien);
}
