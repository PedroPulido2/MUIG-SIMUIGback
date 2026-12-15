const express = require('express');
const router = express.Router();
const aliadosController = require('../controllers/aliadosController');
const { requireAuth, requireModulePermission } = require('../middleware/auth');
const { createUploader } = require('../config/upload');

const upload = createUploader('aliados');

// Públicos
router.get('/', aliadosController.listPublicAliados);

// Administrativos (Superadmin o Admin con permiso ALIADOS)
router.get(
  '/admin',
  requireAuth,
  requireModulePermission('ALIADOS'),
  aliadosController.listAdminAliados
);
router.post(
  '/',
  requireAuth,
  requireModulePermission('ALIADOS'),
  upload.single('logo'),
  aliadosController.createAliado
);
router.put(
  '/:id',
  requireAuth,
  requireModulePermission('ALIADOS'),
  upload.single('logo'),
  aliadosController.updateAliado
);
router.delete(
  '/:id',
  requireAuth,
  requireModulePermission('ALIADOS'),
  aliadosController.deleteAliado
);

module.exports = router;
