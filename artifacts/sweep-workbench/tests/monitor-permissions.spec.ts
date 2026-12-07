import { expect, test, type Page } from "@playwright/test";

const alert = {
  id: 1, puzzleNumber: 1, kind: "new_transaction", severity: "info",
  message: "Public monitor event", txid: null, acknowledged: false, createdAt: "2026-01-01T00:00:00Z",
  deliveries: [{ channel: "phone", status: "failed", sentAt: null }],
};
async function prepare(page: Page, role: "visitor" | "viewer" | "owner") {
  await page.addInitScript(() => localStorage.setItem("psw.offlineMode", "0"));
  const state = { role, forbidden: false, writes: [] as { path: string; marker: string | undefined }[] };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let data: unknown = {};
    let status = 200;
    if (request.method() !== "GET") {
      state.writes.push({ path, marker: request.headers()["x-monitor-action"] });
      if (state.forbidden) {
        state.role = "viewer";
        status = 403; data = { error: "Forbidden: only the monitor owner can change shared monitor data." };
      } else if (path.endsWith("/notifications/test")) data = { ok: true, message: "Fixture delivery only" };
      else if (path.endsWith("/scan")) {
        status = 202; data = { id: 1, status: "running", startedAt: alert.createdAt, addressesChecked: 0, alertsRaised: 0 };
      } else if (path.endsWith("/settings")) data = request.postDataJSON();
      else data = { ...alert, acknowledged: true };
    } else if (path.endsWith("/notifications")) data = {
      enabled: true, includeWarnings: false,
      channels: [{ channel: "ntfy", enabled: true, targetConfigured: true, targetHint: "https://ntfy.sh/…" }],
    };
    else if (path.endsWith("/access")) data = { authenticated: state.role !== "visitor", role: state.role, canOperate: state.role === "owner" };
    else if (path.endsWith("/settings")) data = { enabled: true, intervalMinutes: 30 };
    else if (path.endsWith("/alerts")) data = [alert];
    else if (path.endsWith("/summary")) data = {
      totalPuzzles: 160, solvedCount: 80, unsolvedCount: 80, exposedUnsolvedCount: 10,
      unacknowledgedAlerts: 1, criticalAlerts: 0, remainingRewardBtc: "100",
      lastScan: null, nextScanAt: null, monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 71,
    };
    else if (path.endsWith("/runs") || path.endsWith("/puzzles")) data = [];
    else { status = 503; data = { error: "Unrelated chain data disabled for permission test" }; }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
  });
  return state;
}
async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  if (await page.getByTestId("dialog-terms").count()) {
    await page.getByTestId("checkbox-accept-terms").click();
    await page.getByTestId("button-accept-terms").click();
  }
}
for (const role of ["visitor", "viewer"] as const) {
  test(`${role} can read monitor/dashboard data but cannot operate controls`, async ({ page }) => {
    const state = await prepare(page, role);
    await open(page, "/monitor");
    await expect(page.getByText("Public monitor event")).toBeVisible();
    await expect(page.getByTestId("alert-delivery-1-phone")).toContainText("failed");
    await expect(page.getByText("Public read-only view.", { exact: false })).toBeVisible();
    for (const id of ["button-scan-now", "button-save-schedule", "button-ack-1", "switch-monitor-enabled", "input-interval"]) {
      await expect(page.getByTestId(id)).toBeDisabled();
    }
    await expect(page.getByTestId("switch-open-only")).toBeEnabled();
    await expect(page.getByTestId("switch-notify-warnings")).toBeDisabled();
    await page.getByTestId("button-notify-expand-ntfy").click();
    await expect(page.getByTestId("input-notify-target-ntfy")).toBeDisabled();
    await expect(page.getByTestId("button-test-notify-ntfy")).toBeDisabled();
    await page.getByRole("link", { name: "Command", exact: true }).click();
    await expect(page.getByText("Public monitor event")).toBeVisible();
    await expect(page.getByTestId("button-ack-1")).toBeDisabled();
    expect(state.writes).toEqual([]);
  });
}
test("owner controls submit CSRF markers and surface revoked access", async ({ page }) => {
  const state = await prepare(page, "owner");
  await open(page, "/monitor");
  await expect(page.getByText("Signed in as monitor owner.")).toBeVisible();
  await page.getByTestId("button-scan-now").click();
  await expect(page.getByText("Scan started", { exact: true })).toBeVisible();
  await page.getByTestId("input-interval").fill("90");
  await page.getByTestId("button-save-schedule").click();
  await expect(page.getByText("Schedule saved", { exact: true })).toBeVisible();
  await page.getByTestId("button-ack-1").click();
  await expect.poll(() => state.writes.length).toBe(3);
  await page.getByTestId("switch-notify-warnings").click();
  await page.getByTestId("button-save-notify").click();
  await expect(page.getByText("Alert delivery saved", { exact: true })).toBeVisible();
  await page.getByTestId("button-notify-expand-ntfy").click();
  await page.getByTestId("button-test-notify-ntfy").click();
  await expect(page.getByText("Test alert sent", { exact: true })).toBeVisible();
  await expect.poll(() => state.writes.length).toBe(5);
  expect(state.writes.every((write) => write.marker === "1")).toBe(true);
  await page.getByRole("link", { name: "Command", exact: true }).click();
  await expect(page.getByTestId("button-ack-1")).toBeEnabled();
  state.forbidden = true;
  await page.getByTestId("button-ack-1").click();
  await expect(page.getByText("Forbidden: only the monitor owner can change shared monitor data.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("button-ack-1")).toBeDisabled();
});
