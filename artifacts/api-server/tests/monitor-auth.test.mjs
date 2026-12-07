import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import express from "express";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/monitor-store.mjs", import.meta.url));
const store = await import(pathToFileURL(fixture));
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publishableKey = `pk_test_${Buffer.from("clerk.test$").toString("base64")}`;
// Never use the app's credentials or a real identity in this regression.
process.env.CLERK_PUBLISHABLE_KEY = publishableKey;
process.env.CLERK_SECRET_KEY = "sk_test_regression_only";
const { clerkMiddleware, clerkClient } = await import("@clerk/express");
const originalGetUser = clerkClient.users.getUser;
let revoked = false;
clerkClient.users.getUser = async (id) => {
  if (id === "user_unavailable") throw new Error("Authentication service unavailable");
  return {
    privateMetadata: { role: id === "user_owner" && !revoked ? "owner" : "viewer" },
    publicMetadata: { role: "owner" }, unsafeMetadata: { role: "owner" },
  };
};
let directory, server, base;
before(async () => {
  directory = await mkdtemp(path.join(root, "node_modules/.monitor-auth-"));
  const outfile = path.join(directory, "routes.mjs");
  await build({
    entryPoints: [path.join(root, "src/routes/puzzles.ts")],
    outfile, bundle: true, platform: "node", format: "esm",
    external: ["express", "@clerk/express", "drizzle-orm"],
    plugins: [{
      name: "isolated-monitor-store",
      setup(builder) {
        builder.onResolve({ filter: /^(@workspace\/db|\.\.\/lib\/(monitor|notify))$/ }, () => ({ path: fixture, external: true }));
        builder.onResolve({ filter: /^@workspace\/(api-zod|btc-core)$/ }, ({ path: name }) => ({
          path: path.resolve(root, "../../lib", name.split("/")[1], "src/index.ts"),
        }));
      },
    }],
  });
  const { default: router } = await import(pathToFileURL(outfile));
  const app = express();
  app.use(express.json());
  app.use(clerkMiddleware({
    publishableKey, secretKey: "sk_test_regression_only",
    jwtKey: publicKey.export({ type: "spki", format: "pem" }),
  }));
  app.use("/api", router);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  clerkClient.users.getUser = originalGetUser;
  if (server) await new Promise((resolve) => server.close(resolve));
  if (directory) await rm(directory, { recursive: true, force: true });
});
function token(userId, expired = false) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const payload = `${encode({ alg: "RS256", typ: "JWT", cat: "cl_B7d4PD111AAA" })}.${encode({
    iss: "https://clerk.test", sub: userId, sid: "sess_regression", azp: "http://localhost",
    iat: now - 120, nbf: now - 120, exp: expired ? now - 60 : now + 300,
  })}`;
  return `${payload}.${sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url")}`;
}
const writes = [
  ["POST", "/monitor/scan"],
  ["PUT", "/monitor/settings", { enabled: false, intervalMinutes: 90 }],
  ["POST", "/monitor/alerts/1/acknowledge"],
  ["PUT", "/monitor/notifications", { enabled: false, includeWarnings: true, channels: [] }],
  ["POST", "/monitor/notifications/test", { channel: "ntfy" }],
];
async function request(method, route, body, identity, extraHeaders = {}) {
  return fetch(base + route, {
    method, headers: {
      "Content-Type": "application/json", "X-Monitor-Action": "1",
      ...(identity ? { Authorization: `Bearer ${identity}` } : {}), ...extraHeaders,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
test("all anonymous and signed-in non-owner writes are forbidden without side effects", async () => {
  const before = { ...store.state };
  for (const identity of [undefined, token("user_viewer"), token("user_owner", true), token("user_owner") + "tampered"]) {
    for (const [method, route, body] of writes) {
      const response = await request(method, route, body, identity);
      assert.equal(response.status, 403, `${method} ${route}: ${await response.text()}`);
    }
  }
  assert.deepEqual(store.state, before);
});
test("owner writes execute the real handlers and retain validation", async () => {
  for (const [method, route, body] of writes) {
    const response = await request(method, route, body, token("user_owner"));
    assert.equal(response.status, route.endsWith("/scan") ? 202 : 200, await response.text());
  }
  assert.equal(store.state.scans, 1);
  assert.equal(store.state.updates, 1);
  assert.equal(store.state.acknowledgements, 1);
  assert.equal(store.state.notificationUpdates, 1);
  assert.equal(store.state.notificationTests, 1);
  assert.equal((await request("PUT", "/monitor/settings", { intervalMinutes: 1 }, token("user_owner"))).status, 400);
  assert.equal((await request("POST", "/monitor/alerts/invalid/acknowledge", undefined, token("user_owner"))).status, 400);
});
test("owner revocation and verification outages fail closed", async () => {
  const before = { ...store.state };
  revoked = true;
  for (const [method, route, body] of writes) {
    assert.equal((await request(method, route, body, token("user_owner"))).status, 403);
    assert.equal((await request(method, route, body, token("user_unavailable"))).status, 503);
  }
  revoked = false;
  assert.deepEqual(store.state, before);
});
test("cookie writes need CSRF header and reject cross-site requests", async () => {
  const before = { ...store.state };
  for (const [method, route, body] of writes) {
    const cookieHeaders = { Authorization: "", Cookie: `__session=${token("user_owner")}; __client_uat=1; __clerk_db_jwt=fixture-browser` };
    assert.equal((await request(method, route, body, undefined, { ...cookieHeaders, "X-Monitor-Action": "" })).status, 403);
    assert.equal((await request(method, route, body, undefined, { ...cookieHeaders, "Sec-Fetch-Site": "cross-site" })).status, 403);
  }
  assert.deepEqual(store.state, before);
});
test("verified owner session cookies authorize every monitor write", async () => {
  const before = { ...store.state };
  for (const [method, route, body] of writes) {
    const response = await request(method, route, body, undefined, {
      Cookie: `__session=${token("user_owner")}; __client_uat=1; __clerk_db_jwt=fixture-browser`,
    });
    assert.equal(response.status, route.endsWith("/scan") ? 202 : 200, await response.text());
  }
  assert.equal(store.state.scans, before.scans + 1);
  assert.equal(store.state.updates, before.updates + 1);
  assert.equal(store.state.acknowledgements, before.acknowledgements + 1);
  assert.equal(store.state.notificationUpdates, before.notificationUpdates + 1);
  assert.equal(store.state.notificationTests, before.notificationTests + 1);
});
test("public puzzle and monitor reads keep the same responses for visitors and owners", async () => {
  for (const route of ["/puzzles", "/puzzles/1", "/monitor/summary", "/monitor/alerts", "/monitor/runs", "/monitor/settings"]) {
    const visitor = await request("GET", route);
    const owner = await request("GET", route, undefined, token("user_owner"));
    assert.equal(visitor.status, 200, `${route}: ${await visitor.clone().text()}`);
    assert.equal(owner.status, 200);
    assert.deepEqual(await visitor.json(), await owner.json());
  }
});
test("permission endpoint reports only server-controlled owner roles and is never cached", async () => {
  for (const [identity, canOperate] of [[undefined, false], [token("user_viewer"), false], [token("user_owner"), true]]) {
    const response = await request("GET", "/monitor/access", undefined, identity);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json()).canOperate, canOperate);
  }
});
test("populated notification contacts are visible only to verified owners", async () => {
  const privateFields = ["targetHint", "emailTo", "emailFrom", "phoneTo", "phoneFrom", "twilioAccountSid", "telegramChatId", "lastTestError", "lastDeliveryError"];
  for (const identity of [undefined, token("user_viewer")]) {
    const response = await request("GET", "/monitor/notifications", undefined, identity);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.channels.length, 3);
    for (const channel of body.channels) {
      assert.equal(channel.targetConfigured, true);
      for (const field of privateFields) assert.equal(field in channel, false, field);
    }
    assert.doesNotMatch(JSON.stringify(body), /example.invalid|1555555|fixture-chat-id|private-provider|AC_fixture/);
  }
  const owner = await request("GET", "/monitor/notifications", undefined, token("user_owner"));
  assert.equal(owner.headers.get("cache-control"), "no-store");
  assert.equal((await owner.json()).channels[0].emailTo, "recipient@example.invalid");
  revoked = true;
  const revokedResponse = await request("GET", "/monitor/notifications", undefined, token("user_owner"));
  assert.equal("emailTo" in (await revokedResponse.json()).channels[0], false);
  revoked = false;
  const outage = await request("GET", "/monitor/notifications", undefined, token("user_unavailable"));
  assert.equal(outage.status, 503);
});
test("public alert delivery status never exposes persisted provider errors", async () => {
  for (const identity of [undefined, token("user_viewer"), token("user_owner")]) {
    const response = await request("GET", "/monitor/alerts", undefined, identity);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body[0].deliveries, [{ channel: "phone", status: "failed", sentAt: null }]);
    assert.doesNotMatch(JSON.stringify(body), /1555555|example.invalid|AC_fixture|Provider rejected/);
  }
});

test("each owner action records only verified identity, fixed action, time and outcome", async () => {
  const start = store.history.length;
  const secret = "sensitive-payload-must-not-be-audited";
  for (const [method, route, body] of writes.slice(0, 3)) {
    const response = await request(method, route, { ...body, actorId: "forged_owner", privateKey: secret, token: secret }, token("user_owner"), {
      Cookie: `unrelated=${secret}`, "X-Private-Key": secret,
    });
    assert.ok(response.ok, await response.text());
  }
  const records = store.history.slice(start);
  assert.deepEqual(records.map((r) => [r.actorId, r.action, r.outcome, r.resourceId]), [
    ["user_owner", "scan_requested", "accepted", 1],
    ["user_owner", "schedule_changed", "succeeded", 1],
    ["user_owner", "alert_acknowledged", "succeeded", 1],
  ]);
  for (const record of records) {
    assert.ok(record.createdAt instanceof Date);
    assert.ok(record.finishedAt >= record.createdAt);
    assert.deepEqual(Object.keys(record).sort(), ["id", "actorId", "action", "outcome", "resourceId", "createdAt", "finishedAt"].sort());
  }
  assert.doesNotMatch(JSON.stringify(records), /sensitive-payload|forged_owner|Bearer|__session|privateKey/);
});

test("denied requests never reach the audit writer, including revocation and CSRF rejection", async () => {
  const start = store.history.length;
  for (const identity of [undefined, token("user_viewer"), token("user_owner", true), token("user_owner") + "tampered", token("user_unavailable")]) {
    for (const [method, route, body] of writes.slice(0, 3)) {
      assert.ok((await request(method, route, body, identity)).status >= 400);
    }
  }
  revoked = true;
  assert.equal((await request("POST", "/monitor/scan", undefined, token("user_owner"))).status, 403);
  revoked = false;
  assert.equal((await request("POST", "/monitor/scan", undefined, token("user_owner"), { "X-Monitor-Action": "" })).status, 403);
  assert.equal((await request("POST", "/monitor/scan", undefined, token("user_owner"), { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal(store.history.length, start);
});

test("invalid input, missing alerts and handler failures cannot create successful records", async () => {
  const start = store.history.length;
  const before = { ...store.state };
  for (const [method, route, body, status] of [
    ["PUT", "/monitor/settings", { enabled: false, intervalMinutes: 1 }, 400],
    ["POST", "/monitor/alerts/invalid/acknowledge", undefined, 400],
    ["POST", "/monitor/alerts/999/acknowledge", undefined, 404],
  ]) {
    assert.equal((await request(method, route, body, token("user_owner"))).status, status);
    assert.equal(store.history.at(-1).outcome, "rejected");
  }
  for (const [fault, [method, route, body]] of [["scan", writes[0]], ["settings", writes[1]], ["acknowledge", writes[2]]]) {
    store.faults[fault] = true;
    try {
      const response = await request(method, route, body, token("user_owner"));
      assert.equal(response.status, 500);
      assert.doesNotMatch(await response.text(), /private .* error/);
      assert.equal(store.history.at(-1).outcome, "failed");
    } finally { store.faults[fault] = false; }
  }
  assert.deepEqual(store.state, before);
  assert.ok(store.history.slice(start).every((r) => ["rejected", "failed"].includes(r.outcome)));
});

test("audit storage failures stop unaudited writes and never manufacture success", async () => {
  const start = store.history.length;
  const before = { ...store.state };
  store.faults.auditInsert = true;
  try {
    for (const [method, route, body] of writes.slice(0, 3)) {
      const response = await request(method, route, body, token("user_owner"));
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, "AUDIT_UNAVAILABLE");
    }
  } finally { store.faults.auditInsert = false; }
  assert.deepEqual(store.state, before);
  assert.equal(store.history.length, start);
  store.faults.auditUpdate = true;
  try {
    const response = await request("POST", "/monitor/scan", undefined, token("user_owner"));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "AUDIT_FINALIZATION_FAILED");
    assert.equal(store.history.at(-1).outcome, "pending");
    assert.equal(store.state.scans, before.scans + 1);
  } finally { store.faults.auditUpdate = false; }
});

test("history is owner-only, immediately revocable, non-cached and bounded", async () => {
  for (const [identity, status] of [[undefined, 403], [token("user_viewer"), 403], [token("user_owner", true), 403], [token("user_unavailable"), 503]]) {
    const response = await request("GET", "/monitor/history", undefined, identity);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await response.text(), /user_owner|scan_requested/);
  }
  revoked = true;
  assert.equal((await request("GET", "/monitor/history", undefined, token("user_owner"))).status, 403);
  revoked = false;
  // GETs must not require the write-only CSRF header.
  const response = await request("GET", "/monitor/history?limit=2", undefined, token("user_owner"), { "X-Monitor-Action": "" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const rows = await response.json();
  assert.equal(rows.length, 2);
  assert.ok(rows[0].id > rows[1].id);
  const page = await request("GET", `/monitor/history?limit=2&before=${rows[1].id}`, undefined, token("user_owner"));
  assert.ok((await page.json()).every((r) => r.id < rows[1].id));
  const cookie = await request("GET", "/monitor/history", undefined, undefined, {
    Cookie: `__session=${token("user_owner")}; __client_uat=1; __clerk_db_jwt=fixture-browser`,
    "X-Monitor-Action": "",
  });
  assert.equal(cookie.status, 200);
  for (const query of ["limit=0", "limit=101", "limit=1.5", "before=-1", "before=NaN", "before=2147483648"]) {
    assert.equal((await request("GET", `/monitor/history?${query}`, undefined, token("user_owner"))).status, 400, query);
  }
});
