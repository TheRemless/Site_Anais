// Historique des commissions (07.12.2026) : toutes les courses d'une entreprise payées sur place, avec l'état de leur commission, sans limite de durée.
// Demande de Jérémy : « J'ai du mal à voir les commissions passées de VIP Taxi Lanta. » Avant, « Reçues » s'arrêtait à 90 jours dans À encaisser et la carte
// « Hier » de l'accueil à 14 jours. Rien ici ne touche à l'écran ni à la base : la vue (views/commissions.mjs) appelle ces fonctions.
// Règle de l'outil : chaque total affiché est la somme de la liste affichée, jamais celle d'un autre ensemble.
import { arrondi, commissionNulle } from "./calc.mjs";
import { normaliser } from "./mobile-calc.mjs";

const nombre = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

// Les états, dans l'ordre où on les traite. « aucune » : la commission saisie est 0, il n'y a rien à recevoir.
export const ETATS = ["a_demander", "demandee", "recue", "prevue", "aucune"];
export const ORDRE_ETAT = Object.fromEntries(ETATS.map((e, i) => [e, i]));

// Une ligne par service payé sur place, service annulé ou dossier écarté exclus.
//   a_demander : le service est passé et aucune commission n'est saisie
//   demandee   : une commission est annoncée (ou un versement partiel reçu), la réception n'est pas datée
//   recue      : la réception est datée et quelque chose a été reçu (réglée, éventuellement soldée avec un écart)
//   prevue     : le service est du jour, à venir ou sans date (comme dans À encaisser, où un service sans date reste « à venir »)
//   aucune     : commission à 0, ou soldée par une correction sans rien de reçu (comme recuesParPartenaire, qui l'écarte des reçues)
// `netDe(r)` : la ligne privée de la réservation ou null. `ajd` : la date du jour (AAAA-MM-JJ).
export function lignesCommissions(reservations, netDe, { ecartees = new Set(), ajd = "" } = {}) {
  const lignes = [];
  for (const r of reservations || []) {
    if (!r.paye_sur_place || r.statut === "annule" || ecartees.has(r.dossier_id)) continue;
    const n = netDe(r) || {};
    const prevue = nombre(n.commission_prevue);
    const recu = nombre(n.commission_recue) || 0;
    const recueLe = n.commission_recue_le || null;
    let etat;
    if (recueLe) etat = n.commission_soldee_par_correction && !(recu > 0) ? "aucune" : "recue";
    else if (commissionNulle(n)) etat = "aucune";
    else if (!r.date_service || (ajd && r.date_service >= ajd)) etat = "prevue";
    else if (prevue === null) etat = "a_demander";
    else etat = "demandee";
    lignes.push({
      cle: r.id,
      reservation: r,
      dossier_id: r.dossier_id,
      date: r.date_service || "",
      etat,
      prevue,
      recu: arrondi(recu),
      // Ce qui reste à recevoir, comme À encaisser : la commission saisie moins le déjà reçu, y compris sur un service du jour ou à venir ; rien une fois
      // la réception datée, rien sans commission saisie.
      reste: etat === "demandee" || (etat === "prevue" && prevue !== null) ? arrondi(Math.max(0, (prevue || 0) - recu)) : 0,
      recueLe,
      partielLe: n.commission_partielle_le || null,
      demandeLe: (r.details && r.details.commission_demandee_le) || null,
      motif: n.commission_ecart_motif || null,
    });
  }
  return lignes;
}

// Ce que la ligne compte comme « reçu » et comme « attendu » : les deux totaux de l'écran et du mois.
export const montantRecu = (l) => l.recu;
export const montantAttendu = (l) => l.reste;

// Le mois d'une date (AAAA-MM).
// Une course sans date a le mois vide : elle compte dans « Tous les mois » et dans un total « Sans date », jamais dans un mois.
export const moisDe = (date) => String(date || "").slice(0, 7);

// Les mois présents, du plus récent au plus ancien, avec le nombre de lignes.
export function moisPresents(lignes) {
  const m = new Map();
  for (const l of lignes) m.set(moisDe(l.date), (m.get(moisDe(l.date)) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([mois, n]) => ({ mois, n }));
}

// Recherche, état et mois. `texteDe(ligne)` : le texte où chercher (client, course, référence, lieu). Les accents et les majuscules ne comptent pas ;
// chaque mot tapé doit se retrouver, dans n'importe quel ordre.
export function filtrerCommissions(lignes, { recherche = "", etat = "", mois = "", texteDe = () => "" } = {}) {
  const mots = normaliser(recherche).toLowerCase().split(/\s+/).filter(Boolean);
  return lignes.filter((l) => {
    if (etat && l.etat !== etat) return false;
    if (mois && moisDe(l.date) !== mois) return false;
    if (!mots.length) return true;
    const texte = normaliser(texteDe(l)).toLowerCase();
    return mots.every((m) => texte.includes(m));
  });
}

// Le nombre de lignes par état, pour les puces. À calculer sur la recherche et le mois, pas sur l'état lui-même : une puce annonce ce qu'elle montrerait.
export function comptesParEtat(lignes) {
  const c = { toutes: lignes.length };
  for (const e of ETATS) c[e] = 0;
  for (const l of lignes) c[l.etat]++;
  return c;
}

// Les totaux d'une liste : ce qui est arrivé et ce qui est encore attendu.
export function totauxCommissions(lignes) {
  let recu = 0;
  let attendu = 0;
  for (const l of lignes) {
    recu += montantRecu(l);
    attendu += montantAttendu(l);
  }
  return { n: lignes.length, recu: arrondi(recu), attendu: arrondi(attendu) };
}

// Les totaux mois par mois d'une liste, du plus récent au plus ancien. La somme des mois égale `totauxCommissions` de la même liste.
export function totauxParMois(lignes) {
  const m = new Map();
  for (const l of lignes) {
    const k = moisDe(l.date);
    m.set(k, [...(m.get(k) || []), l]);
  }
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([mois, l]) => ({ mois, ...totauxCommissions(l) }));
}
