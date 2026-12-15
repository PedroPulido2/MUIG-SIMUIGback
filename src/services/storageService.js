const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { google } = require('googleapis');

const DRIVE_URL_PREFIX = '/uploads/drive/';

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
};

let cachedDriveClient = null;

function getFilesystemDisk() {
  return String(process.env.FILESYSTEM_DISK || 'local').trim().toLowerCase();
}

function isDriveDisk() {
  return getFilesystemDisk() === 'drive';
}

function getDriveFolderId(moduleFolder) {
  const folderMap = {
    trayectoria: process.env.ID_CARPETA_DRIVE_TRAYECTORIA,
    agenda: process.env.ID_CARPETA_DRIVE_EVENTOS,
    eventos: process.env.ID_CARPETA_DRIVE_EVENTOS,
    aliados: process.env.ID_CARPETA_DRIVE_ALIADOS,
  };

  const folderId = folderMap[moduleFolder];
  if (!folderId || !String(folderId).trim()) {
    throw new Error(
      `No está configurado el ID de carpeta de Google Drive en .env para el módulo "${moduleFolder}".`
    );
  }
  return String(folderId).trim();
}

function getDriveClient() {
  if (cachedDriveClient) return cachedDriveClient;

  const clientId = process.env.CLIENT_ID;
  const clientSecret = process.env.CLIENT_SECRET;
  const redirectUri = process.env.REDIRECT_URI;
  const refreshToken = process.env.REFRESH_TOKEN;

  if (!clientId || !clientSecret || !redirectUri || !refreshToken) {
    throw new Error(
      'Faltan credenciales de Google Drive en .env (CLIENT_ID, CLIENT_SECRET, REDIRECT_URI, REFRESH_TOKEN).'
    );
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  cachedDriveClient = google.drive({ version: 'v3', auth: oauth2Client });
  return cachedDriveClient;
}

function decodeOriginalName(originalname) {
  if (!originalname) return '';
  const raw = String(originalname);
  try {
    // Multer/busboy decodes multipart header filenames as latin1
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    if (decoded && !decoded.includes('\uFFFD')) {
      return decoded;
    }
  } catch {
    // Fallback to raw
  }
  return raw;
}

function sanitizeFilename(name, fallback = 'archivo') {
  const cleaned = String(name || '')
    .replace(/[\r\n\t\0]/g, '')
    .replace(/[\\/]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  return cleaned || fallback;
}

function getFileExtension(file) {
  const original = decodeOriginalName(file?.originalname || '');
  const ext = path.extname(original).toLowerCase();
  if (ext && /^\.[a-z0-9]{1,8}$/.test(ext)) {
    return ext;
  }
  return MIME_TO_EXT[file?.mimetype] || '.jpg';
}

function buildImageFilename(entityId, file, index = 0) {
  const ext = getFileExtension(file);
  if (index <= 0) {
    return `${entityId}${ext}`;
  }
  return `${entityId}_${index + 1}${ext}`;
}

function buildPdfFilename(file) {
  const decoded = decodeOriginalName(file?.originalname || '');
  let safe = sanitizeFilename(decoded, 'documento.pdf');
  if (!safe.toLowerCase().endsWith('.pdf')) {
    safe = `${safe}.pdf`;
  }
  return safe;
}

function resolveUniqueLocalFilename(dir, desiredFilename, allowOverwrite = false) {
  if (allowOverwrite) return desiredFilename;
  const parsed = path.parse(desiredFilename);
  let candidate = desiredFilename;
  let counter = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${parsed.name}_${counter}${parsed.ext}`;
    counter += 1;
  }
  return candidate;
}

async function saveFile({ moduleFolder, file, filename, allowOverwrite = false }) {
  if (!file || !file.buffer) {
    throw new Error('Archivo inválido o vacío.');
  }

  const safeName = sanitizeFilename(filename || decodeOriginalName(file.originalname) || 'archivo');

  if (isDriveDisk()) {
    const drive = getDriveClient();
    const folderId = getDriveFolderId(moduleFolder);

    const { data } = await drive.files.create({
      requestBody: {
        name: safeName,
        parents: [folderId],
      },
      media: {
        mimeType: file.mimetype || 'application/octet-stream',
        body: Readable.from(file.buffer),
      },
      fields: 'id, name, mimeType',
    });

    return {
      url: `${DRIVE_URL_PREFIX}${data.id}`,
      fileId: data.id,
      name: data.name || safeName,
      storage: 'drive',
    };
  }

  const destinationDir = path.join(__dirname, '..', '..', 'uploads', moduleFolder);
  await fs.promises.mkdir(destinationDir, { recursive: true });
  const finalName = resolveUniqueLocalFilename(destinationDir, safeName, allowOverwrite);
  const fullPath = path.join(destinationDir, finalName);
  await fs.promises.writeFile(fullPath, file.buffer);

  return {
    url: `/uploads/${moduleFolder}/${finalName}`,
    filename: finalName,
    name: finalName,
    storage: 'local',
  };
}

async function saveImageFile({ moduleFolder, entityId, file, index = 0, allowOverwrite = false }) {
  const filename = buildImageFilename(entityId, file, index);
  return saveFile({ moduleFolder, file, filename, allowOverwrite });
}

async function savePdfFile({ moduleFolder, file }) {
  const filename = buildPdfFilename(file);
  return saveFile({ moduleFolder, file, filename, allowOverwrite: false });
}

async function deleteStoredFile(publicUrl) {
  if (!publicUrl || typeof publicUrl !== 'string') return;

  if (publicUrl.startsWith(DRIVE_URL_PREFIX)) {
    const fileId = publicUrl.slice(DRIVE_URL_PREFIX.length).split('?')[0].trim();
    if (!fileId) return;
    try {
      const drive = getDriveClient();
      await drive.files.delete({ fileId });
    } catch (err) {
      const status = err?.code || err?.response?.status;
      if (status !== 404) {
        console.warn(`No se pudo eliminar archivo en Google Drive (${fileId}):`, err.message);
      }
    }
    return;
  }

  if (publicUrl.startsWith('/uploads/')) {
    const fullPath = path.join(__dirname, '..', '..', publicUrl);
    try {
      await fs.promises.unlink(fullPath);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.warn(`No se pudo eliminar archivo local (${publicUrl}):`, err.message);
      }
    }
  }
}

async function streamDriveFile(fileId, res) {
  if (!fileId || !/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
    return res.status(400).json({ error: 'ID de archivo inválido.' });
  }

  try {
    const drive = getDriveClient();
    const metaRes = await drive.files.get({
      fileId,
      fields: 'id, name, mimeType, size',
    });

    const meta = metaRes.data || {};
    const mediaRes = await drive.files.get(
      { fileId, alt: 'media' },
      { responseType: 'stream' }
    );

    const mimeType = meta.mimeType || 'application/octet-stream';
    const encodedName = encodeURIComponent(meta.name || fileId);

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (meta.size) {
      res.setHeader('Content-Length', meta.size);
    }

    mediaRes.data.on('error', (streamErr) => {
      console.error(`Error leyendo stream de Google Drive (${fileId}):`, streamErr.message);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Error al descargar el archivo desde Google Drive.' });
      } else {
        res.end();
      }
    });

    return mediaRes.data.pipe(res);
  } catch (err) {
    const status = err?.code || err?.response?.status;
    if (status === 404) {
      return res.status(404).json({ error: 'Archivo no encontrado en Google Drive.' });
    }
    console.error(`Error obteniendo archivo de Google Drive (${fileId}):`, err.message);
    return res.status(502).json({ error: 'No se pudo obtener el archivo desde Google Drive.' });
  }
}

module.exports = {
  DRIVE_URL_PREFIX,
  getFilesystemDisk,
  isDriveDisk,
  getDriveClient,
  getDriveFolderId,
  decodeOriginalName,
  buildImageFilename,
  buildPdfFilename,
  saveFile,
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  streamDriveFile,
};
