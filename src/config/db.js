const { Pool } = require('pg');

const schema = process.env.DB_SCHEMA || 'webmuigsimuig';
const host = process.env.DB_HOST || 'localhost';
const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';

// Habilita SSL automáticamente si DB_SSL=true, si se usa DATABASE_URL o si el host es remoto (Render, Neon, Supabase, etc.)
const useSsl =
  process.env.DB_SSL === 'true' ||
  (process.env.DB_SSL !== 'false' && (Boolean(process.env.DATABASE_URL) || !isLocalHost));

const poolConfig = process.env.DATABASE_URL
  ? {
      connectionString: process.env.DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      options: `-c search_path=${schema},public`,
    }
  : {
      host,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME || 'muig_simuig',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || 'postgres',
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      options: `-c search_path=${schema},public`,
    };

const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  console.error('Error inesperado en el pool de PostgreSQL:', err.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function getClient() {
  return pool.connect();
}

module.exports = {
  pool,
  query,
  getClient,
};
