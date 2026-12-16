const { query } = require('../config/db');

function runQuery(client, text, params) {
  return client ? client.query(text, params) : query(text, params);
}

let mediaColumnsEnsured = false;

async function ensureTrayectoriaMediaColumns() {
  if (mediaColumnsEnsured) return;
  try {
    await query(
      `ALTER TABLE trayectoria
       ADD COLUMN IF NOT EXISTS url_pdf VARCHAR(255),
       ADD COLUMN IF NOT EXISTS nombre_pdf VARCHAR(200)`
    );
    mediaColumnsEnsured = true;
  } catch (err) {
    console.warn('No se pudo verificar columnas PDF en trayectoria:', err.message);
  }
}

async function findActiveCategories() {
  const { rows } = await query(
    `SELECT id_categoria, nombre, activo
     FROM categoria_trayectoria
     WHERE activo = TRUE
     ORDER BY nombre ASC`
  );
  return rows;
}

async function insertCategory(nombre) {
  const { rows } = await query(
    `INSERT INTO categoria_trayectoria (nombre) VALUES ($1) RETURNING id_categoria, nombre, activo`,
    [nombre]
  );
  return rows[0];
}

async function findTrayectoriaList({ isAdminList = false, anio, categoria } = {}) {
  const conditions = [];
  const params = [];

  if (!isAdminList) {
    conditions.push(`t.estado = 'PUBLICADO'`);
  }
  if (anio && anio !== 'todos') {
    params.push(Number(anio));
    conditions.push(`EXTRACT(YEAR FROM t.fecha_inicio) = $${params.length}`);
  }
  if (categoria && categoria !== 'todos') {
    params.push(Number(categoria));
    conditions.push(`t.id_categoria = $${params.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [itemsRes, yearsRes] = await Promise.all([
    query(
      `SELECT t.id_trayectoria, t.id_categoria, c.nombre AS categoria,
              t.titulo, t.resumen, t.descripcion, t.rol_participacion,
              t.entidad_sede, t.ciudad_ubicacion, t.modalidad,
              t.fecha_inicio, t.fecha_fin, t.url_externa,
              t.url_pdf, t.nombre_pdf, t.estado,
              EXTRACT(YEAR FROM t.fecha_inicio)::INTEGER AS anio,
              COALESCE(
                (SELECT json_agg(
                   json_build_object(
                     'id_foto', f.id_foto,
                     'url_foto', f.url_foto,
                     'alt_text', f.alt_text,
                     'is_portada', f.is_portada,
                     'orden', tf.orden
                   ) ORDER BY f.is_portada DESC, tf.orden ASC
                 )
                 FROM trayectoria_foto tf
                 JOIN fotos f ON f.id_foto = tf.id_foto
                 WHERE tf.id_trayectoria = t.id_trayectoria),
                '[]'::json
              ) AS fotos
       FROM trayectoria t
       JOIN categoria_trayectoria c ON c.id_categoria = t.id_categoria
       ${whereClause}
       ORDER BY t.fecha_inicio DESC, t.id_trayectoria DESC`,
      params
    ),
    query(
      `SELECT DISTINCT EXTRACT(YEAR FROM fecha_inicio)::INTEGER AS anio
       FROM trayectoria
       ${isAdminList ? '' : "WHERE estado = 'PUBLICADO'"}
       ORDER BY anio DESC`
    ),
  ]);

  return {
    actividades: itemsRes.rows,
    anios: yearsRes.rows.map((r) => r.anio),
  };
}

async function findTrayectoriaById(idTrayectoria) {
  const { rows } = await query(
    `SELECT t.*, c.nombre AS categoria,
            EXTRACT(YEAR FROM t.fecha_inicio)::INTEGER AS anio,
            COALESCE(
              (SELECT json_agg(
                 json_build_object(
                   'id_foto', f.id_foto,
                   'url_foto', f.url_foto,
                   'alt_text', f.alt_text,
                   'is_portada', f.is_portada,
                   'orden', tf.orden
                 ) ORDER BY f.is_portada DESC, tf.orden ASC
               )
               FROM trayectoria_foto tf
               JOIN fotos f ON f.id_foto = tf.id_foto
               WHERE tf.id_trayectoria = t.id_trayectoria),
              '[]'::json
            ) AS fotos
     FROM trayectoria t
     JOIN categoria_trayectoria c ON c.id_categoria = t.id_categoria
     WHERE t.id_trayectoria = $1`,
    [idTrayectoria]
  );
  return rows[0] || null;
}

async function findTrayectoriaBasicById(idTrayectoria, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT id_trayectoria, titulo, url_pdf, nombre_pdf
     FROM trayectoria
     WHERE id_trayectoria = $1`,
    [idTrayectoria]
  );
  return rows[0] || null;
}

async function insertTrayectoria(data, client = null) {
  const { rows } = await runQuery(
    client,
    `INSERT INTO trayectoria (
       id_categoria, titulo, resumen, descripcion, rol_participacion,
       entidad_sede, ciudad_ubicacion, modalidad, fecha_inicio, fecha_fin,
       url_externa, url_pdf, nombre_pdf, estado, creado_por, actualizado_por
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,NULL,$12,$13,$13)
     RETURNING *`,
    [
      data.id_categoria,
      data.titulo,
      data.resumen,
      data.descripcion,
      data.rol_participacion,
      data.entidad_sede,
      data.ciudad_ubicacion,
      data.modalidad,
      data.fecha_inicio,
      data.fecha_fin,
      data.url_externa,
      data.estado,
      data.usuario_id,
    ]
  );
  return rows[0];
}

async function updateTrayectoriaPdf(idTrayectoria, urlPdf, nombrePdf, client = null) {
  const { rows } = await runQuery(
    client,
    `UPDATE trayectoria
     SET url_pdf = $1, nombre_pdf = $2
     WHERE id_trayectoria = $3
     RETURNING *`,
    [urlPdf, nombrePdf, idTrayectoria]
  );
  return rows[0];
}

async function updateTrayectoriaById(idTrayectoria, data, client = null) {
  const { rows } = await runQuery(
    client,
    `UPDATE trayectoria
     SET id_categoria = COALESCE($1, id_categoria),
         titulo = COALESCE($2, titulo),
         resumen = COALESCE($3, resumen),
         descripcion = $4,
         rol_participacion = $5,
         entidad_sede = $6,
         ciudad_ubicacion = $7,
         modalidad = COALESCE($8, modalidad),
         fecha_inicio = COALESCE($9, fecha_inicio),
         fecha_fin = $10,
         url_externa = $11,
         url_pdf = $12,
         nombre_pdf = $13,
         estado = COALESCE($14, estado),
         actualizado_por = $15,
         fecha_actualizacion = CURRENT_TIMESTAMP
     WHERE id_trayectoria = $16
     RETURNING *`,
    [
      data.id_categoria,
      data.titulo,
      data.resumen,
      data.descripcion,
      data.rol_participacion,
      data.entidad_sede,
      data.ciudad_ubicacion,
      data.modalidad,
      data.fecha_inicio,
      data.fecha_fin,
      data.url_externa,
      data.url_pdf,
      data.nombre_pdf,
      data.estado,
      data.actualizado_por,
      idTrayectoria,
    ]
  );
  return rows[0];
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

async function linkTrayectoriaFoto(idTrayectoria, idFoto, orden, client = null) {
  await runQuery(
    client,
    `INSERT INTO trayectoria_foto (id_trayectoria, id_foto, orden)
     VALUES ($1, $2, $3)`,
    [idTrayectoria, idFoto, orden]
  );
}

async function findTrayectoriaFotos(idTrayectoria, { ids = null, client = null } = {}) {
  if (Array.isArray(ids)) {
    const { rows } = await runQuery(
      client,
      `SELECT f.id_foto, f.url_foto
       FROM trayectoria_foto tf
       JOIN fotos f ON f.id_foto = tf.id_foto
       WHERE tf.id_trayectoria = $1 AND f.id_foto = ANY($2::int[])`,
      [idTrayectoria, ids]
    );
    return rows;
  }
  const { rows } = await runQuery(
    client,
    `SELECT f.id_foto, f.url_foto
     FROM trayectoria_foto tf
     JOIN fotos f ON f.id_foto = tf.id_foto
     WHERE tf.id_trayectoria = $1`,
    [idTrayectoria]
  );
  return rows;
}

async function unlinkTrayectoriaFotos(idTrayectoria, { ids = null, client = null } = {}) {
  if (Array.isArray(ids)) {
    await runQuery(
      client,
      `DELETE FROM trayectoria_foto
       WHERE id_trayectoria = $1 AND id_foto = ANY($2::int[])`,
      [idTrayectoria, ids]
    );
    return;
  }
  await runQuery(client, 'DELETE FROM trayectoria_foto WHERE id_trayectoria = $1', [idTrayectoria]);
}

async function deleteFotoById(idFoto, client = null) {
  await runQuery(client, 'DELETE FROM fotos WHERE id_foto = $1', [idFoto]);
}

async function getTrayectoriaPhotoMeta(idTrayectoria, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT COALESCE(MAX(tf.orden), -1) AS max_orden,
            BOOL_OR(f.is_portada) AS has_portada
     FROM trayectoria_foto tf
     JOIN fotos f ON f.id_foto = tf.id_foto
     WHERE tf.id_trayectoria = $1`,
    [idTrayectoria]
  );
  return rows[0] || { max_orden: -1, has_portada: false };
}

async function hasTrayectoriaFoto(idTrayectoria, idFoto, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT id_foto FROM trayectoria_foto WHERE id_trayectoria = $1 AND id_foto = $2`,
    [idTrayectoria, idFoto]
  );
  return rows.length > 0;
}

async function setTrayectoriaCoverFoto(idTrayectoria, idFoto, client = null) {
  await runQuery(
    client,
    `UPDATE fotos
     SET is_portada = FALSE
     WHERE id_foto IN (SELECT id_foto FROM trayectoria_foto WHERE id_trayectoria = $1)`,
    [idTrayectoria]
  );
  await runQuery(client, `UPDATE fotos SET is_portada = TRUE WHERE id_foto = $1`, [idFoto]);
}

async function ensureTrayectoriaHasCover(idTrayectoria, client = null) {
  await runQuery(
    client,
    `UPDATE fotos
     SET is_portada = TRUE
     WHERE id_foto = (
       SELECT tf.id_foto
       FROM trayectoria_foto tf
       WHERE tf.id_trayectoria = $1
       ORDER BY tf.orden ASC
       LIMIT 1
     )
     AND NOT EXISTS (
       SELECT 1
       FROM trayectoria_foto tf2
       JOIN fotos f2 ON f2.id_foto = tf2.id_foto
       WHERE tf2.id_trayectoria = $1 AND f2.is_portada = TRUE
     )`,
    [idTrayectoria]
  );
}

async function deleteTrayectoriaById(idTrayectoria, client = null) {
  const { rowCount } = await runQuery(
    client,
    'DELETE FROM trayectoria WHERE id_trayectoria = $1',
    [idTrayectoria]
  );
  return rowCount;
}

module.exports = {
  ensureTrayectoriaMediaColumns,
  findActiveCategories,
  insertCategory,
  findTrayectoriaList,
  findTrayectoriaById,
  findTrayectoriaBasicById,
  insertTrayectoria,
  updateTrayectoriaPdf,
  updateTrayectoriaById,
  insertFoto,
  linkTrayectoriaFoto,
  findTrayectoriaFotos,
  unlinkTrayectoriaFotos,
  deleteFotoById,
  getTrayectoriaPhotoMeta,
  hasTrayectoriaFoto,
  setTrayectoriaCoverFoto,
  ensureTrayectoriaHasCover,
  deleteTrayectoriaById,
};
