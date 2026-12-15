const { query, getClient } = require('../config/db');
const {
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  decodeOriginalName,
} = require('../config/upload');
const { logAudit } = require('../services/auditService');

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

function extractUploadedImages(req) {
  const list = [];
  if (req.files && Array.isArray(req.files.fotos)) {
    list.push(...req.files.fotos);
  }
  if (req.files && Array.isArray(req.files.foto)) {
    list.push(...req.files.foto);
  }
  if (req.file) {
    list.push(req.file);
  }
  return list;
}

function extractUploadedPdf(req) {
  if (req.files && Array.isArray(req.files.pdf) && req.files.pdf[0]) {
    return req.files.pdf[0];
  }
  return null;
}

function parseIdList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  }
  const str = String(raw).trim();
  if (!str) return [];
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) {
      return parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    }
  } catch {
    // Fallback comma-separated
  }
  return str
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

async function listCategories(_req, res) {
  try {
    const { rows } = await query(
      `SELECT id_categoria, nombre, activo
       FROM categoria_trayectoria
       WHERE activo = TRUE
       ORDER BY nombre ASC`
    );
    return res.json({ categorias: rows });
  } catch (err) {
    console.error('Error listando categorías de trayectoria:', err);
    return res.status(500).json({ error: 'Error al cargar categorías.' });
  }
}

async function createCategory(req, res) {
  const { nombre } = req.body || {};
  if (!nombre || !String(nombre).trim()) {
    return res.status(400).json({ error: 'El nombre de la categoría es obligatorio.' });
  }
  try {
    const { rows } = await query(
      `INSERT INTO categoria_trayectoria (nombre) VALUES ($1) RETURNING id_categoria, nombre, activo`,
      [String(nombre).trim()]
    );
    return res.status(201).json({ categoria: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Esa categoría ya existe.' });
    }
    return res.status(500).json({ error: 'Error creando categoría.' });
  }
}

async function listTrayectoria(req, res) {
  const { anio, categoria, includeAll } = req.query;
  const isAdminList = includeAll === 'true' && Boolean(req.user);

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

  try {
    await ensureTrayectoriaMediaColumns();
    const { rows } = await query(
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
    );

    const yearsRes = await query(
      `SELECT DISTINCT EXTRACT(YEAR FROM fecha_inicio)::INTEGER AS anio
       FROM trayectoria
       ${isAdminList ? '' : "WHERE estado = 'PUBLICADO'"}
       ORDER BY anio DESC`
    );

    return res.json({
      actividades: rows,
      anios: yearsRes.rows.map((r) => r.anio),
    });
  } catch (err) {
    console.error('Error listando trayectoria:', err);
    return res.status(500).json({ error: 'Error al consultar la trayectoria.' });
  }
}

async function getTrayectoriaById(req, res) {
  const { id } = req.params;
  try {
    await ensureTrayectoriaMediaColumns();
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
      [Number(id)]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Actividad de trayectoria no encontrada.' });
    }
    return res.json({ actividad: rows[0] });
  } catch (err) {
    console.error('Error obteniendo actividad:', err);
    return res.status(500).json({ error: 'Error al obtener la actividad.' });
  }
}

async function createTrayectoria(req, res) {
  const {
    id_categoria,
    titulo,
    resumen,
    descripcion,
    rol_participacion,
    entidad_sede,
    ciudad_ubicacion,
    modalidad = 'PRESENCIAL',
    fecha_inicio,
    fecha_fin,
    url_externa,
    estado = 'PUBLICADO',
    portada_nueva_index,
  } = req.body || {};

  if (!id_categoria || !titulo || !resumen || !fecha_inicio) {
    return res.status(400).json({
      error: 'Categoría, título, resumen y fecha de inicio son obligatorios.',
    });
  }

  const uploadedImages = extractUploadedImages(req);
  const uploadedPdf = extractUploadedPdf(req);

  await ensureTrayectoriaMediaColumns();

  const client = await getClient();
  const uploadedUrls = [];
  try {
    await client.query('BEGIN');

    const insertRes = await client.query(
      `INSERT INTO trayectoria (
         id_categoria, titulo, resumen, descripcion, rol_participacion,
         entidad_sede, ciudad_ubicacion, modalidad, fecha_inicio, fecha_fin,
         url_externa, url_pdf, nombre_pdf, estado, creado_por, actualizado_por
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,NULL,$12,$13,$13)
       RETURNING *`,
      [
        Number(id_categoria),
        String(titulo).trim(),
        String(resumen).trim(),
        descripcion || null,
        rol_participacion || null,
        entidad_sede || null,
        ciudad_ubicacion || null,
        modalidad,
        fecha_inicio,
        fecha_fin || null,
        url_externa || null,
        estado,
        req.user.id_usuario,
      ]
    );

    let item = insertRes.rows[0];

    if (uploadedPdf) {
      const savedPdf = await savePdfFile({
        moduleFolder: 'trayectoria',
        file: uploadedPdf,
      });
      uploadedUrls.push(savedPdf.url);
      const pdfName = decodeOriginalName(uploadedPdf.originalname).slice(0, 200);
      const updatedRes = await client.query(
        `UPDATE trayectoria
         SET url_pdf = $1, nombre_pdf = $2
         WHERE id_trayectoria = $3
         RETURNING *`,
        [savedPdf.url, pdfName, item.id_trayectoria]
      );
      item = updatedRes.rows[0];
    }

    const parsedCoverIdx =
      portada_nueva_index !== undefined && portada_nueva_index !== ''
        ? Number(portada_nueva_index)
        : 0;
    const coverNewIdx =
      Number.isInteger(parsedCoverIdx) &&
      parsedCoverIdx >= 0 &&
      parsedCoverIdx < uploadedImages.length
        ? parsedCoverIdx
        : 0;

    for (let idx = 0; idx < uploadedImages.length; idx++) {
      const file = uploadedImages[idx];
      const savedImg = await saveImageFile({
        moduleFolder: 'trayectoria',
        entityId: item.id_trayectoria,
        file,
        index: idx,
      });
      uploadedUrls.push(savedImg.url);
      const fotoRes = await client.query(
        `INSERT INTO fotos (url_foto, alt_text, is_portada)
         VALUES ($1, $2, $3) RETURNING id_foto`,
        [savedImg.url, String(titulo).trim(), idx === coverNewIdx]
      );
      await client.query(
        `INSERT INTO trayectoria_foto (id_trayectoria, id_foto, orden)
         VALUES ($1, $2, $3)`,
        [item.id_trayectoria, fotoRes.rows[0].id_foto, idx]
      );
    }

    await client.query('COMMIT');

    await logAudit({
      modulo: 'TRAYECTORIA',
      estado: 'OK',
      detalle: { accion: 'CREAR', id_trayectoria: item.id_trayectoria, usuario: req.user.id_usuario },
    });

    return res.status(201).json({ message: 'Actividad creada correctamente.', actividad: item });
  } catch (err) {
    await client.query('ROLLBACK');
    await Promise.all(uploadedUrls.map((url) => deleteStoredFile(url)));
    console.error('Error creando trayectoria:', err);
    return res.status(500).json({ error: 'Error al crear la actividad de trayectoria.' });
  } finally {
    client.release();
  }
}

async function updateTrayectoria(req, res) {
  const { id } = req.params;
  const {
    id_categoria,
    titulo,
    resumen,
    descripcion,
    rol_participacion,
    entidad_sede,
    ciudad_ubicacion,
    modalidad,
    fecha_inicio,
    fecha_fin,
    url_externa,
    estado,
    eliminar_foto,
    eliminar_fotos_ids,
    eliminar_pdf,
    portada_foto_id,
    portada_nueva_index,
  } = req.body || {};

  const uploadedImages = extractUploadedImages(req);
  const uploadedPdf = extractUploadedPdf(req);
  const removePhotoIds = parseIdList(eliminar_fotos_ids);

  await ensureTrayectoriaMediaColumns();

  const client = await getClient();
  const uploadedUrls = [];
  const urlsToDeleteAfterCommit = [];
  try {
    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT id_trayectoria, titulo, url_pdf, nombre_pdf
       FROM trayectoria
       WHERE id_trayectoria = $1`,
      [Number(id)]
    );

    if (existingRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Actividad no encontrada.' });
    }

    const prevItem = existingRes.rows[0];
    let nextPdfUrl = prevItem.url_pdf;
    let nextPdfName = prevItem.nombre_pdf;

    if (eliminar_pdf === 'true' && !uploadedPdf) {
      if (prevItem.url_pdf) urlsToDeleteAfterCommit.push(prevItem.url_pdf);
      nextPdfUrl = null;
      nextPdfName = null;
    } else if (uploadedPdf) {
      const savedPdf = await savePdfFile({
        moduleFolder: 'trayectoria',
        file: uploadedPdf,
      });
      uploadedUrls.push(savedPdf.url);
      if (prevItem.url_pdf && prevItem.url_pdf !== savedPdf.url) {
        urlsToDeleteAfterCommit.push(prevItem.url_pdf);
      }
      nextPdfUrl = savedPdf.url;
      nextPdfName = decodeOriginalName(uploadedPdf.originalname).slice(0, 200);
    }

    const { rows } = await client.query(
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
        id_categoria ? Number(id_categoria) : null,
        titulo ? String(titulo).trim() : null,
        resumen ? String(resumen).trim() : null,
        descripcion ?? null,
        rol_participacion ?? null,
        entidad_sede ?? null,
        ciudad_ubicacion ?? null,
        modalidad || null,
        fecha_inicio || null,
        fecha_fin || null,
        url_externa || null,
        nextPdfUrl,
        nextPdfName,
        estado || null,
        req.user.id_usuario,
        Number(id),
      ]
    );

    // Eliminar todas las fotos si se pidió explícitamente (compatibilidad anterior)
    if (eliminar_foto === 'true') {
      const oldFotos = await client.query(
        `SELECT f.id_foto, f.url_foto
         FROM trayectoria_foto tf
         JOIN fotos f ON f.id_foto = tf.id_foto
         WHERE tf.id_trayectoria = $1`,
        [Number(id)]
      );
      await client.query('DELETE FROM trayectoria_foto WHERE id_trayectoria = $1', [Number(id)]);
      for (const f of oldFotos.rows) {
        await client.query('DELETE FROM fotos WHERE id_foto = $1', [f.id_foto]);
        if (f.url_foto) urlsToDeleteAfterCommit.push(f.url_foto);
      }
    } else if (removePhotoIds.length > 0) {
      // Eliminar fotos seleccionadas individualmente
      const toRemove = await client.query(
        `SELECT f.id_foto, f.url_foto
         FROM trayectoria_foto tf
         JOIN fotos f ON f.id_foto = tf.id_foto
         WHERE tf.id_trayectoria = $1 AND f.id_foto = ANY($2::int[])`,
        [Number(id), removePhotoIds]
      );
      await client.query(
        `DELETE FROM trayectoria_foto
         WHERE id_trayectoria = $1 AND id_foto = ANY($2::int[])`,
        [Number(id), removePhotoIds]
      );
      for (const f of toRemove.rows) {
        await client.query('DELETE FROM fotos WHERE id_foto = $1', [f.id_foto]);
        if (f.url_foto) urlsToDeleteAfterCommit.push(f.url_foto);
      }
    }

    // Agregar nuevas imágenes subidas conservando el orden
    const insertedNewFotoIds = [];
    if (uploadedImages.length > 0) {
      const currentMeta = await client.query(
        `SELECT COALESCE(MAX(tf.orden), -1) AS max_orden,
                BOOL_OR(f.is_portada) AS has_portada
         FROM trayectoria_foto tf
         JOIN fotos f ON f.id_foto = tf.id_foto
         WHERE tf.id_trayectoria = $1`,
        [Number(id)]
      );
      let nextOrden = Number(currentMeta.rows[0]?.max_orden ?? -1) + 1;
      let hasPortada = Boolean(currentMeta.rows[0]?.has_portada);

      for (const file of uploadedImages) {
        const savedImg = await saveImageFile({
          moduleFolder: 'trayectoria',
          entityId: Number(id),
          file,
          index: nextOrden,
        });
        uploadedUrls.push(savedImg.url);
        const fotoRes = await client.query(
          `INSERT INTO fotos (url_foto, alt_text, is_portada)
           VALUES ($1, $2, $3) RETURNING id_foto`,
          [savedImg.url, rows[0].titulo, !hasPortada]
        );
        insertedNewFotoIds.push(fotoRes.rows[0].id_foto);
        hasPortada = true;
        await client.query(
          `INSERT INTO trayectoria_foto (id_trayectoria, id_foto, orden)
           VALUES ($1, $2, $3)`,
          [Number(id), fotoRes.rows[0].id_foto, nextOrden]
        );
        nextOrden += 1;
      }
    }

    // Aplicar foto de portada seleccionada explícitamente (existente o recién subida)
    let desiredCoverId = null;
    if (portada_nueva_index !== undefined && portada_nueva_index !== '') {
      const idx = Number(portada_nueva_index);
      if (Number.isInteger(idx) && idx >= 0 && idx < insertedNewFotoIds.length) {
        desiredCoverId = insertedNewFotoIds[idx];
      }
    } else if (portada_foto_id !== undefined && portada_foto_id !== '') {
      const pid = Number(portada_foto_id);
      if (Number.isInteger(pid) && pid > 0) {
        const checkCover = await client.query(
          `SELECT id_foto FROM trayectoria_foto WHERE id_trayectoria = $1 AND id_foto = $2`,
          [Number(id), pid]
        );
        if (checkCover.rows.length > 0) {
          desiredCoverId = pid;
        }
      }
    }

    if (desiredCoverId) {
      await client.query(
        `UPDATE fotos
         SET is_portada = FALSE
         WHERE id_foto IN (SELECT id_foto FROM trayectoria_foto WHERE id_trayectoria = $1)`,
        [Number(id)]
      );
      await client.query(`UPDATE fotos SET is_portada = TRUE WHERE id_foto = $1`, [
        desiredCoverId,
      ]);
    }

    // Asegurar que exista portada si quedan fotos
    await client.query(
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
      [Number(id)]
    );

    await client.query('COMMIT');

    const newUrlSet = new Set(uploadedUrls);
    await Promise.all(
      urlsToDeleteAfterCommit
        .filter((url) => url && !newUrlSet.has(url))
        .map((url) => deleteStoredFile(url))
    );

    await logAudit({
      modulo: 'TRAYECTORIA',
      estado: 'OK',
      detalle: { accion: 'ACTUALIZAR', id_trayectoria: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Actividad actualizada correctamente.', actividad: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    await Promise.all(uploadedUrls.map((url) => deleteStoredFile(url)));
    console.error('Error actualizando trayectoria:', err);
    return res.status(500).json({ error: 'Error al actualizar la actividad.' });
  } finally {
    client.release();
  }
}

async function deleteTrayectoria(req, res) {
  const { id } = req.params;
  await ensureTrayectoriaMediaColumns();
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const itemRes = await client.query(
      'SELECT url_pdf FROM trayectoria WHERE id_trayectoria = $1',
      [Number(id)]
    );

    const fotosRes = await client.query(
      `SELECT f.id_foto, f.url_foto
       FROM trayectoria_foto tf
       JOIN fotos f ON f.id_foto = tf.id_foto
       WHERE tf.id_trayectoria = $1`,
      [Number(id)]
    );

    const { rowCount } = await client.query(
      'DELETE FROM trayectoria WHERE id_trayectoria = $1',
      [Number(id)]
    );

    if (rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Actividad no encontrada.' });
    }

    for (const f of fotosRes.rows) {
      await client.query('DELETE FROM fotos WHERE id_foto = $1', [f.id_foto]);
    }

    await client.query('COMMIT');

    const urlsToDelete = fotosRes.rows.map((f) => f.url_foto).filter(Boolean);
    if (itemRes.rows[0]?.url_pdf) {
      urlsToDelete.push(itemRes.rows[0].url_pdf);
    }
    await Promise.all(urlsToDelete.map((url) => deleteStoredFile(url)));

    await logAudit({
      modulo: 'TRAYECTORIA',
      estado: 'OK',
      detalle: { accion: 'ELIMINAR', id_trayectoria: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Actividad eliminada correctamente.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error eliminando trayectoria:', err);
    return res.status(500).json({ error: 'Error al eliminar la actividad.' });
  } finally {
    client.release();
  }
}

module.exports = {
  listCategories,
  createCategory,
  listTrayectoria,
  getTrayectoriaById,
  createTrayectoria,
  updateTrayectoria,
  deleteTrayectoria,
};
