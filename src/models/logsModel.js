const { query } = require('../config/db');

function buildLogsFilterSql({ modulo, estado, desde, hasta } = {}) {
  const conditions = [];
  const params = [];

  if (modulo && modulo !== 'todos') {
    params.push(String(modulo).trim().toUpperCase());
    conditions.push(`modulo = $${params.length}`);
  }
  if (estado && estado !== 'todos') {
    params.push(String(estado).trim().toUpperCase());
    conditions.push(`estado = $${params.length}`);
  }
  if (desde && /^\d{4}-\d{2}-\d{2}$/.test(String(desde))) {
    params.push(`${desde}T00:00:00`);
    conditions.push(`fecha >= $${params.length}::timestamptz`);
  }
  if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(hasta))) {
    params.push(`${hasta}T23:59:59.999`);
    conditions.push(`fecha <= $${params.length}::timestamptz`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereClause, params };
}

async function findDistinctModules() {
  const { rows } = await query(`SELECT DISTINCT modulo FROM auditoria_logs ORDER BY modulo ASC`);
  return rows.map((r) => r.modulo);
}

async function getLogsSummary(filters = {}) {
  const { whereClause, params } = buildLogsFilterSql(filters);
  const { rows } = await query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE estado = 'OK')::int AS ok,
       COUNT(*) FILTER (WHERE estado = 'ERROR')::int AS error
     FROM auditoria_logs
     ${whereClause}`,
    params
  );
  return rows[0] || { total: 0, ok: 0, error: 0 };
}

async function findLogs(filters = {}, { limit = 25, offset = 0 } = {}) {
  const { whereClause, params } = buildLogsFilterSql(filters);
  const { rows } = await query(
    `SELECT id, fecha, modulo, estado, datos_cifrados
     FROM auditoria_logs
     ${whereClause}
     ORDER BY fecha DESC, id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return rows;
}

async function findUsersByIds(userIds) {
  if (!Array.isArray(userIds) || userIds.length === 0) return [];
  const { rows } = await query(
    `SELECT id_usuario, nombre, apellido, correo
     FROM usuario
     WHERE id_usuario = ANY($1::int[])`,
    [userIds]
  );
  return rows;
}

module.exports = {
  findDistinctModules,
  getLogsSummary,
  findLogs,
  findUsersByIds,
};
