-- A publication candidate must contain the public status even while its
-- editable source remains a draft or review record.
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
  v_version := encode(digest(p_content_kind||':'||p_collection||':'||p_record_id||':'||clock_timestamp()::text||':'||gen_random_uuid()::text,'sha256'),'hex');
  insert into public.cms_publication_versions(content_kind,collection,record_id,action,candidate_data,content_version,actor_id)
  values(p_content_kind,p_collection,p_record_id,case when p_unpublish then 'unpublish' else 'publish' end,case when p_unpublish then null else v_source end,v_version,p_actor_id)
  returning * into v_row;
  insert into public.cms_publish_jobs(state,trigger,actor_id,publication_version_id,content_version,detail)
  values('staged',case when p_unpublish then 'unpublish' else 'publish' end,p_actor_id,v_row.id,v_version,jsonb_build_object('contentKind',p_content_kind,'collection',p_collection,'id',p_record_id));
  return v_row;
end $$;

create or replace function public.promote_cms_publication(p_version_id uuid,p_actor_id uuid)
returns public.cms_publication_versions
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_row public.cms_publication_versions;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor_id and role='owner') then raise exception 'owner role required'; end if;
  select * into v_row from public.cms_publication_versions where id=p_version_id for update;
  if v_row.id is null then raise exception 'publication version not found'; end if;
  if v_row.state <> 'verified' then raise exception 'only a verified deployment can become live'; end if;
  if v_row.action='unpublish' then
    delete from public.cms_live_snapshots where content_kind=v_row.content_kind and collection=v_row.collection and record_id=v_row.record_id;
  else
    insert into public.cms_live_snapshots(content_kind,collection,record_id,data,content_version,live_at)
    values(v_row.content_kind,v_row.collection,v_row.record_id,v_row.candidate_data,v_row.content_version,now())
    on conflict(content_kind,collection,record_id) do update set data=excluded.data,content_version=excluded.content_version,live_at=excluded.live_at;
  end if;
  update public.cms_publication_versions set state='superseded',updated_at=now()
    where id<>v_row.id and content_kind=v_row.content_kind and collection=v_row.collection and record_id=v_row.record_id and state='live';
  update public.cms_publication_versions set state='live',promoted_at=now(),updated_at=now() where id=v_row.id returning * into v_row;
  update public.cms_publish_jobs set state='live',updated_at=now() where publication_version_id=v_row.id;
  if v_row.content_kind='record' then
    update public.cms_records set
      published_data=v_row.candidate_data,
      status=case when v_row.action='unpublish' then 'draft' else 'published' end,
      published_at=case when v_row.action='unpublish' then null else now() end,
      data=case
        when v_row.action='publish' and data - 'status'=v_row.candidate_data - 'status'
          then jsonb_set(data,'{status}','"published"'::jsonb,true)
        when v_row.action='unpublish' and published_data is not null and data - 'status'=published_data - 'status'
          then jsonb_set(data,'{status}','"draft"'::jsonb,true)
        else data
      end
    where collection=v_row.collection and id=v_row.record_id;
  else
    update public.cms_singletons set published_data=v_row.candidate_data,status=case when v_row.action='unpublish' then 'draft' else 'published' end,published_at=case when v_row.action='unpublish' then null else now() end where key=v_row.record_id;
  end if;
  return v_row;
end $$;

revoke all on function public.stage_cms_publication(text,text,text,uuid,boolean) from public,anon,authenticated;
revoke all on function public.promote_cms_publication(uuid,uuid) from public,anon,authenticated;
grant execute on function public.stage_cms_publication(text,text,text,uuid,boolean) to service_role;
grant execute on function public.promote_cms_publication(uuid,uuid) to service_role;

commit;
