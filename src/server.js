require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const authRoutes = require('./routes/authRoutes');
const usuariosRoutes = require('./routes/usuariosRoutes');
const trayectoriaRoutes = require('./routes/trayectoriaRoutes');
const agendaRoutes = require('./routes/agendaRoutes');
const aliadosRoutes = require('./routes/aliadosRoutes');
const logsRoutes = require('./routes/logsRoutes');
const { query } = require('./config/db');
const { streamDriveFile, getFilesystemDisk } = require('./services/storageService');

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
    frameguard: false,
  })
);
app.use(
  cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
  })
);
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Archivos en Google Drive servidos vía proxy seguro (imágenes y PDFs)
app.get('/uploads/drive/:fileId', (req, res) => streamDriveFile(req.params.fileId, res));

// Archivos estáticos locales (fotos y PDFs cuando FILESYSTEM_DISK=local)
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// Healthcheck
app.get('/api/health', async (_req, res) => {
  try {
    await query('SELECT 1');
    return res.json({ status: 'ok', database: 'connected', filesystem: getFilesystemDisk() });
  } catch (err) {
    return res.status(500).json({ status: 'error', database: 'disconnected', message: err.message });
  }
});

// Rutas de la API
app.use('/api/auth', authRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/trayectoria', trayectoriaRoutes);
app.use('/api/agenda', agendaRoutes);
app.use('/api/aliados', aliadosRoutes);
app.use('/api/logs', logsRoutes);

// Manejo global de errores (incluyendo Multer)
app.use((err, _req, res, _next) => {
  console.error('Error no controlado:', err.message);
  if (err.name === 'MulterError') {
    return res.status(400).json({ error: `Error al subir archivo: ${err.message}` });
  }
  return res.status(400).json({ error: err.message || 'Error en la solicitud.' });
});

app.listen(PORT, () => {
  console.log(
    `Servidor API MUIG & SIMUIG escuchando en http://localhost:${PORT} (FILESYSTEM_DISK=${getFilesystemDisk()})`
  );
});
