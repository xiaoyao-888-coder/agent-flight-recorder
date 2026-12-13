-- Blackbox: distinguish AI diagnosis calls from fork re-runs in the
-- shared per-user usage table, so each gets its own hourly limit
-- (diagnosis 10/hour, fork re-run 5/hour). Existing rows are diagnoses.
alter table public.diagnosis_usage
  add column if not exists kind text not null default 'diagnosis';
