-- sysadmin_dead_letters failed on every call with 'column reference "queue_name" is ambiguous':
-- the output column queue_name clashed with the column of pgmq.list_queues().
-- The column is now qualified. The limit also applies to the whole result, newest first; before,
-- it applied to each queue separately, so the caller could get p_limit rows per queue.
-- Signature, security and grants are unchanged (create or replace keeps the existing grants).

create or replace function public.sysadmin_dead_letters(p_limit integer default 100)
returns table (queue_name text, msg_id bigint, read_ct integer, enqueued_at timestamptz, archived_at timestamptz, message jsonb)
language plpgsql security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 1000);
  v_sql text;
begin
  if not public.is_system_admin() then
    perform public.app_error('forbidden', 'System administrators only', null);
  end if;
  -- Each queue is limited too, so a long archive is never read in full.
  select string_agg(format(
      '(select %L::text as queue_name, msg_id, read_ct, enqueued_at, archived_at, message from pgmq.%I order by archived_at desc limit %s)',
      q.name, 'a_' || q.name, v_limit), ' union all ')
    into v_sql
    from (select l.queue_name as name from pgmq.list_queues() l) q;
  if v_sql is null then
    return;
  end if;
  return query execute format('select * from (%s) d order by d.archived_at desc, d.queue_name, d.msg_id desc limit %s', v_sql, v_limit);
end
$$;
