const { query } = require('../config/db');
const { decryptPayload } = require('../services/auditService');

function extractActorId(detalle) {
  if (!detalle || typeof detalle !== 'object') return null;
  const candidate =
    detalle.usuario ??
    detalle.creado_por ??
    detalle.actualizado_por ??
    detalle.asignado_por ??
    detalle.eliminado_por ??
    detalle.id_usuario ??
    null;
  const num = Number(candidate);
  return Number.isInteger(num) && num > 0 ? num : null;
}

async function listLogs(req, res) {
  const {
    modulo,
    estado,
    desde,
    hasta,
    q,
    page = '1',
    limit = '25',
  } = req.query || {};

  const parsedPage = Math.max(1, Number.parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(5, Number.parseInt(limit, 10) || 25));
  const searchTerm = q ? String(q).trim().toLowerCase() : '';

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

  try {
    const [modulosRes, summaryRes] = await Promise.all([
      query(`SELECT DISTINCT modulo FROM auditoria_logs ORDER BY modulo ASC`),
      query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE estado = 'OK')::int AS ok,
           COUNT(*) FILTER (WHERE estado = 'ERROR')::int AS error
         FROM auditoria_logs
         ${whereClause}`,
        params
      ),
    ]);

    const modulos = modulosRes.rows.map((r) => r.modulo);
    const resumen = summaryRes.rows[0] || { total: 0, ok: 0, error: 0 };

    // Si hay búsqueda de texto libre, necesitamos descifrar las filas filtradas por SQL primero
    let rawRows = [];
    let totalCount = resumen.total;

    if (searchTerm) {
      const { rows } = await query(
        `SELECT id, fecha, modulo, estado, datos_cifrados
         FROM auditoria_logs
         ${whereClause}
         ORDER BY fecha DESC, id DESC
         LIMIT 2000`,
        params
      );
      rawRows = rows;
    } else {
      const offset = (parsedPage - 1) * parsedLimit;
      const { rows } = await query(
        `SELECT id, fecha, modulo, estado, datos_cifrados
         FROM auditoria_logs
         ${whereClause}
         ORDER BY fecha DESC, id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, parsedLimit, offset]
      );
      rawRows = rows;
    }

    // Descifrar payloads y recolectar IDs de usuario para resolver nombres
    const actorIds = new Set();
    const decodedItems = rawRows.map((row) => {
      const { ok, data } = decryptPayload(row.datos_cifrados);
      const actorId = extractActorId(data);
      if (actorId) actorIds.add(actorId);
      return {
        id: Number(row.id),
        fecha: row.fecha,
        modulo: row.modulo,
        estado: row.estado,
        accion: data?.accion || null,
        actor_id: actorId,
        detalle: data,
        descifrado_ok: ok,
      };
    });

    const userMap = new Map();
    if (actorIds.size > 0) {
      const usersRes = await query(
        `SELECT id_usuario, nombre, apellido, correo
         FROM usuario
         WHERE id_usuario = ANY($1::int[])`,
        [Array.from(actorIds)]
      );
      for (const u of usersRes.rows) {
        userMap.set(Number(u.id_usuario), {
          id_usuario: Number(u.id_usuario),
          nombre: `${u.nombre} ${u.apellido}`.trim(),
          correo: u.correo,
        });
      }
    }

    let enriched = decodedItems.map((item) => ({
      id: item.id,
      fecha: item.fecha,
      modulo: item.modulo,
      estado: item.estado,
      accion: item.accion,
      actor: item.actor_id ? userMap.get(item.actor_id) || { id_usuario: item.actor_id, nombre: `Usuario #${item.actor_id}`, correo: '' } : null,
      detalle: item.detalle,
      descifrado_ok: item.descifrado_ok,
    }));

    let filteredResumen = resumen;
    if (searchTerm) {
      enriched = enriched.filter((item) => {
        const haystack = [
          String(item.id),
          item.modulo,
          item.estado,
          item.accion || '',
          item.actor?.nombre || '',
          item.actor?.correo || '',
          item.detalle ? JSON.stringify(item.detalle) : '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(searchTerm);
      });
      totalCount = enriched.length;
      filteredResumen = {
        total: totalCount,
        ok: enriched.filter((l) => l.estado === 'OK').length,
        error: enriched.filter((l) => l.estado === 'ERROR').length,
      };
      const start = (parsedPage - 1) * parsedLimit;
      enriched = enriched.slice(start, start + parsedLimit);
    }

    const totalPages = Math.max(1, Math.ceil(totalCount / parsedLimit));

    return res.json({
      logs: enriched,
      modulos,
      resumen: filteredResumen,
      pagination: {
        total: totalCount,
        page: parsedPage,
        limit: parsedLimit,
        totalPages,
      },
    });
  } catch (err) {
    console.error('Error listando logs de auditoría:', err);
    return res.status(500).json({ error: 'Error al consultar los logs de auditoría.' });
  }
}

module.exports = {
  listLogs,
};
