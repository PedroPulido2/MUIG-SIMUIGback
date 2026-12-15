const crypto = require('crypto');
const { query, getClient } = require('../config/db');
const { sendActivationEmail } = require('../services/mailService');
const { logAudit } = require('../services/auditService');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function getMeta(_req, res) {
  try {
    const [rolesRes, modulosRes] = await Promise.all([
      query('SELECT id_rol, nombre FROM rol ORDER BY id_rol ASC'),
      query('SELECT id_modulo, nombre FROM modulo ORDER BY id_modulo ASC'),
    ]);
    return res.json({
      roles: rolesRes.rows,
      modulos: modulosRes.rows,
    });
  } catch (err) {
    console.error('Error cargando metadatos de usuarios:', err);
    return res.status(500).json({ error: 'Error cargando roles y módulos.' });
  }
}

async function listUsers(_req, res) {
  try {
    const { rows } = await query(
      `SELECT u.id_usuario, u.tipo_identificacion, u.num_documento, u.nombre, u.apellido,
              u.correo, u.fecha_nacimiento, u.genero, u.telefono, u.fecha_creacion,
              u.url_foto, u.id_rol, r.nombre AS rol,
              l.estado, l.ultimo_acceso, l.intentos_fallidos,
              COALESCE(
                (SELECT json_agg(json_build_object('id_modulo', m.id_modulo, 'nombre', m.nombre) ORDER BY m.id_modulo)
                 FROM usuario_modulo um
                 JOIN modulo m ON m.id_modulo = um.modulo_id_modulo
                 WHERE um.usuario_id_usuario = u.id_usuario),
                '[]'::json
              ) AS modulos
       FROM usuario u
       JOIN rol r ON r.id_rol = u.id_rol
       JOIN login l ON l.id_usuario = u.id_usuario
       ORDER BY u.fecha_creacion DESC`
    );
    return res.json({ usuarios: rows });
  } catch (err) {
    console.error('Error listando usuarios:', err);
    return res.status(500).json({ error: 'Error al consultar usuarios.' });
  }
}

async function createUser(req, res) {
  const {
    tipo_identificacion,
    num_documento,
    nombre,
    apellido,
    correo,
    fecha_nacimiento,
    genero,
    telefono,
    id_rol,
    modulos = [],
  } = req.body || {};

  if (
    !tipo_identificacion ||
    !num_documento ||
    !nombre ||
    !apellido ||
    !correo ||
    !fecha_nacimiento ||
    !genero ||
    !telefono ||
    !id_rol
  ) {
    return res.status(400).json({ error: 'Todos los datos personales y el rol son obligatorios.' });
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 horas

    const insertUser = await client.query(
      `INSERT INTO usuario (
         tipo_identificacion, num_documento, nombre, apellido, correo,
         fecha_nacimiento, genero, telefono, id_rol,
         activation_token_hash, activation_token_expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id_usuario, nombre, apellido, correo, id_rol`,
      [
        tipo_identificacion,
        String(num_documento).trim(),
        String(nombre).trim(),
        String(apellido).trim(),
        String(correo).trim().toLowerCase(),
        fecha_nacimiento,
        genero,
        Number(telefono),
        Number(id_rol),
        tokenHash,
        expiresAt,
      ]
    );

    const newUser = insertUser.rows[0];

    await client.query(
      `INSERT INTO login (id_usuario, password, estado)
       VALUES ($1, NULL, 'EN_VERIFICACION')`,
      [newUser.id_usuario]
    );

    if (Array.isArray(modulos) && modulos.length > 0) {
      for (const modId of modulos) {
        await client.query(
          `INSERT INTO usuario_modulo (usuario_id_usuario, modulo_id_modulo, asignado_por)
           VALUES ($1, $2, $3)
           ON CONFLICT (usuario_id_usuario, modulo_id_modulo) DO NOTHING`,
          [newUser.id_usuario, Number(modId), req.user.id_usuario]
        );
      }
    }

    await client.query('COMMIT');

    const mailResult = await sendActivationEmail({
      to: newUser.correo,
      nombre: `${newUser.nombre} ${newUser.apellido}`,
      token: rawToken,
    });

    await logAudit({
      modulo: 'USUARIOS',
      estado: 'OK',
      detalle: {
        accion: 'CREAR_USUARIO',
        creado_por: req.user.id_usuario,
        id_usuario: newUser.id_usuario,
        correo: newUser.correo,
      },
    });

    return res.status(201).json({
      message: 'Usuario creado. Se envió el correo electrónico de activación y asignación de contraseña.',
      usuario: newUser,
      ...(mailResult.simulated ? { devActivationUrl: mailResult.activationUrl } : {}),
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({
        error: 'Ya existe un usuario registrado con ese correo o número de documento.',
      });
    }
    console.error('Error creando usuario:', err);
    return res.status(500).json({ error: 'Error al crear el usuario.' });
  } finally {
    client.release();
  }
}

async function updateUser(req, res) {
  const { id } = req.params;
  const {
    tipo_identificacion,
    num_documento,
    nombre,
    apellido,
    correo,
    fecha_nacimiento,
    genero,
    telefono,
    id_rol,
    estado,
  } = req.body || {};

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `UPDATE usuario
       SET tipo_identificacion = COALESCE($1, tipo_identificacion),
           num_documento = COALESCE($2, num_documento),
           nombre = COALESCE($3, nombre),
           apellido = COALESCE($4, apellido),
           correo = COALESCE($5, correo),
           fecha_nacimiento = COALESCE($6, fecha_nacimiento),
           genero = COALESCE($7, genero),
           telefono = COALESCE($8, telefono),
           id_rol = COALESCE($9, id_rol)
       WHERE id_usuario = $10
       RETURNING id_usuario, nombre, apellido, correo, id_rol`,
      [
        tipo_identificacion || null,
        num_documento ? String(num_documento).trim() : null,
        nombre ? String(nombre).trim() : null,
        apellido ? String(apellido).trim() : null,
        correo ? String(correo).trim().toLowerCase() : null,
        fecha_nacimiento || null,
        genero || null,
        telefono ? Number(telefono) : null,
        id_rol ? Number(id_rol) : null,
        Number(id),
      ]
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    if (estado) {
      await client.query(
        `UPDATE login
         SET estado = $1,
             intentos_fallidos = CASE WHEN $1 = 'ACTIVO' THEN 0 ELSE intentos_fallidos END
         WHERE id_usuario = $2`,
        [estado, Number(id)]
      );
    }

    await client.query('COMMIT');

    await logAudit({
      modulo: 'USUARIOS',
      estado: 'OK',
      detalle: {
        accion: 'ACTUALIZAR_USUARIO',
        actualizado_por: req.user.id_usuario,
        id_usuario: Number(id),
      },
    });

    return res.json({ message: 'Usuario actualizado correctamente.', usuario: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({ error: 'El correo o documento ya está en uso por otro usuario.' });
    }
    console.error('Error actualizando usuario:', err);
    return res.status(500).json({ error: 'Error al actualizar el usuario.' });
  } finally {
    client.release();
  }
}

async function updateUserModules(req, res) {
  const { id } = req.params;
  const { modulos = [] } = req.body || {};

  if (!Array.isArray(modulos)) {
    return res.status(400).json({ error: 'El campo modulos debe ser una lista de IDs.' });
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const userStatusRes = await client.query(
      `SELECT estado FROM login WHERE id_usuario = $1`,
      [Number(id)]
    );
    if (userStatusRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    if (userStatusRes.rows[0].estado === 'EN_VERIFICACION') {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'El usuario debe verificar y activar su cuenta antes de asignarle módulos.',
      });
    }

    await client.query('DELETE FROM usuario_modulo WHERE usuario_id_usuario = $1', [Number(id)]);

    for (const modId of modulos) {
      await client.query(
        `INSERT INTO usuario_modulo (usuario_id_usuario, modulo_id_modulo, asignado_por)
         VALUES ($1, $2, $3)`,
        [Number(id), Number(modId), req.user.id_usuario]
      );
    }

    await client.query('COMMIT');

    await logAudit({
      modulo: 'USUARIOS',
      estado: 'OK',
      detalle: {
        accion: 'ASIGNAR_MODULOS',
        asignado_por: req.user.id_usuario,
        id_usuario: Number(id),
        modulos,
      },
    });

    return res.json({ message: 'Permisos de módulos actualizados correctamente.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error asignando módulos:', err);
    return res.status(500).json({ error: 'Error al actualizar los permisos del usuario.' });
  } finally {
    client.release();
  }
}

async function resendActivation(req, res) {
  const { id } = req.params;
  try {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

    const { rows } = await query(
      `UPDATE usuario u
       SET activation_token_hash = $1, activation_token_expires_at = $2
       FROM login l
       WHERE u.id_usuario = $3 AND l.id_usuario = u.id_usuario AND l.estado = 'EN_VERIFICACION'
       RETURNING u.nombre, u.apellido, u.correo`,
      [tokenHash, expiresAt, Number(id)]
    );

    if (rows.length === 0) {
      return res.status(400).json({
        error: 'El usuario no existe o ya se encuentra activo.',
      });
    }

    const user = rows[0];
    const mailResult = await sendActivationEmail({
      to: user.correo,
      nombre: `${user.nombre} ${user.apellido}`,
      token: rawToken,
    });

    return res.json({
      message: 'Correo de activación reenviado correctamente.',
      ...(mailResult.simulated ? { devActivationUrl: mailResult.activationUrl } : {}),
    });
  } catch (err) {
    console.error('Error reenviando activación:', err);
    return res.status(500).json({ error: 'Error al reenviar el correo de activación.' });
  }
}

async function deleteUser(req, res) {
  const { id } = req.params;
  if (Number(id) === req.user.id_usuario) {
    return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta.' });
  }

  try {
    const { rowCount } = await query('DELETE FROM usuario WHERE id_usuario = $1', [Number(id)]);
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    await logAudit({
      modulo: 'USUARIOS',
      estado: 'OK',
      detalle: {
        accion: 'ELIMINAR_USUARIO',
        eliminado_por: req.user.id_usuario,
        id_usuario: Number(id),
      },
    });

    return res.json({ message: 'Usuario eliminado correctamente.' });
  } catch (err) {
    console.error('Error eliminando usuario:', err);
    return res.status(500).json({ error: 'Error al eliminar el usuario.' });
  }
}

module.exports = {
  getMeta,
  listUsers,
  createUser,
  updateUser,
  updateUserModules,
  resendActivation,
  deleteUser,
};
