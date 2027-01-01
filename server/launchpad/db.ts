import { SQL } from 'bun'
import { CONFIG } from './config'

if (!CONFIG.databaseUrl) {
  console.error('[launchpad] LAUNCHPAD_DATABASE_URL is not set. Point it at a Postgres database (see docs/launchpad-hosting.md).')
  process.exit(1)
}

export const sql = new SQL(CONFIG.databaseUrl)
export type Tx = typeof sql

/** Creates the launchpad tables. Every table is prefixed lp_ and nothing outside that prefix is touched. */
export async function migrate(): Promise<void> {
  await sql.unsafe(`
    create table if not exists lp_cursor (id int primary key, last_block bigint not null);

    create table if not exists lp_tokens (
      address text primary key,
      creator text not null,
      name text not null,
      symbol text not null,
      metadata_uri text not null,
      metadata_hash text not null,
      created_at timestamptz not null,
      block bigint not null,
      usdc_reserve numeric not null default 0,
      token_reserve numeric not null default 0,
      graduated boolean not null default false,
      pool_usdc numeric not null default 0,
      pool_tokens numeric not null default 0,
      price numeric not null default 0,
      volume_usdc numeric not null default 0,
      trades int not null default 0,
      last_trade_at timestamptz,
      hidden boolean not null default false,
      hidden_reason text
    );
    create index if not exists lp_tokens_created on lp_tokens (created_at desc);
    create index if not exists lp_tokens_creator on lp_tokens (creator);

    create table if not exists lp_trades (
      id bigserial primary key,
      token text not null,
      trader text not null,
      kind text not null check (kind in ('curve', 'pool')),
      is_buy boolean not null,
      usdc numeric not null,
      tokens numeric not null,
      fee numeric not null default 0,
      price numeric not null,
      ts timestamptz not null,
      block bigint not null,
      log_index int not null,
      tx text not null,
      unique (tx, log_index)
    );
    create index if not exists lp_trades_token_ts on lp_trades (token, ts desc);
    create index if not exists lp_trades_ts on lp_trades (ts desc);
    create index if not exists lp_trades_trader on lp_trades (trader);

    create table if not exists lp_holders (
      token text not null,
      holder text not null,
      balance numeric not null check (balance >= 0),
      primary key (token, holder)
    );
    create index if not exists lp_holders_token_balance on lp_holders (token, balance desc);

    create table if not exists lp_metadata (
      hash text primary key,
      body text not null,
      image_sha256 text not null,
      created_at timestamptz not null default now()
    );
    create table if not exists lp_images (
      sha256 text primary key,
      mime text not null,
      bytes bytea not null,
      created_at timestamptz not null default now()
    );
    create table if not exists lp_reports (
      id bigserial primary key,
      token text not null,
      reason text not null,
      reporter text not null,
      created_at timestamptz not null default now()
    );
  `)
}
