import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

export const TIERS = ["simple", "general", "hard"] as const;
export type Tier = (typeof TIERS)[number];
export type Effort = "low" | "medium" | "high";
export type ProviderName = "anthropic" | "google" | "openai" | "mock";

const ModelSchema = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  provider: z.enum(["anthropic", "google", "openai", "mock"]),
  /** The provider's own model id, when it differs from `id`. */
  providerModel: z.string().optional(),
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative().optional(),
  cacheWrite: z.number().nonnegative().optional(),
  refusalFallback: z.boolean().optional(),
});
export type ModelDef = z.infer<typeof ModelSchema>;

const EffortSchema = z.enum(["low", "medium", "high"]);

const ModelsFileSchema = z.object({
  models: z.array(ModelSchema).min(1),
  tiers: z.object({
    simple: z.array(z.string()).min(1),
    general: z.array(z.string()).min(1),
    hard: z.array(z.string()).min(1),
  }),
  effort: z
    .object({ simple: EffortSchema, general: EffortSchema, hard: EffortSchema })
    .default({ simple: "low", general: "medium", hard: "high" }),
  classifierModel: z.string().optional(),
});
export type ModelsFile = z.infer<typeof ModelsFileSchema>;

export interface AppConfig {
  port: number;
  host: string;
  gatewayApiKey: string;
  adminToken: string;
  databaseUrl: string;
  timezone: string;
  defaultUserMonthlyUsd: number | null;
  familyMonthlyUsd: number | null;
  overBudgetMode: "downgrade" | "block";
  defaultMaxTokens: number;
  keys: { anthropic?: string; google?: string; openai?: string };
  googleBaseUrl: string;
  openaiBaseUrl?: string;
  mockProvider: boolean;
  models: ModelsFile;
}

export function parseModelsFile(text: string): ModelsFile {
  const parsed = ModelsFileSchema.parse(parse(text));
  const ids = new Set(parsed.models.map((m) => m.id));
  for (const tier of TIERS) {
    for (const id of parsed.tiers[tier]) {
      if (!ids.has(id)) throw new Error(`tiers.${tier}: ismeretlen modell: ${id}`);
    }
  }
  if (parsed.classifierModel && !ids.has(parsed.classifierModel)) {
    throw new Error(`classifierModel: ismeretlen modell: ${parsed.classifierModel}`);
  }
  return parsed;
}

function num(v: string | undefined): number | null {
  if (v === undefined || v.trim() === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Érvénytelen szám: ${v}`);
  return n;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Hiányzó környezeti változó: ${name}`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const modelsPath = env.MODELS_CONFIG ?? new URL("../config/models.yaml", import.meta.url).pathname;
  const mode = env.OVER_BUDGET_MODE ?? "downgrade";
  if (mode !== "downgrade" && mode !== "block") throw new Error("OVER_BUDGET_MODE: downgrade | block");
  return {
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? "0.0.0.0",
    gatewayApiKey: required(env, "GATEWAY_API_KEY"),
    adminToken: required(env, "GATEWAY_ADMIN_TOKEN"),
    databaseUrl: required(env, "DATABASE_URL"),
    timezone: env.BUDGET_TIMEZONE ?? "Europe/Budapest",
    defaultUserMonthlyUsd: num(env.DEFAULT_USER_MONTHLY_USD),
    familyMonthlyUsd: num(env.FAMILY_MONTHLY_USD),
    overBudgetMode: mode,
    defaultMaxTokens: Number(env.DEFAULT_MAX_TOKENS ?? 32000),
    keys: {
      anthropic: env.ANTHROPIC_API_KEY || undefined,
      google: env.GOOGLE_API_KEY || undefined,
      openai: env.OPENAI_API_KEY || undefined,
    },
    googleBaseUrl: env.GOOGLE_OPENAI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai/",
    openaiBaseUrl: env.OPENAI_BASE_URL || undefined,
    mockProvider: env.MOCK_PROVIDER === "true",
    models: parseModelsFile(readFileSync(modelsPath, "utf8")),
  };
}
