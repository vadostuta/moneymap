-- Apple Pay capture via an iOS Shortcut, and dedup against bank statement
-- imports. See plans/apple-pay-capture.md.

-- Personal access tokens for /api/ingest/*. Only the sha256 of the token is
-- stored; the plaintext is shown once, when it's created. Each token writes
-- into one wallet.
create table public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  wallet_id uuid not null references public.wallets (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  token_hash text not null unique,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index api_tokens_user_idx on public.api_tokens (user_id);

alter table public.api_tokens enable row level security;

create policy "own api_tokens read" on public.api_tokens
  for select to authenticated using (user_id = auth.uid());

create policy "own api_tokens insert" on public.api_tokens
  for insert to authenticated with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.wallets w
      where w.id = wallet_id and w.user_id = auth.uid()
    )
  );

-- Revoking is the only change a user makes after creation
create policy "own api_tokens revoke" on public.api_tokens
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert on public.api_tokens to authenticated;
grant update (revoked_at) on public.api_tokens to authenticated;
grant all on public.api_tokens to service_role;

-- external_id: the bank's id for this payment (statement reference, or a
--   fingerprint of the statement row when the export has none). Unique per
--   wallet, so importing an overlapping statement twice inserts nothing.
-- reconciled_at: when a statement row confirmed this row. Apple Pay rows start
--   null ("pending") and get matched by amount + date on import.
-- original_amount / original_currency: what Apple Pay reported when it isn't
--   the wallet's currency; `amount` then holds an FX estimate until the bank
--   books the real figure.
alter table public.transactions
  add column external_id text,
  add column reconciled_at timestamptz,
  add column original_amount numeric(15, 2),
  add column original_currency text;

alter table public.transactions
  add constraint transactions_wallet_external_id_key unique (wallet_id, external_id);

create index transactions_pending_apple_pay_idx
  on public.transactions (wallet_id, date)
  where source = 'apple_pay' and reconciled_at is null;

-- Transfers fell through the CASE and set the wallet balance to NULL. Statement
-- imports bring many (currency exchanges, moves between own accounts), so
-- they now leave the balance as it is, as the rest of the app assumes.
create or replace function public.update_wallet_balance() returns trigger
  language plpgsql
  set search_path = public
  as $$
begin
  if TG_OP in ('UPDATE', 'DELETE') then
    update wallets
    set balance = case
      when OLD.type = 'income' then balance - OLD.amount
      when OLD.type = 'expense' then balance + OLD.amount
      else balance
    end
    where id = OLD.wallet_id;
  end if;

  if TG_OP in ('INSERT', 'UPDATE') then
    update wallets
    set balance = case
      when NEW.type = 'income' then balance + NEW.amount
      when NEW.type = 'expense' then balance - NEW.amount
      else balance
    end
    where id = NEW.wallet_id;
    return NEW;
  end if;

  return OLD;
end;
$$;
