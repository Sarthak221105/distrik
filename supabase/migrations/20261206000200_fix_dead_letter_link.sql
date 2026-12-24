-- The alert for a job that ran out of retries linked to /system/jobs, a page that does not exist.
-- Dead letters are listed on /system/health. The web app redirects the old link, so alerts that
-- were already sent work too. Only the link changes; create or replace keeps the existing grants.

create or replace function public.queue_retry(p_queue text, p_msg_id bigint, p_read_ct integer, p_error text default null,
                                              p_max_attempts integer default 5)
returns text
language plpgsql security definer
set search_path = public
as $$
begin
  if p_read_ct >= p_max_attempts then
    perform pgmq.archive(p_queue, p_msg_id);
    perform public.notify_users(null, public.sysadmin_users(), 'dead_letter', 'Dead letter in ' || p_queue,
      left(coalesce(p_error, 'Retries exhausted'), 300), '/system/health', 'dead:' || p_queue || ':' || p_msg_id, '{in_app,email}');
    return 'archived';
  end if;
  perform pgmq.set_vt(p_queue, p_msg_id, least(3600, (power(2, p_read_ct) * 15)::integer));
  return 'retrying';
end
$$;
