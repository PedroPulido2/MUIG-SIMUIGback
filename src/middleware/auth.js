const jwt = require('jsonwebtoken');
const { query } = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_muig_simuig_jwt_secret_change_me';

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ error: 'Token de autenticación requerido.' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    const { rows } = await query(
      `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, u.url_foto,
              r.nombre AS rol, l.estado
       FROM usuario u
       JOIN rol r ON r.id_rol = u.id_rol
       JOIN login l ON l.id_usuario = u.id_usuario
       WHERE u.id_usuario = $1`,
      [decoded.id_usuario]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Usuario no encontrado.' });
    }

    const user = rows[0];
    if (user.estado !== 'ACTIVO') {
      return res.status(403).json({ error: `Tu cuenta se encuentra en estado ${user.estado}.` });
    }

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

    req.user = {
      ...user,
      modulos,
    };

    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Sesión inválida o expirada.' });
  }
}

function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.rol !== 'SUPERADMINISTRADOR') {
    return res.status(403).json({
      error: 'Esta acción está permitida únicamente para el Superadministrador.',
    });
  }
  return next();
}

function requireModulePermission(moduleName) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'No autenticado.' });
    }
    if (req.user.rol === 'SUPERADMINISTRADOR') {
      return next();
    }
    if (req.user.modulos && req.user.modulos.includes(moduleName)) {
      return next();
    }
    return res.status(403).json({
      error: `No tienes permisos para administrar el módulo ${moduleName}.`,
    });
  };
}

module.exports = {
  JWT_SECRET,
  requireAuth,
  requireSuperAdmin,
  requireModulePermission,
};
