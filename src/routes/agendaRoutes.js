const express = require('express');
const router = express.Router();
const agendaController = require('../controllers/agendaController');
const { requireAuth, requireModulePermission } = require('../middleware/auth');
const { createUploader } = require('../config/upload');

const upload = createUploader('agenda', { allowPdf: true, maxSizeMb: 15 });
const uploadEventoFiles = upload.fields([
  { name: 'fotos', maxCount: 15 },
  { name: 'foto', maxCount: 1 },
  { name: 'pdf', maxCount: 1 },
]);

// Públicos
router.get('/mes', agendaController.getAgendaMes);
router.get('/proximos', agendaController.getProximosEventos);
router.get('/eventos/:id', agendaController.getEventoById);

// Administrativos (Superadmin o Admin con permiso AGENDA)
router.get(
  '/admin/eventos',
  requireAuth,
  requireModulePermission('AGENDA'),
  agendaController.listAdminEventos
);
router.post(
  '/eventos',
  requireAuth,
  requireModulePermission('AGENDA'),
  uploadEventoFiles,
  agendaController.createEvento
);
router.put(
  '/eventos/:id',
  requireAuth,
  requireModulePermission('AGENDA'),
  uploadEventoFiles,
  agendaController.updateEvento
);
router.delete(
  '/eventos/:id',
  requireAuth,
  requireModulePermission('AGENDA'),
  agendaController.deleteEvento
);

router.get(
  '/admin/turnos',
  requireAuth,
  requireModulePermission('AGENDA'),
  agendaController.listAdminTurnos
);
router.post(
  '/turnos',
  requireAuth,
  requireModulePermission('AGENDA'),
  agendaController.createTurno
);
router.put(
  '/turnos/:id',
  requireAuth,
  requireModulePermission('AGENDA'),
  agendaController.updateTurno
);
router.delete(
  '/turnos/:id',
  requireAuth,
  requireModulePermission('AGENDA'),
  agendaController.deleteTurno
);

module.exports = router;
