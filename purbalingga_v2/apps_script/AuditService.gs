function auditAccess_(user, action, subjectType, subjectKey, resultCount, requestId, metadata) {
  try {
    const row = {
      audit_id: Utilities.getUuid(),
      actor_email: user.email,
      actor_role: user.role,
      action: action,
      subject_type: subjectType || null,
      subject_hash: subjectKey ? digestHex_(subjectKey) : null,
      result_count: Number(resultCount || 0),
      event_timestamp: new Date().toISOString(),
      request_id: requestId,
      metadata_json: JSON.stringify(metadata || {})
    };
    insertAuditRow_(MATNEO_CONFIG.ACCESS_AUDIT_TABLE, row, row.audit_id);
  } catch (error) {
    console.error(JSON.stringify({ event: 'access_audit_failed', requestId: requestId, message: String(error) }));
  }
}

function auditReview_(user, reviewId, episodeId, action, oldStatus, newStatus, requestId, metadata) {
  const row = {
    audit_id: Utilities.getUuid(),
    review_id: reviewId,
    pregnancy_episode_id_hash: digestHex_(episodeId),
    actor_email: user.email,
    action: action,
    old_status: oldStatus || null,
    new_status: newStatus || null,
    event_timestamp: new Date().toISOString(),
    request_id: requestId,
    metadata_json: JSON.stringify(metadata || {})
  };
  insertAuditRow_(MATNEO_CONFIG.REVIEW_AUDIT_TABLE, row, row.audit_id);
}

function insertAuditRow_(tableId, row, insertId) {
  const cfg = getRuntimeConfig_();
  const request = { rows: [{ insertId: insertId, json: row }], skipInvalidRows: false, ignoreUnknownValues: false };
  const result = BigQuery.Tabledata.insertAll(request, cfg.projectId, cfg.datasetId, tableId);
  if (result.insertErrors && result.insertErrors.length) throw new Error(JSON.stringify(result.insertErrors));
}
