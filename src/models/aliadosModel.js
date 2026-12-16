const { query } = require('../config/db');

function runQuery(client, text, params) {
  return client ? client.query(text, params) : query(text, params);
}

async function findPublicAliados() {
  const { rows } = await query(
    `SELECT a.id_aliado, a.nombre, a.descripcion, a.sitio_web, a.orden_visual,
            f.url_foto AS url_logo
     FROM aliado a
     LEFT JOIN fotos f ON f.id_foto = a.id_foto
     WHERE a.activo = TRUE
     ORDER BY a.orden_visual ASC, a.id_aliado ASC`
  );
  return rows;
}

async function findAdminAliados() {
  const { rows } = await query(
    `SELECT a.*, f.url_foto AS url_logo
     FROM aliado a
     LEFT JOIN fotos f ON f.id_foto = a.id_foto
     ORDER BY a.orden_visual ASC, a.id_aliado DESC`
  );
  return rows;
}

async function findAliadoByOrdenVisual(ordenVisual, { excludeId = null, client = null } = {}) {
  if (excludeId !== null) {
    const { rows } = await runQuery(
      client,
      `SELECT id_aliado, nombre FROM aliado WHERE orden_visual = $1 AND id_aliado <> $2 LIMIT 1`,
      [ordenVisual, excludeId]
    );
    return rows[0] || null;
  }
  const { rows } = await runQuery(
    client,
    `SELECT id_aliado, nombre FROM aliado WHERE orden_visual = $1 LIMIT 1`,
    [ordenVisual]
  );
  return rows[0] || null;
}

async function findAliadoWithPhotoById(idAliado, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT a.id_foto, a.orden_visual, f.url_foto
     FROM aliado a
     LEFT JOIN fotos f ON f.id_foto = a.id_foto
     WHERE a.id_aliado = $1`,
    [idAliado]
  );
  return rows[0] || null;
}

async function insertAliado(data, client = null) {
  const { rows } = await runQuery(
    client,
    `INSERT INTO aliado (nombre, descripcion, id_foto, sitio_web, orden_visual, activo, creado_por, actualizado_por)
     VALUES ($1, $2, NULL, $3, $4, $5, $6, $6)
     RETURNING *`,
    [
      data.nombre,
      data.descripcion,
      data.sitio_web,
      data.orden_visual,
      data.activo,
      data.usuario_id,
    ]
  );
  return rows[0];
}

async function insertFoto(urlFoto, altText, isPortada = true, client = null) {
  const { rows } = await runQuery(
    client,
    `INSERT INTO fotos (url_foto, alt_text, is_portada)
     VALUES ($1, $2, $3) RETURNING id_foto`,
    [urlFoto, altText, isPortada]
  );
  return rows[0].id_foto;
}

async function updateAliadoPhotoId(idAliado, idFoto, client = null) {
  const { rows } = await runQuery(
    client,
    `UPDATE aliado SET id_foto = $1 WHERE id_aliado = $2 RETURNING *`,
    [idFoto, idAliado]
  );
  return rows[0];
}

async function updateAliadoById(idAliado, data, client = null) {
  const { rows } = await runQuery(
    client,
    `UPDATE aliado
     SET nombre = COALESCE($1, nombre),
         descripcion = $2,
         id_foto = $3,
         sitio_web = $4,
         orden_visual = COALESCE($5, orden_visual),
         activo = COALESCE($6, activo),
         actualizado_por = $7,
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id_aliado = $8
     RETURNING *`,
    [
      data.nombre,
      data.descripcion,
      data.id_foto,
      data.sitio_web,
      data.orden_visual,
      data.activo,
      data.actualizado_por,
      idAliado,
    ]
  );
  return rows[0];
}

async function deleteAliadoById(idAliado, client = null) {
  const { rowCount } = await runQuery(client, 'DELETE FROM aliado WHERE id_aliado = $1', [idAliado]);
  return rowCount;
}

async function deleteFotoById(idFoto, client = null) {
  await runQuery(client, 'DELETE FROM fotos WHERE id_foto = $1', [idFoto]);
}

module.exports = {
  findPublicAliados,
  findAdminAliados,
  findAliadoByOrdenVisual,
  findAliadoWithPhotoById,
  insertAliado,
  insertFoto,
  updateAliadoPhotoId,
  updateAliadoById,
  deleteAliadoById,
  deleteFotoById,
};
