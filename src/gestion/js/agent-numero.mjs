// Le numéro d'un client pour WhatsApp (refonte du 06.12.2026) : un numéro avec son indicatif (« +… » ou « 00… »), jamais deviné. Copie de e164 de whatsapp-voucher-calc.mjs, que
// le Point du soir emploie : l'importer depuis un écran chargé à la demande couperait en deux un morceau du premier écran (budget de vitesse). tests/gestion-agent-numero.test.js
// compare les deux. Un numéro sans indicatif (« 079 123 45 67 ») n'est pas un numéro ici : le message se copie, il ne s'ouvre pas chez un inconnu.
export function numeroWhatsApp(tel) {
  const t = String(tel || "").trim();
  const chiffres = t.replace(/\D/g, "");
  if (/^\+/.test(t)) return chiffres ? `+${chiffres}` : null;
  if (/^00/.test(t)) return chiffres.length > 2 ? `+${chiffres.slice(2)}` : null;
  return null;
}
export const lienMessage = (tel, texte) => {
  const n = numeroWhatsApp(tel);
  return n ? `https://wa.me/${n.replace("+", "")}?text=${encodeURIComponent(texte)}` : "";
};
