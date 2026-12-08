import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { FAMILY_LIMIT_KEY, familyLimit } from "./budget.js";
import type { Deps } from "./chat.js";
import { ADMIN_HTML } from "./adminPage.js";
import { bearer, safeEqual } from "./auth.js";

const MONTH = /^\d{4}-\d{2}$/;

export function currentMonth(tz: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit" }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  return `${y}-${m}`;
}

const BudgetBody = z.object({
  email: z.string().nullish(),
  monthlyUsd: z.number().nonnegative().nullable(),
  mode: z.enum(["downgrade", "block"]).nullable().default(null),
  allowedModels: z.array(z.string()).nullable().default(null),
});

const FamilyBody = z.object({ monthlyUsd: z.number().nonnegative().nullable() });

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function registerAdmin(app: FastifyInstance, deps: Deps) {
  const { store, config } = deps;

  app.get("/admin", async (_req, reply) => reply.type("text/html; charset=utf-8").send(ADMIN_HTML));

  app.register(async (admin) => {
    admin.addHook("onRequest", async (req, reply) => {
      if (!safeEqual(bearer(req), config.adminToken)) return reply.code(401).send({ error: "unauthorized" });
    });

    const monthOf = (q: unknown) => {
      const m = (q as { month?: string }).month;
      return m && MONTH.test(m) ? m : currentMonth(config.timezone);
    };

    admin.get("/admin/api/summary", async (req) => {
      const month = monthOf(req.query);
      const tz = config.timezone;
      const [users, models, days, budgets, famLimit] = await Promise.all([
        store.usageByUser(tz, month),
        store.usageByModel(tz, month),
        store.usageByDay(tz, month),
        store.listBudgets(),
        familyLimit(store, config),
      ]);
      const byId = new Map(budgets.map((b) => [b.userId, b]));
      const userIds = new Set([...users.map((u) => u.userId), ...budgets.map((b) => b.userId)]);
      return {
        month,
        timezone: tz,
        family: {
          costUsd: users.reduce((s, u) => s + u.costUsd, 0),
          limitUsd: famLimit,
        },
        defaults: { userMonthlyUsd: config.defaultUserMonthlyUsd, overBudgetMode: config.overBudgetMode },
        availableModels: config.models.models.map((m) => m.id),
        users: [...userIds].map((id) => {
          const u = users.find((x) => x.userId === id);
          const b = byId.get(id);
          return {
            userId: id,
            email: u?.email ?? b?.email ?? null,
            calls: u?.calls ?? 0,
            inputTokens: u?.inputTokens ?? 0,
            outputTokens: u?.outputTokens ?? 0,
            costUsd: u?.costUsd ?? 0,
            limitUsd: b?.monthlyUsd ?? null,
            mode: b?.mode ?? null,
            allowedModels: b?.allowedModels ?? null,
          };
        }),
        models,
        days,
      };
    });

    admin.get("/admin/api/events.csv", async (req, reply) => {
      const month = monthOf(req.query);
      const rows = await store.events(config.timezone, month);
      const cols = rows[0] ? Object.keys(rows[0]) : ["id"];
      const lines = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))];
      return reply
        .type("text/csv; charset=utf-8")
        .header("content-disposition", `attachment; filename="hasznalat-${month}.csv"`)
        .send("﻿" + lines.join("\n"));
    });

    admin.put("/admin/api/budgets/:userId", async (req, reply) => {
      const parsed = BudgetBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      const { userId } = req.params as { userId: string };
      await store.setBudget({ userId, ...parsed.data, email: parsed.data.email ?? null });
      return { ok: true };
    });

    admin.put("/admin/api/family", async (req, reply) => {
      const parsed = FamilyBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.message });
      await store.setSetting(FAMILY_LIMIT_KEY, parsed.data.monthlyUsd);
      return { ok: true };
    });
  });
}
