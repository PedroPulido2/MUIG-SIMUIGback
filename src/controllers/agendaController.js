const { query, getClient } = require('../config/db');
const {
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  decodeOriginalName,
} = require('../config/upload');
const { logAudit } = require('../services/auditService');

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
    // Migrar portadas existentes a agenda_evento_foto (idempotente)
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

// --- ENDPOINTS PÚBLICOS ---

async function getAgendaMes(req, res) {
  const now = new Date();
  const anio = Number(req.query.anio || now.getFullYear());
  const mes = Number(req.query.mes || now.getMonth() + 1);

  if (mes < 1 || mes > 12) {
    return res.status(400).json({ error: 'Mes inválido (debe estar entre 1 y 12).' });
  }

  const startDate = `${anio}-${String(mes).padStart(2, '0')}-01`;
  const lastDay = new Date(anio, mes, 0).getDate();
  const endDate = `${anio}-${String(mes).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  try {
    await ensureAgendaMediaSchema();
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

    return res.json({
      anio,
      mes,
      eventos: eventosRes.rows,
      turnos: turnosRes.rows,
    });
  } catch (err) {
    console.error('Error cargando agenda del mes:', err);
    return res.status(500).json({ error: 'Error al consultar la agenda.' });
  }
}

async function getProximosEventos(req, res) {
  const limit = Math.min(Number(req.query.limit || 3), 12);
  try {
    await ensureAgendaMediaSchema();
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
    return res.json({ eventos: rows });
  } catch (err) {
    console.error('Error cargando próximos eventos:', err);
    return res.status(500).json({ error: 'Error al consultar próximos eventos.' });
  }
}

async function getEventoById(req, res) {
  const { id } = req.params;
  try {
    await ensureAgendaMediaSchema();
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
      [Number(id)]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Evento no encontrado.' });
    }
    return res.json({ evento: rows[0] });
  } catch (err) {
    console.error('Error obteniendo evento:', err);
    return res.status(500).json({ error: 'Error al obtener el evento.' });
  }
}

// --- CRUD ADMIN: EVENTOS ---

async function listAdminEventos(_req, res) {
  try {
    await ensureAgendaMediaSchema();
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
    return res.json({ eventos: rows });
  } catch (err) {
    console.error('Error listando eventos admin:', err);
    return res.status(500).json({ error: 'Error al listar eventos.' });
  }
}

async function createEvento(req, res) {
  const {
    titulo,
    resumen,
    descripcion,
    fecha_inicio,
    fecha_fin,
    hora_inicio,
    hora_fin,
    es_dia_completo = 'true',
    lugar = 'Museo Universitario de Ingeniería Geológica',
    estado = 'PUBLICADO',
    portada_nueva_index,
  } = req.body || {};

  if (!titulo || !resumen || !fecha_inicio) {
    return res.status(400).json({ error: 'Título, resumen y fecha de inicio son obligatorios.' });
  }

  const uploadedImages = extractUploadedImages(req);
  const uploadedPdf = extractUploadedPdf(req);

  await ensureAgendaMediaSchema();
  const client = await getClient();
  const uploadedUrls = [];
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `INSERT INTO agenda_evento (
         titulo, resumen, descripcion, fecha_inicio, fecha_fin,
         hora_inicio, hora_fin, es_dia_completo, lugar,
         id_foto_portada, url_pdf, nombre_pdf, estado, creado_por, actualizado_por
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,NULL,NULL,$10,$11,$11)
       RETURNING *`,
      [
        String(titulo).trim(),
        String(resumen).trim(),
        descripcion || null,
        fecha_inicio,
        fecha_fin || null,
        hora_inicio || null,
        hora_fin || null,
        es_dia_completo === true || es_dia_completo === 'true',
        String(lugar).trim(),
        estado,
        req.user.id_usuario,
      ]
    );

    let evento = rows[0];

    let pdfUrl = null;
    let pdfName = null;
    if (uploadedPdf) {
      const savedPdf = await savePdfFile({
        moduleFolder: 'agenda',
        file: uploadedPdf,
      });
      uploadedUrls.push(savedPdf.url);
      pdfUrl = savedPdf.url;
      pdfName = decodeOriginalName(uploadedPdf.originalname).slice(0, 200);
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

    const insertedFotoIds = [];
    for (let idx = 0; idx < uploadedImages.length; idx++) {
      const file = uploadedImages[idx];
      const savedImg = await saveImageFile({
        moduleFolder: 'agenda',
        entityId: evento.id_evento,
        file,
        index: idx,
      });
      uploadedUrls.push(savedImg.url);
      const fotoRes = await client.query(
        `INSERT INTO fotos (url_foto, alt_text, is_portada)
         VALUES ($1, $2, $3) RETURNING id_foto`,
        [savedImg.url, String(titulo).trim(), idx === coverNewIdx]
      );
      insertedFotoIds.push(fotoRes.rows[0].id_foto);
    }

    const idFotoPortada = insertedFotoIds[coverNewIdx] || insertedFotoIds[0] || null;

    for (let idx = 0; idx < insertedFotoIds.length; idx++) {
      await client.query(
        `INSERT INTO agenda_evento_foto (id_evento, id_foto, orden)
         VALUES ($1, $2, $3)`,
        [evento.id_evento, insertedFotoIds[idx], idx]
      );
    }

    if (idFotoPortada || pdfUrl) {
      const updatedRes = await client.query(
        `UPDATE agenda_evento
         SET id_foto_portada = $1, url_pdf = $2, nombre_pdf = $3
         WHERE id_evento = $4
         RETURNING *`,
        [idFotoPortada, pdfUrl, pdfName, evento.id_evento]
      );
      evento = updatedRes.rows[0];
    }

    await client.query('COMMIT');

    await logAudit({
      modulo: 'AGENDA',
      estado: 'OK',
      detalle: { accion: 'CREAR_EVENTO', id_evento: evento.id_evento, usuario: req.user.id_usuario },
    });

    return res.status(201).json({ message: 'Evento creado correctamente.', evento });
  } catch (err) {
    await client.query('ROLLBACK');
    await Promise.all(uploadedUrls.map((url) => deleteStoredFile(url)));
    console.error('Error creando evento:', err);
    return res.status(500).json({ error: 'Error al crear el evento.' });
  } finally {
    client.release();
  }
}

async function updateEvento(req, res) {
  const { id } = req.params;
  const {
    titulo,
    resumen,
    descripcion,
    fecha_inicio,
    fecha_fin,
    hora_inicio,
    hora_fin,
    es_dia_completo,
    lugar,
    estado,
    eliminar_fotos_ids,
    eliminar_pdf,
    portada_foto_id,
    portada_nueva_index,
  } = req.body || {};

  const uploadedImages = extractUploadedImages(req);
  const uploadedPdf = extractUploadedPdf(req);
  const removePhotoIds = parseIdList(eliminar_fotos_ids);

  await ensureAgendaMediaSchema();
  const client = await getClient();
  const uploadedUrls = [];
  const urlsToDeleteAfterCommit = [];
  try {
    await client.query('BEGIN');

    const prevRes = await client.query(
      `SELECT id_evento, titulo, id_foto_portada, url_pdf, nombre_pdf
       FROM agenda_evento
       WHERE id_evento = $1`,
      [Number(id)]
    );

    if (prevRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Evento no encontrado.' });
    }

    const prevEvento = prevRes.rows[0];
    let nextPdfUrl = prevEvento.url_pdf;
    let nextPdfName = prevEvento.nombre_pdf;

    if (eliminar_pdf === 'true' && !uploadedPdf) {
      if (prevEvento.url_pdf) urlsToDeleteAfterCommit.push(prevEvento.url_pdf);
      nextPdfUrl = null;
      nextPdfName = null;
    } else if (uploadedPdf) {
      const savedPdf = await savePdfFile({
        moduleFolder: 'agenda',
        file: uploadedPdf,
      });
      uploadedUrls.push(savedPdf.url);
      if (prevEvento.url_pdf && prevEvento.url_pdf !== savedPdf.url) {
        urlsToDeleteAfterCommit.push(prevEvento.url_pdf);
      }
      nextPdfUrl = savedPdf.url;
      nextPdfName = decodeOriginalName(uploadedPdf.originalname).slice(0, 200);
    }

    // Eliminar fotos seleccionadas individualmente
    if (removePhotoIds.length > 0) {
      const toRemove = await client.query(
        `SELECT f.id_foto, f.url_foto
         FROM agenda_evento_foto ef
         JOIN fotos f ON f.id_foto = ef.id_foto
         WHERE ef.id_evento = $1 AND f.id_foto = ANY($2::int[])`,
        [Number(id), removePhotoIds]
      );
      await client.query(
        `DELETE FROM agenda_evento_foto
         WHERE id_evento = $1 AND id_foto = ANY($2::int[])`,
        [Number(id), removePhotoIds]
      );
      if (removePhotoIds.includes(Number(prevEvento.id_foto_portada))) {
        await client.query(
          `UPDATE agenda_evento SET id_foto_portada = NULL WHERE id_evento = $1`,
          [Number(id)]
        );
      }
      for (const f of toRemove.rows) {
        await client.query('DELETE FROM fotos WHERE id_foto = $1', [f.id_foto]);
        if (f.url_foto) urlsToDeleteAfterCommit.push(f.url_foto);
      }
    }

    // Agregar nuevas imágenes conservando el orden
    const insertedNewFotoIds = [];
    if (uploadedImages.length > 0) {
      const currentMeta = await client.query(
        `SELECT COALESCE(MAX(ef.orden), -1) AS max_orden,
                BOOL_OR(f.is_portada) AS has_portada
         FROM agenda_evento_foto ef
         JOIN fotos f ON f.id_foto = ef.id_foto
         WHERE ef.id_evento = $1`,
        [Number(id)]
      );
      let nextOrden = Number(currentMeta.rows[0]?.max_orden ?? -1) + 1;
      let hasPortada = Boolean(currentMeta.rows[0]?.has_portada);

      for (const file of uploadedImages) {
        const savedImg = await saveImageFile({
          moduleFolder: 'agenda',
          entityId: Number(id),
          file,
          index: nextOrden,
        });
        uploadedUrls.push(savedImg.url);
        const fotoRes = await client.query(
          `INSERT INTO fotos (url_foto, alt_text, is_portada)
           VALUES ($1, $2, $3) RETURNING id_foto`,
          [savedImg.url, titulo ? String(titulo).trim() : prevEvento.titulo, !hasPortada]
        );
        insertedNewFotoIds.push(fotoRes.rows[0].id_foto);
        hasPortada = true;
        await client.query(
          `INSERT INTO agenda_evento_foto (id_evento, id_foto, orden)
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
          `SELECT id_foto FROM agenda_evento_foto WHERE id_evento = $1 AND id_foto = $2`,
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
         WHERE id_foto IN (SELECT id_foto FROM agenda_evento_foto WHERE id_evento = $1)`,
        [Number(id)]
      );
      await client.query(`UPDATE fotos SET is_portada = TRUE WHERE id_foto = $1`, [
        desiredCoverId,
      ]);
    }

    // Determinar portada actual
    const coverRes = await client.query(
      `SELECT ef.id_foto
       FROM agenda_evento_foto ef
       JOIN fotos f ON f.id_foto = ef.id_foto
       WHERE ef.id_evento = $1
       ORDER BY f.is_portada DESC, ef.orden ASC
       LIMIT 1`,
      [Number(id)]
    );
    const nextCoverId = coverRes.rows[0]?.id_foto || null;
    if (nextCoverId) {
      await client.query(`UPDATE fotos SET is_portada = TRUE WHERE id_foto = $1`, [nextCoverId]);
    }

    const parsedDiaCompleto =
      es_dia_completo === undefined
        ? null
        : es_dia_completo === true || es_dia_completo === 'true';

    const { rows } = await client.query(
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
        titulo ? String(titulo).trim() : null,
        resumen ? String(resumen).trim() : null,
        descripcion ?? null,
        fecha_inicio || null,
        fecha_fin || null,
        hora_inicio || null,
        hora_fin || null,
        parsedDiaCompleto,
        lugar ? String(lugar).trim() : null,
        nextCoverId,
        nextPdfUrl,
        nextPdfName,
        estado || null,
        req.user.id_usuario,
        Number(id),
      ]
    );

    await client.query('COMMIT');

    const newUrlSet = new Set(uploadedUrls);
    await Promise.all(
      urlsToDeleteAfterCommit
        .filter((url) => url && !newUrlSet.has(url))
        .map((url) => deleteStoredFile(url))
    );

    await logAudit({
      modulo: 'AGENDA',
      estado: 'OK',
      detalle: { accion: 'ACTUALIZAR_EVENTO', id_evento: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Evento actualizado correctamente.', evento: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    await Promise.all(uploadedUrls.map((url) => deleteStoredFile(url)));
    console.error('Error actualizando evento:', err);
    return res.status(500).json({ error: 'Error al actualizar el evento.' });
  } finally {
    client.release();
  }
}

async function deleteEvento(req, res) {
  const { id } = req.params;
  await ensureAgendaMediaSchema();
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const prevRes = await client.query(
      `SELECT id_foto_portada, url_pdf
       FROM agenda_evento
       WHERE id_evento = $1`,
      [Number(id)]
    );

    const fotosRes = await client.query(
      `SELECT f.id_foto, f.url_foto
       FROM agenda_evento_foto ef
       JOIN fotos f ON f.id_foto = ef.id_foto
       WHERE ef.id_evento = $1`,
      [Number(id)]
    );

    const { rowCount } = await client.query('DELETE FROM agenda_evento WHERE id_evento = $1', [Number(id)]);
    if (rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Evento no encontrado.' });
    }

    for (const f of fotosRes.rows) {
      await client.query('DELETE FROM fotos WHERE id_foto = $1', [f.id_foto]);
    }

    await client.query('COMMIT');

    const urlsToDelete = fotosRes.rows.map((f) => f.url_foto).filter(Boolean);
    if (prevRes.rows[0]?.url_pdf) {
      urlsToDelete.push(prevRes.rows[0].url_pdf);
    }
    await Promise.all(urlsToDelete.map((url) => deleteStoredFile(url)));

    await logAudit({
      modulo: 'AGENDA',
      estado: 'OK',
      detalle: { accion: 'ELIMINAR_EVENTO', id_evento: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Evento eliminado correctamente.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error eliminando evento:', err);
    return res.status(500).json({ error: 'Error al eliminar el evento.' });
  } finally {
    client.release();
  }
}

// --- CRUD ADMIN: TURNOS (VISITAS RESERVADAS / CIERRES) ---

async function listAdminTurnos(_req, res) {
  try {
    const { rows } = await query(
      `SELECT * FROM agenda_turno ORDER BY fecha DESC, turno ASC`
    );
    return res.json({ turnos: rows });
  } catch (err) {
    console.error('Error listando turnos:', err);
    return res.status(500).json({ error: 'Error al consultar turnos.' });
  }
}

async function createTurno(req, res) {
  const { fecha, turno, estado = 'VISITA_RESERVADA', institucion_grupo, observaciones } = req.body || {};

  if (!fecha || !turno) {
    return res.status(400).json({ error: 'Fecha y turno (MANANA, TARDE o DIA_COMPLETO) son obligatorios.' });
  }

  try {
    const { rows } = await query(
      `INSERT INTO agenda_turno (fecha, turno, estado, institucion_grupo, observaciones, creado_por, actualizado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       RETURNING *`,
      [fecha, turno, estado, institucion_grupo || null, observaciones || null, req.user.id_usuario]
    );

    await logAudit({
      modulo: 'AGENDA',
      estado: 'OK',
      detalle: { accion: 'CREAR_TURNO', id_turno: rows[0].id_turno, usuario: req.user.id_usuario },
    });

    return res.status(201).json({ message: 'Turno registrado correctamente.', turno: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un registro para esa fecha y turno.' });
    }
    console.error('Error creando turno:', err);
    return res.status(500).json({ error: 'Error al registrar el turno.' });
  }
}

async function updateTurno(req, res) {
  const { id } = req.params;
  const { fecha, turno, estado, institucion_grupo, observaciones } = req.body || {};

  try {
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
        fecha || null,
        turno || null,
        estado || null,
        institucion_grupo ?? null,
        observaciones ?? null,
        req.user.id_usuario,
        Number(id),
      ]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Turno no encontrado.' });
    }

    return res.json({ message: 'Turno actualizado correctamente.', turno: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un registro para esa fecha y turno.' });
    }
    console.error('Error actualizando turno:', err);
    return res.status(500).json({ error: 'Error al actualizar el turno.' });
  }
}

async function deleteTurno(req, res) {
  const { id } = req.params;
  try {
    const { rowCount } = await query('DELETE FROM agenda_turno WHERE id_turno = $1', [Number(id)]);
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Turno no encontrado.' });
    }
    return res.json({ message: 'Turno eliminado correctamente.' });
  } catch (err) {
    console.error('Error eliminando turno:', err);
    return res.status(500).json({ error: 'Error al eliminar el turno.' });
  }
}

module.exports = {
  getAgendaMes,
  getProximosEventos,
  getEventoById,
  listAdminEventos,
  createEvento,
  updateEvento,
  deleteEvento,
  listAdminTurnos,
  createTurno,
  updateTurno,
  deleteTurno,
};
