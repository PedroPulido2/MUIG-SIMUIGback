const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');

router.post('/login', authController.login);
router.get('/me', requireAuth, authController.me);
router.get('/verify-activation', authController.verifyActivationToken);
router.post('/activate', authController.activateAccount);
router.post('/forgot-password', authController.forgotPassword);
router.get('/verify-reset', authController.verifyResetToken);
router.post('/reset-password', authController.resetPassword);

module.exports = router;
