const crypto = require('crypto');
const { query } = require('../config/db');

function getAuditKey() {
  const secret = process.env.AUDIT_SECRET_KEY || 'muig_simuig_default_audit_key_32';
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptPayload(payloadObj) {
  const key = getAuditKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payloadObj), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptPayload(encryptedStr) {
  if (!encryptedStr || typeof encryptedStr !== 'string') {
    return { ok: false, data: null };
  }
  try {
    const parts = encryptedStr.split(':');
    if (parts.length !== 3) {
      return { ok: false, data: null };
    }
    const [ivHex, tagHex, dataHex] = parts;
    const key = getAuditKey();
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(dataHex, 'hex');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    return { ok: true, data: JSON.parse(decrypted) };
  } catch {
    return { ok: false, data: null };
  }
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
  encryptPayload,
  decryptPayload,
  logAudit,
};
