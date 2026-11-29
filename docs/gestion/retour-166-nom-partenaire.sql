-- Retour en arrière de la migration 166 (nom lu par le partenaire chauffeur) : partenaire_mon_acces() reprend la forme de la migration 115.
-- Le réglage reglages.valeur.responsable.nom_partenaire reste en place (rien n'est perdu, la 166 rejouée le retrouve). La version de l'outil
-- publiée avec la 166 affiche alors « l'équipe » au partenaire : revenir aussi à la version précédente de l'outil.
-- La langue « fr » posée sur les comptes de Zwald reste : c'est ce que ces comptes lisaient déjà, et rien ne la distingue d'un choix.
begin;

drop function if exists partenaire_mon_acces();
create function partenaire_mon_acces() returns table (partenaire text, contact text, entreprise text, devise text)
language sql stable security definer set search_path = public as $$
  select pa.nom, coalesce(nullif(trim(pa.contact->>'personne'), ''), pa.nom), e.nom, coalesce(nullif(g.valeur->>'devise', ''), 'THB')
  from partenaire_acces_actuel() a
  join partenaires pa on pa.id = a.partenaire_id
  join entites e on e.id = a.entite_id
  join reglages g on g.entite_id = a.entite_id
$$;
revoke all on function partenaire_mon_acces() from public, anon;
grant execute on function partenaire_mon_acces() to authenticated;

commit;
