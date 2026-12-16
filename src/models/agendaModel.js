const { query } = require('../config/db');

function runQuery(client, text, params) {
  return client ? client.query(text, params) : query(text, params);
}

let agendaSchemaEnsured = false;

async function ensureAgendaMediaSchema() {
  if (agendaSchemaEnsured) return;
  try {
    await query(
      `ALTER TABLE agenda_evento
       ADD COLUMN IF NOT EXISTS url_pdf VARCHAR(255),
       ADD COLUMN IF NOT EXISTS nombre_pdf VARCHAR(200)`
    );
    await query(
      `CREATE TABLE IF NOT EXISTS agenda_evento_foto (
         id_evento INTEGER NOT NULL REFERENCES agenda_evento(id_evento) ON DELETE CASCADE,
         id_foto INTEGER NOT NULL REFERENCES fotos(id_foto) ON DELETE CASCADE,
         orden INTEGER NOT NULL DEFAULT 0,
         PRIMARY KEY (id_evento, id_foto)
       )`
    );
    await query(
      `INSERT INTO agenda_evento_foto (id_evento, id_foto, orden)
       SELECT id_evento, id_foto_portada, 0
       FROM agenda_evento
       WHERE id_foto_portada IS NOT NULL
       ON CONFLICT (id_evento, id_foto) DO NOTHING`
    );
    agendaSchemaEnsured = true;
  } catch (err) {
    console.warn('No se pudo verificar esquema multimedia de agenda:', err.message);
  }
}

const EVENTO_FOTOS_JSON_SQL = `
  COALESCE(
    (SELECT json_agg(
       json_build_object(
         'id_foto', f2.id_foto,
         'url_foto', f2.url_foto,
         'alt_text', f2.alt_text,
         'is_portada', f2.is_portada,
         'orden', ef.orden
       ) ORDER BY f2.is_portada DESC, ef.orden ASC
     )
     FROM agenda_evento_foto ef
     JOIN fotos f2 ON f2.id_foto = ef.id_foto
     WHERE ef.id_evento = e.id_evento),
    '[]'::json
  ) AS fotos
`;

async function findPublicAgendaMonth(startDate, endDate) {
  const [eventosRes, turnosRes] = await Promise.all([
    query(
      `SELECT e.id_evento, e.titulo, e.resumen, e.descripcion,
              e.fecha_inicio, e.fecha_fin, e.hora_inicio, e.hora_fin,
              e.es_dia_completo, e.lugar, e.url_pdf, e.nombre_pdf, e.estado,
              COALESCE(
                f.url_foto,
                (SELECT f3.url_foto FROM agenda_evento_foto ef3 JOIN fotos f3 ON f3.id_foto = ef3.id_foto WHERE ef3.id_evento = e.id_evento ORDER BY f3.is_portada DESC, ef3.orden ASC LIMIT 1)
              ) AS url_foto,
              ${EVENTO_FOTOS_JSON_SQL}
       FROM agenda_evento e
       LEFT JOIN fotos f ON f.id_foto = e.id_foto_portada
       WHERE e.estado = 'PUBLICADO'
         AND e.fecha_inicio <= $2
         AND COALESCE(e.fecha_fin, e.fecha_inicio) >= $1
       ORDER BY e.fecha_inicio ASC, e.hora_inicio ASC NULLS LAST`,
      [startDate, endDate]
    ),
    query(
      `SELECT id_turno, fecha, turno, estado
       FROM agenda_turno
       WHERE fecha BETWEEN $1 AND $2
       ORDER BY fecha ASC, turno ASC`,
      [startDate, endDate]
    ),
  ]);

  return {
    eventos: eventosRes.rows,
    turnos: turnosRes.rows,
  };
}

async function findUpcomingEventos(limit) {
  const { rows } = await query(
    `SELECT e.id_evento, e.titulo, e.resumen, e.descripcion,
            e.fecha_inicio, e.fecha_fin, e.hora_inicio, e.hora_fin,
            e.es_dia_completo, e.lugar, e.url_pdf, e.nombre_pdf,
            COALESCE(
              f.url_foto,
              (SELECT f3.url_foto FROM agenda_evento_foto ef3 JOIN fotos f3 ON f3.id_foto = ef3.id_foto WHERE ef3.id_evento = e.id_evento ORDER BY f3.is_portada DESC, ef3.orden ASC LIMIT 1)
            ) AS url_foto,
            ${EVENTO_FOTOS_JSON_SQL}
     FROM agenda_evento e
     LEFT JOIN fotos f ON f.id_foto = e.id_foto_portada
     WHERE e.estado = 'PUBLICADO'
       AND COALESCE(e.fecha_fin, e.fecha_inicio) >= CURRENT_DATE
     ORDER BY e.fecha_inicio ASC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

async function findEventoById(idEvento) {
  const { rows } = await query(
    `SELECT e.*,
            COALESCE(
              f.url_foto,
              (SELECT f3.url_foto FROM agenda_evento_foto ef3 JOIN fotos f3 ON f3.id_foto = ef3.id_foto WHERE ef3.id_evento = e.id_evento ORDER BY f3.is_portada DESC, ef3.orden ASC LIMIT 1)
            ) AS url_foto,
            ${EVENTO_FOTOS_JSON_SQL}
     FROM agenda_evento e
     LEFT JOIN fotos f ON f.id_foto = e.id_foto_portada
     WHERE e.id_evento = $1`,
    [idEvento]
  );
  return rows[0] || null;
}

async function findAllAdminEventos() {
  const { rows } = await query(
    `SELECT e.*,
            COALESCE(
              f.url_foto,
              (SELECT f3.url_foto FROM agenda_evento_foto ef3 JOIN fotos f3 ON f3.id_foto = ef3.id_foto WHERE ef3.id_evento = e.id_evento ORDER BY f3.is_portada DESC, ef3.orden ASC LIMIT 1)
            ) AS url_foto,
            ${EVENTO_FOTOS_JSON_SQL}
     FROM agenda_evento e
     LEFT JOIN fotos f ON f.id_foto = e.id_foto_portada
     ORDER BY e.fecha_inicio DESC, e.id_evento DESC`
  );
  return rows;
}

async function findEventoBasicById(idEvento, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT id_evento, titulo, id_foto_portada, url_pdf, nombre_pdf
     FROM agenda_evento
     WHERE id_evento = $1`,
    [idEvento]
  );
  return rows[0] || null;
}

async function insertEvento(data, client = null) {
  const { rows } = await runQuery(
    client,
    `INSERT INTO agenda_evento (
       titulo, resumen, descripcion, fecha_inicio, fecha_fin,
       hora_inicio, hora_fin, es_dia_completo, lugar,
       id_foto_portada, url_pdf, nombre_pdf, estado, creado_por, actualizado_por
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,NULL,NULL,$10,$11,$11)
     RETURNING *`,
    [
      data.titulo,
      data.resumen,
      data.descripcion,
      data.fecha_inicio,
      data.fecha_fin,
      data.hora_inicio,
      data.hora_fin,
      data.es_dia_completo,
      data.lugar,
      data.estado,
      data.usuario_id,
    ]
  );
  return rows[0];
}

async function updateEventoMedia(idEvento, idFotoPortada, urlPdf, nombrePdf, client = null) {
  const { rows } = await runQuery(
    client,
    `UPDATE agenda_evento
     SET id_foto_portada = $1, url_pdf = $2, nombre_pdf = $3
     WHERE id_evento = $4
     RETURNING *`,
    [idFotoPortada, urlPdf, nombrePdf, idEvento]
  );
  return rows[0];
}

async function clearEventoCoverId(idEvento, client = null) {
  await runQuery(
    client,
    `UPDATE agenda_evento SET id_foto_portada = NULL WHERE id_evento = $1`,
    [idEvento]
  );
}

async function updateEventoById(idEvento, data, client = null) {
  const { rows } = await runQuery(
    client,
    `UPDATE agenda_evento
     SET titulo = COALESCE($1, titulo),
         resumen = COALESCE($2, resumen),
         descripcion = $3,
         fecha_inicio = COALESCE($4, fecha_inicio),
         fecha_fin = $5,
         hora_inicio = $6,
         hora_fin = $7,
         es_dia_completo = COALESCE($8, es_dia_completo),
         lugar = COALESCE($9, lugar),
         id_foto_portada = $10,
         url_pdf = $11,
         nombre_pdf = $12,
         estado = COALESCE($13, estado),
         actualizado_por = $14,
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id_evento = $15
     RETURNING *`,
    [
      data.titulo,
      data.resumen,
      data.descripcion,
      data.fecha_inicio,
      data.fecha_fin,
      data.hora_inicio,
      data.hora_fin,
      data.es_dia_completo,
      data.lugar,
      data.id_foto_portada,
      data.url_pdf,
      data.nombre_pdf,
      data.estado,
      data.actualizado_por,
      idEvento,
    ]
  );
  return rows[0];
}

async function deleteEventoById(idEvento, client = null) {
  const { rowCount } = await runQuery(
    client,
    'DELETE FROM agenda_evento WHERE id_evento = $1',
    [idEvento]
  );
  return rowCount;
}

async function insertFoto(urlFoto, altText, isPortada, client = null) {
  const { rows } = await runQuery(
    client,
    `INSERT INTO fotos (url_foto, alt_text, is_portada)
     VALUES ($1, $2, $3) RETURNING id_foto`,
    [urlFoto, altText, isPortada]
  );
  return rows[0].id_foto;
}

async function linkEventoFoto(idEvento, idFoto, orden, client = null) {
  await runQuery(
    client,
    `INSERT INTO agenda_evento_foto (id_evento, id_foto, orden)
     VALUES ($1, $2, $3)`,
    [idEvento, idFoto, orden]
  );
}

async function findEventoFotos(idEvento, { ids = null, client = null } = {}) {
  if (Array.isArray(ids)) {
    const { rows } = await runQuery(
      client,
      `SELECT f.id_foto, f.url_foto
       FROM agenda_evento_foto ef
       JOIN fotos f ON f.id_foto = ef.id_foto
       WHERE ef.id_evento = $1 AND f.id_foto = ANY($2::int[])`,
      [idEvento, ids]
    );
    return rows;
  }
  const { rows } = await runQuery(
    client,
    `SELECT f.id_foto, f.url_foto
     FROM agenda_evento_foto ef
     JOIN fotos f ON f.id_foto = ef.id_foto
     WHERE ef.id_evento = $1`,
    [idEvento]
  );
  return rows;
}

async function unlinkEventoFotos(idEvento, ids, client = null) {
  await runQuery(
    client,
    `DELETE FROM agenda_evento_foto
     WHERE id_evento = $1 AND id_foto = ANY($2::int[])`,
    [idEvento, ids]
  );
}

async function deleteFotoById(idFoto, client = null) {
  await runQuery(client, 'DELETE FROM fotos WHERE id_foto = $1', [idFoto]);
}

async function getEventoPhotoMeta(idEvento, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT COALESCE(MAX(ef.orden), -1) AS max_orden,
            BOOL_OR(f.is_portada) AS has_portada
     FROM agenda_evento_foto ef
     JOIN fotos f ON f.id_foto = ef.id_foto
     WHERE ef.id_evento = $1`,
    [idEvento]
  );
  return rows[0] || { max_orden: -1, has_portada: false };
}

async function hasEventoFoto(idEvento, idFoto, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT id_foto FROM agenda_evento_foto WHERE id_evento = $1 AND id_foto = $2`,
    [idEvento, idFoto]
  );
  return rows.length > 0;
}

async function setEventoCoverFoto(idEvento, idFoto, client = null) {
  await runQuery(
    client,
    `UPDATE fotos
     SET is_portada = FALSE
     WHERE id_foto IN (SELECT id_foto FROM agenda_evento_foto WHERE id_evento = $1)`,
    [idEvento]
  );
  await runQuery(client, `UPDATE fotos SET is_portada = TRUE WHERE id_foto = $1`, [idFoto]);
}

async function resolveNextEventoCoverId(idEvento, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT ef.id_foto
     FROM agenda_evento_foto ef
     JOIN fotos f ON f.id_foto = ef.id_foto
     WHERE ef.id_evento = $1
     ORDER BY f.is_portada DESC, ef.orden ASC
     LIMIT 1`,
    [idEvento]
  );
  const nextCoverId = rows[0]?.id_foto || null;
  if (nextCoverId) {
    await runQuery(client, `UPDATE fotos SET is_portada = TRUE WHERE id_foto = $1`, [nextCoverId]);
  }
  return nextCoverId;
}

// --- TURNOS ---

async function findAllAdminTurnos() {
  const { rows } = await query(`SELECT * FROM agenda_turno ORDER BY fecha DESC, turno ASC`);
  return rows;
}

async function insertTurno(data) {
  const { rows } = await query(
    `INSERT INTO agenda_turno (fecha, turno, estado, institucion_grupo, observaciones, creado_por, actualizado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $6)
     RETURNING *`,
    [
      data.fecha,
      data.turno,
      data.estado,
      data.institucion_grupo,
      data.observaciones,
      data.usuario_id,
    ]
  );
  return rows[0];
}

async function updateTurnoById(idTurno, data) {
  const { rows } = await query(
    `UPDATE agenda_turno
     SET fecha = COALESCE($1, fecha),
         turno = COALESCE($2, turno),
         estado = COALESCE($3, estado),
         institucion_grupo = $4,
         observaciones = $5,
         actualizado_por = $6,
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id_turno = $7
     RETURNING *`,
    [
      data.fecha,
      data.turno,
      data.estado,
      data.institucion_grupo,
      data.observaciones,
      data.actualizado_por,
      idTurno,
    ]
  );
  return rows[0] || null;
}

async function deleteTurnoById(idTurno) {
  const { rowCount } = await query('DELETE FROM agenda_turno WHERE id_turno = $1', [idTurno]);
  return rowCount;
}

module.exports = {
  ensureAgendaMediaSchema,
  findPublicAgendaMonth,
  findUpcomingEventos,
  findEventoById,
  findAllAdminEventos,
  findEventoBasicById,
  insertEvento,
  updateEventoMedia,
  clearEventoCoverId,
  updateEventoById,
  deleteEventoById,
  insertFoto,
  linkEventoFoto,
  findEventoFotos,
  unlinkEventoFotos,
  deleteFotoById,
  getEventoPhotoMeta,
  hasEventoFoto,
  setEventoCoverFoto,
  resolveNextEventoCoverId,
  findAllAdminTurnos,
  insertTurno,
  updateTurnoById,
  deleteTurnoById,
};
