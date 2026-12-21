-- 0337: money received never goes past what is owed (an invoice's balance, a project's total). Claimed 21 Dec.
--
-- Owner, 21 Dec: "the size of the project is 1,50,000. Even if you are
-- recording the payment of 1,70,000, it is accepting that. It should not do
-- that." Nothing refused it: the payment form, an invoice's Record payment,
-- + New -> Payment received, the new project's advance and the after-call
-- advance all write received_payments, and only the form for a new invoice
-- checked (in the browser). The balance just floored at zero and the extra
-- money vanished from view.
--
-- One check, on the table every path writes, before the row is saved:
--
--   on an invoice  the paid money on it may not pass the invoice's total
--   on a project   the paid money on it may not pass what the project bills:
--                  its live invoices (GST included) plus the part of its
--                  value no invoice covers yet -- the same parts as
--                  project_outstanding() (0315), so "still owed" and this
--                  check never disagree
--
-- Only 'paid' rows count (0146: pending is a promise). An edit leaves its own
-- old amount out. A project with no value and no invoice has nothing to
-- check against and is let through. A row that changes nothing about money
-- (a note, a file) is never stopped, even on a project that was overpaid
-- before this check. The project row is locked so two taps cannot both pass.
-- The sentence starts "More than is still owed", which the API answers as a
-- 409 with the sentence (lib/attempt.ts). Safe to run twice.

-- 12345678.5 -> "1,23,45,678.50"; whole rupees drop the paise.
create or replace function inr_words(p numeric)
returns text
language sql
immutable
set search_path = public
as $$
  with parts as (
    select trunc(abs(p))::bigint::text as whole,
           round((abs(p) - trunc(abs(p))) * 100)::int as paise
  )
  select '₹' || case when length(whole) > 3
                  then regexp_replace(left(whole, length(whole) - 3), '(\d)(?=(\d{2})+$)', '\1,', 'g') || ',' || right(whole, 3)
                  else whole end
             || case when paise > 0 then '.' || lpad(paise::text, 2, '0') else '' end
    from parts
$$;
grant execute on function inr_words(numeric) to authenticated, service_role;

create or replace function received_payments_not_above_owed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv_total numeric;
  v_on_inv    numeric;
  v_bill      numeric;
  v_on_proj   numeric;
  v_left      numeric;
  v_project   uuid := new.project_id;
begin
  if new.status is distinct from 'paid' then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.status = 'paid'
     and new.amount <= old.amount
     and new.invoice_id is not distinct from old.invoice_id
     and new.project_id is not distinct from old.project_id then
    return new;
  end if;

  -- A payment on an invoice may carry no project of its own (0145).
  if v_project is null and new.invoice_id is not null then
    select project_id into v_project from invoices where id = new.invoice_id;
  end if;
  perform 1 from projects where id = v_project for update;

  if new.invoice_id is not null then
    select coalesce(total, 0) into v_inv_total from invoices where id = new.invoice_id;
    select coalesce(sum(amount), 0) into v_on_inv
      from received_payments
     where invoice_id = new.invoice_id and status = 'paid' and id <> new.id;
    if v_inv_total > 0 and v_on_inv + new.amount > v_inv_total + 0.005 then
      v_left := greatest(0, v_inv_total - v_on_inv);
      raise exception '%', case when v_left > 0
          then format('More than is still owed: only %s is left to receive on this invoice.', inr_words(v_left))
          else 'More than is still owed: this invoice is already fully paid.' end
        using errcode = '23514';
    end if;
  end if;

  with inv as (
    select coalesce(sum(i.total), 0) as total, coalesce(sum(i.tax), 0) as tax
      from invoices i
     where i.project_id = v_project and i.status not in ('draft', 'cancelled')
  )
  select inv.total + greatest(0, coalesce(p.total_cost, 0) - (inv.total - inv.tax))
    into v_bill
    from projects p, inv
   where p.id = v_project;
  if coalesce(v_bill, 0) > 0 then
    select coalesce(sum(received_payments.amount), 0) into v_on_proj
      from received_payments
      left join invoices i on i.id = received_payments.invoice_id
     where coalesce(received_payments.project_id, i.project_id) = v_project
       and received_payments.status = 'paid' and received_payments.id <> new.id;
    if v_on_proj + new.amount > v_bill + 0.005 then
      v_left := greatest(0, v_bill - v_on_proj);
      raise exception '%', case when v_left > 0
          then format('More than is still owed: only %s is left to receive on this project (%s in all).', inr_words(v_left), inr_words(v_bill))
          else format('More than is still owed: this project (%s) is already fully paid.', inr_words(v_bill)) end
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists received_payments_not_above_owed on received_payments;
create trigger received_payments_not_above_owed
  before insert or update of amount, status, invoice_id, project_id on received_payments
  for each row execute function received_payments_not_above_owed();
