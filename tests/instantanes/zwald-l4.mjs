// Instantané du lot L4 pour Zwald : jours, débuts de jour, heures du point du soir, numéros de partenaires et montants. Même suite de
// valeurs pour le code d'avant le lot (pris sur origin/master f48c600f, voir zwald-l4-dates-numeros.txt) et pour celui d'après :
// `api` fournit les fonctions de l'une ou l'autre version. Instants et numéros inventés.
export const INSTANTS = [
  "2026-11-12T03:00:00Z", "2026-11-12T16:59:59Z", "2026-11-12T17:00:00Z", "2026-11-12T18:00:00Z", "2026-11-12T22:59:00Z",
  "2026-12-31T16:30:00Z", "2026-12-31T17:00:00Z", "2027-02-28T17:00:00Z", "2027-03-28T01:30:00Z", "2027-10-31T00:30:00Z", "2026-11-29T10:05:00Z",
];
export const NUMEROS = [
  "081-9789025", "0819789025", "081 978 9025", "081.978.9025", "081-978-9025 / 089-123-4567", "+66 81 978 9025", "66819789025",
  "0066819789025", "+41 (0)79 123 45 67", "+49 160 123456", "079 123 45 67", "12345", "", "abc", "075 123 456",
];
export const MONTANTS = [0, 5, 99, 100, 999, 1000, 1234, 12345, 150000, 1500000];

export function lignes(api) {
  const out = [];
  for (const t of INSTANTS) {
    const d = new Date(t);
    out.push(`jour ${t} ${api.jour(d)} | debut ${api.debutJour(d)} | heure ${api.heure(d)} | hm ${api.heureMinute(d)} | court ${api.heureCourte(t)}`);
  }
  for (const n of NUMEROS) out.push(`partenaire «${n}» ${api.partenaire(n)} | client ${api.client(n)}`);
  for (const m of MONTANTS) out.push(`montant ${m} ${api.montant(m, "THB")}`);
  return out.join("\n") + "\n";
}
