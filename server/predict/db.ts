import { SQL } from 'bun'
import { CONFIG } from './config'

if (!CONFIG.databaseUrl) {
  console.error('[predict] DATABASE_URL is not set. Start the Postgres container and add DATABASE_URL to .env.')
  process.exit(1)
}

export const sql = new SQL(CONFIG.databaseUrl)

/** Creates the Predict.live tables. Every table is prefixed predict_ and nothing outside that prefix is touched. */
export async function migrate(): Promise<void> {
  await sql.unsafe(`
    create table if not exists predict_users (
      address text primary key,
      balance bigint not null check (balance >= 0),
      created_at timestamptz not null default now(),
      last_refill_at timestamptz
    );

    create table if not exists predict_nonces (
      nonce text primary key,
      address text not null,
      expires_at timestamptz not null,
      used boolean not null default false
    );

    create table if not exists predict_sessions (
      token_hash text primary key,
      address text not null,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null
    );

    create table if not exists predict_ticks (
      id bigserial primary key,
      asset text not null,
      ts timestamptz not null,
      price numeric(20, 8) not null,
      source text not null,
      ok boolean not null
    );
    create index if not exists predict_ticks_asset_ts on predict_ticks (asset, ts desc);

    create table if not exists predict_feed_status (
      source text primary key,
      ok boolean not null,
      last_ok_at timestamptz,
      last_error text,
      last_error_at timestamptz,
      updated_at timestamptz not null default now()
    );

    create table if not exists predict_settings (
      key text primary key,
      value text not null,
      updated_at timestamptz not null default now()
    );

    create table if not exists predict_rounds (
      id bigserial primary key,
      asset text not null,
      duration_s int not null,
      idx bigint not null,
      opens_at timestamptz not null,
      locks_at timestamptz not null,
      ends_at timestamptz not null,
      created_at timestamptz not null default now(),
      status text not null check (status in ('open', 'locked', 'settled', 'void')),
      entry_price numeric(20, 8),
      entry_ts timestamptz,
      exit_price numeric(20, 8),
      exit_ts timestamptz,
      outcome text check (outcome in ('UP', 'DOWN', 'TIE')),
      pool_up bigint not null default 0,
      pool_down bigint not null default 0,
      bets_up int not null default 0,
      bets_down int not null default 0,
      fee_taken bigint not null default 0,
      void_reason text,
      locked_at timestamptz,
      settled_at timestamptz,
      unique (asset, duration_s, idx)
    );
    create index if not exists predict_rounds_status on predict_rounds (status, locks_at);

    create table if not exists predict_predictions (
      id bigserial primary key,
      round_id bigint not null references predict_rounds (id),
      address text not null,
      side text not null check (side in ('UP', 'DOWN')),
      stake bigint not null check (stake > 0),
      status text not null default 'pending' check (status in ('pending', 'won', 'lost', 'refunded')),
      payout bigint not null default 0,
      request_id uuid not null,
      created_at timestamptz not null default now(),
      settled_at timestamptz,
      unique (round_id, address),
      unique (address, request_id)
    );
    create index if not exists predict_predictions_address on predict_predictions (address, created_at desc);

    create table if not exists predict_ledger (
      id bigserial primary key,
      address text not null,
      delta bigint not null,
      balance_after bigint not null,
      reason text not null,
      ref_type text not null,
      ref_id bigint not null,
      created_at timestamptz not null default now(),
      unique (address, reason, ref_type, ref_id)
    );
    create index if not exists predict_ledger_address on predict_ledger (address, created_at desc);
  `)

  // USDC mode. These tables mirror the PredictEscrow contract and are separate from the virtual points tables above.
  await sql.unsafe(`
    create table if not exists predict_usdc_rounds (
      lane smallint not null,
      idx bigint not null,
      asset text not null,
      duration_s int not null,
      status text not null default 'open' check (status in ('open', 'locked', 'settled', 'refunded')),
      outcome text,
      refund_reason text,
      pool_up numeric(40, 0) not null default 0,
      pool_down numeric(40, 0) not null default 0,
      entry_price_e8 numeric(40, 0),
      exit_price_e8 numeric(40, 0),
      fee_raw numeric(40, 0),
      payout_pool_raw numeric(40, 0),
      lock_tx text,
      settle_tx text,
      attempts int not null default 0,
      last_error text,
      last_error_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (lane, idx)
    );
    create index if not exists predict_usdc_rounds_status on predict_usdc_rounds (status, idx);

    create table if not exists predict_usdc_predictions (
      id bigserial primary key,
      lane smallint not null,
      idx bigint not null,
      address text not null,
      side text not null check (side in ('UP', 'DOWN')),
      amount_raw numeric(40, 0) not null check (amount_raw > 0),
      tx_hash text not null,
      log_index int not null,
      block_number bigint not null,
      block_time timestamptz not null,
      claimed boolean not null default false,
      claim_tx text,
      claim_amount_raw numeric(40, 0),
      created_at timestamptz not null default now(),
      unique (tx_hash, log_index),
      unique (lane, idx, address)
    );
    create index if not exists predict_usdc_predictions_address on predict_usdc_predictions (address, block_time desc);

    create table if not exists predict_activity (
      id bigserial primary key,
      chain_id int not null,
      tx_hash text not null,
      address text not null,
      kind text not null check (kind in ('bridge', 'swap')),
      status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
      token_in text,
      token_in_address text,
      amount_in numeric(40, 0),
      decimals_in int,
      token_out text,
      token_out_address text,
      amount_out numeric(40, 0),
      decimals_out int,
      usd_value numeric(24, 6),
      usd_basis text,
      block_time timestamptz,
      attempts int not null default 0,
      next_try_at timestamptz not null default now(),
      last_error text,
      created_at timestamptz not null default now(),
      verified_at timestamptz,
      unique (chain_id, tx_hash, address)
    );
    create index if not exists predict_activity_pending on predict_activity (status, next_try_at);
    create index if not exists predict_activity_time on predict_activity (block_time desc);
    create index if not exists predict_activity_address on predict_activity (address);

    create table if not exists predict_chain_cursor (
      name text primary key,
      block bigint not null,
      updated_at timestamptz not null default now()
    );
  `)
}

export const toBig = (v: unknown): bigint => (typeof v === 'bigint' ? v : BigInt(String(v ?? 0)))
export const toMs = (v: unknown): number | null => (v === null || v === undefined ? null : new Date(v as string | Date).getTime())
export const toNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
