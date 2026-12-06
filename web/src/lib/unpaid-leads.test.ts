import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * JAM-693: a lead leaves `Pendente` once its unpaid booking is over. What is
 * under test is the guarded write: which leads it may touch, and the record it
 * leaves in their Histórico.
 */

let returned: { id: string }[] = [];
let setValues: unknown;
let whereClause: SQL | undefined;

vi.mock("@/db", async () => {
  const schema = await vi.importActual<typeof import("@/db/schema")>("@/db/schema");
  return {
    ...schema,
    db: {
      update: () => ({
        set: (values: unknown) => {
          setValues = values;
          return {
            where: (where: SQL) => {
              whereClause = where;
              return { returning: async () => returned };
            },
          };
        },
      }),
    },
  };
});

const audits: Record<string, unknown>[] = [];
vi.mock("@/lib/audit", () => ({
  recordAuditOrWarn: async (entry: Record<string, unknown>) => {
    audits.push(entry);
  },
}));

const { closeUnpaidLeads } = await import("./unpaid-leads");

const NOW = new Date("2026-12-06T23:05:00Z");
const LEAD = "11111111-2222-3333-4444-555555555555";

beforeEach(() => {
  returned = [];
  setValues = undefined;
  whereClause = undefined;
  audits.length = 0;
});

describe("closeUnpaidLeads", () => {
  it("moves the lead from Pendente to Arquivado, and says so in its Histórico", async () => {
    returned = [{ id: LEAD }];

    expect(await closeUnpaidLeads([LEAD, LEAD], NOW)).toEqual([LEAD]);

    expect(setValues).toEqual({ status: "archived", updatedAt: NOW });
    expect(audits).toEqual([
      expect.objectContaining({
        actorUserId: null,
        action: "tour_request.status_changed",
        entityId: LEAD,
        before: { status: "awaiting_payment" },
        after: { status: "archived", reason: "booking-unpaid" },
      }),
    ]);
  });

  it("touches only leads still in Pendente with nothing live behind them", async () => {
    await closeUnpaidLeads([LEAD], NOW);

    const { sql, params } = new PgDialect().sqlToQuery(whereClause!);
    expect(sql).toContain(`"tour_requests"."status" = $`);
    expect(params).toContain("awaiting_payment");
    // A paid booking, a newer checkout or a live payment link keeps it there.
    expect(sql).toMatch(
      /not exists \(select 1 from "bookings" where "bookings"\."tour_request_id" = "tour_requests"\."id" and "bookings"\."status" in \('pending', 'confirmed'\)\)/,
    );
    expect(audits).toEqual([]);
  });

  it("writes nothing for no leads", async () => {
    expect(await closeUnpaidLeads([], NOW)).toEqual([]);
    expect(setValues).toBeUndefined();
  });
});
