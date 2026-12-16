const { query } = require('../config/db');

function runQuery(client, text, params) {
  return client ? client.query(text, params) : query(text, params);
}

async function findLoginUserByEmail(normalizedEmail) {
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
  return rows[0] || null;
}

async function updateFailedLogin(idLogin, intentosFallidos, estado) {
  await query(
    `UPDATE login SET intentos_fallidos = $1, estado = $2 WHERE id_login = $3`,
    [intentosFallidos, estado, idLogin]
  );
}

async function updateSuccessfulLogin(idLogin) {
  await query(
    `UPDATE login SET intentos_fallidos = 0, ultimo_acceso = CURRENT_TIMESTAMP WHERE id_login = $1`,
    [idLogin]
  );
}

async function getAllModuleNames() {
  const { rows } = await query('SELECT nombre FROM modulo ORDER BY nombre ASC');
  return rows.map((m) => m.nombre);
}

async function getUserModuleNames(idUsuario) {
  const { rows } = await query(
    `SELECT m.nombre
     FROM usuario_modulo um
     JOIN modulo m ON m.id_modulo = um.modulo_id_modulo
     WHERE um.usuario_id_usuario = $1
     ORDER BY m.nombre ASC`,
    [idUsuario]
  );
  return rows.map((m) => m.nombre);
}

async function findUserByActivationToken(tokenHash, { forUpdate = false, client = null } = {}) {
  const lockSql = forUpdate ? ' FOR UPDATE' : '';
  const { rows } = await runQuery(
    client,
    `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, u.activation_token_expires_at
     FROM usuario u
     JOIN login l ON l.id_usuario = u.id_usuario
     WHERE u.activation_token_hash = $1 AND l.estado = 'EN_VERIFICACION'${lockSql}`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function activateUserLogin(idUsuario, passwordHash, client = null) {
  await runQuery(
    client,
    `UPDATE login
     SET password = $1, estado = 'ACTIVO', intentos_fallidos = 0, ultimo_acceso = CURRENT_TIMESTAMP
     WHERE id_usuario = $2`,
    [passwordHash, idUsuario]
  );
}

async function clearActivationToken(idUsuario, client = null) {
  await runQuery(
    client,
    `UPDATE usuario
     SET activation_token_hash = NULL, activation_token_expires_at = NULL
     WHERE id_usuario = $1`,
    [idUsuario]
  );
}

async function findUserForPasswordReset(normalizedEmail) {
  const { rows } = await query(
    `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, l.estado
     FROM usuario u
     JOIN login l ON l.id_usuario = u.id_usuario
     WHERE LOWER(u.correo) = $1`,
    [normalizedEmail]
  );
  return rows[0] || null;
}

async function saveResetToken(idUsuario, tokenHash, expiresAt) {
  await query(
    `UPDATE usuario
     SET reset_token_hash = $1, reset_token_expires_at = $2
     WHERE id_usuario = $3`,
    [tokenHash, expiresAt, idUsuario]
  );
}

async function findUserByResetToken(tokenHash, { forUpdate = false, client = null } = {}) {
  const lockSql = forUpdate ? ' FOR UPDATE' : '';
  const { rows } = await runQuery(
    client,
    `SELECT u.id_usuario, u.nombre, u.apellido, u.correo, u.reset_token_expires_at
     FROM usuario u
     WHERE u.reset_token_hash = $1${lockSql}`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function clearResetToken(idUsuario, client = null) {
  await runQuery(
    client,
    `UPDATE usuario
     SET reset_token_hash = NULL, reset_token_expires_at = NULL
     WHERE id_usuario = $1`,
    [idUsuario]
  );
}

module.exports = {
  findLoginUserByEmail,
  updateFailedLogin,
  updateSuccessfulLogin,
  getAllModuleNames,
  getUserModuleNames,
  findUserByActivationToken,
  activateUserLogin,
  clearActivationToken,
  findUserForPasswordReset,
  saveResetToken,
  findUserByResetToken,
  clearResetToken,
};
