-- Retour en arrière de la migration 251 (après retour-253 et retour-252) : le statut n'a plus d'effet, les fonctions reprennent leur
-- définition d'avant. Aucune donnée touchée.
begin;
do $$ begin if to_regprocedure('public.mon_abonnement()') is not null then raise exception 'Jouer d''abord les retours 253 et 252'; end if; end $$;
set local lock_timeout = '4s';

do $do$
declare
  g record;
  t record;
  def text;
begin
  for g in select * from (values
    ('whatsapp_peut_ecrire(uuid)', 'where c.id = p_conversation and whatsapp_ecrit(', 'where c.id = p_conversation and organisation_peut_ecrire(c.organisation_id) and whatsapp_ecrit('),
    ('quota_ia_reserver(uuid,text,uuid,numeric,text)', '  -- Le verrou : la ligne du quota de l''organisation', '  if not organisation_peut_ecrire(p_org) then return jsonb_build_object(''ok'', false, ''raison'', ''option_inactive'', ''option'', case when p_famille = ''banque'' then ''banque'' else ''assistant'' end, ''cause'', ''abonnement''); end if;
  -- Le verrou : la ligne du quota de l''organisation'),
    ('whatsapp_nuit_motif(uuid,timestamptz)', 'if c.telephone is null then motif := ''sans_numero''; return; end if;', 'if c.telephone is null then motif := ''sans_numero''; return; end if;
  if not organisation_peut_ecrire(c.organisation_id) then motif := ''abonnement''; return; end if;'),
    ('partenaire_acces_de(uuid)', 'and pr.actif and not pr.super_admin', 'and organisation_ouverte(pr.organisation_id) and pr.actif and not pr.super_admin'),
    ('site_de_l_origine(text)', 'where s.actif and', 'where organisation_ouverte(s.organisation_id) and s.actif and'),
    ('site_par_id(uuid)', 'where s.actif and', 'where organisation_ouverte(s.organisation_id) and s.actif and')
  ) v(fn, ancre, greffe) loop
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) = 0;
    execute replace(def, g.greffe, g.ancre);
  end loop;
  for t in select tgrelid::regclass::text r, tgname n from pg_trigger where not tgisinternal and tgname in ('a_verrou_abonnement', 'a_verrou_abonnement_ligne') loop
    execute format('drop trigger %I on %s', t.n, t.r);
  end loop;
end
$do$;

create or replace function mon_organisation() returns uuid language sql stable security definer set search_path = public as $$
  select organisation_id from profils where user_id = auth.uid() and actif
$$;
drop trigger if exists organisations_acces_couper on organisations;
drop trigger if exists profils_acces_couper on profils;
drop function if exists organisations_acces_couper();
drop function if exists profils_acces_couper();
alter table profils drop column if exists acces_coupe;
drop policy if exists "abonnement : ajouter un fichier" on storage.objects;
drop policy if exists "abonnement : remplacer un fichier" on storage.objects;
drop policy if exists "abonnement : supprimer un fichier" on storage.objects;
drop function if exists poser_verrou_abonnement();
drop function if exists verrou_abonnement();
drop function if exists verrou_abonnement_exemptions();
drop function if exists organisation_ecrit();
commit;
