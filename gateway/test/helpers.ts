import { readFileSync } from "node:fs";
import type { AppConfig } from "../src/config.js";
import { parseModelsFile } from "../src/config.js";
import type { Store, UsageEvent, UserBudget } from "../src/store.js";

export class MemoryStore implements Store {
  events_: UsageEvent[] = [];
  budgets = new Map<string, UserBudget>();
  settings = new Map<string, unknown>();
  async migrate() {}
  async recordUsage(e: UsageEvent) {
    this.events_.push(e);
  }
  async monthSpend(_tz: string, userId?: string) {
    return this.events_.filter((e) => !userId || e.userId === userId).reduce((s, e) => s + e.costUsd, 0);
  }
  async getBudget(id: string) {
    return this.budgets.get(id) ?? null;
  }
  async setBudget(b: UserBudget) {
    this.budgets.set(b.userId, b);
  }
  async listBudgets() {
    return [...this.budgets.values()];
  }
  async getSetting<T>(k: string) {
    return (this.settings.has(k) ? this.settings.get(k) : null) as T | null;
  }
  async setSetting(k: string, v: unknown) {
    this.settings.set(k, v);
  }
  async usageByUser() {
    return [];
  }
  async usageByModel() {
    return [];
  }
  async usageByDay() {
    return [];
  }
  async events() {
    return [];
  }
  async conversationUsage(userId: string, conversationId: string) {
    return this.events_
      .filter((e) => e.userId === userId && e.conversationId === conversationId && e.kind === "chat")
      .map((e) => ({
        messageId: e.messageId ?? null,
        kind: e.kind,
        requestedModel: e.requestedModel,
        model: e.model ?? null,
        tier: e.tier ?? null,
        status: e.status,
        inputTokens: e.inputTokens,
        cacheReadTokens: e.cacheReadTokens,
        cacheWriteTokens: e.cacheWriteTokens,
        outputTokens: e.outputTokens,
        costUsd: e.costUsd,
        ts: new Date().toISOString(),
      }));
  }
  async close() {}
}

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    host: "127.0.0.1",
    gatewayApiKey: "gw-key",
    adminToken: "admin-token",
    databaseUrl: "postgres://unused",
    timezone: "Europe/Budapest",
    defaultUserMonthlyUsd: null,
    familyMonthlyUsd: null,
    overBudgetMode: "downgrade",
    defaultMaxTokens: 32000,
    keys: {},
    googleBaseUrl: "",
    mockProvider: true,
    models: parseModelsFile(readFileSync(new URL("../config/models.yaml", import.meta.url), "utf8")),
    ...overrides,
  };
}
