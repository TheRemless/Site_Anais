# Second facteur de connexion

Après le mot de passe, la personne saisit un code à six chiffres affiché par une application de son téléphone (Mots de passe sur iPhone, Google Authenticator ou une autre). Migrations 247 (contrôle `verif-second-facteur.mjs`) et 259, qui étend l'obligation d'une agence à certains rôles (contrôle `verif-second-facteur-roles.mjs`).

## Qui doit l'avoir

| Compte | Réglages éteints (état d'arrivée) | Réglage allumé, pendant le délai | Après la date |
|---|---|---|---|
| Éditeur | libre | libre, un bandeau annonce la date | obligatoire |
| Administration d'une organisation qui l'exige | libre | libre, un bandeau annonce la date | obligatoire |
| Personne de cette organisation dont un rôle donne tous les droits, l'accès aux salaires ou à la banque | libre | libre, un bandeau annonce la date | obligatoire |
| Tous les autres (équipe, accès partenaire, autres organisations) | libre | libre | libre |

La règle à dire à une agence : **qui administre, qui a tous les droits, qui voit les salaires ou la banque.**

- Les droits salaires et banque qui obligent sont ceux de la liste des droits sensibles (Administration, **Droits qui alertent l'administration**, migration 256), rangés pour les rôles ou pour les personnes. Liste de départ : `salaires.voir`, `salaires.gerer`, `banque.voir`, `banque.rapprocher`, `banque.regler`. L'éditeur en enlève un : il n'oblige plus. Les autres droits sensibles (exports, journal, WhatsApp, réglages, nets des partenaires, montants) alertent mais n'obligent pas, par décision du 02.12.2026.
- Les rôles se lisent à chaque requête, dans toutes les entreprises de l'organisation. Un rôle donné, élargi, réduit, retiré ou rendu compte dès la requête suivante.
- Le délai ne vaut qu'au moment où l'agence allume l'obligation. Qui reçoit un tel rôle après la date n'ouvre plus Gestion avant d'avoir activé son second facteur, seul, en deux minutes. L'écran le dit à la personne qui donne le rôle avant d'enregistrer (rôle, accès d'une personne, invitation).

Qui a activé son second facteur doit toujours saisir un code, quel que soit son rôle. C'est la base qui le vérifie, pas seulement l'écran.

Un compte qui n'a pas encore saisi son code, ou qui doit encore activer, ne garde que sa propre fiche, l'état de son second facteur et l'activation. Les tables, les fichiers et les fonctions lui sont fermés.

## Où c'est dans l'outil

- **Mon compte**, **Second facteur de connexion** : activer, ajouter un second appareil, retirer un appareil (avec un code), refaire les codes de secours. Un appareil retiré demande le code d'un appareil gardé. Le dernier appareil ne se retire pas tant qu'il est obligatoire.
- **Mon compte**, **Second facteur de l'équipe** (administration et éditeur) : qui est concerné, pour quelle raison et qui ne l'a pas encore activé, le rendre obligatoire avec un délai de 7, 14 ou 30 jours, **Téléphone perdu** pour rétablir une personne. Un compte éditeur sans entreprise trouve les deux sous **Options des organisations**.
- Pour le rendre obligatoire, changer la date ou l'éteindre, il faut avoir activé le sien et saisi son code.

## Téléphone perdu

1. **Un code de secours.** Dix codes sont montrés une seule fois à l'activation. Sur l'écran du code, **Téléphone perdu ? Utiliser un code de secours**. Le code disparaît, les appareils sont retirés, les autres sessions se ferment et la personne active son nouveau téléphone. Les codes restants servent encore.
2. **Une autre personne qui administre l'organisation.** Mon compte, Second facteur de l'équipe, **Téléphone perdu**. Le faire seulement si la personne l'a demandé de vive voix. Dès que le second facteur est obligatoire (délai compris), il faut avoir activé le sien et saisi son code. Ses appareils, ses codes et ses sessions sont effacés, elle se reconnecte avec son mot de passe et en active un nouveau.
3. **L'éditeur**, de la même façon, pour l'administration d'une agence cliente.

Ces gestes s'écrivent au journal et préviennent l'administration et l'éditeur (catégorie de notification « compte ») : appareil activé, codes de secours refaits, code de secours utilisé, retrait par une autre personne, exigence éteinte, date repoussée. La personne concernée est prévenue aussi pour son propre compte. Un même geste répété sur un compte ne prévient qu'une fois par tranche de dix minutes, le journal garde tout. Les sessions du téléphone perdu ne lisent plus rien et ne changent plus rien dès ce moment, même si leur jeton n'a pas expiré. Dès dix codes de secours faux en un jour, la personne, l'administration et l'éditeur sont prévenus, une fois par jour au plus. Tous les dix codes faux, il faut attendre avant d'en essayer un autre : 15 minutes, puis le double, quatre heures au plus. Un bon code passe toujours.

Les codes de secours sont tirés par la base (80 bits chacun) et gardés dans `second_facteur_codes` sous forme d'empreinte SHA-256 avec un sel par code. Personne ne peut les relire. La table ne se lit pas par l'API et ne sort pas dans l'export d'une agence.

### L'éditeur lui-même

À préparer avant d'activer, hors de tout appareil :

- deux appareils activés (le téléphone et une tablette, par exemple) ;
- les dix codes de secours sur papier, rangés ailleurs que les appareils ;
- l'accès au tableau de bord Supabase, protégé par son propre second facteur, dont les codes de récupération sont rangés avec les premiers.

S'il ne reste ni appareil ni code : se connecter au tableau de bord Supabase, ouvrir l'éditeur SQL et remplacer l'adresse. Cette commande efface les appareils, les sessions et les anciens codes de secours. Retirer le facteur depuis la page Users de Supabase laisse les anciens codes valables : jouer alors aussi cette commande.

```sql
select effacer_second_facteur((select id from auth.users where email = 'adresse@exemple.test'));
```

Si l'outil demande encore d'activer et que ce n'est pas possible tout de suite, éteindre l'exigence des comptes éditeur :

```sql
delete from second_facteur_exigences where organisation_id is null;
```

Se connecter avec le mot de passe, activer un nouveau téléphone, refaire les codes, rallumer l'exigence.

## Mise en service

Dans cet ordre. Rien n'est exigé de personne avant l'étape 6.

1. Contrôle en lecture : personne ne doit déjà avoir de facteur et le propriétaire des fonctions doit pouvoir en effacer un. Attendu : `0, true, true, true, true`. Le dernier sert à prévenir quand un appareil est activé : s'il est faux, la migration passe et l'alerte vient des codes de secours.

```sql
select (select count(*) from auth.mfa_factors) as facteurs,
       has_table_privilege('postgres', 'auth.mfa_factors', 'select') and has_table_privilege('postgres', 'auth.mfa_factors', 'delete') as lire_effacer_facteur,
       has_table_privilege('postgres', 'auth.sessions', 'delete') as fermer_session,
       (select rolbypassrls or rolsuper from pg_roles where rolname = 'postgres') as lit_tout,
       has_table_privilege('postgres', 'auth.mfa_factors', 'trigger') as suit_activations;
```

2. Migration 247, puis mise en ligne de l'écran. Avant la migration, l'écran ne propose rien.
3. Essai sur un compte d'essai (ci-dessous).
4. Chacun active le sien : l'éditeur d'abord, avec deux appareils et ses codes, puis chaque administration.
5. Migration 259, après la 247 et la 256, puis son écran. Elle s'arrête sans rien changer si une agence exige déjà le second facteur et qu'une personne nouvellement concernée ne l'a pas activé : donner d'abord un nouveau délai dans cette agence.
6. Allumer l'exigence, avec le délai, une fois que chacun l'a activé.

`retour-259-second-facteur-roles.sql` ramène l'obligation à la seule administration, sans toucher aux appareils ni aux codes. Il se joue avant `retour-247` et `retour-256`. `retour-247-second-facteur.sql` rend la base d'avant. Les facteurs activés restent dans Supabase Auth et l'écran continue de demander le code à qui en a un. Les codes de secours sont effacés : ne pas le jouer une fois que des personnes en ont. Pour un téléphone perdu dans ce cas : `delete from auth.mfa_factors where user_id = …;`.

## Après une restauration

La sauvegarde prend les comptes (`auth.users`, `auth.identities`) et pas les appareils (`auth.mfa_factors`), que seul le service d'authentification connaît. Après une restauration dans une base neuve, plus personne n'a de second facteur. Les réglages « obligatoire » reviennent avec leur date : les comptes concernés entrent avec leur mot de passe et activent tout de suite un appareil avant d'ouvrir l'outil. Prévenir l'équipe, puis faire refaire les codes de secours à chacun.

## Essai sur un vrai projet

Ce que les contrôles en mémoire ne prouvent pas : l'activation auprès de Supabase Auth, le niveau `aal2` dans un vrai jeton, la fermeture des sessions. À jouer sur la base d'essai, avec deux comptes d'administration d'une organisation fictive, A et B.

1. Supabase, Authentication, Multi-Factor : TOTP est sur « Enabled » (valeur d'origine).
2. A active son second facteur en scannant le QR avec un vrai téléphone. Un code faux d'abord : refusé, rien d'activé.
3. Garder les dix codes, recharger la page : le code n'est pas redemandé.
4. Console du navigateur, jeton de la session : `aal` vaut `aal2` et `session_id` est présent.
5. Se déconnecter, se reconnecter : le code est demandé. Recharger sur cet écran : il est toujours demandé.
6. Avec le jeton `aal1` de cet instant, `GET /rest/v1/clients` rend `[]` et `POST /rest/v1/rpc/est_super_admin` rend `false`. Avec le jeton d'après le code : les clients et `true`.
7. Lien de mot de passe pour A : le code est demandé avant le nouveau mot de passe, puis le mot de passe change. Depuis Mon compte, le changer aussi : pas de code redemandé.
8. Ouvrir A sur deux navigateurs, utiliser un code de secours sur le second : l'appareil est retiré et B reçoit l'alerte. Le premier navigateur revient à la connexion à sa lecture suivante, avant même d'activer le nouveau téléphone. Avec son ancien jeton, `clients` rend `[]` et `creer_codes_secours` est refusé.
9. B retire le second facteur de A (**Téléphone perdu**) : `auth.mfa_factors` n'a plus de ligne pour A, le journal et les notifications ont la leur.
10. A active de nouveau et le rend obligatoire. B voit le bandeau et travaille. Dans SQL, `update second_facteur_exigences set exige_le = now()` : B doit activer pour continuer, un employé au rôle ordinaire ne voit rien. Éteindre le réglage, jouer `retour-247`, vérifier que A et B entrent.
11. Temps réel : deux navigateurs sur le compte A, un seul a saisi son code, l'autre est resté sur l'écran du code (abonner son jeton à `demandes_site` depuis la console). Insérer une demande du site : seul le premier la reçoit. Recommencer en abonnant l'autre d'abord.
12. Obligation en vigueur dans l'agence, donner à un employé connecté un rôle avec `banque.voir` : l'avis s'affiche avant d'enregistrer, son outil demande l'activation à la lecture suivante et tout revient une fois le code vérifié. Lui reprendre le rôle avant qu'il active : il travaille de nouveau.
13. Saisir onze codes de secours faux, puis un bon : l'alerte arrive au dixième, le onzième attend, le bon passe.

## Mot de passe

Un nouveau mot de passe a au moins douze caractères et une indication de robustesse s'affiche pendant la saisie. La connexion ne contrôle aucune longueur : un mot de passe existant plus court marche toujours, jusqu'à ce que la personne le change.

Supabase peut refuser les mots de passe connus des listes publiques (Authentication, Policies, « Leaked password protection »). La documentation de Supabase le réserve à l'offre Pro et au-dessus. Ce réglage n'a pas été touché. Les comptes existants restent valables quand on l'allume, d'après la même documentation.

## Fonctions Edge

Les fonctions qui demandent les droits à la base avec le jeton de la personne héritent de la condition sans changement : `invitation` (toutes ses actions passent par `est_super_admin`, `est_plateforme` ou `client_a_reprendre`), `agent`, `assistant`, `banque`, `ameliorations`, `whatsapp-envoi`, `whatsapp-preparer`. `rappels` aussi, pour l'envoi forcé d'un service par une administration connectée (fonction à redéployer après la mise en ligne de la PR). Ses passages planifiés gardent leur secret et la clé de service, sans personne connectée.

## Écrire une migration après celle-ci

- `est_plateforme()`, `est_super_admin()`, `mon_organisation()` et `partenaire_acces_de()` portent `and session_admise()`. Qui les réécrit garde cette condition.
- Une table qui se lit ou s'écrit par le seul identifiant de la personne, ou par tous les connectés, reçoit la politique restrictive « session admise » et le déclencheur `session_admise`.
- Une fonction `security definer` ouverte aux connectés qui ne passe par aucune de ces quatre fonctions appelle `session_admise()`, sauf si elle n'écrit que dans des tables à déclencheur : elle est alors fermée d'office (langue, rappel, présence, téléphone).

`verif-etancheite.mjs` joue chaque table et chaque fonction avec une session non admise et échoue si l'une d'elles répond. `verif-second-facteur.mjs` nomme toute fonction ouverte sans garde.
