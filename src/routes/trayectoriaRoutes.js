const express = require('express');
const router = express.Router();
const trayectoriaController = require('../controllers/trayectoriaController');
const { requireAuth, requireModulePermission } = require('../middleware/auth');
const { createUploader } = require('../config/upload');

const upload = createUploader('trayectoria', { allowPdf: true, maxSizeMb: 15 });
const uploadTrayectoriaFiles = upload.fields([
  { name: 'fotos', maxCount: 15 },
  { name: 'foto', maxCount: 1 },
  { name: 'pdf', maxCount: 1 },
]);

// Públicos
router.get('/categorias', trayectoriaController.listCategories);
router.get('/', trayectoriaController.listTrayectoria);
router.get('/:id', trayectoriaController.getTrayectoriaById);

// Administrativos (Superadmin o Admin con permiso TRAYECTORIA)
router.get(
  '/admin/all',
  requireAuth,
  requireModulePermission('TRAYECTORIA'),
  (req, res, next) => {
    req.query.includeAll = 'true';
    return trayectoriaController.listTrayectoria(req, res, next);
  }
);
router.post(
  '/categorias',
  requireAuth,
  requireModulePermission('TRAYECTORIA'),
  trayectoriaController.createCategory
);
router.post(
  '/',
  requireAuth,
  requireModulePermission('TRAYECTORIA'),
  uploadTrayectoriaFiles,
  trayectoriaController.createTrayectoria
);
router.put(
  '/:id',
  requireAuth,
  requireModulePermission('TRAYECTORIA'),
  uploadTrayectoriaFiles,
  trayectoriaController.updateTrayectoria
);
router.delete(
  '/:id',
  requireAuth,
  requireModulePermission('TRAYECTORIA'),
  trayectoriaController.deleteTrayectoria
);

module.exports = router;
