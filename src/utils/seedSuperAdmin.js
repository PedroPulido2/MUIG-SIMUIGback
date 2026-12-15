require('dotenv').config();
const bcrypt = require('bcryptjs');
const { getClient } = require('../config/db');

async function seedSuperAdmin() {
  const email = (process.env.SUPERADMIN_EMAIL || 'superadmin@muig.uptc.edu.co').trim().toLowerCase();
  const password = process.env.SUPERADMIN_PASSWORD || 'MuigAdmin2026*';

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const rolRes = await client.query(
      `SELECT id_rol FROM rol WHERE nombre = 'SUPERADMINISTRADOR'`
    );
    if (rolRes.rows.length === 0) {
      throw new Error('No existe el rol SUPERADMINISTRADOR. Ejecuta primero EsquemaBDPostgresql.sql.');
    }
    const idRol = rolRes.rows[0].id_rol;

    const existing = await client.query(
      `SELECT id_usuario FROM usuario WHERE LOWER(correo) = $1`,
      [email]
    );

    if (existing.rows.length > 0) {
      console.log(`El Superadministrador (${email}) ya existe.`);
      await client.query('ROLLBACK');
      return;
    }

    const userRes = await client.query(
      `INSERT INTO usuario (
         tipo_identificacion, num_documento, nombre, apellido, correo,
         fecha_nacimiento, genero, telefono, id_rol
       )
       VALUES ('Cédula de Ciudadanía', '1000000001', 'Super', 'Administrador MUIG', $1,
               '1990-01-01', 'No especificado', 3000000000, $2)
       RETURNING id_usuario`,
      [email, idRol]
    );

    const passwordHash = await bcrypt.hash(password, 10);
    await client.query(
      `INSERT INTO login (id_usuario, password, estado)
       VALUES ($1, $2, 'ACTIVO')`,
      [userRes.rows[0].id_usuario, passwordHash]
    );

    await client.query('COMMIT');
    console.log('Superadministrador creado correctamente:');
    console.log(`  Correo:     ${email}`);
    console.log(`  Contraseña: ${password}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error creando Superadministrador:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit();
  }
}

seedSuperAdmin();
