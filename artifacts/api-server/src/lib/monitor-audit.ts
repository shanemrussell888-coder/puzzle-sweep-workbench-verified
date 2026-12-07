import type { Request, RequestHandler } from "express";
import { db, monitorAuditTable } from "@workspace/db";
import { eq } from "drizzle-orm";

type Action = typeof monitorAuditTable.$inferInsert.action;
type Result = { status: number; body: unknown; resourceId?: number };

/**
 * Runs after the owner guard. Persist intent before any side effect; fail closed
 * if that is impossible. A crash or finalization failure leaves "pending", never
 * a fabricated success. A scan's 202 means accepted, not scan completion.
 */
export function auditMonitorAction(action: Action, handler: (req: Request) => Promise<Result>): RequestHandler {
  return async (req, res) => {
    const actorId: unknown = res.locals.monitorActorId;
    if (typeof actorId !== "string" || !actorId) {
      res.status(403).json({ error: "Monitor owner required.", code: "OWNER_REQUIRED" });
      return;
    }
    let id: number;
    try {
      const [entry] = await db.insert(monitorAuditTable).values({ actorId, action, outcome: "pending" }).returning({ id: monitorAuditTable.id });
      if (!entry) throw new Error("Audit entry missing");
      id = entry.id;
    } catch {
      res.status(503).json({ error: "Could not record monitor action. No action was taken.", code: "AUDIT_UNAVAILABLE" });
      return;
    }
    let result: Result;
    try {
      result = await handler(req);
    } catch {
      // Do not persist exception messages: providers/DB errors may contain secrets.
      result = { status: 500, body: { error: "Monitor action failed.", code: "MONITOR_ACTION_FAILED" } };
    }
    try {
      await db.update(monitorAuditTable).set({
        outcome: result.status >= 500 ? "failed" : result.status >= 400 ? "rejected" : result.status === 202 ? "accepted" : "succeeded",
        resourceId: result.resourceId ?? null,
        finishedAt: new Date(),
      }).where(eq(monitorAuditTable.id, id));
    } catch {
      res.status(503).json({
        error: "Could not finalize the action history. The action may have occurred; check monitor state before retrying.",
        code: "AUDIT_FINALIZATION_FAILED",
      });
      return;
    }
    res.status(result.status).json(result.body);
  };
}
