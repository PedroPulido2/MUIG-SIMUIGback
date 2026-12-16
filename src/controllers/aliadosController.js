const { getClient } = require('../config/db');
const { saveImageFile, deleteStoredFile } = require('../config/upload');
const { logAudit } = require('../services/auditService');
const aliadosModel = require('../models/aliadosModel');

async function listPublicAliados(_req, res) {
  try {
    const aliados = await aliadosModel.findPublicAliados();
    return res.json({ aliados });
  } catch (err) {
    console.error('Error listando aliados públicos:', err);
    return res.status(500).json({ error: 'Error al consultar aliados.' });
  }
}

async function listAdminAliados(_req, res) {
  try {
    const aliados = await aliadosModel.findAdminAliados();
    return res.json({ aliados });
  } catch (err) {
    console.error('Error listando aliados admin:', err);
    return res.status(500).json({ error: 'Error al consultar aliados.' });
  }
}

async function createAliado(req, res) {
  const { nombre, descripcion, sitio_web, orden_visual = 0, activo = 'true' } = req.body || {};

  if (!nombre || !String(nombre).trim()) {
    return res.status(400).json({ error: 'El nombre del aliado es obligatorio.' });
  }

  const parsedOrden = Number(orden_visual);
  if (!Number.isInteger(parsedOrden) || parsedOrden < 0) {
    return res.status(400).json({ error: 'El orden visual debe ser un número entero mayor o igual a 0.' });
  }

  const client = await getClient();
  const uploadedUrls = [];
  try {
    await client.query('BEGIN');

    const dupOrden = await aliadosModel.findAliadoByOrdenVisual(parsedOrden, { client });
    if (dupOrden) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Ya existe un aliado ("${dupOrden.nombre}") con el orden visual ${parsedOrden}. Elige otro número.`,
      });
    }

    let aliado = await aliadosModel.insertAliado(
      {
        nombre: String(nombre).trim(),
        descripcion: descripcion || null,
        sitio_web: sitio_web || null,
        orden_visual: parsedOrden,
        activo: activo === true || activo === 'true',
        usuario_id: req.user.id_usuario,
      },
      client
    );

    if (req.file) {
      const savedImg = await saveImageFile({
        moduleFolder: 'aliados',
        entityId: aliado.id_aliado,
        file: req.file,
        index: 0,
        allowOverwrite: true,
      });
      uploadedUrls.push(savedImg.url);
      const idFoto = await aliadosModel.insertFoto(savedImg.url, String(nombre).trim(), true, client);
      aliado = await aliadosModel.updateAliadoPhotoId(aliado.id_aliado, idFoto, client);
    }

    await client.query('COMMIT');

    await logAudit({
      modulo: 'ALIADOS',
      estado: 'OK',
      detalle: { accion: 'CREAR', id_aliado: aliado.id_aliado, usuario: req.user.id_usuario },
    });

    return res.status(201).json({ message: 'Aliado creado correctamente.', aliado });
  } catch (err) {
    await client.query('ROLLBACK');
    await Promise.all(uploadedUrls.map((url) => deleteStoredFile(url)));
    console.error('Error creando aliado:', err);
    return res.status(500).json({ error: 'Error al crear el aliado.' });
  } finally {
    client.release();
  }
}

async function updateAliado(req, res) {
  const { id } = req.params;
  const { nombre, descripcion, sitio_web, orden_visual, activo } = req.body || {};

  const client = await getClient();
  const uploadedUrls = [];
  const urlsToDeleteAfterCommit = [];
  try {
    await client.query('BEGIN');

    const prev = await aliadosModel.findAliadoWithPhotoById(Number(id), client);
    if (!prev) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Aliado no encontrado.' });
    }

    const parsedOrden =
      orden_visual !== undefined && orden_visual !== '' ? Number(orden_visual) : null;

    if (parsedOrden !== null) {
      if (!Number.isInteger(parsedOrden) || parsedOrden < 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'El orden visual debe ser un número entero mayor o igual a 0.',
        });
      }
      if (parsedOrden !== Number(prev.orden_visual)) {
        const dupOrden = await aliadosModel.findAliadoByOrdenVisual(parsedOrden, {
          excludeId: Number(id),
          client,
        });
        if (dupOrden) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: `Ya existe otro aliado ("${dupOrden.nombre}") con el orden visual ${parsedOrden}. Elige otro número.`,
          });
        }
      }
    }

    let idFoto = prev.id_foto;
    let savedImgUrl = null;
    if (req.file) {
      const savedImg = await saveImageFile({
        moduleFolder: 'aliados',
        entityId: Number(id),
        file: req.file,
        index: 0,
        allowOverwrite: true,
      });
      savedImgUrl = savedImg.url;
      uploadedUrls.push(savedImg.url);
      idFoto = await aliadosModel.insertFoto(savedImg.url, nombre || 'Logo aliado', true, client);
    }

    const parsedActivo =
      activo === undefined ? null : activo === true || activo === 'true';

    const updated = await aliadosModel.updateAliadoById(
      Number(id),
      {
        nombre: nombre ? String(nombre).trim() : null,
        descripcion: descripcion ?? null,
        id_foto: idFoto,
        sitio_web: sitio_web ?? null,
        orden_visual: parsedOrden,
        activo: parsedActivo,
        actualizado_por: req.user.id_usuario,
      },
      client
    );

    if (req.file && prev.id_foto) {
      await aliadosModel.deleteFotoById(prev.id_foto, client);
      if (prev.url_foto && prev.url_foto !== savedImgUrl) {
        urlsToDeleteAfterCommit.push(prev.url_foto);
      }
    }

    await client.query('COMMIT');

    await Promise.all(urlsToDeleteAfterCommit.map((url) => deleteStoredFile(url)));

    await logAudit({
      modulo: 'ALIADOS',
      estado: 'OK',
      detalle: { accion: 'ACTUALIZAR', id_aliado: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Aliado actualizado correctamente.', aliado: updated });
  } catch (err) {
    await client.query('ROLLBACK');
    await Promise.all(uploadedUrls.map((url) => deleteStoredFile(url)));
    console.error('Error actualizando aliado:', err);
    return res.status(500).json({ error: 'Error al actualizar el aliado.' });
  } finally {
    client.release();
  }
}

async function deleteAliado(req, res) {
  const { id } = req.params;
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const prev = await aliadosModel.findAliadoWithPhotoById(Number(id), client);
    const rowCount = await aliadosModel.deleteAliadoById(Number(id), client);
    if (rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Aliado no encontrado.' });
    }

    if (prev?.id_foto) {
      await aliadosModel.deleteFotoById(prev.id_foto, client);
    }

    await client.query('COMMIT');

    if (prev?.url_foto) {
      await deleteStoredFile(prev.url_foto);
    }

    await logAudit({
      modulo: 'ALIADOS',
      estado: 'OK',
      detalle: { accion: 'ELIMINAR', id_aliado: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Aliado eliminado correctamente.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error eliminando aliado:', err);
    return res.status(500).json({ error: 'Error al eliminar el aliado.' });
  } finally {
    client.release();
  }
}

module.exports = {
  listPublicAliados,
  listAdminAliados,
  createAliado,
  updateAliado,
  deleteAliado,
};
