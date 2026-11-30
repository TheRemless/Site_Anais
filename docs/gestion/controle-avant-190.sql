-- Contrôle en lecture seule, OBLIGATOIRE avant la migration 190 et le nouvel écran du lot L7 (relecture R394-03). Ne modifie rien.
-- Une ligne par entreprise, avec ce que le nouvel écran lit. Résultat attendu, sinon s'arrêter et corriger les réglages avant :
--   * entreprise sur mesure (ZTP) : cgv_url rempli, ou phrase_cgv écrite à la main ;      sinon ses devis perdent la phrase des CGV ;
--   * entreprises hors sur mesure (Secret, Taxi) : devise remplie (THB) ;                  sinon « THB » disparaît des vouchers et messages ;
--   * Secret et Taxi : photo (voucher_bandeau) ou logo ;                                    sinon la bande du haut de la booking se réduit ;
--   * Secret et Taxi : WhatsApp (voucher_whatsapp ou telephone) ou e-mail de voucher ;      sinon le bloc « CONTACT US » disparaît ;
--   * Secret et Taxi : lieu « Koh Lanta » ;                                                 sinon la lecture des demandes perd Lanta sous-entendu.
select o.nom as organisation, e.nom as entreprise,
       coalesce(nullif(r.valeur ->> 'fonctionnement', ''), 'sur_mesure') as fonctionnement,
       nullif(btrim(r.valeur #>> '{conditions,cgv_url}'), '') as cgv_url,
       left(nullif(btrim(r.valeur #>> '{libelles,cgv}'), ''), 60) as phrase_cgv,
       nullif(btrim(r.valeur ->> 'devise'), '') as devise,
       nullif(r.valeur #>> '{voucher,bandeau}', '') is not null as voucher_bandeau,
       nullif(r.valeur #>> '{apparence,logo}', '') is not null as logo,
       coalesce(nullif(r.valeur #>> '{voucher,whatsapp}', ''), nullif(r.valeur #>> '{emetteur,telephone}', '')) is not null as whatsapp,
       nullif(r.valeur #>> '{voucher,email}', '') is not null as email,
       r.valeur #>> '{assistant_voix,lieu}' as lieu,
       jsonb_typeof(r.valeur -> 'documents') = 'object' as deja_reprise
  from reglages r join entites e on e.id = r.entite_id left join organisations o on o.id = e.organisation_id
 order by o.nom, e.nom;
