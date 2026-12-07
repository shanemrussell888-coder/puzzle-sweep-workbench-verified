import assert from "node:assert/strict";
import { test } from "node:test";
import { trackEvent } from "../src/lib/analytics.ts";

test("custom analytics is allowlisted, fail-safe and never queued", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const calls = [];
  const fake = {
    navigator: { onLine: true, doNotTrack: "0" },
    localStorage: { getItem: () => null },
    umami: { track: (...args) => calls.push(args) },
  };
  Object.defineProperty(globalThis, "window", { value: fake, configurable: true });
  try {
    for (const status of ["started", "ready", "failed", "reset"]) {
      trackEvent({ name: "offline_tools_preparation", status, privateKey: "never send" }, () => true);
    }
    for (const section of ["start", "builder", "glossary", "faq"]) {
      trackEvent({ name: "practice_section_selected", section, address: "never send" }, () => true);
    }
    trackEvent({ name: "terms_accepted", raw: "never send" }, () => true);
    for (const theme of ["light", "dark", "system", "scheduled"]) {
      trackEvent({ name: "theme_changed", theme, schedule: "never send" }, () => true);
    }
    for (const filter of ["all", "unsolved", "solved", "exposed", "critical"]) {
      trackEvent({ name: "puzzle_filter_selected", filter, search: "never send" }, () => true);
    }
    trackEvent({ name: "puzzle_details_opened", address: "never send", number: 66 }, () => true);
    trackEvent({ name: "puzzle_list_retry_requested", error: "never send" }, () => true);
    assert.deepEqual(calls, [
      ...["started", "ready", "failed", "reset"].map(status => ["offline_tools_preparation", { status }]),
      ...["start", "builder", "glossary", "faq"].map(section => ["practice_section_selected", { section }]),
      ["terms_accepted", undefined],
      ...["light", "dark", "system", "scheduled"].map(theme => ["theme_changed", { theme }]),
      ...["all", "unsolved", "solved", "exposed", "critical"].map(filter => ["puzzle_filter_selected", { filter }]),
      ["puzzle_details_opened", undefined],
      ["puzzle_list_retry_requested", undefined],
    ]);
    const count = calls.length;
    const event = { name: "terms_accepted" };
    trackEvent(event, () => false); // offline preference or held key
    trackEvent(event, () => { throw Error("safety check unavailable"); });
    trackEvent({ name: "unknown", raw: "secret" }, () => true);
    trackEvent({ name: "practice_section_selected", section: "user content" }, () => true);
    trackEvent({ name: "offline_tools_preparation", status: "raw error" }, () => true);
    trackEvent({ name: "theme_changed", theme: "user content" }, () => true);
    trackEvent({ name: "puzzle_filter_selected", filter: "private search" }, () => true);
    const newEvents = [
      { name: "theme_changed", theme: "dark" },
      { name: "puzzle_filter_selected", filter: "all" },
      { name: "puzzle_details_opened" },
      { name: "puzzle_list_retry_requested" },
    ];
    for (const next of newEvents) trackEvent(next, () => false);
    fake.navigator.onLine = false;
    trackEvent(event, () => true);
    for (const next of newEvents) trackEvent(next, () => true);
    fake.navigator.onLine = true;
    fake.navigator.doNotTrack = "1";
    trackEvent(event, () => true);
    for (const next of newEvents) trackEvent(next, () => true);
    fake.navigator.doNotTrack = "0";
    fake.localStorage.getItem = () => "1";
    trackEvent(event, () => true);
    for (const next of newEvents) trackEvent(next, () => true);
    fake.localStorage.getItem = () => { throw Error("storage blocked"); };
    trackEvent(event, () => true);
    assert.equal(calls.length, count);
    fake.localStorage.getItem = () => null;
    fake.umami = undefined;
    assert.doesNotThrow(() => trackEvent(event, () => true));
    fake.umami = { track: () => { throw Error("tracker failed"); } };
    assert.doesNotThrow(() => trackEvent(event, () => true));
    fake.umami = { track: () => Promise.reject(Error("network failed")) };
    trackEvent(event, () => true);
    await new Promise(resolve => setTimeout(resolve, 0));
    fake.umami = { track: (...args) => calls.push(args) };
    assert.equal(calls.length, count, "suppressed events are not replayed");
    Reflect.deleteProperty(globalThis, "window");
    assert.doesNotThrow(() => trackEvent(event, () => true));
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
