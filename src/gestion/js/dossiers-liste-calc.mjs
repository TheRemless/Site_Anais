// Pied de liste et voisins du panneau de la liste des dossiers (refonte, D13 et D16) : chargés à la demande avec le panneau.

// Totaux du pied de liste, par devise (jamais d'addition entre devises). Un dossier annulé ou sans suite compte dans le nombre
// de lignes mais pas dans les sommes : son total n'est plus dû, et son reste est déjà une alerte à part.
const HORS_SOMMES = new Set(["annule", "sans_suite"]);
export function totauxListe(lignes) {
  const parDevise = new Map();
  for (const r of lignes) {
    if (HORS_SOMMES.has(r.statut) || !r.total) continue;
    const devise = r.devise || "";
    const t = parDevise.get(devise) || { devise, total: 0, reste: 0, dossiers: 0 };
    t.total += Number(r.total) || 0;
    t.reste += Number(r.reste) > 0 ? Number(r.reste) : 0;
    t.dossiers += 1;
    parDevise.set(devise, t);
  }
  return [...parDevise.values()].map((t) => ({ ...t, total: Math.round(t.total * 100) / 100, reste: Math.round(t.reste * 100) / 100 }));
}

// Voisin dans la liste affichée (précédent -1, suivant +1) : la liste, pas la base, dicte l'ordre. Renvoie l'id, ou null au bout.
export function voisinDansListe(ids, courant, sens) {
  const i = ids.indexOf(courant);
  if (i < 0) return null;
  const j = i + (sens < 0 ? -1 : 1);
  return j >= 0 && j < ids.length ? ids[j] : null;
}

// ---- Refonte fidèle à la maquette D (07.12.2026) : ce qu'une ligne dense de la liste montre, sans écran -------------------------------

// Ce que la base dit rester à rendre au client (dossier annulé : a_rembourser ; payé au-delà du dû : trop_percu, migration 131).
export const aRendre = (dossier) => Math.round(((Number(dossier && dossier.a_rembourser) || 0) + (Number(dossier && dossier.trop_percu) || 0)) * 100) / 100;

// Le service qui donne sa date à la ligne : le prochain à venir, sinon le premier sans date, sinon le dernier passé. Les services annulés
// ne comptent que pour un dossier annulé (sa ligne garde alors sa date). `services` : les réservations du dossier.
export function serviceRepere(services, ajd, { dossierAnnule = false } = {}) {
  const vivants = (services || []).filter((s) => dossierAnnule || s.statut !== "annule");
  const tries = [...vivants].sort((a, b) => (a.date_service || "9999").localeCompare(b.date_service || "9999") || (a.heure_pickup || "").localeCompare(b.heure_pickup || ""));
  return tries.find((s) => s.date_service && s.date_service >= ajd) || tries.find((s) => !s.date_service) || tries[tries.length - 1] || null;
}

// Les infos d'une ligne : titre (service ou voyage), nombre d'autres services, date et heure qui servent au tri et aux groupes.
export function infosLigne(r, services, ajd, { agence = false, intitule = "" } = {}) {
  const d = r.dossier;
  if (agence) return { titre: intitule, autres: 0, date: d.date_depart || "", heure: "", nbServices: (services || []).length };
  const vivants = (services || []).filter((s) => d.annule || s.statut !== "annule");
  const s = serviceRepere(services, ajd, { dossierAnnule: !!d.annule });
  return { titre: (s && s.libelle) || intitule, autres: Math.max(0, vivants.length - 1), date: (s && s.date_service) || (s ? "" : d.date_depart || ""), heure: (s && s.heure_pickup) || "", nbServices: vivants.length, prix: vivants.reduce((t, x) => t + (Number(x.montant_vente) || 0), 0) };
}

// Ordre « Par date » de la maquette : aujourd'hui et à venir du plus proche au plus loin, puis les dates à fixer, puis le passé du plus
// récent au plus ancien. `cle(x)` → { date, heure }.
export function rangDate({ date, heure }, ajd) {
  if (!date) return [1, ""];
  if (date >= ajd) return [0, `${date} ${heure || ""}`];
  return [2, date];
}
export function compareParDate(a, b, ajd) {
  const [ga, ka] = rangDate(a, ajd);
  const [gb, kb] = rangDate(b, ajd);
  if (ga !== gb) return ga - gb;
  return ga === 2 ? kb.localeCompare(ka) : ka.localeCompare(kb);
}

// Le groupe d'une ligne dans l'ordre par date : « today », « tomorrow », « later », « undated », « past ».
export function trancheDate(date, ajd, demain) {
  if (!date) return "undated";
  if (date === ajd) return "today";
  if (date === demain) return "tomorrow";
  return date > demain ? "later" : "past";
}

// L'état d'argent d'une ligne (le mot à droite du nom, avec sa jauge), du plus urgent au plus calme. `montants` : faux sans le droit de
// voir les chiffres (le mot reste, le montant disparaît). Codes de jauge : solde (plein), partiel (moitié), attente (vide), annule (barré),
// sur_place (point), brouillon (pointillé).
export function etatArgent(r, { taxi = false, enRetard = false } = {}) {
  const rendre = aRendre(r.dossier);
  const ferme = r.statut === "annule" || r.statut === "sans_suite";
  if (taxi) return ferme ? { code: "annule", mot: "annulee", cl: "alerte" } : { code: "", mot: "prix", cl: "encre", montant: r.total || r.surPlace || 0 };
  if (rendre > 0) return { code: ferme ? "annule" : "partiel", mot: "rendre", cl: "alerte", montant: rendre };
  if (ferme) return { code: r.statut, mot: "statut", cl: "doux" };
  if (r.statut === "sur_place") return { code: "sur_place", mot: "statut", cl: "doux" };
  if (r.statut === "brouillon" || r.statut === "devis_envoye") return { code: r.statut === "brouillon" ? "brouillon" : "attente", mot: "statut", cl: r.statut === "brouillon" ? "doux" : "du" };
  // Accepté mais rien de facturé encore (total nul) : le statut seul.
  if (!r.total) return { code: "attente", mot: "statut", cl: "doux" };
  if (r.reste <= 0) return { code: "solde", mot: "solde", cl: "ok" };
  if (enRetard) return { code: "partiel", mot: "retard", cl: "alerte", montant: r.reste };
  return { code: r.recu > 0 ? "partiel" : "attente", mot: "reste", cl: "du", montant: r.reste };
}

// La ligne des totaux de la maquette : reste à payer et à rendre, par devise, sur les dossiers non annulés pour le reste. Taxi : le prix
// des courses non annulées.
export function sommesListe(lignes, { taxi = false } = {}) {
  const parDevise = new Map();
  const de = (devise) => parDevise.get(devise) || parDevise.set(devise, { devise, reste: 0, rendre: 0, prix: 0, surPlace: 0 }).get(devise);
  for (const r of lignes) {
    const t = de(r.devise || "");
    const ferme = r.statut === "annule" || r.statut === "sans_suite";
    t.rendre += aRendre(r.dossier);
    if (ferme) continue;
    // Un devis ou un brouillon n'est pas encore dû : son montant n'entre pas dans le reste à payer.
    if (r.statut !== "brouillon" && r.statut !== "devis_envoye") t.reste += Number(r.reste) > 0 ? Number(r.reste) : 0;
    t.surPlace += Number(r.surPlace) || 0;
    if (taxi) t.prix += Number(r.total) || Number(r.surPlace) || 0;
  }
  const arr = (v) => Math.round(v * 100) / 100;
  return [...parDevise.values()].map((t) => ({ devise: t.devise, reste: arr(t.reste), rendre: arr(t.rendre), prix: arr(t.prix), surPlace: arr(t.surPlace) })).filter((t) => t.reste || t.rendre || t.prix);
}
