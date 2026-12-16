const { getClient } = require('../config/db');
const {
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  decodeOriginalName,
} = require('../config/upload');
const { logAudit } = require('../services/auditService');
const trayectoriaModel = require('../models/trayectoriaModel');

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
    const categorias = await trayectoriaModel.findActiveCategories();
    return res.json({ categorias });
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
    const categoria = await trayectoriaModel.insertCategory(String(nombre).trim());
    return res.status(201).json({ categoria });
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

  try {
    await trayectoriaModel.ensureTrayectoriaMediaColumns();
    const result = await trayectoriaModel.findTrayectoriaList({
      isAdminList,
      anio,
      categoria,
    });
    return res.json(result);
  } catch (err) {
    console.error('Error listando trayectoria:', err);
    return res.status(500).json({ error: 'Error al consultar la trayectoria.' });
  }
}

async function getTrayectoriaById(req, res) {
  const { id } = req.params;
  try {
    await trayectoriaModel.ensureTrayectoriaMediaColumns();
    const actividad = await trayectoriaModel.findTrayectoriaById(Number(id));
    if (!actividad) {
      return res.status(404).json({ error: 'Actividad de trayectoria no encontrada.' });
    }
    return res.json({ actividad });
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

  await trayectoriaModel.ensureTrayectoriaMediaColumns();

  const client = await getClient();
  const uploadedUrls = [];
  try {
    await client.query('BEGIN');

    let item = await trayectoriaModel.insertTrayectoria(
      {
        id_categoria: Number(id_categoria),
        titulo: String(titulo).trim(),
        resumen: String(resumen).trim(),
        descripcion: descripcion || null,
        rol_participacion: rol_participacion || null,
        entidad_sede: entidad_sede || null,
        ciudad_ubicacion: ciudad_ubicacion || null,
        modalidad,
        fecha_inicio,
        fecha_fin: fecha_fin || null,
        url_externa: url_externa || null,
        estado,
        usuario_id: req.user.id_usuario,
      },
      client
    );

    if (uploadedPdf) {
      const savedPdf = await savePdfFile({
        moduleFolder: 'trayectoria',
        file: uploadedPdf,
      });
      uploadedUrls.push(savedPdf.url);
      const pdfName = decodeOriginalName(uploadedPdf.originalname).slice(0, 200);
      item = await trayectoriaModel.updateTrayectoriaPdf(
        item.id_trayectoria,
        savedPdf.url,
        pdfName,
        client
      );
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
      const idFoto = await trayectoriaModel.insertFoto(
        savedImg.url,
        String(titulo).trim(),
        idx === coverNewIdx,
        client
      );
      await trayectoriaModel.linkTrayectoriaFoto(item.id_trayectoria, idFoto, idx, client);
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

  await trayectoriaModel.ensureTrayectoriaMediaColumns();

  const client = await getClient();
  const uploadedUrls = [];
  const urlsToDeleteAfterCommit = [];
  try {
    await client.query('BEGIN');

    const prevItem = await trayectoriaModel.findTrayectoriaBasicById(Number(id), client);
    if (!prevItem) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Actividad no encontrada.' });
    }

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

    const updatedItem = await trayectoriaModel.updateTrayectoriaById(
      Number(id),
      {
        id_categoria: id_categoria ? Number(id_categoria) : null,
        titulo: titulo ? String(titulo).trim() : null,
        resumen: resumen ? String(resumen).trim() : null,
        descripcion: descripcion ?? null,
        rol_participacion: rol_participacion ?? null,
        entidad_sede: entidad_sede ?? null,
        ciudad_ubicacion: ciudad_ubicacion ?? null,
        modalidad: modalidad || null,
        fecha_inicio: fecha_inicio || null,
        fecha_fin: fecha_fin || null,
        url_externa: url_externa || null,
        url_pdf: nextPdfUrl,
        nombre_pdf: nextPdfName,
        estado: estado || null,
        actualizado_por: req.user.id_usuario,
      },
      client
    );

    if (eliminar_foto === 'true') {
      const oldFotos = await trayectoriaModel.findTrayectoriaFotos(Number(id), { client });
      await trayectoriaModel.unlinkTrayectoriaFotos(Number(id), { client });
      for (const f of oldFotos) {
        await trayectoriaModel.deleteFotoById(f.id_foto, client);
        if (f.url_foto) urlsToDeleteAfterCommit.push(f.url_foto);
      }
    } else if (removePhotoIds.length > 0) {
      const toRemove = await trayectoriaModel.findTrayectoriaFotos(Number(id), {
        ids: removePhotoIds,
        client,
      });
      await trayectoriaModel.unlinkTrayectoriaFotos(Number(id), {
        ids: removePhotoIds,
        client,
      });
      for (const f of toRemove) {
        await trayectoriaModel.deleteFotoById(f.id_foto, client);
        if (f.url_foto) urlsToDeleteAfterCommit.push(f.url_foto);
      }
    }

    const insertedNewFotoIds = [];
    if (uploadedImages.length > 0) {
      const currentMeta = await trayectoriaModel.getTrayectoriaPhotoMeta(Number(id), client);
      let nextOrden = Number(currentMeta?.max_orden ?? -1) + 1;
      let hasPortada = Boolean(currentMeta?.has_portada);

      for (const file of uploadedImages) {
        const savedImg = await saveImageFile({
          moduleFolder: 'trayectoria',
          entityId: Number(id),
          file,
          index: nextOrden,
        });
        uploadedUrls.push(savedImg.url);
        const idFoto = await trayectoriaModel.insertFoto(
          savedImg.url,
          updatedItem.titulo,
          !hasPortada,
          client
        );
        insertedNewFotoIds.push(idFoto);
        hasPortada = true;
        await trayectoriaModel.linkTrayectoriaFoto(Number(id), idFoto, nextOrden, client);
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
        const exists = await trayectoriaModel.hasTrayectoriaFoto(Number(id), pid, client);
        if (exists) desiredCoverId = pid;
      }
    }

    if (desiredCoverId) {
      await trayectoriaModel.setTrayectoriaCoverFoto(Number(id), desiredCoverId, client);
    }

    await trayectoriaModel.ensureTrayectoriaHasCover(Number(id), client);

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

    return res.json({ message: 'Actividad actualizada correctamente.', actividad: updatedItem });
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
  await trayectoriaModel.ensureTrayectoriaMediaColumns();
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const item = await trayectoriaModel.findTrayectoriaBasicById(Number(id), client);
    const fotos = await trayectoriaModel.findTrayectoriaFotos(Number(id), { client });
    const rowCount = await trayectoriaModel.deleteTrayectoriaById(Number(id), client);

    if (rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Actividad no encontrada.' });
    }

    for (const f of fotos) {
      await trayectoriaModel.deleteFotoById(f.id_foto, client);
    }

    await client.query('COMMIT');

    const urlsToDelete = fotos.map((f) => f.url_foto).filter(Boolean);
    if (item?.url_pdf) {
      urlsToDelete.push(item.url_pdf);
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
