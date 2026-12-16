const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getClient } = require('../config/db');
const { JWT_SECRET } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const { sendPasswordResetEmail } = require('../services/mailService');
const authModel = require('../models/authModel');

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
    const user = await authModel.findLoginUserByEmail(normalizedEmail);

    if (!user) {
      await logAudit({
        modulo: 'AUTH',
        estado: 'ERROR',
        detalle: { accion: 'LOGIN_FALLIDO', correo: normalizedEmail, motivo: 'NO_EXISTE' },
      });
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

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
      await authModel.updateFailedLogin(user.id_login, nextAttempts, nextEstado);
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

    await authModel.updateSuccessfulLogin(user.id_login);

    const modulos =
      user.rol === 'SUPERADMINISTRADOR'
        ? await authModel.getAllModuleNames()
        : await authModel.getUserModuleNames(user.id_usuario);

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
    const user = await authModel.findUserByActivationToken(tokenHash);

    if (!user) {
      return res.status(404).json({ valid: false, error: 'El enlace de activación no es válido o ya fue utilizado.' });
    }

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

    const user = await authModel.findUserByActivationToken(tokenHash, { forUpdate: true, client });

    if (!user) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Enlace de activación inválido o ya utilizado.' });
    }

    if (new Date(user.activation_token_expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(410).json({ error: 'El enlace de activación ha expirado.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    await authModel.activateUserLogin(user.id_usuario, passwordHash, client);
    await authModel.clearActivationToken(user.id_usuario, client);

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
    const user = await authModel.findUserForPasswordReset(normalizedEmail);

    if (!user) {
      return res.json({
        message: 'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.',
      });
    }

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

    await authModel.saveResetToken(user.id_usuario, tokenHash, expiresAt);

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
    const user = await authModel.findUserByResetToken(tokenHash);

    if (!user) {
      return res.status(404).json({
        valid: false,
        error: 'El enlace de recuperación no es válido o ya fue utilizado.',
      });
    }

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

    const user = await authModel.findUserByResetToken(tokenHash, { forUpdate: true, client });

    if (!user) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'El enlace de recuperación no es válido o ya fue utilizado.' });
    }

    if (new Date(user.reset_token_expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(410).json({ error: 'El enlace de recuperación ha expirado.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    await authModel.activateUserLogin(user.id_usuario, passwordHash, client);
    await authModel.clearResetToken(user.id_usuario, client);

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
