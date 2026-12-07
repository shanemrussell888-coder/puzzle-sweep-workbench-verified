import { pgTable, serial, text, integer, timestamp, PgDialect } from "drizzle-orm/pg-core";

export const history = [];
export const faults = { auditInsert: false, auditUpdate: false, scan: false, settings: false, acknowledge: false };
export const monitorAuditTable = pgTable("monitor_owner_actions", {
  id: serial("id").primaryKey(), actorId: text("actor_id"), action: text("action"),
  outcome: text("outcome"), resourceId: integer("resource_id"),
  createdAt: timestamp("created_at"), finishedAt: timestamp("finished_at"),
});
const params = (query) => new PgDialect().sqlToQuery(query).params;

export const state = {
  settings: { enabled: true, intervalMinutes: 30 },
  scans: 0, updates: 0, acknowledgements: 0,
  notificationUpdates: 0, notificationTests: 0,
};
export const alert = {
  id: 1, puzzleNumber: 1, kind: "activity", severity: "info",
  message: "Fixture event", txid: null, acknowledged: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};
export const run = {
  id: 1, status: "running", startedAt: new Date("2026-01-01T00:00:00Z"),
  finishedAt: null, addressesChecked: 0, alertsRaised: 0, error: null, sourcesUsed: [],
};
// The real route handlers and response schemas run against an isolated store:
// tests never scan the network or mutate the application's database.
export const puzzleStateTable = { number: "number" };
export const puzzleEventsTable = { id: "id", acknowledged: "ack", severity: "severity", puzzleNumber: "puzzle", createdAt: "created" };
export const scanRunsTable = { id: "id", startedAt: "started" };
export const notificationSettingsTable = { id: "id" };
export const notificationChannelsTable = { channel: "channel" };
let notifications = { enabled: false, includeWarnings: false };
function chain(rows, audit = false) {
  const result = {
    where: (query) => {
      if (audit && query) rows = rows.filter((r) => r.id < params(query).at(-1));
      return result;
    },
    orderBy: () => result,
    limit: (limit) => { rows = rows.slice(0, limit); return result; },
    then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
  };
  return result;
}
export const db = {
  insert: (table) => {
    assertAuditTable(table);
    return { values: (data) => ({ returning: async () => {
      if (faults.auditInsert) throw new Error("private audit connection credential");
      const row = { id: (history.at(-1)?.id ?? 0) + 1, ...data, createdAt: new Date(), finishedAt: null, resourceId: null };
      history.push(row);
      return [row];
    } }) };
  },
  transaction: async (action) => action({
    update: () => ({
      set: (data) => ({
        where: () => ({
          returning: async () => {
            state.notificationUpdates++;
            notifications = data;
            return [notifications];
          },
        }),
      }),
    }),
  }),
  select: (fields) => ({
    from: (table) => table === monitorAuditTable
      ? chain([...history].reverse(), true)
      : chain(fields ? [{ n: 1 }] : table === puzzleEventsTable ? [alert] : table === scanRunsTable ? [run] : []),
  }),
  update: (table) => table === monitorAuditTable ? ({
    set: (data) => ({ where: async (query) => {
      if (faults.auditUpdate) throw new Error("private audit connection credential");
      Object.assign(history.find((r) => r.id === params(query).at(-1)), data);
    } }),
  }) : ({
    set: () => ({
      where: (query) => ({
        returning: async () => {
          if (faults.acknowledge) throw new Error("private acknowledge error");
          if (params(query).at(-1) !== alert.id) return [];
          state.acknowledgements++;
          return [{ ...alert, acknowledged: true }];
        },
      }),
    }),
  }),
};
function assertAuditTable(table) {
  if (table !== monitorAuditTable) throw new Error("Unexpected insert");
}
export const getSettings = async () => state.settings;
export const saveSettings = async (data) => {
  if (faults.settings) throw new Error("private settings error");
  state.updates++; return (state.settings = data);
};
export const startScan = async () => {
  if (faults.scan) throw new Error("private scan error");
  state.scans++; return run.id;
};
export const nextScanAt = null;
export const riskLevel = () => "normal";
export const isSolved = (p) => p.solved;
export const getNotificationRow = async () => notifications;
export const getChannelRows = async () => new Map();
export const publicSettings = (settings) => ({
  ...settings,
  channels: ["email", "phone", "telegram"].map((channel) => ({
    channel, enabled: true, targetConfigured: true,
    targetHint: "private-destination-hint",
    emailTo: "recipient@example.invalid", emailFrom: "sender@example.invalid",
    phoneTo: "+15555550123", phoneFrom: "+15555550199",
    twilioAccountSid: "AC_fixture_only", telegramChatId: "fixture-chat-id",
    phoneMode: "sms", lastTestAt: null, lastTestOk: true, lastDeliveryAt: null,
    lastTestError: "private-provider-test-error", lastDeliveryError: "private-provider-delivery-error",
  })),
});
export const deliveriesFor = async (ids) => new Map(ids.map((id) => [id, [{
  channel: "phone", status: "failed", sentAt: null,
  error: "Provider rejected +15555550123 and recipient@example.invalid; AC_fixture_only",
}]]));
export const sendTest = async () => { state.notificationTests++; return { ok: true, message: "Fixture only: no notification sent" }; };
export const validateEmail = () => null;
export const validatePhone = () => null;
export const validateTarget = () => null;
export const assertPublicHost = async () => {};
export const dispatchPending = async () => {};
