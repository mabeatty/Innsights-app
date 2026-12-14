-- A third, optional approval step: the Project Coordinator.
alter table public.project_approvers drop constraint if exists project_approvers_role_check;
alter table public.project_approvers add constraint project_approvers_role_check
  check (role in ('project_manager', 'treasury', 'project_lead', 'project_coordinator'));
alter table public.invoice_approvals drop constraint if exists invoice_approvals_approver_role_check;
alter table public.invoice_approvals add constraint invoice_approvals_approver_role_check
  check (approver_role in ('project_manager', 'treasury', 'project_lead', 'project_coordinator'));
