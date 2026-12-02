-- Retour en arrière de la migration 247 : la base ne demande plus le second facteur à personne, une session aal1 suffit de nouveau pour tous.
-- Les réglages et les codes de secours hachés sont effacés ; le journal garde ses lignes. Les facteurs activés restent dans le service
-- d'authentification : l'écran de connexion demande encore le code à qui en a un, sans code de secours. Pour un téléphone perdu, l'éditeur retire
-- alors le facteur dans Supabase, Authentication, Users (docs/gestion/second-facteur.md).
begin;
set local lock_timeout = '4s';

do $$
declare
  p record;
begin
  for p in select tablename from pg_policies where schemaname = 'public' and policyname = 'session admise' loop
    execute format('drop policy "session admise" on %I', p.tablename);
  end loop;
  for p in select tgrelid::regclass as t from pg_trigger where tgname = 'session_admise' and not tgisinternal loop
    execute format('drop trigger session_admise on %s', p.t);
  end loop;
end
$$;

-- La condition sort des quatre fonctions où elle a été greffée ; le reste de leur définition ne bouge pas.
do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('est_plateforme()', ' and session_admise()', ''),
    ('est_super_admin()', ' and session_admise()', ''),
    ('mon_organisation()', ' and session_admise()', ''),
    ('partenaire_acces_de(uuid)', ' and session_admise()', '')) v(fn, greffe, rien)
  loop
    def := pg_get_functiondef(to_regprocedure('public.' || g.fn));
    if coalesce(position(g.greffe in def), 0) > 0 then execute replace(def, g.greffe, g.rien); end if;
  end loop;
end
$do$;

-- Le déclencheur sur la table du service d'authentification part avec sa fonction : seul le propriétaire de la table pourrait l'enlever autrement.
drop function if exists suivre_facteur() cascade;
drop function if exists second_facteur_equipe(uuid);
drop function if exists regler_second_facteur(uuid, boolean, integer);
drop function if exists retirer_second_facteur(uuid);
drop function if exists utiliser_code_secours(text);
drop function if exists creer_codes_secours();
drop function if exists mon_second_facteur();
drop function if exists effacer_second_facteur(uuid, uuid, boolean);
drop function if exists alerter_second_facteur(uuid, text, uuid, uuid[], boolean);
drop function if exists noter_second_facteur(uuid, uuid, text, jsonb);
drop function if exists garder_session_admise();
drop function if exists session_admise();
drop function if exists session_admise_lue();
drop function if exists session_fermee(uuid);
drop function if exists second_facteur_date(uuid);
drop function if exists second_facteur_actif(uuid);
drop function if exists niveau_session();
drop table if exists second_facteur_revocations;
drop table if exists second_facteur_codes;
drop table if exists second_facteur_exigences;

commit;
