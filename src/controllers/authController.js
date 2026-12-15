const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query, getClient } = require('../config/db');
const { JWT_SECRET } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const { sendPasswordResetEmail } = require('../services/mailService');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function login(req, res) {
  const { correo, password } = req.body || {};

  if (!correo || !password) {
    return res.status(400).json({ error: 'Debes ingresar correo y contraseña.' });
  }

  try {
    const normalizedEmail = String(correo).trim().toLowerCase();
    const { rows } = await query(
      `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, u.url_foto,
              r.nombre AS rol,
              l.id_login, l.password, l.estado, l.intentos_fallidos
       FROM usuario u
       JOIN rol r ON r.id_rol = u.id_rol
       JOIN login l ON l.id_usuario = u.id_usuario
       WHERE LOWER(u.correo) = $1`,
      [normalizedEmail]
    );

    if (rows.length === 0) {
      await logAudit({
        modulo: 'AUTH',
        estado: 'ERROR',
        detalle: { accion: 'LOGIN_FALLIDO', correo: normalizedEmail, motivo: 'NO_EXISTE' },
      });
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

    const user = rows[0];

    if (user.estado === 'EN_VERIFICACION') {
      return res.status(403).json({
        error: 'Tu cuenta aún no ha sido activada. Revisa tu correo electrónico para asignar tu contraseña.',
      });
    }

    if (user.estado !== 'ACTIVO') {
      return res.status(403).json({
        error: `Tu cuenta se encuentra en estado ${user.estado}. Contacta al Administrador.`,
      });
    }

    const validPassword = user.password ? await bcrypt.compare(password, user.password) : false;

    if (!validPassword) {
      const nextAttempts = (user.intentos_fallidos || 0) + 1;
      const nextEstado = nextAttempts >= 5 ? 'BLOQUEADO' : 'ACTIVO';
      await query(
        `UPDATE login SET intentos_fallidos = $1, estado = $2 WHERE id_login = $3`,
        [nextAttempts, nextEstado, user.id_login]
      );
      await logAudit({
        modulo: 'AUTH',
        estado: 'ERROR',
        detalle: {
          accion: 'LOGIN_FALLIDO',
          id_usuario: user.id_usuario,
          intentos: nextAttempts,
        },
      });
      return res.status(401).json({
        error:
          nextEstado === 'BLOQUEADO'
            ? 'Cuenta bloqueada por múltiples intentos fallidos. Contacta al Administrador.'
            : 'Correo o contraseña incorrectos.',
      });
    }

    await query(
      `UPDATE login SET intentos_fallidos = 0, ultimo_acceso = CURRENT_TIMESTAMP WHERE id_login = $1`,
      [user.id_login]
    );

    let modulos = [];
    if (user.rol === 'SUPERADMINISTRADOR') {
      const modRes = await query('SELECT nombre FROM modulo ORDER BY nombre ASC');
      modulos = modRes.rows.map((m) => m.nombre);
    } else {
      const modRes = await query(
        `SELECT m.nombre
         FROM usuario_modulo um
         JOIN modulo m ON m.id_modulo = um.modulo_id_modulo
         WHERE um.usuario_id_usuario = $1
         ORDER BY m.nombre ASC`,
        [user.id_usuario]
      );
      modulos = modRes.rows.map((m) => m.nombre);
    }

    const token = jwt.sign(
      { id_usuario: user.id_usuario, rol: user.rol, correo: user.correo },
      JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );

    await logAudit({
      modulo: 'AUTH',
      estado: 'OK',
      detalle: { accion: 'LOGIN_EXITOSO', id_usuario: user.id_usuario },
    });

    return res.json({
      token,
      usuario: {
        id_usuario: user.id_usuario,
        nombre: user.nombre,
        apellido: user.apellido,
        correo: user.correo,
        url_foto: user.url_foto,
        rol: user.rol,
        modulos,
      },
    });
  } catch (err) {
    console.error('Error en login:', err);
    return res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
}

async function me(req, res) {
  return res.json({ usuario: req.user });
}

async function verifyActivationToken(req, res) {
  const { token } = req.query;
  if (!token) {
    return res.status(400).json({ valid: false, error: 'Token faltante.' });
  }

  try {
    const tokenHash = hashToken(String(token));
    const { rows } = await query(
      `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, u.activation_token_expires_at
       FROM usuario u
       JOIN login l ON l.id_usuario = u.id_usuario
       WHERE u.activation_token_hash = $1 AND l.estado = 'EN_VERIFICACION'`,
      [tokenHash]
    );

    if (rows.length === 0) {
      return res.status(404).json({ valid: false, error: 'El enlace de activación no es válido o ya fue utilizado.' });
    }

    const user = rows[0];
    if (new Date(user.activation_token_expires_at) < new Date()) {
      return res.status(410).json({ valid: false, error: 'El enlace de activación ha expirado. Solicita uno nuevo al Administrador.' });
    }

    return res.json({
      valid: true,
      usuario: {
        nombre: user.nombre,
        apellido: user.apellido,
        correo: user.correo,
      },
    });
  } catch (err) {
    console.error('Error verificando token de activación:', err);
    return res.status(500).json({ valid: false, error: 'Error al verificar el enlace.' });
  }
}

async function activateAccount(req, res) {
  const { token, password } = req.body || {};

  if (!token || !password) {
    return res.status(400).json({ error: 'Token y contraseña nueva son obligatorios.' });
  }

  if (String(password).length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const tokenHash = hashToken(String(token));

    const { rows } = await client.query(
      `SELECT u.id_usuario, u.correo, u.activation_token_expires_at
       FROM usuario u
       JOIN login l ON l.id_usuario = u.id_usuario
       WHERE u.activation_token_hash = $1 AND l.estado = 'EN_VERIFICACION'
       FOR UPDATE`,
      [tokenHash]
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Enlace de activación inválido o ya utilizado.' });
    }

    const user = rows[0];
    if (new Date(user.activation_token_expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(410).json({ error: 'El enlace de activación ha expirado.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    await client.query(
      `UPDATE login
       SET password = $1, estado = 'ACTIVO', intentos_fallidos = 0, ultimo_acceso = CURRENT_TIMESTAMP
       WHERE id_usuario = $2`,
      [passwordHash, user.id_usuario]
    );

    await client.query(
      `UPDATE usuario
       SET activation_token_hash = NULL, activation_token_expires_at = NULL
       WHERE id_usuario = $1`,
      [user.id_usuario]
    );

    await client.query('COMMIT');

    await logAudit({
      modulo: 'AUTH',
      estado: 'OK',
      detalle: { accion: 'CUENTA_ACTIVADA', id_usuario: user.id_usuario },
    });

    return res.json({ message: 'Cuenta activada correctamente. Ya puedes iniciar sesión.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error activando cuenta:', err);
    return res.status(500).json({ error: 'Error interno al activar la cuenta.' });
  } finally {
    client.release();
  }
}

async function forgotPassword(req, res) {
  const { correo } = req.body || {};
  if (!correo || !String(correo).trim()) {
    return res.status(400).json({ error: 'Debes ingresar tu correo electrónico.' });
  }

  const normalizedEmail = String(correo).trim().toLowerCase();
  try {
    const { rows } = await query(
      `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, l.estado
       FROM usuario u
       JOIN login l ON l.id_usuario = u.id_usuario
       WHERE LOWER(u.correo) = $1`,
      [normalizedEmail]
    );

    if (rows.length === 0) {
      return res.json({
        message: 'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.',
      });
    }

    const user = rows[0];
    if (user.estado === 'EN_VERIFICACION') {
      return res.status(400).json({
        error: 'Tu cuenta aún está pendiente de verificación. Revisa tu correo de activación inicial.',
      });
    }

    if (user.estado === 'SUSPENDIDO' || user.estado === 'ELIMINADO') {
      return res.status(403).json({
        error: `Tu cuenta se encuentra en estado ${user.estado}. Contacta al Superadministrador.`,
      });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hora

    await query(
      `UPDATE usuario
       SET reset_token_hash = $1, reset_token_expires_at = $2
       WHERE id_usuario = $3`,
      [tokenHash, expiresAt, user.id_usuario]
    );

    const mailResult = await sendPasswordResetEmail({
      to: user.correo,
      nombre: `${user.nombre} ${user.apellido}`,
      token: rawToken,
    });

    await logAudit({
      modulo: 'AUTH',
      estado: 'OK',
      detalle: { accion: 'SOLICITUD_RESET_PASSWORD', id_usuario: user.id_usuario },
    });

    return res.json({
      message: 'Hemos enviado un enlace de recuperación a tu correo electrónico (válido por 1 hora).',
      ...(mailResult.simulated ? { devResetUrl: mailResult.resetUrl } : {}),
    });
  } catch (err) {
    console.error('Error solicitando recuperación de contraseña:', err);
    return res.status(500).json({ error: 'No se pudo procesar la solicitud de recuperación.' });
  }
}

async function verifyResetToken(req, res) {
  const { token } = req.query;
  if (!token) {
    return res.status(400).json({ valid: false, error: 'Token faltante.' });
  }

  try {
    const tokenHash = hashToken(String(token));
    const { rows } = await query(
      `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, u.reset_token_expires_at
       FROM usuario u
       WHERE u.reset_token_hash = $1`,
      [tokenHash]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        valid: false,
        error: 'El enlace de recuperación no es válido o ya fue utilizado.',
      });
    }

    const user = rows[0];
    if (new Date(user.reset_token_expires_at) < new Date()) {
      return res.status(410).json({
        valid: false,
        error: 'El enlace de recuperación ha expirado. Solicita uno nuevo desde el inicio de sesión.',
      });
    }

    return res.json({
      valid: true,
      usuario: {
        nombre: user.nombre,
        apellido: user.apellido,
        correo: user.correo,
      },
    });
  } catch (err) {
    console.error('Error verificando token de recuperación:', err);
    return res.status(500).json({ valid: false, error: 'Error al verificar el enlace.' });
  }
}

async function resetPassword(req, res) {
  const { token, password } = req.body || {};

  if (!token || !password) {
    return res.status(400).json({ error: 'Token y nueva contraseña son obligatorios.' });
  }

  if (String(password).length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const tokenHash = hashToken(String(token));

    const { rows } = await client.query(
      `SELECT u.id_usuario, u.correo, u.reset_token_expires_at
       FROM usuario u
       WHERE u.reset_token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'El enlace de recuperación no es válido o ya fue utilizado.' });
    }

    const user = rows[0];
    if (new Date(user.reset_token_expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(410).json({ error: 'El enlace de recuperación ha expirado.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    await client.query(
      `UPDATE login
       SET password = $1, estado = 'ACTIVO', intentos_fallidos = 0, ultimo_acceso = CURRENT_TIMESTAMP
       WHERE id_usuario = $2`,
      [passwordHash, user.id_usuario]
    );

    await client.query(
      `UPDATE usuario
       SET reset_token_hash = NULL, reset_token_expires_at = NULL
       WHERE id_usuario = $1`,
      [user.id_usuario]
    );

    await client.query('COMMIT');

    await logAudit({
      modulo: 'AUTH',
      estado: 'OK',
      detalle: { accion: 'PASSWORD_RESTABLECIDO', id_usuario: user.id_usuario },
    });

    return res.json({ message: 'Contraseña restablecida correctamente. Ya puedes iniciar sesión.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error restableciendo contraseña:', err);
    return res.status(500).json({ error: 'Error interno al restablecer la contraseña.' });
  } finally {
    client.release();
  }
}

module.exports = {
  login,
  me,
  verifyActivationToken,
  activateAccount,
  forgotPassword,
  verifyResetToken,
  resetPassword,
};
