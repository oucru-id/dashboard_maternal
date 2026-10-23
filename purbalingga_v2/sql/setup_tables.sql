-- Operational tables are separated from computed V3 evidence.
-- Run once with a deployment identity allowed to create tables.

CREATE TABLE IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk.app_users` (
  email STRING NOT NULL,
  display_name STRING,
  role STRING NOT NULL,
  facility_scopes ARRAY<STRING>,
  village_scopes ARRAY<STRING>,
  permissions ARRAY<STRING>,
  is_active BOOL NOT NULL,
  created_at TIMESTAMP NOT NULL,
  updated_at TIMESTAMP NOT NULL,
  updated_by STRING
)
OPTIONS(description='Fail-closed MATNEO dashboard authorization registry');

CREATE TABLE IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk.t_high_risk_review` (
  review_id STRING NOT NULL,
  pregnancy_episode_id STRING NOT NULL,
  reviewer_email STRING NOT NULL,
  review_timestamp TIMESTAMP NOT NULL,
  review_type STRING NOT NULL,
  review_status STRING NOT NULL,
  review_notes STRING,
  source_evidence_reference STRING,
  follow_up_status STRING,
  facility_scope STRING,
  created_at TIMESTAMP NOT NULL,
  updated_at TIMESTAMP NOT NULL,
  request_id STRING
)
PARTITION BY DATE(review_timestamp)
CLUSTER BY pregnancy_episode_id, review_status, facility_scope
OPTIONS(description='Officer workflow only; never overwrites V3 clinical evidence');

CREATE TABLE IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk.t_high_risk_review_audit` (
  audit_id STRING NOT NULL,
  review_id STRING NOT NULL,
  pregnancy_episode_id_hash STRING NOT NULL,
  actor_email STRING NOT NULL,
  action STRING NOT NULL,
  old_status STRING,
  new_status STRING,
  event_timestamp TIMESTAMP NOT NULL,
  request_id STRING,
  metadata_json JSON
)
PARTITION BY DATE(event_timestamp)
CLUSTER BY review_id, actor_email;

CREATE TABLE IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk.t_dashboard_access_audit` (
  audit_id STRING NOT NULL,
  actor_email STRING NOT NULL,
  actor_role STRING NOT NULL,
  action STRING NOT NULL,
  subject_type STRING,
  subject_hash STRING,
  result_count INT64,
  event_timestamp TIMESTAMP NOT NULL,
  request_id STRING,
  metadata_json JSON
)
PARTITION BY DATE(event_timestamp)
CLUSTER BY actor_email, action;

