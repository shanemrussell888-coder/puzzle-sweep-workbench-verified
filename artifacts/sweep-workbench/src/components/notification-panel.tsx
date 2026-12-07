import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Send } from "lucide-react";
import {
  useGetNotificationSettings, getGetNotificationSettingsQueryKey, useUpdateNotificationSettings, useSendTestNotification,
  type NotificationChannel, type NotificationChannelSettings, type NotificationChannelInput, type PhoneMode,
} from "@workspace/api-client-react";
import { toast } from "@/hooks/use-toast";
import { timeAgo } from "@/lib/safe";
import { Switch } from "@/components/ui/switch";
import { ErrorState, Panel, Pill, SkeletonRows, errMsg } from "@/components/kit";
import { cn } from "@/lib/utils";
import { monitorWriteRequest, useMonitorAccess } from "@/hooks/use-monitor-access";

type Meta = { value: NotificationChannel; label: string; field: string; placeholder: string; help: string };

export const CHANNEL_META: Meta[] = [
  { value: "ntfy", label: "Phone push (ntfy)", field: "Topic URL", placeholder: "https://ntfy.sh/your-long-secret-topic", help: "Install the free ntfy app, subscribe to a hard-to-guess topic name, and paste its URL here. Critical alerts arrive at max priority." },
  { value: "phone", label: "SMS / phone call (via Twilio)", field: "Twilio Auth Token", placeholder: "32-character auth token", help: "Uses your own Twilio account (twilio.com). Copy the Account SID and Auth Token from the Twilio console, and use a Twilio number you own as the sender. A call reads the alert aloud, which is harder to sleep through than a text. Twilio charges per message or call." },
  { value: "email", label: "Email (via Resend)", field: "Resend API key", placeholder: "re_...", help: "Sign up free at resend.com, create an API key with sending access, and paste it here. Without a verified domain, Resend only delivers to the email you signed up with." },
  { value: "telegram", label: "Telegram", field: "Bot token", placeholder: "123456789:AA...", help: "Create a bot with @BotFather, send it a message, then enter its token and your chat ID." },
  { value: "discord", label: "Discord", field: "Webhook URL", placeholder: "https://discord.com/api/webhooks/...", help: "Channel settings, Integrations, Webhooks, New Webhook, Copy URL." },
  { value: "slack", label: "Slack", field: "Webhook URL", placeholder: "https://hooks.slack.com/services/...", help: "Create an Incoming Webhook in your Slack app settings." },
  { value: "webhook", label: "Other webhook (JSON)", field: "Webhook URL", placeholder: "https://example.com/hook", help: "Receives a JSON POST with title, text, link and the alert details. Works with Zapier or Make." },
];

export const channelLabel = (c: string) => CHANNEL_META.find((m) => m.value === c)?.label ?? c;

type Draft = { enabled: boolean; target: string; chatId: string; emailTo: string; emailFrom: string; accountSid: string; phoneTo: string; phoneFrom: string; phoneMode: PhoneMode; clear: boolean };

const draftFrom = (c: NotificationChannelSettings): Draft => ({
  enabled: c.enabled, target: "", chatId: c.telegramChatId ?? "", emailTo: c.emailTo ?? "", emailFrom: c.emailFrom ?? "",
  accountSid: c.twilioAccountSid ?? "", phoneTo: c.phoneTo ?? "", phoneFrom: c.phoneFrom ?? "", phoneMode: c.phoneMode ?? "sms", clear: false,
});

function isDirty(d: Draft, c: NotificationChannelSettings): boolean {
  return d.clear || d.enabled !== c.enabled || d.target.trim() !== ""
    || (c.channel === "telegram" && d.chatId.trim() !== (c.telegramChatId ?? ""))
    || (c.channel === "email" && (d.emailTo.trim() !== (c.emailTo ?? "") || d.emailFrom.trim() !== (c.emailFrom ?? "")))
    || (c.channel === "phone" && (d.accountSid.trim() !== (c.twilioAccountSid ?? "") || d.phoneTo.trim() !== (c.phoneTo ?? "") || d.phoneFrom.trim() !== (c.phoneFrom ?? "") || d.phoneMode !== (c.phoneMode ?? "sms")));
}

const inputCls = "mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 font-mono text-sm";

export function NotificationPanel() {
  const qc = useQueryClient();
  const access = useMonitorAccess();
  const settings = useGetNotificationSettings({ query: { queryKey: getGetNotificationSettingsQueryKey() } });
  const refresh = () => qc.invalidateQueries({ queryKey: getGetNotificationSettingsQueryKey() });

  const [enabled, setEnabled] = useState(false);
  const [includeWarnings, setIncludeWarnings] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<NotificationChannel, Draft>>>({});
  const [open, setOpen] = useState<NotificationChannel | null>(null);
  useEffect(() => {
    if (!settings.data) return;
    setEnabled(settings.data.enabled);
    setIncludeWarnings(settings.data.includeWarnings);
    setDrafts(Object.fromEntries(settings.data.channels.map((c) => [c.channel, draftFrom(c)])));
  }, [settings.data]);

  const save = useUpdateNotificationSettings({ request: monitorWriteRequest, mutation: {
    onSuccess: () => { toast({ title: "Alert delivery saved" }); refresh(); },
    onError: (e) => { void access.refetch(); toast({ title: "Could not save", description: errMsg(e), variant: "destructive" }); },
  } });
  const test = useSendTestNotification({ request: monitorWriteRequest, mutation: {
    onSuccess: (r) => { toast({ title: r.ok ? "Test alert sent" : "Test alert failed", description: r.message, variant: r.ok ? "default" : "destructive" }); refresh(); },
    onError: (e) => toast({ title: "Test alert failed", description: errMsg(e), variant: "destructive" }),
  } });

  const d = settings.data;
  const byChannel = new Map((d?.channels ?? []).map((c) => [c.channel, c]));
  const patch = (ch: NotificationChannel, p: Partial<Draft>) => setDrafts((all) => ({ ...all, [ch]: { ...all[ch]!, ...p } }));
  const hasDest = (ch: NotificationChannel) => { const dr = drafts[ch]; const c = byChannel.get(ch); return !!dr && !dr.clear && (dr.target.trim() !== "" || !!c?.targetConfigured); };
  const activeCount = CHANNEL_META.filter((m) => drafts[m.value]?.enabled && hasDest(m.value)).length;
  const dirtyChannels = (d?.channels ?? []).filter((c) => drafts[c.channel] && isDirty(drafts[c.channel]!, c));
  const dirty = !!d && (enabled !== d.enabled || includeWarnings !== d.includeWarnings || dirtyChannels.length > 0);

  const onSave = () => {
    if (!access.canOperate) return;
    const channels: NotificationChannelInput[] = dirtyChannels.map((c) => {
      const dr = drafts[c.channel]!;
      return {
        channel: c.channel,
        enabled: dr.enabled && hasDest(c.channel),
        clear: dr.clear || undefined,
        target: dr.target.trim() || undefined,
        telegramChatId: c.channel === "telegram" ? dr.chatId.trim() || null : null,
        emailTo: c.channel === "email" ? dr.emailTo.trim() || null : null,
        emailFrom: c.channel === "email" ? dr.emailFrom.trim() || null : null,
        ...(c.channel === "phone" ? { twilioAccountSid: dr.accountSid.trim() || null, phoneTo: dr.phoneTo.trim() || null, phoneFrom: dr.phoneFrom.trim() || null, phoneMode: dr.phoneMode } : {}),
      };
    });
    save.mutate({ data: { enabled: enabled && activeCount > 0, includeWarnings, channels } });
  };

  return (
    <Panel kicker="Delivery" title="Alerts outside the app" testId="panel-notifications">
      {settings.isLoading ? <SkeletonRows rows={3} /> : settings.isError ? <ErrorState message={errMsg(settings.error)} onRetry={() => settings.refetch()} /> : (
        <div className="space-y-3 text-[13px]">
          <p className="text-[12px] text-muted-foreground">Get pinged when an unsolved puzzle is being spent or its public key is exposed, even with this page closed. Turn on as many channels as you like; each alert is sent once per channel.</p>
          <label className="flex items-center justify-between">Send alerts<Switch checked={enabled} onCheckedChange={setEnabled} disabled={!access.canOperate || (activeCount === 0 && !enabled)} data-testid="switch-notify-enabled" /></label>
          {activeCount === 0 && <div className="-mt-2 text-[11.5px] text-muted-foreground">Turn on at least one channel below first.</div>}

          <ul className="divide-y divide-border rounded-md border border-border" data-testid="list-notify-channels">
            {CHANNEL_META.map((meta) => {
              const c = byChannel.get(meta.value);
              const dr = drafts[meta.value];
              if (!c || !dr) return null;
              const expanded = open === meta.value;
              const saved = c.targetConfigured && !dr.clear;
              const chDirty = isDirty(dr, c);
              return (
                <li key={meta.value} data-testid={"notify-channel-" + meta.value}>
                  <div className="flex items-center gap-2 px-3 py-2">
                    <button type="button" onClick={() => setOpen(expanded ? null : meta.value)} aria-expanded={expanded} data-testid={"button-notify-expand-" + meta.value} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                      <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
                      <span className="truncate font-medium">{meta.label}</span>
                      {c.enabled && c.targetConfigured ? <Pill tone="pass">on</Pill> : saved ? <Pill tone="info">saved</Pill> : null}
                      {c.lastDeliveryError && <Pill tone="fail">error</Pill>}
                    </button>
                    <Switch
                      disabled={!access.canOperate}
                      checked={dr.enabled}
                      onCheckedChange={(v) => { patch(meta.value, { enabled: v }); if (v && !hasDest(meta.value)) setOpen(meta.value); }}
                      aria-label={"Send to " + meta.label}
                      data-testid={"switch-notify-channel-" + meta.value}
                    />
                  </div>
                  {expanded && (
                    <fieldset disabled={!access.canOperate} className="space-y-2.5 border-t border-border bg-background/40 px-3 py-2.5">
                      <div className="text-[11.5px] text-muted-foreground">{meta.help}</div>
                      <div>
                        <label htmlFor={"notify-target-" + meta.value}>{meta.field}</label>
                        <input id={"notify-target-" + meta.value} type="password" autoComplete="off" value={dr.target} onChange={(e) => patch(meta.value, { target: e.target.value, clear: false })} placeholder={saved ? `Saved: ${c.targetHint ?? ""} (leave blank to keep)` : meta.placeholder} data-testid={"input-notify-target-" + meta.value} className={inputCls} />
                      </div>
                      {meta.value === "telegram" && (
                        <div>
                          <label htmlFor="notify-chat">Chat ID</label>
                          <input id="notify-chat" value={dr.chatId} onChange={(e) => patch("telegram", { chatId: e.target.value })} placeholder="123456789 or @channelname" data-testid="input-notify-chat" className={inputCls} />
                        </div>
                      )}
                      {meta.value === "email" && (
                        <>
                          <div>
                            <label htmlFor="notify-email-to">Send alerts to</label>
                            <input id="notify-email-to" type="email" autoComplete="email" value={dr.emailTo} onChange={(e) => patch("email", { emailTo: e.target.value })} placeholder="you@example.com" data-testid="input-notify-email-to" className={inputCls} />
                          </div>
                          <div>
                            <label htmlFor="notify-email-from">From address <span className="text-muted-foreground">(optional)</span></label>
                            <input id="notify-email-from" value={dr.emailFrom} onChange={(e) => patch("email", { emailFrom: e.target.value })} placeholder="alerts@your-verified-domain.com" data-testid="input-notify-email-from" className={inputCls} />
                            <div className="mt-1 text-[11.5px] text-muted-foreground">Leave blank to use Resend's test sender (onboarding@resend.dev).</div>
                          </div>
                        </>
                      )}
                      {meta.value === "phone" && (
                        <>
                          <div>
                            <label htmlFor="notify-phone-sid">Account SID</label>
                            <input id="notify-phone-sid" autoComplete="off" value={dr.accountSid} onChange={(e) => patch("phone", { accountSid: e.target.value })} placeholder="AC..." data-testid="input-notify-phone-sid" className={inputCls} />
                          </div>
                          <div>
                            <label htmlFor="notify-phone-to">Alert this number</label>
                            <input id="notify-phone-to" type="tel" autoComplete="tel" value={dr.phoneTo} onChange={(e) => patch("phone", { phoneTo: e.target.value })} placeholder="+14155550123" data-testid="input-notify-phone-to" className={inputCls} />
                          </div>
                          <div>
                            <label htmlFor="notify-phone-from">From your Twilio number</label>
                            <input id="notify-phone-from" type="tel" value={dr.phoneFrom} onChange={(e) => patch("phone", { phoneFrom: e.target.value })} placeholder="+14155550199" data-testid="input-notify-phone-from" className={inputCls} />
                            <div className="mt-1 text-[11.5px] text-muted-foreground">Use international form with the country code, e.g. +44 7700 900123 as +447700900123.</div>
                          </div>
                          <fieldset>
                            <legend>Send as</legend>
                            <div className="mt-1 inline-flex rounded-md border border-border p-0.5" role="radiogroup" aria-label="Send as">
                              {(["sms", "call"] as const).map((m) => (
                                <button key={m} type="button" role="radio" aria-checked={dr.phoneMode === m} onClick={() => patch("phone", { phoneMode: m })} data-testid={"button-notify-phone-mode-" + m} className={cn("rounded px-2.5 py-1 text-[12px] font-semibold", dr.phoneMode === m ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>
                                  {m === "sms" ? "Text message" : "Phone call"}
                                </button>
                              ))}
                            </div>
                          </fieldset>
                        </>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" disabled={!c.targetConfigured || chDirty || test.isPending} onClick={() => test.mutate({ data: { channel: meta.value } })} title={chDirty ? "Save first" : undefined} data-testid={"button-test-notify-" + meta.value} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-[12px] font-semibold disabled:opacity-40">
                          <Send className={cn("size-3.5", test.isPending && test.variables?.data.channel === meta.value && "animate-pulse")} />Send test
                        </button>
                        {c.targetConfigured && (
                          <button type="button" onClick={() => patch(meta.value, { clear: !dr.clear, enabled: false, target: "" })} data-testid={"button-notify-clear-" + meta.value} className="rounded-md px-2 py-1.5 text-[12px] text-muted-foreground underline-offset-2 hover:underline">
                            {dr.clear ? "Keep saved destination" : "Remove destination"}
                          </button>
                        )}
                        {chDirty && <span className="text-[11.5px] text-muted-foreground">Save to test this channel.</span>}
                      </div>
                      {(c.lastTestAt || c.lastDeliveryAt || c.lastDeliveryError) && (
                        <div className="space-y-1 text-[11.5px] text-muted-foreground">
                          {c.lastTestAt && <div className="flex items-center gap-2" data-testid={"text-notify-last-test-" + meta.value}>Last test {timeAgo(c.lastTestAt)} <Pill tone={c.lastTestOk ? "pass" : "fail"}>{c.lastTestOk ? "delivered" : "failed"}</Pill></div>}
                          {c.lastTestError && <div className="text-fail">{c.lastTestError}</div>}
                          {c.lastDeliveryAt && <div>Last alert delivered {timeAgo(c.lastDeliveryAt)}</div>}
                          {c.lastDeliveryError && <div className="text-fail">Last delivery error: {c.lastDeliveryError}</div>}
                        </div>
                      )}
                    </fieldset>
                  )}
                </li>
              );
            })}
          </ul>

          <label className="flex items-center justify-between">Also send warnings<Switch disabled={!access.canOperate} checked={includeWarnings} onCheckedChange={setIncludeWarnings} data-testid="switch-notify-warnings" /></label>
          <div className="text-[11.5px] text-muted-foreground -mt-2">Critical alerts (key exposed, spend in progress, puzzle swept) are always sent. Warnings add new transactions and balance changes.</div>
          <button type="button" disabled={!access.canOperate || !dirty || save.isPending} onClick={onSave} data-testid="button-save-notify" className="w-full rounded-md bg-accent px-3 py-2 font-semibold text-accent-foreground disabled:opacity-40">{save.isPending ? "Saving" : "Save"}</button>
        </div>
      )}
    </Panel>
  );
}
