# G2.2 restricted real-data development preview

This branch adds the development preview behind an explicit server-side feature
gate. It does not change the production cohort, ANC linkage, clinical classification,
existing dashboard table, or the Apps Script deployment.

## BigQuery prerequisite

Run the separately delivered `06_RESTI_G22_CANDIDATE_VIEW.sql` in region
`asia-southeast2`, after a successful G2.1 candidate refresh. It creates only
`matneo_matching.v_anc_resti_progress_dashboard_candidate_g22` and temporary QA
tables. Require `PASS_CANDIDATE_VIEW_ONLY`; do not proceed if an ASSERT fails.
The view follows the most recent successful candidate run, matches IDs to the
current snapshot and preserves original safety colors and review flags. It
exposes no names or NIK. The existing BNBA view provides the identity and
verified operational Puskesmas/desa in the server-side join. Unmapped records
remain visible in a separate bucket. Presentation-only aliases (the known 20 LBR
Puskesmas names, optionally with the Puskesmas prefix) are canonicalized in the
preview server grouping, list, and filter. Raw QA from query 06 may show names
with and without prefix separately; combine those known aliases when comparing.
Unknown labels stay visible. This does not change operational geography or access.
One row is an episode-factor, not one mother. No automatic green upgrades or
clinical release.

## Isolated development deployment (not yet performed)

1. Verify the BigQuery QA and the existing development runtime's read permissions
   for the two views and query-job permissions. Have the project owner review
   narrowly scoped IAM; do not grant blanket archive access.
2. Use a separate, access-restricted development Apps Script project, not
   production script properties or a production deployment. Retain all existing
   session, registry and access controls. Set these properties only in the
   development project:
   - `LBR_RESTI_PROGRESS_DEV_PREVIEW` = `true`
   - `LBR_RESTI_PROGRESS_PREVIEW_EMAILS` = comma-separated explicitly authorized
     login emails (registry admins with clinical-detail permission and selected
     registered Puskesmas/bidan accounts).
   - `LBR_RESTI_PROGRESS_SCOPED_MODE` = `ALLOWLIST` for a pilot with named
     regional accounts. Unset or invalid values disable regional access.
     `ALL_VERIFIED` enables all eligible regional accounts in the isolated
     development project without email allowlisting, only after acceptance
     testing and explicit authorization. Both modes still require verified
     assignments, an active MATNEO registry account, the existing restricted
     login/session, and the main feature gate. Admins always require explicit
     email allowlisting and clinical-detail permission.
3. Login with an authorized account and navigate to Tabel Sasaran Risiko Tinggi
   → Pratinjau perkembangan RESTI. The initial group is baseline candidate
   active before HPL; other baseline groups can be selected separately.
   Select Puskesmas, factor, evidence color, review flag, or search name.
   Counts are episodes and episode-factors within the authorized data, not
   unique mothers. For regional accounts, latest ANC is a scoped maximum.
4. Validate with an admin, one Puskesmas account and one bidan account.
   Compare regional rows and aggregates to their verified scopes and QA.
   A Puskesmas account receives only exact assigned Puskesmas plus eligible
   verified-name multiple-bidan fallback; any contradictory definitive
   Puskesmas blocks the fallback. A bidan account receives only episodes
   with valid definitive assignment matching the Puskesmas, desa, and
   nama_bidan of its registered scope together. No fallback or all-desa
   expansion for bidan. Multiple active verified scopes are a union of
   those exact assignments. Unmapped cases never grant scope.
5. Test a different Puskesmas, another bidan in the same desa, unverified/
   inactive scopes, expired sessions, revoked access, no matches, pagination,
   logout and disabling the gates. Check a lost-history case remains yellow
   and red-with-review shows the required badge. Check numerical values and
   dates against actual evidence. NIK is always masked; no preview export.

All clinical response fields, totals, summaries, and selector options use the
server-side scoped join. Whole-candidate counts and identity-free membership
checks remain internal quality gates; no county-wide counts are returned to
regional accounts. A verified regional scope with zero matching factors is a
valid empty result, not a reason to fall back to county-wide data. Supplied
filters can only narrow that scoped join. UI labels and scope settings never
confer geographic authority; no registry writes or data pipeline changes.

This is a restricted candidate **development preview**, not approval for
clinical use. No automatic green promotions. Do not commit patient records,
passwords, or actual allowlist emails. Do not merge/deploy to production while
the cohort/candidate is under adjudication. The production rollout and
clinical-release gate require a separate decision.

## Local tests

```sh
node tests/lbr_dashboard_contract_test.js
node tests/resti_progress_preview_contract_test.js
```

These exercise source contracts, mocked sessions and registry reads using the
existing authorization service, SQL allowlist, bound filters, paging, scoped
empty results, and fail-closed checks. When Node provides `node:sqlite`, the
regional predicate is also executed against synthetic cross-facility, cross-desa,
cross-bidan, unmatched, and contradictory-assignment fixtures (with a small
BigQuery regex literal adaptation). They do not verify live BigQuery,
production IAM, clinical validity, or rendered browser behavior. Run actual
development smoke testing after the BigQuery QA.
