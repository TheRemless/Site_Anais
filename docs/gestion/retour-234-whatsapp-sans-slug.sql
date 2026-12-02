-- Retour de la migration 234 (WhatsApp sans nom d'entreprise écrit). À passer AVANT retour-233. Rejouable : un second passage ne fait rien.
-- Rend chaque fonction et contrainte telle qu'elle était avant la 234, au caractère près : leur texte a été gardé par la 234 dans
-- gestion_retours.whatsapp_l10_avant (verif-whatsapp-comptes.mjs compare les empreintes de pg_get_functiondef, des contraintes et des politiques).
-- Refusé si des données écrites depuis ne tiennent plus dans les anciennes contraintes (une proposition ou un type d'une entreprise hors de
-- l'ancienne liste, chez une agence autre que Zwald) : la contrainte d'avant échoue, rien n'est changé.
-- L'ancien code des fonctions edge marche avec l'un et l'autre état (voir le tableau des combinaisons de la PR).
begin;

do $$
declare
  r record;
  ancienne text;
begin
  if to_regclass('gestion_retours.whatsapp_l10_avant') is null then
    raise notice 'Retour 234 : rien à rendre (migration 234 absente ou déjà retirée).';
    return;
  end if;
  select definition into ancienne from gestion_retours.whatsapp_l10_avant where objet = 'valeur:type_source';

  -- Entreprise proposée : le déclencheur, la colonne de référence ; la liste fermée d'avant.
  drop trigger if exists whatsapp_proposition_entreprise on whatsapp_propositions;
  drop function if exists whatsapp_proposition_entreprise();
  alter table whatsapp_propositions drop column if exists entreprise_proposee_id;
  for r in select * from gestion_retours.whatsapp_l10_avant where objet = 'whatsapp_propositions_entreprise_proposee_check' loop
    alter table whatsapp_propositions drop constraint if exists whatsapp_propositions_entreprise_proposee_check;
    execute 'alter table whatsapp_propositions add constraint whatsapp_propositions_entreprise_proposee_check ' || r.definition;
  end loop;

  -- type_source : la valeur d'avant, la contrainte d'avant.
  drop trigger if exists whatsapp_type_source_valeur on whatsapp_conversations;
  drop function if exists whatsapp_type_source_valeur();
  if ancienne is not null then
    alter table whatsapp_conversations drop constraint if exists whatsapp_conversations_type_source_check;
    alter table whatsapp_conversations disable trigger whatsapp_type_source;
    update whatsapp_conversations set type_source = ancienne where type_source = 'equipe';
    alter table whatsapp_conversations enable trigger whatsapp_type_source;
    execute 'alter table whatsapp_conversations add constraint whatsapp_conversations_type_source_check '
      || (select definition from gestion_retours.whatsapp_l10_avant where objet = 'whatsapp_conversations_type_source_check');
  end if;

  -- Les fonctions d'avant, telles quelles (create or replace : propriétaire et droits gardés).
  for r in select * from gestion_retours.whatsapp_l10_avant where genre = 'fonction' order by objet loop
    execute r.definition;
  end loop;
end
$$;

drop function if exists whatsapp_cle_horaire(timestamptz, time, time, text);
drop function if exists whatsapp_fuseau(uuid);
drop function if exists entites_whatsapp(uuid);
drop function if exists est_entite_whatsapp(uuid);
drop table if exists gestion_retours.whatsapp_l10_avant;
-- Le schéma ne sert qu'aux retours : retiré s'il est vide.
do $$ begin if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'gestion_retours') then execute 'drop schema if exists gestion_retours'; end if; end $$;

commit;
