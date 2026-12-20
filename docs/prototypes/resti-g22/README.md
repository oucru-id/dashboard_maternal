# Perkembangan RESTI — G2.2 candidate UI prototype

**Standalone preview only; no integration, no deployment.** Open
`RESTI_G22_dashboard_preview.html` locally. The fixtures are fictional. The
page uses no server calls or external assets and cannot access patient data.
No production application files, SQL, schedulers, security policy or
allowlist are changed.

## Design / scope

- Grain = pregnancy episode × tracked risk factor; count distinct episode IDs
  separately. Do not sum factor counts into a unique-mother count.
- The factor's first positive evidence, latest factor evidence and latest ANC
  date are distinct. If there is no later factor measurement, show the last
  known evidence instead of treating a later ANC as evidence of recovery.
- Keep the original G2.1 safety color and episode display status unchanged.
  G2.2 is a presentation distinction: a source-review-only unambiguous
  last positive can be highlighted red **together with an obligatory review
  badge**. Neither a negative with a review flag nor a missing assessment can
  be automatically green. Lost history, date regressions and conflicts
  remain under review. Green on one factor is not clearance of the episode.
- Fixture filters and counts are for local demo only. Facility controls here
  are not authorization controls.

## Required integration contract (not implemented)

After a separate approved read-model release, reuse the existing LBR session
actor and server-side scope/clinical-detail checks from
`MatneoHighRiskDashboardService.gs`. The server must derive authorized
membership from the approved scoped episode read model; never from a browser
filter or the candidate archive. Use named query parameters, the existing
read policy, bounded server-side pagination, and an explicit field whitelist.
Verify authorized joins are one-to-one by episode and factor, on a coherent
run/snapshot. Mask NIK and keep identity permissions, audit logging and scope
fail-closed. No raw clinical JSON or encounter/source keys to the browser.
Only allow-listed evidence values, source labels and dates may be displayed.
Archive tables, candidate review queues and full clinical records must not
be exposed via the web app. Do not grant new IAM without separate approval.

Future scoped payload uses the approved factor grain, and includes first and
last positive dates, last negative date, latest factor evidence date and
last ANC date, first/latest approved evidence values, original safety color,
presentation color, evidence quality / review flag and original episode status.
No client-side recomputation of clinical rules. Source review remains visible
in filters and detail; review flag cannot disappear on a red highlight.

Keep the live dashboard on its current production sources until the reviewed
read model, membership QA, role/scope checks, freshness, rollback and separate
deployment approval are completed. Candidate release HOLD is not approval.

## Local verification

```sh
node preview_contract_test.js
```

Offline test checks synthetic fixture rendering logic, patient/factor filter,
empty states, count separation, review badges, detail, green factor versus red
episode, and absence of external calls. A real browser smoke test (desktop and
mobile), staffed scope authorization, live schema and data checks remain
required. No medical decisions are made from this demo.
