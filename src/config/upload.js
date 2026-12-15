const path = require('path');
const fs = require('fs');
const multer = require('multer');
const crypto = require('crypto');

const ALLOWED_MODULES = new Set(['trayectoria', 'agenda', 'aliados', 'usuarios']);
const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/svg+xml',
]);
const ALLOWED_PDF_MIME = new Set(['application/pdf']);

function createUploader(moduleFolder, options = {}) {
  const { allowPdf = false, maxSizeMb = 5 } = options;
  const folder = ALLOWED_MODULES.has(moduleFolder) ? moduleFolder : 'general';
  const destinationDir = path.join(__dirname, '..', '..', 'uploads', folder);
  fs.mkdirSync(destinationDir, { recursive: true });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, destinationDir);
    },
    filename: (_req, file, cb) => {
      const ext =
        path.extname(file.originalname || '').toLowerCase() ||
        (file.mimetype === 'application/pdf' ? '.pdf' : '.jpg');
      const uniqueName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      cb(null, uniqueName);
    },
  });

  return multer({
    storage,
    limits: { fileSize: maxSizeMb * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (file.fieldname === 'pdf') {
        if (allowPdf && ALLOWED_PDF_MIME.has(file.mimetype)) {
          return cb(null, true);
        }
        return cb(new Error('El documento adjunto debe estar en formato PDF.'));
      }
      if (ALLOWED_IMAGE_MIME.has(file.mimetype)) {
        return cb(null, true);
      }
      if (allowPdf && ALLOWED_PDF_MIME.has(file.mimetype)) {
        return cb(null, true);
      }
      return cb(
        new Error(
          allowPdf
            ? 'Formato de archivo no permitido. Usa JPG, PNG, WEBP, SVG o PDF.'
            : 'Formato de archivo no permitido. Usa JPG, PNG, WEBP o SVG.'
        )
      );
    },
  });
}

function getPublicUploadUrl(moduleFolder, filename) {
  return `/uploads/${moduleFolder}/${filename}`;
}

function removeLocalFileIfExists(publicUrl) {
  if (!publicUrl || !publicUrl.startsWith('/uploads/')) return;
  const fullPath = path.join(__dirname, '..', '..', publicUrl);
  fs.unlink(fullPath, () => {});
}

module.exports = {
  createUploader,
  getPublicUploadUrl,
  removeLocalFileIfExists,
};
