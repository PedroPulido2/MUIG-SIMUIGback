const { getClient } = require('../config/db');
const {
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  decodeOriginalName,
} = require('../config/upload');
const { logAudit } = require('../services/auditService');
const agendaModel = require('../models/agendaModel');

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
    await agendaModel.ensureAgendaMediaSchema();
    const { eventos, turnos } = await agendaModel.findPublicAgendaMonth(startDate, endDate);
    return res.json({ anio, mes, eventos, turnos });
  } catch (err) {
    console.error('Error cargando agenda del mes:', err);
    return res.status(500).json({ error: 'Error al consultar la agenda.' });
  }
}

async function getProximosEventos(req, res) {
  const limit = Math.min(Number(req.query.limit || 3), 12);
  try {
    await agendaModel.ensureAgendaMediaSchema();
    const eventos = await agendaModel.findUpcomingEventos(limit);
    return res.json({ eventos });
  } catch (err) {
    console.error('Error cargando próximos eventos:', err);
    return res.status(500).json({ error: 'Error al consultar próximos eventos.' });
  }
}

async function getEventoById(req, res) {
  const { id } = req.params;
  try {
    await agendaModel.ensureAgendaMediaSchema();
    const evento = await agendaModel.findEventoById(Number(id));
    if (!evento) {
      return res.status(404).json({ error: 'Evento no encontrado.' });
    }
    return res.json({ evento });
  } catch (err) {
    console.error('Error obteniendo evento:', err);
    return res.status(500).json({ error: 'Error al obtener el evento.' });
  }
}

// --- CRUD ADMIN: EVENTOS ---

async function listAdminEventos(_req, res) {
  try {
    await agendaModel.ensureAgendaMediaSchema();
    const eventos = await agendaModel.findAllAdminEventos();
    return res.json({ eventos });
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

  await agendaModel.ensureAgendaMediaSchema();
  const client = await getClient();
  const uploadedUrls = [];
  try {
    await client.query('BEGIN');

    let evento = await agendaModel.insertEvento(
      {
        titulo: String(titulo).trim(),
        resumen: String(resumen).trim(),
        descripcion: descripcion || null,
        fecha_inicio,
        fecha_fin: fecha_fin || null,
        hora_inicio: hora_inicio || null,
        hora_fin: hora_fin || null,
        es_dia_completo: es_dia_completo === true || es_dia_completo === 'true',
        lugar: String(lugar).trim(),
        estado,
        usuario_id: req.user.id_usuario,
      },
      client
    );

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
      const idFoto = await agendaModel.insertFoto(
        savedImg.url,
        String(titulo).trim(),
        idx === coverNewIdx,
        client
      );
      insertedFotoIds.push(idFoto);
    }

    const idFotoPortada = insertedFotoIds[coverNewIdx] || insertedFotoIds[0] || null;

    for (let idx = 0; idx < insertedFotoIds.length; idx++) {
      await agendaModel.linkEventoFoto(evento.id_evento, insertedFotoIds[idx], idx, client);
    }

    if (idFotoPortada || pdfUrl) {
      evento = await agendaModel.updateEventoMedia(
        evento.id_evento,
        idFotoPortada,
        pdfUrl,
        pdfName,
        client
      );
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

  await agendaModel.ensureAgendaMediaSchema();
  const client = await getClient();
  const uploadedUrls = [];
  const urlsToDeleteAfterCommit = [];
  try {
    await client.query('BEGIN');

    const prevEvento = await agendaModel.findEventoBasicById(Number(id), client);
    if (!prevEvento) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Evento no encontrado.' });
    }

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

    if (removePhotoIds.length > 0) {
      const toRemove = await agendaModel.findEventoFotos(Number(id), {
        ids: removePhotoIds,
        client,
      });
      await agendaModel.unlinkEventoFotos(Number(id), removePhotoIds, client);
      if (removePhotoIds.includes(Number(prevEvento.id_foto_portada))) {
        await agendaModel.clearEventoCoverId(Number(id), client);
      }
      for (const f of toRemove) {
        await agendaModel.deleteFotoById(f.id_foto, client);
        if (f.url_foto) urlsToDeleteAfterCommit.push(f.url_foto);
      }
    }

    const insertedNewFotoIds = [];
    if (uploadedImages.length > 0) {
      const currentMeta = await agendaModel.getEventoPhotoMeta(Number(id), client);
      let nextOrden = Number(currentMeta?.max_orden ?? -1) + 1;
      let hasPortada = Boolean(currentMeta?.has_portada);

      for (const file of uploadedImages) {
        const savedImg = await saveImageFile({
          moduleFolder: 'agenda',
          entityId: Number(id),
          file,
          index: nextOrden,
        });
        uploadedUrls.push(savedImg.url);
        const idFoto = await agendaModel.insertFoto(
          savedImg.url,
          titulo ? String(titulo).trim() : prevEvento.titulo,
          !hasPortada,
          client
        );
        insertedNewFotoIds.push(idFoto);
        hasPortada = true;
        await agendaModel.linkEventoFoto(Number(id), idFoto, nextOrden, client);
        nextOrden += 1;
      }
    }

    let desiredCoverId = null;
    if (portada_nueva_index !== undefined && portada_nueva_index !== '') {
      const idx = Number(portada_nueva_index);
      if (Number.isInteger(idx) && idx >= 0 && idx < insertedNewFotoIds.length) {
        desiredCoverId = insertedNewFotoIds[idx];
      }
    } else if (portada_foto_id !== undefined && portada_foto_id !== '') {
      const pid = Number(portada_foto_id);
      if (Number.isInteger(pid) && pid > 0) {
        const exists = await agendaModel.hasEventoFoto(Number(id), pid, client);
        if (exists) desiredCoverId = pid;
      }
    }

    if (desiredCoverId) {
      await agendaModel.setEventoCoverFoto(Number(id), desiredCoverId, client);
    }

    const nextCoverId = await agendaModel.resolveNextEventoCoverId(Number(id), client);

    const parsedDiaCompleto =
      es_dia_completo === undefined
        ? null
        : es_dia_completo === true || es_dia_completo === 'true';

    const updatedEvento = await agendaModel.updateEventoById(
      Number(id),
      {
        titulo: titulo ? String(titulo).trim() : null,
        resumen: resumen ? String(resumen).trim() : null,
        descripcion: descripcion ?? null,
        fecha_inicio: fecha_inicio || null,
        fecha_fin: fecha_fin || null,
        hora_inicio: hora_inicio || null,
        hora_fin: hora_fin || null,
        es_dia_completo: parsedDiaCompleto,
        lugar: lugar ? String(lugar).trim() : null,
        id_foto_portada: nextCoverId,
        url_pdf: nextPdfUrl,
        nombre_pdf: nextPdfName,
        estado: estado || null,
        actualizado_por: req.user.id_usuario,
      },
      client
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

    return res.json({ message: 'Evento actualizado correctamente.', evento: updatedEvento });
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
  await agendaModel.ensureAgendaMediaSchema();
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const prev = await agendaModel.findEventoBasicById(Number(id), client);
    const fotos = await agendaModel.findEventoFotos(Number(id), { client });
    const rowCount = await agendaModel.deleteEventoById(Number(id), client);
    if (rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Evento no encontrado.' });
    }

    for (const f of fotos) {
      await agendaModel.deleteFotoById(f.id_foto, client);
    }

    await client.query('COMMIT');

    const urlsToDelete = fotos.map((f) => f.url_foto).filter(Boolean);
    if (prev?.url_pdf) {
      urlsToDelete.push(prev.url_pdf);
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
    const turnos = await agendaModel.findAllAdminTurnos();
    return res.json({ turnos });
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
    const created = await agendaModel.insertTurno({
      fecha,
      turno,
      estado,
      institucion_grupo: institucion_grupo || null,
      observaciones: observaciones || null,
      usuario_id: req.user.id_usuario,
    });

    await logAudit({
      modulo: 'AGENDA',
      estado: 'OK',
      detalle: { accion: 'CREAR_TURNO', id_turno: created.id_turno, usuario: req.user.id_usuario },
    });

    return res.status(201).json({ message: 'Turno registrado correctamente.', turno: created });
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
    const updated = await agendaModel.updateTurnoById(Number(id), {
      fecha: fecha || null,
      turno: turno || null,
      estado: estado || null,
      institucion_grupo: institucion_grupo ?? null,
      observaciones: observaciones ?? null,
      actualizado_por: req.user.id_usuario,
    });

    if (!updated) {
      return res.status(404).json({ error: 'Turno no encontrado.' });
    }

    return res.json({ message: 'Turno actualizado correctamente.', turno: updated });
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
    const rowCount = await agendaModel.deleteTurnoById(Number(id));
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
