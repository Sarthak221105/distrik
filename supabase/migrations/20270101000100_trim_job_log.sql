-- pg_cron writes a row for every run and never removes one: about 80,000 a day here, 973 MB after ten weeks.
-- Nothing in the app reads them, so only the last 3 days are kept, to look into a failed job.

-- Once: empty the table, which gives the space back at once (a delete would not), and put the last 3 days back.
do $$
begin
  set local lock_timeout = '15s';
  lock table cron.job_run_details in access exclusive mode;
  create temp table recent_runs on commit drop as
    select * from cron.job_run_details where start_time >= now() - interval '3 days';
  truncate cron.job_run_details;
  insert into cron.job_run_details select * from recent_runs;
  drop table recent_runs;
end
$$;

-- Then every day at 02:20 IST. runid follows start_time, and rows that never started have no start_time.
select cron.schedule('trim-job-log', '50 20 * * *', $$
  delete from cron.job_run_details
  where runid < (select min(runid) from cron.job_run_details where start_time >= now() - interval '3 days')
$$);
