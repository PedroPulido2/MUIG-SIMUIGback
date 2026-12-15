const express = require('express');
const router = express.Router();
const usuariosController = require('../controllers/usuariosController');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');

// Todo el módulo de usuarios está permitido únicamente al SUPERADMINISTRADOR
router.use(requireAuth, requireSuperAdmin);

router.get('/meta', usuariosController.getMeta);
router.get('/', usuariosController.listUsers);
router.post('/', usuariosController.createUser);
router.put('/:id', usuariosController.updateUser);
router.put('/:id/modulos', usuariosController.updateUserModules);
router.post('/:id/reenviar-activacion', usuariosController.resendActivation);
router.delete('/:id', usuariosController.deleteUser);

module.exports = router;
