-- Core CMS tables from migrations 001 and 002 need explicit Data API grants.
-- The secret key is used only by server-side code after its own auth checks.
-- Do not grant these tables to anon or authenticated.
grant usage on schema public to service_role;
grant select on table public.admin_profiles to service_role;
grant select, insert, update, delete on table
  public.cms_singletons,
  public.cms_records,
  public.cms_revisions,
  public.cms_redirects,
  public.cms_audit_log,
  public.cms_publish_jobs,
  public.cms_live_snapshots,
  public.cms_publication_versions,
  public.cms_rate_limits
to service_role;

-- The initial migration revoked public function execution without explicitly
-- restoring it to the server role.
grant execute on function public.virsapur_media_referenced(text) to service_role;
