const crypto = require('crypto');
const { query } = require('../config/db');

function encryptPayload(payloadObj) {
  const secret = process.env.AUDIT_SECRET_KEY || 'muig_simuig_default_audit_key_32';
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payloadObj), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

async function logAudit({ modulo, estado = 'OK', detalle }) {
  try {
    const datosCifrados = encryptPayload({
      ...detalle,
      timestamp: new Date().toISOString(),
    });
    await query(
      `INSERT INTO auditoria_logs (modulo, estado, datos_cifrados)
       VALUES ($1, $2, $3)`,
      [modulo, estado, datosCifrados]
    );
  } catch (err) {
    console.error('No se pudo registrar auditoría:', err.message);
  }
}

module.exports = {
  logAudit,
};
