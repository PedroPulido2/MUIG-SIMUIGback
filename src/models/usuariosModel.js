const { query } = require('../config/db');

function runQuery(client, text, params) {
  return client ? client.query(text, params) : query(text, params);
}

async function findAllRoles() {
  const { rows } = await query('SELECT id_rol, nombre FROM rol ORDER BY id_rol ASC');
  return rows;
}

async function findAllModules() {
  const { rows } = await query('SELECT id_modulo, nombre FROM modulo ORDER BY id_modulo ASC');
  return rows;
}

async function findAllUsers() {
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
  return rows;
}

async function insertUser(data, client = null) {
  const { rows } = await runQuery(
    client,
    `INSERT INTO usuario (
       tipo_identificacion, num_documento, nombre, apellido, correo,
       fecha_nacimiento, genero, telefono, id_rol,
       activation_token_hash, activation_token_expires_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id_usuario, nombre, apellido, correo, id_rol`,
    [
      data.tipo_identificacion,
      data.num_documento,
      data.nombre,
      data.apellido,
      data.correo,
      data.fecha_nacimiento,
      data.genero,
      data.telefono,
      data.id_rol,
      data.activation_token_hash,
      data.activation_token_expires_at,
    ]
  );
  return rows[0];
}

async function insertPendingLogin(idUsuario, client = null) {
  await runQuery(
    client,
    `INSERT INTO login (id_usuario, password, estado)
     VALUES ($1, NULL, 'EN_VERIFICACION')`,
    [idUsuario]
  );
}

async function assignModuleToUser(idUsuario, idModulo, asignadoPor, { ignoreConflict = false, client = null } = {}) {
  const conflictSql = ignoreConflict ? ' ON CONFLICT (usuario_id_usuario, modulo_id_modulo) DO NOTHING' : '';
  await runQuery(
    client,
    `INSERT INTO usuario_modulo (usuario_id_usuario, modulo_id_modulo, asignado_por)
     VALUES ($1, $2, $3)${conflictSql}`,
    [idUsuario, idModulo, asignadoPor]
  );
}

async function updateUserById(idUsuario, data, client = null) {
  const { rows } = await runQuery(
    client,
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
      data.tipo_identificacion,
      data.num_documento,
      data.nombre,
      data.apellido,
      data.correo,
      data.fecha_nacimiento,
      data.genero,
      data.telefono,
      data.id_rol,
      idUsuario,
    ]
  );
  return rows[0] || null;
}

async function updateLoginStatus(idUsuario, estado, client = null) {
  await runQuery(
    client,
    `UPDATE login
     SET estado = $1,
         intentos_fallidos = CASE WHEN $1 = 'ACTIVO' THEN 0 ELSE intentos_fallidos END
     WHERE id_usuario = $2`,
    [estado, idUsuario]
  );
}

async function getLoginStatusByUserId(idUsuario, client = null) {
  const { rows } = await runQuery(
    client,
    `SELECT estado FROM login WHERE id_usuario = $1`,
    [idUsuario]
  );
  return rows[0] || null;
}

async function deleteAllUserModules(idUsuario, client = null) {
  await runQuery(client, 'DELETE FROM usuario_modulo WHERE usuario_id_usuario = $1', [idUsuario]);
}

async function regenerateActivationToken(idUsuario, tokenHash, expiresAt) {
  const { rows } = await query(
    `UPDATE usuario u
     SET activation_token_hash = $1, activation_token_expires_at = $2
     FROM login l
     WHERE u.id_usuario = $3 AND l.id_usuario = u.id_usuario AND l.estado = 'EN_VERIFICACION'
     RETURNING u.nombre, u.apellido, u.correo`,
    [tokenHash, expiresAt, idUsuario]
  );
  return rows[0] || null;
}

async function deleteUserById(idUsuario) {
  const { rowCount } = await query('DELETE FROM usuario WHERE id_usuario = $1', [idUsuario]);
  return rowCount;
}

module.exports = {
  findAllRoles,
  findAllModules,
  findAllUsers,
  insertUser,
  insertPendingLogin,
  assignModuleToUser,
  updateUserById,
  updateLoginStatus,
  getLoginStatusByUserId,
  deleteAllUserModules,
  regenerateActivationToken,
  deleteUserById,
};
