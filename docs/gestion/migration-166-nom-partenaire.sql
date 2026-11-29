-- Gestion : migration 166 (29.11.2026), le nom que le partenaire chauffeur lit sur son écran (« commission à payer à … ») et la langue
-- des comptes de Zwald qui n'en avaient pas.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise : sans elle, son écran dit « l'équipe ». Rejouable.
-- Retour en arrière : retour-166-nom-partenaire.sql.
--
-- Le nom était écrit dans le code. Il devient un réglage de l'entreprise, reglages.valeur.responsable.nom_partenaire (migration 44 : la
-- personne responsable), distinct de `prenom` et `prenom_th` qui servent aux écrans de l'équipe. Vide par défaut : l'écran dit « l'équipe ».
-- Reprise : « Nani » pour l'entreprise en mode taxi de Zwald, la seule à avoir un écran partenaire (partenaire_acces_actuel() exige le mode
-- taxi, migration 115 : une entreprise d'excursions n'en a pas). Une valeur déjà écrite, même vide, n'est jamais remplacée.
--
-- partenaire_mon_acces() rend en plus ce seul nom (`destinataire`) : ni réglage entier, ni net. Après cette migration, rejouer la 115 seule
-- échoue sur cette fonction (son type de retour a changé) : exécuter d'abord le retour de la 166, puis la 115, puis la 166.

begin;

-- Reprise de Zwald, un seul bloc. 1. « Nani » pour son entreprise taxi.
-- 2. La langue : un compte sans langue enregistrée lisait le français ; l'outil prend désormais la langue de l'appareil, sinon l'anglais.
-- Le français est donc écrit sur ces comptes de Zwald (et d'elle seule). Une langue déjà choisie n'est jamais remplacée.
-- Rejouée plus tard, elle écrit aussi « fr » sur un compte de Zwald repassé entre-temps à « Celle de son navigateur » (langue vide).
do $$
declare
  zwald constant uuid := '00000000-0000-0000-0000-00000000a000'; -- code-en-dur: reprise Zwald
begin
  update reglages g
  set valeur = jsonb_set(g.valeur, '{responsable}', coalesce(nullif(g.valeur->'responsable', 'null'::jsonb), '{}'::jsonb) || jsonb_build_object('nom_partenaire', 'Nani'))
  from entites e
  where e.id = g.entite_id
    and e.organisation_id = zwald
    and g.valeur->>'fonctionnement' = 'taxi'
    and not coalesce(g.valeur->'responsable' ? 'nom_partenaire', false);

  update profils set langue = 'fr' where organisation_id = zwald and langue is null;
end $$;

drop function if exists partenaire_mon_acces();
create function partenaire_mon_acces() returns table (partenaire text, contact text, entreprise text, devise text, destinataire text)
language sql stable security definer set search_path = public as $$
  select pa.nom, coalesce(nullif(trim(pa.contact->>'personne'), ''), pa.nom), e.nom, coalesce(nullif(g.valeur->>'devise', ''), 'THB'),
    left(trim(coalesce(g.valeur->'responsable'->>'nom_partenaire', '')), 60)
  from partenaire_acces_actuel() a
  join partenaires pa on pa.id = a.partenaire_id
  join entites e on e.id = a.entite_id
  join reglages g on g.entite_id = a.entite_id
$$;
revoke all on function partenaire_mon_acces() from public, anon;
grant execute on function partenaire_mon_acces() to authenticated;

commit;
