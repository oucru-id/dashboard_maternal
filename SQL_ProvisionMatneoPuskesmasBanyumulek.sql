-- Provision one approved, facility-scoped MATNEO 2.0 account for Puskesmas Banyumulek.
-- Review the app-login email and MATNEO_ALLOWED_DOMAINS before running.
-- The legacy account must already be active with role matneo_scoped.
-- This grants BNBA only for episodes definitively assigned to BANYUMULEK.
-- It does not grant full NIK, cross-region access, or legacy clinical pages.

SET @@location = 'asia-southeast2';

BEGIN
  DECLARE account_email STRING DEFAULT 'REPLACE_WITH_HERI_APP_LOGIN_EMAIL';
  DECLARE facility_name STRING DEFAULT 'BANYUMULEK';

  ASSERT REGEXP_CONTAINS(account_email, r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
    AND NOT STARTS_WITH(account_email, 'REPLACE_')
    AS 'Replace account_email with the approved app-login email.';

  ASSERT (
    SELECT COUNT(*) = 1
    FROM `spheres-lombok-barat.continuum_of_care_matneo.app_users`
    WHERE LOWER(email) = LOWER(account_email)
      AND role = 'matneo_scoped'
      AND is_active IS TRUE
  ) AS 'Expected exactly one active matneo_scoped login with this email.';

  ASSERT (
    SELECT COUNT(*) > 0
    FROM `spheres-lombok-barat.matneo_matching.v_high_risk_maternal_bnba_dashboard`
    WHERE puskesmas_penanggung_jawab = facility_name
  ) AS 'Facility name is not an exact official responsibility label in the production view.';

  ASSERT (
    SELECT COUNT(*) = 0
    FROM `spheres-lombok-barat.matneo_app_security.users`
    WHERE LOWER(email) = LOWER(account_email)
  ) AS 'Registry user already exists. Review it instead of inserting a duplicate.';

  ASSERT (
    SELECT COUNT(*) = 0
    FROM `spheres-lombok-barat.matneo_app_security.user_scopes`
    WHERE LOWER(email) = LOWER(account_email)
  ) AS 'Registry scope already exists. Review it instead of inserting a duplicate.';

  BEGIN
    BEGIN TRANSACTION;
    INSERT INTO `spheres-lombok-barat.matneo_app_security.users` (
      email, display_name, role, is_active, can_view_full_nik,
      can_view_clinical_detail, can_view_cross_region, created_at, updated_at
    ) VALUES (
      LOWER(account_email), 'Heri', 'puskesmas', TRUE, FALSE,
      FALSE, FALSE, CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP()
    );

    INSERT INTO `spheres-lombok-barat.matneo_app_security.user_scopes` (
      email, scope_type, scope_id, scope_label, is_verified, is_active,
      verified_by, verified_at, created_at, updated_at
    ) VALUES (
      LOWER(account_email), 'PUSKESMAS', facility_name,
      'Puskesmas Banyumulek', TRUE, TRUE,
      SESSION_USER(), CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP()
    );
    COMMIT TRANSACTION;
  EXCEPTION WHEN ERROR THEN
    ROLLBACK TRANSACTION;
    RAISE;
  END;

  SELECT u.email, u.role, u.is_active, u.can_view_full_nik,
    u.can_view_clinical_detail, u.can_view_cross_region,
    s.scope_type, s.scope_id, s.is_verified, s.is_active AS scope_active
  FROM `spheres-lombok-barat.matneo_app_security.users` AS u
  JOIN `spheres-lombok-barat.matneo_app_security.user_scopes` AS s
    ON LOWER(s.email) = LOWER(u.email)
  WHERE LOWER(u.email) = LOWER(account_email);
END;
