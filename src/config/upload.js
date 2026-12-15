const multer = require('multer');
const {
  saveFile,
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  decodeOriginalName,
  buildImageFilename,
  buildPdfFilename,
  getFilesystemDisk,
  isDriveDisk,
} = require('../services/storageService');

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/svg+xml',
]);
const ALLOWED_PDF_MIME = new Set(['application/pdf']);

function createUploader(_moduleFolder, options = {}) {
  const { allowPdf = false, maxSizeMb = 5 } = options;

  return multer({
    storage: multer.memoryStorage(),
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

module.exports = {
  createUploader,
  getPublicUploadUrl,
  removeLocalFileIfExists: deleteStoredFile,
  saveFile,
  saveImageFile,
  savePdfFile,
  deleteStoredFile,
  decodeOriginalName,
  buildImageFilename,
  buildPdfFilename,
  getFilesystemDisk,
  isDriveDisk,
};
