-- Gestion : migration 148 (29.11.2026), attribuer une conversation WhatsApp à une personne de l'équipe (lot D, vague 2).
-- À exécuter une seule fois, APRÈS les migrations 146 et 147. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-148-whatsapp-attribution.sql. Vérification : verif-whatsapp-attribution.mjs (Postgres en mémoire).
--
-- Attribution = étiquette, pas cloison (décision du 29.11.2026) : tout le monde qui lit la boîte (whatsapp.lire) voit toutes les conversations ;
-- l'attribution dit seulement qui s'en occupe. Aucune attribution automatique.
-- 1. whatsapp_conversations.assigne_a (personne, peut être vide) et assigne_le. Pas d'écriture directe (droits par colonne de la migration 59) :
--    seulement par whatsapp_attribuer.
-- 2. whatsapp_attribuer(conversation, personne) : droit de répondre dans la conversation (whatsapp_ecrit) ; la ligne est verrouillée (for update) ;
--    la personne choisie doit lire WhatsApp dans l'organisation ; journal (whatsapp_attributions : qui, quand, de qui vers qui) ; événement
--    « whatsapp.conversation_attribuee » par le point de passage unique (whatsapp_signaler, migration 147). Rien ne change si c'est la même personne.
-- 3. whatsapp_equipe() : les personnes de l'organisation qui lisent WhatsApp (pour choisir à qui attribuer), seulement pour qui lit lui-même.
-- Les autres voient le changement en direct : whatsapp_conversations est déjà dans la publication Realtime.
begin;

alter table whatsapp_conversations add column if not exists assigne_a uuid references auth.users (id) on delete set null;
alter table whatsapp_conversations add column if not exists assigne_le timestamptz;
create index if not exists whatsapp_conversations_assigne on whatsapp_conversations (assigne_a) where assigne_a is not null;

create table if not exists whatsapp_attributions (
  id bigint generated always as identity primary key,
  organisation_id uuid not null,
  conversation_id uuid not null references whatsapp_conversations (id) on delete cascade,
  de uuid,
  vers uuid,
  par uuid,
  le timestamptz not null default now()
);
create index if not exists whatsapp_attributions_conversation on whatsapp_attributions (conversation_id, le desc);
alter table whatsapp_attributions enable row level security;
revoke all on whatsapp_attributions from public, anon, authenticated;
grant select on whatsapp_attributions to authenticated;
drop policy if exists "lire le journal des attributions WhatsApp" on whatsapp_attributions;
create policy "lire le journal des attributions WhatsApp" on whatsapp_attributions for select to authenticated
  using (exists (select 1 from whatsapp_conversations c where c.id = conversation_id and whatsapp_lit(c.entite_id, c.organisation_id)));

-- Une autre personne lit-elle WhatsApp dans cette organisation ? (rôle d'une entreprise du numéro avec whatsapp.lire, ou tous droits, ou
-- administratrice générale de l'organisation). Même règle que whatsapp_peut, pour quelqu'un d'autre que soi.
create or replace function whatsapp_lit_pour(p_user uuid, p_org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from profils p
    where p.user_id = p_user and p.actif and p.organisation_id = p_org
      and (p.super_admin or exists (
        select 1 from membres m join roles r on r.id = m.role_id join entites e on e.id = m.entite_id
        where m.user_id = p_user and e.organisation_id = p_org and e.slug in ('secret', 'taxi')
          and ((coalesce(r.tous_droits, false) and r.portee = 'toute') or 'whatsapp.lire' = any(r.permissions))
      ))
  )
$$;
revoke all on function whatsapp_lit_pour(uuid, uuid) from public, anon, authenticated;

create or replace function whatsapp_equipe() returns table (user_id uuid, nom text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.user_id, coalesce(nullif(btrim(p.nom), ''), split_part(coalesce(p.email, ''), '@', 1))
  from profils p
  where mon_organisation() is not null and whatsapp_lit(null, mon_organisation())
    and p.organisation_id = mon_organisation() and whatsapp_lit_pour(p.user_id, mon_organisation())
  order by 2
$$;
revoke all on function whatsapp_equipe() from public, anon;
grant execute on function whatsapp_equipe() to authenticated;

create or replace function whatsapp_attribuer(p_conversation uuid, p_a uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c whatsapp_conversations%rowtype;
begin
  if auth.uid() is null then
    raise exception 'non_connecte' using errcode = '42501';
  end if;
  select * into c from whatsapp_conversations where id = p_conversation for update;
  if c.id is null or not whatsapp_ecrit(c.entite_id, c.organisation_id) then
    raise exception 'droit_manquant' using errcode = '42501';
  end if;
  if p_a is not null and not whatsapp_lit_pour(p_a, c.organisation_id) then
    raise exception 'personne_sans_acces' using errcode = '22023';
  end if;
  if c.assigne_a is not distinct from p_a then
    return jsonb_build_object('id', c.id, 'assigne_a', c.assigne_a, 'assigne_le', c.assigne_le, 'change', false);
  end if;
  update whatsapp_conversations set assigne_a = p_a, assigne_le = case when p_a is null then null else now() end where id = c.id;
  insert into whatsapp_attributions (organisation_id, conversation_id, de, vers, par) values (c.organisation_id, c.id, c.assigne_a, p_a, auth.uid());
  perform whatsapp_signaler('whatsapp.conversation_attribuee', c.organisation_id, c.id, null, jsonb_build_object('de', c.assigne_a, 'vers', p_a, 'par', auth.uid()));
  return jsonb_build_object('id', c.id, 'assigne_a', p_a, 'assigne_le', case when p_a is null then null else now() end, 'change', true);
end
$$;
revoke all on function whatsapp_attribuer(uuid, uuid) from public, anon;
grant execute on function whatsapp_attribuer(uuid, uuid) to authenticated;

commit;
