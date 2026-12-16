const crypto = require('crypto');
const { getClient } = require('../config/db');
const { sendActivationEmail } = require('../services/mailService');
const { logAudit } = require('../services/auditService');
const usuariosModel = require('../models/usuariosModel');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function getMeta(_req, res) {
  try {
    const [roles, modulos] = await Promise.all([
      usuariosModel.findAllRoles(),
      usuariosModel.findAllModules(),
    ]);
    return res.json({ roles, modulos });
  } catch (err) {
    console.error('Error cargando metadatos de usuarios:', err);
    return res.status(500).json({ error: 'Error cargando roles y módulos.' });
  }
}

async function listUsers(_req, res) {
  try {
    const usuarios = await usuariosModel.findAllUsers();
    return res.json({ usuarios });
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

    const newUser = await usuariosModel.insertUser(
      {
        tipo_identificacion,
        num_documento: String(num_documento).trim(),
        nombre: String(nombre).trim(),
        apellido: String(apellido).trim(),
        correo: String(correo).trim().toLowerCase(),
        fecha_nacimiento,
        genero,
        telefono: Number(telefono),
        id_rol: Number(id_rol),
        activation_token_hash: tokenHash,
        activation_token_expires_at: expiresAt,
      },
      client
    );

    await usuariosModel.insertPendingLogin(newUser.id_usuario, client);

    if (Array.isArray(modulos) && modulos.length > 0) {
      for (const modId of modulos) {
        await usuariosModel.assignModuleToUser(
          newUser.id_usuario,
          Number(modId),
          req.user.id_usuario,
          { ignoreConflict: true, client }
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

    const updatedUser = await usuariosModel.updateUserById(
      Number(id),
      {
        tipo_identificacion: tipo_identificacion || null,
        num_documento: num_documento ? String(num_documento).trim() : null,
        nombre: nombre ? String(nombre).trim() : null,
        apellido: apellido ? String(apellido).trim() : null,
        correo: correo ? String(correo).trim().toLowerCase() : null,
        fecha_nacimiento: fecha_nacimiento || null,
        genero: genero || null,
        telefono: telefono ? Number(telefono) : null,
        id_rol: id_rol ? Number(id_rol) : null,
      },
      client
    );

    if (!updatedUser) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    if (estado) {
      await usuariosModel.updateLoginStatus(Number(id), estado, client);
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

    return res.json({ message: 'Usuario actualizado correctamente.', usuario: updatedUser });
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

    const userStatus = await usuariosModel.getLoginStatusByUserId(Number(id), client);
    if (!userStatus) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    if (userStatus.estado === 'EN_VERIFICACION') {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'El usuario debe verificar y activar su cuenta antes de asignarle módulos.',
      });
    }

    await usuariosModel.deleteAllUserModules(Number(id), client);

    for (const modId of modulos) {
      await usuariosModel.assignModuleToUser(Number(id), Number(modId), req.user.id_usuario, {
        client,
      });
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

    const user = await usuariosModel.regenerateActivationToken(Number(id), tokenHash, expiresAt);

    if (!user) {
      return res.status(400).json({
        error: 'El usuario no existe o ya se encuentra activo.',
      });
    }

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
    const rowCount = await usuariosModel.deleteUserById(Number(id));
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
