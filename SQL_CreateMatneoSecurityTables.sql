-- MATNEO 2.0 application security tables.
-- SOURCE ONLY: do not run until the security dataset location, IAM, and owner
-- have been approved. This script never creates or changes clinical tables.
-- The observed failed bootstrap query ran in asia-southeast2. Confirm that
-- matneo_matching is also in asia-southeast2 and that this dataset does not
-- already exist in another location before running this script.
-- Expected dataset: spheres-lombok-barat.matneo_app_security

SET @@location = 'asia-southeast2';

CREATE SCHEMA IF NOT EXISTS `spheres-lombok-barat.matneo_app_security`
OPTIONS (
  location = 'asia-southeast2',
  description = 'MATNEO 2.0 application authorization registry. No patient data.'
);

CREATE TABLE IF NOT EXISTS `spheres-lombok-barat.matneo_app_security.users` (
  email STRING NOT NULL,
  display_name STRING,
  role STRING NOT NULL,
  is_active BOOL NOT NULL,
  can_view_full_nik BOOL NOT NULL,
  can_view_clinical_detail BOOL NOT NULL,
  can_view_cross_region BOOL NOT NULL,
  created_at TIMESTAMP NOT NULL,
  updated_at TIMESTAMP NOT NULL
)
OPTIONS (
  description = 'MATNEO 2.0 authorized Google Workspace users. No passwords or patient data.'
);

CREATE TABLE IF NOT EXISTS `spheres-lombok-barat.matneo_app_security.user_scopes` (
  email STRING NOT NULL,
  scope_type STRING NOT NULL,
  scope_id STRING NOT NULL,
  scope_label STRING,
  is_verified BOOL NOT NULL,
  is_active BOOL NOT NULL,
  verified_by STRING,
  verified_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL,
  updated_at TIMESTAMP NOT NULL
)
OPTIONS (
  description = 'Verified authorization scopes only. Candidate Puskesmas labels must never be inserted as verified scope mappings.'
);

-- Read-only checks to run after controlled provisioning.
SELECT role, is_active, COUNT(*) AS users
FROM `spheres-lombok-barat.matneo_app_security.users`
GROUP BY role, is_active
ORDER BY role, is_active;

SELECT scope_type, is_verified, is_active, COUNT(*) AS scopes
FROM `spheres-lombok-barat.matneo_app_security.user_scopes`
GROUP BY scope_type, is_verified, is_active
ORDER BY scope_type, is_verified, is_active;
