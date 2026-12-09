import pg from "pg";

export interface UsageEvent {
  userId: string;
  userEmail?: string;
  conversationId?: string;
  /** LibreChat's id of the answer message this call wrote (x-message-id). */
  messageId?: string;
  /** chat: an answer; title: LibreChat naming a conversation; router: the Auto classifier. */
  kind: "chat" | "title" | "router";
  requestedModel: string;
  provider?: string;
  model?: string;
  tier?: string;
  routeReason?: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
  cacheHit?: boolean;
  status: "ok" | "error" | "blocked" | "downgraded" | "stopped";
  error?: string;
  latencyMs?: number;
}

export interface UserBudget {
  userId: string;
  email?: string | null;
  /** null: the default from the environment applies. */
  monthlyUsd: number | null;
  /** null: the global mode applies. */
  mode: "downgrade" | "block" | null;
  /** null: every model is allowed. */
  allowedModels: string[] | null;
}

export interface UserUsageRow {
  userId: string;
  email: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ModelUsageRow {
  model: string;
  provider: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** One model call of a conversation, as the member's own usage view shows it. */
export interface ConversationUsageRow {
  messageId: string | null;
  kind: string;
  requestedModel: string;
  model: string | null;
  tier: string | null;
  status: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
  ts: string;
}

export interface Store {
  migrate(): Promise<void>;
  recordUsage(e: UsageEvent): Promise<void>;
  /** Spend in USD since the start of the current month in the given time zone. */
  monthSpend(tz: string, userId?: string): Promise<number>;
  getBudget(userId: string): Promise<UserBudget | null>;
  setBudget(b: UserBudget): Promise<void>;
  listBudgets(): Promise<UserBudget[]>;
  getSetting<T>(key: string): Promise<T | null>;
  setSetting(key: string, value: unknown): Promise<void>;
  usageByUser(tz: string, month: string): Promise<UserUsageRow[]>;
  usageByModel(tz: string, month: string): Promise<ModelUsageRow[]>;
  usageByDay(tz: string, month: string): Promise<Array<{ day: string; costUsd: number; calls: number }>>;
  events(tz: string, month: string): Promise<Record<string, unknown>[]>;
  /** The member's own chat calls in one conversation, oldest first. */
  conversationUsage(userId: string, conversationId: string): Promise<ConversationUsageRow[]>;
  close(): Promise<void>;
}

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS usage_events (
     id BIGSERIAL PRIMARY KEY,
     ts TIMESTAMPTZ NOT NULL DEFAULT now(),
     user_id TEXT NOT NULL,
     user_email TEXT,
     conversation_id TEXT,
     kind TEXT NOT NULL,
     requested_model TEXT NOT NULL,
     provider TEXT,
     model TEXT,
     tier TEXT,
     route_reason TEXT,
     input_tokens INTEGER NOT NULL DEFAULT 0,
     cache_read_tokens INTEGER NOT NULL DEFAULT 0,
     cache_write_tokens INTEGER NOT NULL DEFAULT 0,
     output_tokens INTEGER NOT NULL DEFAULT 0,
     cost_usd NUMERIC(14,6) NOT NULL DEFAULT 0,
     cache_hit BOOLEAN NOT NULL DEFAULT false,
     status TEXT NOT NULL,
     error TEXT,
     latency_ms INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS usage_events_ts_idx ON usage_events (ts)`,
  `CREATE INDEX IF NOT EXISTS usage_events_user_ts_idx ON usage_events (user_id, ts)`,
  `CREATE TABLE IF NOT EXISTS budgets (
     user_id TEXT PRIMARY KEY,
     email TEXT,
     monthly_usd NUMERIC(12,2),
     mode TEXT CHECK (mode IN ('downgrade','block')),
     allowed_models TEXT[],
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE usage_events ADD COLUMN IF NOT EXISTS message_id TEXT`,
  `CREATE INDEX IF NOT EXISTS usage_events_user_convo_idx ON usage_events (user_id, conversation_id)`,
];

/** SQL for "the month `$month` (YYYY-MM) in time zone `$tz`" as a [start, end) range on ts. */
const MONTH_RANGE = `ts >= (to_date($2, 'YYYY-MM')::timestamp AT TIME ZONE $1)
  AND ts < ((to_date($2, 'YYYY-MM') + interval '1 month')::timestamp AT TIME ZONE $1)`;

export class PgStore implements Store {
  private pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 5 });
  }

  async migrate() {
    for (const sql of MIGRATIONS) await this.pool.query(sql);
  }

  async recordUsage(e: UsageEvent) {
    await this.pool.query(
      `INSERT INTO usage_events (user_id, user_email, conversation_id, kind, requested_model, provider, model, tier,
         route_reason, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, cache_hit,
         status, error, latency_ms, message_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        e.userId,
        e.userEmail ?? null,
        e.conversationId ?? null,
        e.kind,
        e.requestedModel,
        e.provider ?? null,
        e.model ?? null,
        e.tier ?? null,
        e.routeReason ?? null,
        e.inputTokens,
        e.cacheReadTokens,
        e.cacheWriteTokens,
        e.outputTokens,
        e.costUsd,
        e.cacheHit ?? false,
        e.status,
        e.error ?? null,
        e.latencyMs ?? null,
        e.messageId ?? null,
      ],
    );
  }

  async monthSpend(tz: string, userId?: string) {
    const params: unknown[] = [tz];
    let where = `ts >= (date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1)`;
    if (userId) {
      params.push(userId);
      where += ` AND user_id = $2`;
    }
    const r = await this.pool.query(`SELECT COALESCE(SUM(cost_usd),0)::float8 AS s FROM usage_events WHERE ${where}`, params);
    return Number(r.rows[0].s);
  }

  private toBudget(row: any): UserBudget {
    return {
      userId: row.user_id,
      email: row.email,
      monthlyUsd: row.monthly_usd === null ? null : Number(row.monthly_usd),
      mode: row.mode,
      allowedModels: row.allowed_models,
    };
  }

  async getBudget(userId: string) {
    const r = await this.pool.query(`SELECT * FROM budgets WHERE user_id = $1`, [userId]);
    return r.rows[0] ? this.toBudget(r.rows[0]) : null;
  }

  async setBudget(b: UserBudget) {
    await this.pool.query(
      `INSERT INTO budgets (user_id, email, monthly_usd, mode, allowed_models, updated_at)
       VALUES ($1,$2,$3,$4,$5, now())
       ON CONFLICT (user_id) DO UPDATE SET email = COALESCE(EXCLUDED.email, budgets.email),
         monthly_usd = EXCLUDED.monthly_usd, mode = EXCLUDED.mode, allowed_models = EXCLUDED.allowed_models,
         updated_at = now()`,
      [b.userId, b.email ?? null, b.monthlyUsd, b.mode, b.allowedModels],
    );
  }

  async listBudgets() {
    const r = await this.pool.query(`SELECT * FROM budgets ORDER BY email, user_id`);
    return r.rows.map((row) => this.toBudget(row));
  }

  async getSetting<T>(key: string) {
    const r = await this.pool.query(`SELECT value FROM settings WHERE key = $1`, [key]);
    return r.rows[0] ? (r.rows[0].value as T) : null;
  }

  async setSetting(key: string, value: unknown) {
    await this.pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );
  }

  async usageByUser(tz: string, month: string) {
    const r = await this.pool.query(
      `SELECT user_id, MAX(user_email) AS email, COUNT(*)::int AS calls,
         SUM(input_tokens + cache_read_tokens + cache_write_tokens)::int AS input_tokens,
         SUM(output_tokens)::int AS output_tokens, SUM(cost_usd)::float8 AS cost_usd
       FROM usage_events WHERE ${MONTH_RANGE} GROUP BY user_id ORDER BY cost_usd DESC`,
      [tz, month],
    );
    return r.rows.map((x) => ({
      userId: x.user_id,
      email: x.email,
      calls: x.calls,
      inputTokens: x.input_tokens,
      outputTokens: x.output_tokens,
      costUsd: x.cost_usd,
    }));
  }

  async usageByModel(tz: string, month: string) {
    const r = await this.pool.query(
      `SELECT COALESCE(model, requested_model) AS model, MAX(provider) AS provider, COUNT(*)::int AS calls,
         SUM(input_tokens + cache_read_tokens + cache_write_tokens)::int AS input_tokens,
         SUM(output_tokens)::int AS output_tokens, SUM(cost_usd)::float8 AS cost_usd
       FROM usage_events WHERE ${MONTH_RANGE} GROUP BY 1 ORDER BY cost_usd DESC`,
      [tz, month],
    );
    return r.rows.map((x) => ({
      model: x.model,
      provider: x.provider,
      calls: x.calls,
      inputTokens: x.input_tokens,
      outputTokens: x.output_tokens,
      costUsd: x.cost_usd,
    }));
  }

  async usageByDay(tz: string, month: string) {
    const r = await this.pool.query(
      `SELECT to_char(ts AT TIME ZONE $1, 'YYYY-MM-DD') AS day, SUM(cost_usd)::float8 AS cost_usd, COUNT(*)::int AS calls
       FROM usage_events WHERE ${MONTH_RANGE} GROUP BY 1 ORDER BY 1`,
      [tz, month],
    );
    return r.rows.map((x) => ({ day: x.day, costUsd: x.cost_usd, calls: x.calls }));
  }

  async events(tz: string, month: string) {
    const r = await this.pool.query(
      `SELECT id, to_char(ts AT TIME ZONE $1, 'YYYY-MM-DD"T"HH24:MI:SS') AS local_time, user_id, user_email,
         conversation_id, message_id, kind, requested_model, provider, model, tier, route_reason, input_tokens,
         cache_read_tokens, cache_write_tokens, output_tokens, cost_usd::float8 AS cost_usd, cache_hit, status,
         error, latency_ms
       FROM usage_events WHERE ${MONTH_RANGE} ORDER BY ts`,
      [tz, month],
    );
    return r.rows;
  }

  async conversationUsage(userId: string, conversationId: string) {
    const r = await this.pool.query(
      `SELECT message_id, kind, requested_model, model, tier, status, input_tokens, cache_read_tokens,
         cache_write_tokens, output_tokens, cost_usd::float8 AS cost_usd, ts
       FROM usage_events WHERE user_id = $1 AND conversation_id = $2 AND kind = 'chat' ORDER BY ts, id`,
      [userId, conversationId],
    );
    return r.rows.map((x) => ({
      messageId: x.message_id,
      kind: x.kind,
      requestedModel: x.requested_model,
      model: x.model,
      tier: x.tier,
      status: x.status,
      inputTokens: x.input_tokens,
      cacheReadTokens: x.cache_read_tokens,
      cacheWriteTokens: x.cache_write_tokens,
      outputTokens: x.output_tokens,
      costUsd: x.cost_usd,
      ts: new Date(x.ts).toISOString(),
    }));
  }

  async close() {
    await this.pool.end();
  }
}
