import type { publicSettings } from "./notify";

// An allowlist, not a list of fields to delete: new destination/credential/error
// fields must never accidentally become public when notification channels grow.
export function notificationStatus(settings: ReturnType<typeof publicSettings>) {
  return {
    enabled: settings.enabled,
    includeWarnings: settings.includeWarnings,
    channels: settings.channels.map((channel) => ({
      channel: channel.channel,
      enabled: channel.enabled,
      targetConfigured: channel.targetConfigured,
      lastTestAt: channel.lastTestAt,
      lastTestOk: channel.lastTestOk,
      lastDeliveryAt: channel.lastDeliveryAt,
    })),
  };
}
