const { query, getClient } = require('../config/db');
const { getPublicUploadUrl, removeLocalFileIfExists } = require('../config/upload');
const { logAudit } = require('../services/auditService');

async function listPublicAliados(_req, res) {
  try {
    const { rows } = await query(
      `SELECT a.id_aliado, a.nombre, a.descripcion, a.sitio_web, a.orden_visual,
              f.url_foto AS url_logo
       FROM aliado a
       LEFT JOIN fotos f ON f.id_foto = a.id_foto
       WHERE a.activo = TRUE
       ORDER BY a.orden_visual ASC, a.id_aliado ASC`
    );
    return res.json({ aliados: rows });
  } catch (err) {
    console.error('Error listando aliados públicos:', err);
    return res.status(500).json({ error: 'Error al consultar aliados.' });
  }
}

async function listAdminAliados(_req, res) {
  try {
    const { rows } = await query(
      `SELECT a.*, f.url_foto AS url_logo
       FROM aliado a
       LEFT JOIN fotos f ON f.id_foto = a.id_foto
       ORDER BY a.orden_visual ASC, a.id_aliado DESC`
    );
    return res.json({ aliados: rows });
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
  try {
    await client.query('BEGIN');

    const dupOrden = await client.query(
      `SELECT id_aliado, nombre FROM aliado WHERE orden_visual = $1 LIMIT 1`,
      [parsedOrden]
    );
    if (dupOrden.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Ya existe un aliado ("${dupOrden.rows[0].nombre}") con el orden visual ${parsedOrden}. Elige otro número.`,
      });
    }

    let idFoto = null;
    if (req.file) {
      const publicUrl = getPublicUploadUrl('aliados', req.file.filename);
      const fotoRes = await client.query(
        `INSERT INTO fotos (url_foto, alt_text, is_portada)
         VALUES ($1, $2, TRUE) RETURNING id_foto`,
        [publicUrl, String(nombre).trim()]
      );
      idFoto = fotoRes.rows[0].id_foto;
    }

    const { rows } = await client.query(
      `INSERT INTO aliado (nombre, descripcion, id_foto, sitio_web, orden_visual, activo, creado_por, actualizado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       RETURNING *`,
      [
        String(nombre).trim(),
        descripcion || null,
        idFoto,
        sitio_web || null,
        parsedOrden,
        activo === true || activo === 'true',
        req.user.id_usuario,
      ]
    );

    await client.query('COMMIT');

    await logAudit({
      modulo: 'ALIADOS',
      estado: 'OK',
      detalle: { accion: 'CREAR', id_aliado: rows[0].id_aliado, usuario: req.user.id_usuario },
    });

    return res.status(201).json({ message: 'Aliado creado correctamente.', aliado: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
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
  try {
    await client.query('BEGIN');

    const prevRes = await client.query(
      `SELECT a.id_foto, a.orden_visual, f.url_foto
       FROM aliado a
       LEFT JOIN fotos f ON f.id_foto = a.id_foto
       WHERE a.id_aliado = $1`,
      [Number(id)]
    );

    if (prevRes.rows.length === 0) {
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
      if (parsedOrden !== Number(prevRes.rows[0].orden_visual)) {
        const dupOrden = await client.query(
          `SELECT id_aliado, nombre FROM aliado WHERE orden_visual = $1 AND id_aliado <> $2 LIMIT 1`,
          [parsedOrden, Number(id)]
        );
        if (dupOrden.rows.length > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: `Ya existe otro aliado ("${dupOrden.rows[0].nombre}") con el orden visual ${parsedOrden}. Elige otro número.`,
          });
        }
      }
    }

    let idFoto = prevRes.rows[0].id_foto;
    if (req.file) {
      const publicUrl = getPublicUploadUrl('aliados', req.file.filename);
      const fotoRes = await client.query(
        `INSERT INTO fotos (url_foto, alt_text, is_portada)
         VALUES ($1, $2, TRUE) RETURNING id_foto`,
        [publicUrl, nombre || 'Logo aliado']
      );
      idFoto = fotoRes.rows[0].id_foto;
    }

    const parsedActivo =
      activo === undefined ? null : activo === true || activo === 'true';

    const { rows } = await client.query(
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
        nombre ? String(nombre).trim() : null,
        descripcion ?? null,
        idFoto,
        sitio_web ?? null,
        parsedOrden,
        parsedActivo,
        req.user.id_usuario,
        Number(id),
      ]
    );

    if (req.file && prevRes.rows[0].id_foto) {
      await client.query('DELETE FROM fotos WHERE id_foto = $1', [prevRes.rows[0].id_foto]);
      removeLocalFileIfExists(prevRes.rows[0].url_foto);
    }

    await client.query('COMMIT');

    await logAudit({
      modulo: 'ALIADOS',
      estado: 'OK',
      detalle: { accion: 'ACTUALIZAR', id_aliado: Number(id), usuario: req.user.id_usuario },
    });

    return res.json({ message: 'Aliado actualizado correctamente.', aliado: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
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

    const prevRes = await client.query(
      `SELECT a.id_foto, f.url_foto
       FROM aliado a
       LEFT JOIN fotos f ON f.id_foto = a.id_foto
       WHERE a.id_aliado = $1`,
      [Number(id)]
    );

    const { rowCount } = await client.query('DELETE FROM aliado WHERE id_aliado = $1', [Number(id)]);
    if (rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Aliado no encontrado.' });
    }

    if (prevRes.rows[0]?.id_foto) {
      await client.query('DELETE FROM fotos WHERE id_foto = $1', [prevRes.rows[0].id_foto]);
      removeLocalFileIfExists(prevRes.rows[0].url_foto);
    }

    await client.query('COMMIT');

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
