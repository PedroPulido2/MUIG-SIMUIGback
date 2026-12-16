const { decryptPayload } = require('../services/auditService');
const logsModel = require('../models/logsModel');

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
  const sqlFilters = { modulo, estado, desde, hasta };

  try {
    const [modulos, resumen] = await Promise.all([
      logsModel.findDistinctModules(),
      logsModel.getLogsSummary(sqlFilters),
    ]);

    let totalCount = resumen.total;
    const rawRows = searchTerm
      ? await logsModel.findLogs(sqlFilters, { limit: 2000, offset: 0 })
      : await logsModel.findLogs(sqlFilters, {
          limit: parsedLimit,
          offset: (parsedPage - 1) * parsedLimit,
        });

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
      const users = await logsModel.findUsersByIds(Array.from(actorIds));
      for (const u of users) {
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
      actor: item.actor_id
        ? userMap.get(item.actor_id) || {
            id_usuario: item.actor_id,
            nombre: `Usuario #${item.actor_id}`,
            correo: '',
          }
        : null,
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
