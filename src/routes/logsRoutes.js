const express = require('express');
const { listLogs } = require('../controllers/logsController');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth, requireSuperAdmin);

router.get('/', listLogs);

module.exports = router;
