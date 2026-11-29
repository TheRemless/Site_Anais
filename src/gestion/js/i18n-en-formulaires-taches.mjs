// Formulaires et tâches (audit du 29.11.2026 : MR-14, MR-15, MV-04) : traductions anglaises, à part.
export const EN_FORMULAIRES_TACHES = {
  "Courses": "Rides",
  "Ajoutez au moins une course.": "Add at least one ride.",
  "Vol, bagages volumineux, demande particulière": "Flight, bulky luggage, special request",
  "Nom de famille": "Last name",
  "Facultatif. Avec l'indicatif du pays.": "Optional. With the country code.",
  "Texte vu par le client. Modifiable.": "Text seen by the client. Editable.",
};

// Libellés de i18n-en.mjs rendus plus justes ici (le texte français ne change pas) : « For » ne disait pas qu'il s'agit de l'échéance.
const CORRIGEES = { "Pour le": "Due date", "Pour le {date}": "Due {date}" };

export function ajouterTraductions(en) {
  for (const [k, v] of Object.entries(EN_FORMULAIRES_TACHES)) if (!(k in en)) en[k] = v;
  Object.assign(en, CORRIGEES);
}
