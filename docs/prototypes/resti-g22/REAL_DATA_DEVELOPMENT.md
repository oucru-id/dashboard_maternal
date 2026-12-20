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
     registry-admin emails.
3. Login with an authorized admin who has clinical-detail permission and navigate
   to Tabel Sasaran Risiko Tinggi → Pratinjau perkembangan RESTI. The initial
   group is baseline candidate active before HPL; other baseline groups can be
   selected separately. Select Puskesmas, factor, evidence color, review flag,
   or search name. Counts are episodes and episode-factors, not unique mothers.
4. Validate results for multiple Puskesmas and the unmapped bucket against QA,
   validate timestamps/numerical values against actual evidence, and manually
   check a lost-history case remains yellow and red-with-review shows the badge.
   Check unauthorized/expired accounts, no data leakage on logout, navigation,
   pagination, and the disabled feature gate. NIK is always masked in preview.
   No preview export. Never include patient data in issue reports or the public
   repository.

If the gate is unset, no candidate data can be queried from this endpoint.
All Puskesmas/bidan accounts remain excluded from this preview; filtering per
Puskesmas does not grant them access. Their own scoped rollout requires a
separate clinical-release and access review. Do not merge/deploy to production
while the cohort/candidate is under adjudication.

## Local tests

```sh
node tests/lbr_dashboard_contract_test.js
node tests/resti_progress_preview_contract_test.js
```

These exercise source contracts, mocked access gate, SQL allowlist, parameterized
filters, paging, and fail-closed checks. They do not verify live BigQuery,
production IAM, clinical validity, or rendered browser behavior. Run actual
development smoke testing after the BigQuery QA.
