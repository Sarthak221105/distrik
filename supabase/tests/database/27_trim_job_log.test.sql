begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(5);

select is((select schedule from cron.job where jobname = 'trim-job-log' and active), '50 20 * * *', 'the log of scheduled runs is trimmed once a day');

truncate cron.job_run_details;
insert into cron.job_run_details (jobid, runid, status, start_time) values
  (1, 1, 'succeeded', now() - interval '10 days'), (1, 2, 'starting', null), (1, 3, 'failed', now() - interval '73 hours'),
  (1, 4, 'failed', now() - interval '71 hours'), (1, 5, 'starting', null), (1, 6, 'succeeded', now());
do $$ begin execute (select command from cron.job where jobname = 'trim-job-log'); end $$;
select results_eq('select runid from cron.job_run_details order by runid', array[4, 5, 6]::bigint[], 'only the last 3 days stay, with runs that have not started yet');

do $$ begin execute (select command from cron.job where jobname = 'trim-job-log'); end $$;
select is((select count(*)::int from cron.job_run_details), 3, 'a second run removes nothing more');

truncate cron.job_run_details;
select lives_ok((select command from cron.job where jobname = 'trim-job-log'), 'an empty log is fine');

insert into cron.job_run_details (jobid, runid, status, start_time) values (1, 1, 'succeeded', now() - interval '10 days');
do $$ begin execute (select command from cron.job where jobname = 'trim-job-log'); end $$;
select is((select count(*)::int from cron.job_run_details), 1, 'with no run in 3 days, nothing is removed until the jobs run again');

select * from finish();
rollback;
