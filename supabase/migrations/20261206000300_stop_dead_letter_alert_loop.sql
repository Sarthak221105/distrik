-- While email is down, dead letter alerts multiplied: an alert email that ran out of retries
-- became a dead letter itself, which emailed every system admin again, and so on. With two or
-- more admins the number of jobs grew each round.
-- A failed 'notifications' job now alerts in the app only, which puts no new job on the queue.
-- Every other queue still alerts by email. Create or replace keeps the existing grants.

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
      left(coalesce(p_error, 'Retries exhausted'), 300), '/system/health', 'dead:' || p_queue || ':' || p_msg_id,
      case when p_queue = 'notifications' then array['in_app'] else array['in_app', 'email'] end);
    return 'archived';
  end if;
  perform pgmq.set_vt(p_queue, p_msg_id, least(3600, (power(2, p_read_ct) * 15)::integer));
  return 'retrying';
end
$$;
