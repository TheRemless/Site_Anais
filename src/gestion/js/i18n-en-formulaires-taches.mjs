// Formulaires et tâches (audit du 29.11.2026 : MR-14, MR-15, MV-04) : traductions anglaises, à part.
export const EN_FORMULAIRES_TACHES = {
  "« {titre} » n'est pas encore enregistrée : réessayez.": "“{titre}” is not saved yet: try again.",
  "Au clavier : Cmd+Z ou Ctrl+Z annule la dernière action tant que « Annuler » est proposé.": "Keyboard: Cmd+Z or Ctrl+Z undoes the last action while “Undo” is offered.",
  "{n} tâches faites.": "{n} tasks done.",
  "{n} tâches remises à faire.": "{n} tasks back to do.",
  "{n} tâches supprimées.": "{n} tasks deleted.",
  "{n} actions sur les tâches.": "{n} task changes.",
  "La tâche « {titre} » n'a pas été ajoutée. {message}": "The task “{titre}” was not added. {message}",
  "Cette tâche a changé ailleurs : rien n'a été écrasé, la liste est mise à jour.": "This task changed elsewhere: nothing was overwritten, the list is updated.",
  "Pas de réponse pour « {titre} » : rien n'est confirmé.": "No answer for “{titre}”: nothing is confirmed.",
  "Seul le client a été enregistré.": "Only the client was saved.",
  "Le dossier n'a pas été créé.": "The file was not created.",
  "Enregistrement en cours.": "Saving.",
  "Pas de réponse pour l'instant. « Réessayer » attend celle de l'envoi en cours : rien n'est créé deux fois.": "No answer yet. “Try again” waits for the one already sent: nothing is created twice.",
  "Impossible de vérifier ce qui a déjà été enregistré : rien n'est créé. Vérifiez le réseau, puis réessayez.": "Cannot check what was already saved, so nothing is created. Check the network, then try again.",
  "Votre rôle ne permet pas cet enregistrement.": "Your role does not allow this to be saved.",
  "Enregistrement refusé. Réessayez, et signalez-le si cela continue.": "Saving was refused. Try again, and report it if it keeps happening.",
  "{n} points à corriger": "{n} things to fix",
  "{n} points à corriger avant de créer": "{n} things to fix before creating",
  "L'enregistrement est long. Gardez cet écran ouvert.": "Saving is taking a while. Keep this screen open.",
  "Saisissez un nombre entier, {min} ou plus.": "Enter a whole number, {min} or more.",
  "Saisissez un nombre, {min} ou plus.": "Enter a number, {min} or more.",
  "Complétez la date, ou videz le champ.": "Complete the date, or clear the field.",
  "Complétez l'heure, ou videz le champ.": "Complete the time, or clear the field.",
  "Choisissez un client dans la liste, ou créez-en un.": "Pick a client from the list, or create one.",
  "Indiquez le nom de famille du client.": "Enter the client's last name.",
  "Connexion impossible : rien de ce que vous avez saisi n'est perdu. Vérifiez le réseau, puis réessayez.": "No connection: nothing you typed is lost. Check the network, then try again.",
  "Courses": "Rides",
  "Ajoutez au moins une course.": "Add at least one ride.",
  "Vol, bagages volumineux, demande particulière": "Flight, bulky luggage, special request",
  "Indiquez la tâche à faire.": "Enter what needs to be done.",
  "Nom de famille": "Last name",
  "Facultatif. Avec l'indicatif du pays.": "Optional. With the country code.",
  "Retirer « {titre} »": "Remove “{titre}”",
  "Texte vu par le client. Modifiable.": "Text seen by the client. Editable.",
  "Le dossier {ref} est créé, mais l'enregistrement s'est interrompu. Ouvrez-le pour le compléter.": "File {ref} was created, but saving was interrupted. Open it to complete it.",
  "Vérification…": "Checking…",
  "Tâche faite.": "Task done.",
  "Tâche remise à faire.": "Task back to do.",
  "Tâche supprimée.": "Task deleted.",
  "La tâche est déjà supprimée.": "The task is already deleted.",
  "Suppression annulée.": "Deletion undone.",
  "Ajout…": "Adding…",
  "Annuler l'action": "Undo",
  // Réservations vides selon le modèle métier (libelles-modele.mjs, R386-15)
  "Aucune réservation. Ajoutez une course au dossier, ou créez-la à la main.": "No reservations. Add a ride to the booking, or create one by hand.",
  "Les réservations se créent depuis la fiche d'un dossier, avec sa course.": "Reservations are created from a booking's page, with its ride.",
  "Les réservations se créent depuis la fiche d'un dossier, avec « Ajouter un service ».": "Reservations are created from a booking's page, with “Add a service”.",
};

// Libellés de i18n-en.mjs rendus plus justes ici (le texte français ne change pas) : « For » ne disait pas qu'il s'agit de l'échéance.
const CORRIGEES = { "Pour le": "Due date", "Pour le {date}": "Due {date}" };
// La suppression d'une tâche ne demande plus confirmation (elle s'annule) : cette question n'a plus d'usage.
const RETIREES = ["Supprimer la tâche « {titre} » ?"];

export function ajouterTraductions(en) {
  for (const [k, v] of Object.entries(EN_FORMULAIRES_TACHES)) if (!(k in en)) en[k] = v;
  Object.assign(en, CORRIGEES);
  for (const k of RETIREES) delete en[k];
}
