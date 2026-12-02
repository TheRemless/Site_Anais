// Tableaux Markdown du banc de mesure : un relevé seul, ou avant et après.
const n = (x, d = 0) => (typeof x === "number" ? x.toFixed(d).replace(".", ",") : "");
const COLONNES = {
  ouverture: [["Première peinture (ms)", "premierePeinture"], ["Affichage utile (ms)", "affichageUtile"], ["Interactif (ms)", "interactif"], ["Plus longue tâche (ms)", "tacheLongue"], ["Blocage (ms)", "blocage"], ["Requêtes", "requetes"], ["Requêtes base", "requetesBase"], ["Total (Ko)", "total"], ["JS (Ko)", "js"], ["CSS (Ko)", "css"], ["Polices (Ko)", "polices"], ["Images (Ko)", "images"], ["Base (Ko)", "base"], ["Décalage", "cls", 3]],
  ecrans: [["Affichage utile (ms)", "affichageUtile"], ["Interactif (ms)", "interactif"], ["Plus longue tâche (ms)", "tacheLongue"], ["Rouvert (ms)", "revisite"], ["Requêtes", "requetes"], ["Total (Ko)", "total"], ["JS (Ko)", "js"], ["Images (Ko)", "images"], ["Nœuds", "noeuds"], ["Décalage", "cls", 3], ["Nœuds, 500 lignes", "noeudsDeplies"], ["Afficher plus (ms)", "deplier"], ["Images par seconde", "ips"], ["Pire image (ms)", "imageMax"], ["Pire lettre (ms)", "frappe"]],
};
const cellule = (a, b, d) => {
  if (b === undefined) return n(a, d);
  if (typeof a !== "number" || typeof b !== "number") return n(b, d);
  const ecart = a ? Math.round(((b - a) / a) * 100) : 0;
  return n(a, d) === n(b, d) ? n(a, d) : `${n(a, d)} → ${n(b, d)}${Math.abs(ecart) >= 5 ? ` (${ecart > 0 ? "+" : "-"}${Math.abs(ecart)} %)` : ""}`;
};
export function tableau(avant, apres) {
  const l = [];
  for (const [partie, cols] of Object.entries(COLONNES)) {
    const noms = Object.keys(avant[partie] || {});
    if (!noms.length) continue;
    l.push(`| ${partie === "ouverture" ? "Ouverture" : "Écran"} | ${cols.map((c) => c[0]).join(" | ")} |`, `|---|${cols.map(() => "--:").join("|")}|`);
    for (const nom of noms) l.push(`| ${nom} | ${cols.map(([, k, d]) => cellule(avant[partie][nom][k], apres ? (apres[partie][nom] || {})[k] ?? null : undefined, d)).join(" | ")} |`);
    l.push("");
  }
  if (avant.memoire) {
    l.push("| Mémoire | Tas JS (Mo) | Nœuds | Écouteurs |", "|---|--:|--:|--:|");
    for (const [nom, k] of [["À l'ouverture", "depart"], ["Après 10 changements d'écran", "apres10"], ["Après 20", "apres20"]]) l.push(`| ${nom} | ${[["tasMo", 1], ["noeuds", 0], ["ecouteurs", 0]].map(([c, d]) => cellule(avant.memoire[k][c], apres && apres.memoire ? apres.memoire[k][c] : undefined, d)).join(" | ")} |`);
  }
  return l.join("\n");
}
