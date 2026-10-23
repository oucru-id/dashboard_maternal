function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle(MATNEO_CONFIG.APP_TITLE)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getApplicationBootstrap() {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const filters = getFilterOptions_(user, requestId);
  auditAccess_(user, 'APPLICATION_BOOTSTRAP', 'APPLICATION', '', 1, requestId, {});
  return response_({
    appTitle: MATNEO_CONFIG.APP_TITLE,
    version: MATNEO_CONFIG.APP_VERSION,
    user: {
      email: user.email,
      displayName: user.display_name || user.email,
      role: user.role,
      permissions: user.permissions,
      canViewFullNik: canViewFullNik_(user),
      canExport: user.role === MATNEO_ROLES.ADMIN || user.permissions.indexOf('EXPORT_BNBA') >= 0,
      canReview: user.role === MATNEO_ROLES.ADMIN || user.permissions.indexOf('WRITE_REVIEW') >= 0
    },
    filterOptions: filters,
    defaults: { monitoringGroup: '01_POTENTIAL_ONGOING' }
  }, requestId);
}

function getFilterOptions_(user, requestId) {
  const clauses = ['1=1'];
  const params = [];
  addAuthorizationScope_(user, 'e', clauses, params);
  const sql = 'SELECT ARRAY_AGG(DISTINCT faskes_anc IGNORE NULLS ORDER BY faskes_anc) AS facilities, ' +
    'ARRAY_AGG(DISTINCT desakel IGNORE NULLS ORDER BY desakel) AS villages, ' +
    'MAX(published_at) AS published_at, MAX(dashboard_as_of_date) AS dashboard_as_of_date ' +
    'FROM ' + appTable_(MATNEO_CONFIG.BASE_VIEW) + ' e WHERE ' + clauses.join(' AND ');
  const rows = cachedQueryRows_('filters:' + user.email + JSON.stringify(user.facility_scopes), sql, params, { requestId: requestId, maxResults: 1 });
  return rows[0] || { facilities: [], villages: [], published_at: null, dashboard_as_of_date: null };
}

