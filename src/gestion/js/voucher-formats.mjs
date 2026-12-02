// Formats d'heure et de nombre d'un voucher, par langue (voucher-mots.mjs) : pur, sans dépendance, lu par voucher-langue-calc.mjs et par le message
// qui accompagne le voucher (message-voucher-calc.mjs, qui ne peut pas importer voucher-langue-calc.mjs : cycle avec textes-voucher.mjs).
import { motsDe } from "./voucher-mots.mjs";

export const remplir = (modele, vars) => String(modele).replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? "" : String(vars[k])));

// « 11 am », « 2:30 pm », « 12 pm » (anglais) ; « 11 h », « 14 h 30 » (français). Un texte qui n'est pas une heure (« after the flight ») reste tel quel.
export function heureBooking(texte, langue = "en") {
  const t = String(texte || "").trim();
  const m = /^(\d{1,2})[:h.](\d{2})$/.exec(t) || /^(\d{1,2})$/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return t;
  const f = motsDe(langue).heure;
  const mm = String(min).padStart(2, "0");
  if (f.format === "12h") return remplir(min ? f.minutes : f.pile, { h: h % 12 === 0 ? 12 : h % 12, mm, ampm: h < 12 ? f.matin : f.apres });
  return remplir(min ? f.minutes : f.pile, { h, mm });
}

// Un nombre écrit à la manière de la langue du voucher (« 2 600 », « 2,600 »), l'espace insécable remplacée par une espace.
export const nombreLangue = (n, langue = "en") => {
  const m = motsDe(langue);
  const fixes = m.decimalesFixes && !Number.isInteger(Number(n)) ? 2 : 0;
  return new Intl.NumberFormat(m.locale || "en-US", { minimumFractionDigits: fixes, maximumFractionDigits: 2 }).format(n).replace(/[\u00a0\u202f]/g, " ");
};
