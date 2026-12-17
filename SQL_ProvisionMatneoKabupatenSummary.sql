-- One authorized Kabupaten account for aggregate dashboard access only.
-- Review and replace the email before running in BigQuery SQL editor.
-- It must match the password login email used in the LBR web app.
-- This script does not grant BNBA, full NIK, or cross-region permissions.

SET @@location = 'asia-southeast2';

BEGIN
  DECLARE account_email STRING DEFAULT 'REPLACE_WITH_APPROVED_WORKSPACE_EMAIL';

  ASSERT REGEXP_CONTAINS(account_email, r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
    AS 'Replace account_email with a valid approved Google Workspace email.';

  ASSERT (
    SELECT COUNT(*) = 1
    FROM `spheres-lombok-barat.continuum_of_care_matneo.app_users`
    WHERE LOWER(email) = LOWER(account_email)
      AND role = 'admin'
      AND is_active IS TRUE
  ) AS 'Expected exactly one active legacy admin with this email.';

  ASSERT (
    SELECT COUNT(*) = 0
    FROM `spheres-lombok-barat.matneo_app_security.users`
    WHERE LOWER(email) = LOWER(account_email)
  ) AS 'MATNEO authorization record already exists; review it instead of inserting a duplicate.';

  INSERT INTO `spheres-lombok-barat.matneo_app_security.users` (
    email, display_name, role, is_active, can_view_full_nik,
    can_view_clinical_detail, can_view_cross_region, created_at, updated_at
  ) VALUES (
    LOWER(account_email), NULL, 'kabupaten', TRUE, FALSE,
    FALSE, FALSE, CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP()
  );

  SELECT email, role, is_active, can_view_full_nik,
    can_view_clinical_detail, can_view_cross_region
  FROM `spheres-lombok-barat.matneo_app_security.users`
  WHERE LOWER(email) = LOWER(account_email);
END;
