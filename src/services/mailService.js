const nodemailer = require('nodemailer');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTransporter() {
  if (!process.env.SMTP_HOST) {
    return null;
  }

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        }
      : undefined,
  });
}

function buildEmailHtml({
  pageTitle,
  heading,
  introText,
  userLabel,
  userValue,
  actionLabel,
  actionUrl,
  expiryNotice,
  footerNote,
}) {
  const safePageTitle = escapeHtml(pageTitle);
  const safeHeading = escapeHtml(heading);
  const safeUserValue = escapeHtml(userValue);
  const safeActionLabel = escapeHtml(actionLabel);
  const safeActionUrl = escapeHtml(actionUrl);
  const year = new Date().getFullYear();

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safePageTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #eef5fb; font-family: 'Inter', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #eef5fb; padding: 40px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 540px; background-color: #ffffff; border-radius: 14px; overflow: hidden; border: 1px solid #d7e2ee; box-shadow: 0 10px 28px rgba(21, 30, 63, 0.09);">
          <!-- Encabezado con identidad visual MUIG & SIMUIG -->
          <tr>
            <td style="background-color: #151E3F; padding: 30px 32px; text-align: center; border-bottom: 4px solid #F4B942;">
              <h1 style="color: #F4B942; margin: 0; font-size: 23px; font-weight: 800; letter-spacing: 0.6px;">MUIG &amp; SIMUIG · UPTC</h1>
              <p style="color: #DDE9F4; margin: 7px 0 0 0; font-size: 12px; text-transform: uppercase; letter-spacing: 1px;">Museo Universitario de Ingeniería Geológica · Seccional Sogamoso</p>
            </td>
          </tr>

          <!-- Cuerpo del mensaje -->
          <tr>
            <td style="padding: 36px 34px; color: #1b2540; line-height: 1.65;">
              <h2 style="margin: 0 0 14px 0; color: #151E3F; font-size: 20px; font-weight: 700;">${safeHeading}</h2>
              <p style="margin: 0 0 16px 0; color: #4e5d78; font-size: 15px;">
                ${introText}
              </p>

              <p style="margin: 0 0 24px 0; padding: 12px 16px; background-color: #eef5fb; border: 1px solid #d7e2ee; border-radius: 10px; color: #151E3F; font-size: 14px;">
                ${escapeHtml(userLabel)}: <strong>${safeUserValue}</strong>
              </p>

              <!-- Botón de acción principal -->
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin: 28px auto;">
                <tr>
                  <td align="center" style="border-radius: 10px; background-color: #006E90;">
                    <a href="${safeActionUrl}" target="_blank" style="font-size: 15px; font-family: inherit; color: #ffffff; text-decoration: none; border-radius: 10px; padding: 14px 28px; display: inline-block; font-weight: 700;">
                      ${safeActionLabel}
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin: 18px 0 0 0; color: #4e5d78; font-size: 13px; line-height: 1.55;">
                ${expiryNotice}
              </p>

              <hr style="border: none; border-top: 1px solid #d7e2ee; margin: 24px 0;" />

              <!-- Respaldo para clientes sin soporte de botones -->
              <p style="margin: 0; color: #6a768a; font-size: 12px; word-break: break-all;">
                Si el botón no funciona, copia y pega el siguiente enlace en tu navegador:<br />
                <a href="${safeActionUrl}" style="color: #006E90; text-decoration: underline;">${safeActionUrl}</a>
              </p>
            </td>
          </tr>

          <!-- Pie de página informativo -->
          <tr>
            <td style="background-color: #f8fafd; padding: 20px 32px; text-align: center; border-top: 1px solid #d7e2ee; color: #6a768a; font-size: 12px;">
              <p style="margin: 0;">${escapeHtml(footerNote)}</p>
              <p style="margin: 8px 0 0 0; font-size: 11px; color: #8c99ad;">&copy; ${year} MUIG &amp; SIMUIG · Grupo de Investigación INGEOLOG · UPTC Sogamoso.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendActivationEmail({ to, nombre, token }) {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const activationUrl = `${frontendUrl}/activar-cuenta?token=${encodeURIComponent(token)}`;
  const from = process.env.SMTP_FROM || 'MUIG UPTC <museo.ingenieriageologica@uptc.edu.co>';

  const subject = 'Activación de cuenta — MUIG & SIMUIG';
  const html = buildEmailHtml({
    pageTitle: 'Activación de cuenta — MUIG & SIMUIG',
    heading: 'Bienvenido(a) al Panel Administrativo',
    introText: `Hola <strong>${escapeHtml(nombre)}</strong>, se ha creado tu cuenta de acceso al panel administrativo del <strong>MUIG y SIMUIG</strong>. Haz clic en el siguiente botón para verificar tu cuenta y definir tu contraseña:`,
    userLabel: 'Tu correo de acceso',
    userValue: to,
    actionLabel: 'Activar cuenta y crear contraseña',
    actionUrl: activationUrl,
    expiryNotice:
      'Este enlace estará disponible durante <strong>48 horas</strong> y solo puede usarse <strong>una única vez</strong>. Una vez actives tu cuenta, el Superadministrador podrá asignarte los módulos correspondientes.',
    footerNote: 'Si no esperabas este correo, puedes ignorarlo de forma segura.',
  });

  const text = `Hola ${nombre},\n\nSe ha creado tu cuenta en el panel administrativo de MUIG & SIMUIG.\n\nCorreo de acceso: ${to}\n\nActiva tu cuenta y define tu contraseña usando este enlace (válido por 48 horas, un solo uso):\n${activationUrl}\n\nSi no esperabas este correo, ignóralo.`;

  const transporter = getTransporter();
  if (!transporter) {
    console.log('\n[MAIL DEV] SMTP no configurado. Enlace de activación para', to);
    console.log('[MAIL DEV]', activationUrl, '\n');
    return { simulated: true, activationUrl };
  }

  await transporter.sendMail({ from, to, subject, text, html });
  return { simulated: false };
}

async function sendPasswordResetEmail({ to, nombre, token }) {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const resetUrl = `${frontendUrl}/restablecer-contrasena?token=${encodeURIComponent(token)}`;
  const from = process.env.SMTP_FROM || 'MUIG UPTC <museo.ingenieriageologica@uptc.edu.co>';

  const subject = 'Recuperación de contraseña — MUIG & SIMUIG';
  const html = buildEmailHtml({
    pageTitle: 'Recuperación de contraseña — MUIG & SIMUIG',
    heading: 'Restablecimiento de Contraseña',
    introText: `Hola <strong>${escapeHtml(nombre)}</strong>, hemos recibido una solicitud para restablecer la contraseña de tu cuenta en el panel administrativo. Haz clic en el siguiente botón para continuar:`,
    userLabel: 'Su usuario',
    userValue: to,
    actionLabel: 'Restablecer Contraseña',
    actionUrl: resetUrl,
    expiryNotice:
      'Este enlace estará disponible durante <strong>1 hora</strong> y solo puede usarse <strong>una única vez</strong>.',
    footerNote: 'Si no solicitaste este cambio, puedes ignorar este correo de forma segura.',
  });

  const text = `Solicitaste recuperar tu contraseña en MUIG & SIMUIG.\n\nSu usuario: ${to}\n\nUsa este enlace (válido por 1 hora, un solo uso):\n${resetUrl}\n\nSi no fuiste tú, ignora este correo.`;

  const transporter = getTransporter();
  if (!transporter) {
    console.log('\n[MAIL DEV] SMTP no configurado. Enlace de recuperación para', to);
    console.log('[MAIL DEV]', resetUrl, '\n');
    return { simulated: true, resetUrl };
  }

  await transporter.sendMail({ from, to, subject, text, html });
  return { simulated: false };
}

module.exports = {
  sendActivationEmail,
  sendPasswordResetEmail,
};
