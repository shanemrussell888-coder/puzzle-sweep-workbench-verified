# Published custom-event verification

## Result

- **Custom analytics on `https://btcbuild2sweep.com`**: **Passed on 2026-12-11**.
  The published app's real, Replit-injected tracker collected all three
  requested custom event types on `hostname = 'btcbuild2sweep.com'`, and project
  analytics independently confirmed their names and allowlisted properties.
  (An earlier verification on 2026-12-07 collected the same six events on
  `bitcoin-access-checker.replit.app`.)
- **Live canonical metadata and discovery files on `https://btcbuild2sweep.com`**:
  **Pending production deployment update (checked 2026-12-11)**. HTTPS is live
  and returns HTTP 200 across public routes, `/sitemap.xml`, `/robots.txt`,
  `/llms.txt`, and `/social-card.png`, but the currently serving production
  build still emits `https://bitcoin-access-checker.replit.app` in canonical,
  Open Graph, Twitter, JSON-LD, `sitemap.xml` (173 `<loc>` entries),
  `robots.txt`, and `llms.txt` because the domain-cutover commit on `main` has
  not been deployed to production yet.

## Preconditions and method (2026-12-11)

- Analytics access returned `authorized`.
- Deployment metadata reported a successful, public, always-running VM
  deployment with `https://btcbuild2sweep.com` active in `additionalUrls`
  (`primaryUrl` reported `https://crypticly.net`).
- Published HTML on `https://btcbuild2sweep.com` included Replit's injected
  `https://i.replit.com/script.js`. No tracker script, website identifier,
  credential, or environment variable was added or configured by this
  verification.
- A baseline project-analytics query over the preceding 14 days returned 4
  pageviews and **0 custom events** on `hostname = 'btcbuild2sweep.com'`.
- A fresh browser session visited `https://btcbuild2sweep.com` between
  07:20:24 and 07:21:43 UTC on 2026-12-11. The browser was online, Do Not Track
  was unset, and offline preference was absent. No sign-in, key entry
  (including practice keys), transaction entry, signing, broadcast, or
  owner-setting changes were performed.
- The browser accepted the terms (~07:20:36 UTC), selected Glossary
  (~07:20:54 UTC), Mistakes & FAQ (~07:21:02 UTC), then Start here
  (~07:21:08 UTC) on `/practice`, and downloaded the tools from `/security`
  (~07:21:29 UTC). The final UI confirmed “Tools loaded for this tab —
  including Verify, Build and Decode.”
- Nine `fetch` POST requests to `https://i.replit.com/api/send` were observed
  during the session (three pageview sends and six custom-event sends). The
  project-analytics queries below establish the recorded hostname, event names,
  and property values.

## Project-analytics evidence (2026-12-11, `hostname = 'btcbuild2sweep.com'`)

The post-journey queries filtered explicitly by `hostname = 'btcbuild2sweep.com'`
over the preceding seven days. Since the baseline for `btcbuild2sweep.com` had
zero custom events and the returned timestamps matched the browser journey, all
six custom events below were newly collected on `btcbuild2sweep.com`.

| Event | Count | Recorded custom properties | UTC timestamps on 2026-12-11 |
| --- | ---: | --- | --- |
| `terms_accepted` | 1 | None | 07:20:36 |
| `practice_section_selected` | 3 | `section=glossary`, `section=faq`, `section=start`, once each | 07:20:52–07:21:06 |
| `offline_tools_preparation` | 2 | `status=started`, `status=ready`, once each | 07:21:29 |

Property queries joined to `website_event` on `hostname = 'btcbuild2sweep.com'`
returned exactly five rows, all string properties (`data_type = 1`): three
`section` rows (`glossary`, `faq`, `start`) and two `status` rows (`started`,
`ready`). No properties were recorded for `terms_accepted`. An unfiltered
custom-event query for `hostname = 'btcbuild2sweep.com'` confirmed no
unexpected custom event names or property keys/values appeared.

```sql
SELECT event_name, count() AS occurrences,
       min(created_at) AS first_seen, max(created_at) AS last_seen
FROM website_event
WHERE event_type = 2
  AND hostname = 'btcbuild2sweep.com'
  AND event_name IN (
    'terms_accepted', 'practice_section_selected', 'offline_tools_preparation'
  )
  AND created_at >= now() - INTERVAL 7 DAY
GROUP BY event_name
ORDER BY event_name
LIMIT 10
```

```sql
SELECT ed.event_name, ed.data_key, ed.string_value, ed.data_type,
       count() AS occurrences, min(ed.created_at) AS first_seen, max(ed.created_at) AS last_seen
FROM event_data ed
INNER JOIN website_event we ON ed.event_id = we.event_id
WHERE we.hostname = 'btcbuild2sweep.com'
  AND ed.event_name IN (
    'terms_accepted', 'practice_section_selected', 'offline_tools_preparation'
  )
  AND ed.created_at >= now() - INTERVAL 7 DAY
GROUP BY ed.event_name, ed.data_key, ed.string_value, ed.data_type
ORDER BY ed.event_name, ed.data_key, ed.string_value
LIMIT 20
```

## Live metadata and discovery check (2026-12-11)

Direct HTTPS requests to `https://btcbuild2sweep.com` returned HTTP 200 on `/`,
`/verify`, `/puzzles`, `/puzzles/66`, `/practice`, `/security`, `/hunting`,
`/account`, `/robots.txt`, `/llms.txt`, `/sitemap.xml`, and `/social-card.png`
(55,108 bytes, `image/png`), with `/account` returning `noindex, follow` and no
canonical/JSON-LD. However, every canonical URL, Open Graph URL/image, Twitter
image, JSON-LD `@id`/`url`, `sitemap.xml` `<loc>` (173/173), `robots.txt`
`Sitemap:` line, and `llms.txt` link still referenced
`https://bitcoin-access-checker.replit.app`. Re-run this check once the
`btcbuild2sweep.com` domain-cutover build is deployed to production.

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
