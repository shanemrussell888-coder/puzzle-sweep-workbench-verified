# Published custom-event verification

## Result

Passed on **2026-12-07**, against
<https://bitcoin-access-checker.replit.app>.
The published app's real, Replit-injected tracker collected all three requested
custom event types, and project analytics independently confirmed their names
and allowlisted properties.

## Preconditions and method

- Analytics access returned `authorized`.
- Deployment metadata reported a successful, public, always-running deployment.
- Published HTML included Replit's injected `https://i.replit.com/script.js`.
  No tracker script, website identifier, credential, or environment variable was
  added or configured by this verification.
- An initial project-analytics query over the preceding seven days returned no
  custom events or properties.
- A fresh browser session visited the published site between 10:26:02 and
  10:27:44 UTC. The real `window.umami.track` function was available.
  The browser was online, Do Not Track was unset, and offline preference was
  absent. No sign-in, key entry (including practice keys), transaction entry,
  signing, broadcast, or owner-setting changes were performed.
- The browser accepted the terms, selected Glossary, Mistakes & FAQ, then
  Start here on Practice, and downloaded the tools from the Security guide.
  The final UI confirmed “Tools loaded for this tab — including Verify, Build
  and Decode.”
- Nine tracker sends returned HTTP 200: three navigation/pageview sends and
  six sends corresponding to the requested custom interactions. Browser
  resource timing did not expose request bodies; the analytics queries below,
  rather than request timing alone, establish event names and property values.

## Project-analytics evidence

The post-journey queries covered the preceding seven days. Since the baseline
was empty and the returned timestamps matched the browser journey, all six
requested custom events below were newly collected during verification.

| Event | Count | Recorded custom properties | UTC timestamps on 2026-12-07 |
| --- | ---: | --- | --- |
| `terms_accepted` | 1 | None | 10:26:35 |
| `practice_section_selected` | 3 | `section=glossary`, `section=faq`, `section=start`, once each | 10:26:52–10:27:07 |
| `offline_tools_preparation` | 2 | `status=started`, `status=ready`, once each | 10:27:26–10:27:27 |

Property queries returned exactly five rows, all string properties:
three `section` rows and two `status` rows. No properties were recorded for
`terms_accepted`. No unexpected custom property keys or values appeared.

```sql
SELECT event_name, count() AS occurrences,
       min(created_at) AS first_seen, max(created_at) AS last_seen
FROM website_event
WHERE event_type = 2
  AND event_name IN (
    'terms_accepted', 'practice_section_selected', 'offline_tools_preparation'
  )
  AND created_at >= now() - INTERVAL 7 DAY
GROUP BY event_name
ORDER BY event_name
LIMIT 10
```

```sql
SELECT event_name, data_key, string_value, data_type,
       count() AS occurrences
FROM event_data
WHERE event_name IN (
    'terms_accepted', 'practice_section_selected', 'offline_tools_preparation'
  )
  AND created_at >= now() - INTERVAL 7 DAY
GROUP BY event_name, data_key, string_value, data_type
ORDER BY event_name, data_key, string_value
LIMIT 20
```

## Limits and blockers

- No collection blocker, tracker failure, or disabled-analytics condition was
  observed in this session.
- This verifies collection in the tested online, key-free session, not all
  visitors or browser configurations. Existing guards intentionally suppress
  custom events offline, with a held key, or with Do Not Track enabled.
- The `builder` section and preparation `failed`/`reset` states were not
  exercised in the published browser. A separate controlled local-browser
  regression test now forces a tool chunk to throw an error containing a test
  resource URL and raw error marker, then confirms the local tracker spy receives
  exactly `started`, `failed` and `reset` status values and neither string. This
  test does not load or configure a production tracker and does not collect
  published analytics.
- The existing `pnpm --filter @workspace/sweep-workbench run test:analytics`
  check passed; it covers payload allowlisting and fail-safe suppression.
- The browser regression runs as part of
  `pnpm --filter @workspace/sweep-workbench run test:offline-tools`.
- No application code, publishing settings, or credentials were changed.
