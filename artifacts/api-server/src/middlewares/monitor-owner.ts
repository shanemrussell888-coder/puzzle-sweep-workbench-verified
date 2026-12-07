import { clerkClient, getAuth } from "@clerk/express";
import type { Request, RequestHandler } from "express";
import { GetMonitorAccessResponse } from "@workspace/api-zod";

export async function hasMonitorOwnerRole(req: Request): Promise<boolean> {
  const { userId } = getAuth(req);
  return !!userId && (await clerkClient.users.getUser(userId)).privateMetadata.role === "owner";
}

// Read current server-controlled metadata, never client-supplied claims or
// unsafeMetadata. Checking on each action also makes revocation immediate.
export const monitorAccess: RequestHandler = async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { userId } = getAuth(req);
  if (!userId) {
    res.json(GetMonitorAccessResponse.parse({ authenticated: false, role: "visitor", canOperate: false }));
    return;
  }
  try {
    const user = await clerkClient.users.getUser(userId);
    const owner = user.privateMetadata.role === "owner";
    res.json(GetMonitorAccessResponse.parse({ authenticated: true, role: owner ? "owner" : "viewer", canOperate: owner }));
  } catch {
    res.status(503).json({ error: "Could not verify monitor permissions. Try again.", code: "AUTH_UNAVAILABLE" });
  }
};

export const requireMonitorOwner: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(403).json({ error: "Forbidden: sign in as the monitor owner to perform this action.", code: "OWNER_REQUIRED" });
    return;
  }
  // A non-simple header is required for cookie-authenticated writes. Cross-site
  // forms cannot supply it; the API deliberately does not enable cross-origin
  // credentialed requests. This is CSRF protection, not authorization.
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      (req.get("X-Monitor-Action") !== "1" || req.get("Sec-Fetch-Site") === "cross-site")) {
    res.status(403).json({ error: "Forbidden: monitor actions must come from this app.", code: "UNTRUSTED_REQUEST" });
    return;
  }
  try {
    const user = await clerkClient.users.getUser(userId);
    if (user.privateMetadata.role !== "owner") {
      res.status(403).json({ error: "Forbidden: only the monitor owner can change shared monitor data.", code: "OWNER_REQUIRED" });
      return;
    }
  } catch {
    res.status(503).json({ error: "Could not verify monitor permissions. No action was taken.", code: "AUTH_UNAVAILABLE" });
    return;
  }
  // Assigned only after both session verification and a fresh owner-role check.
  res.locals.monitorActorId = userId;
  next();
};
