-- pgcrypto may be installed outside public. Use PostgreSQL's built-in SHA-256
-- so this security-definer function works with its restricted search_path.
begin;

create or replace function public.stage_cms_publication(
  p_content_kind text, p_collection text, p_record_id text, p_actor_id uuid, p_unpublish boolean default false
) returns public.cms_publication_versions
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_source jsonb; v_version text; v_row public.cms_publication_versions;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor_id and role='owner') then raise exception 'owner role required'; end if;
  if exists(select 1 from public.cms_publication_versions where state='promotion_uncertain') then raise exception 'publishing is blocked until the uncertain promotion is reconciled'; end if;
  if p_content_kind='singleton' then
    select data into v_source from public.cms_singletons where key=p_record_id for update;
  elsif p_content_kind='record' then
    select data into v_source from public.cms_records where collection=p_collection and id=p_record_id for update;
  else raise exception 'invalid content kind'; end if;
  if v_source is null then raise exception 'content not found'; end if;
  if p_content_kind='record' and not p_unpublish then
    v_source:=jsonb_set(v_source,'{status}','"published"'::jsonb,true);
  end if;
  v_version := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    p_content_kind||':'||p_collection||':'||p_record_id||':'||clock_timestamp()::text||':'||gen_random_uuid()::text,
    'UTF8'
  )),'hex');
  insert into public.cms_publication_versions(content_kind,collection,record_id,action,candidate_data,content_version,actor_id)
  values(p_content_kind,p_collection,p_record_id,case when p_unpublish then 'unpublish' else 'publish' end,case when p_unpublish then null else v_source end,v_version,p_actor_id)
  returning * into v_row;
  insert into public.cms_publish_jobs(state,trigger,actor_id,publication_version_id,content_version,detail)
  values('staged',case when p_unpublish then 'unpublish' else 'publish' end,p_actor_id,v_row.id,v_version,jsonb_build_object('contentKind',p_content_kind,'collection',p_collection,'id',p_record_id));
  return v_row;
end $$;

revoke all on function public.stage_cms_publication(text,text,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.stage_cms_publication(text,text,text,uuid,boolean) to service_role;

commit;
