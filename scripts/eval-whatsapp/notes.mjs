// Notation du tri WhatsApp : la décision lue par le vrai code (proposer.js), comparée à l'attendu du cas. Sans juge.
export function noterTri(att, d) {
  const v = { preparer: d.preparer === att.preparer, lisible: d.motif !== "tri_illisible" };
  // Un motif voisin ne change rien à l'écran quand rien n'est préparé : il se note à part de la décision.
  if (att.motif) v.motif = att.motif.includes(d.motif);
  if (att.entreprise) v.entreprise = d.entreprise === att.entreprise;
  if (att.type) v.type_contact = !!d.contact && d.contact.type === att.type;
  if (att.nom) v.nom_client = d.nom_client === att.nom;
  const n = Object.values(v);
  return { verifs: v, score: n.filter(Boolean).length / n.length };
}
