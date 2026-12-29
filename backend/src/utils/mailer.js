const nodemailer = require('nodemailer');

function isSmtpConfigured() {
  const pass = (process.env.SMTP_PASS || '').trim();
  return Boolean(
    process.env.SMTP_USER &&
      process.env.SMTP_USER.trim() &&
      pass &&
      !pass.includes('PASTE_16_CHAR_APP_PASSWORD_HERE') &&
      (process.env.SMTP_HOST || '').trim() !== ''
  );
}

function createTransporter() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure =
    process.env.SMTP_SECURE === 'true' ||
    (process.env.SMTP_SECURE !== 'false' && port === 465);

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER.trim(),
      // Strip spaces in case a Gmail App Password is pasted as "xxxx xxxx xxxx xxxx"
      pass: process.env.SMTP_PASS.replace(/\s+/g, '')
    }
  });
}

/**
 * Send a 6-digit password reset OTP email
 */
async function sendPasswordResetOtpEmail({ to, name, otp, expiresInMinutes = 10 }) {
  if (!isSmtpConfigured()) {
    const err = new Error(
      'Email service (SMTP) is not configured yet. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in backend/.env.'
    );
    err.code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  const transporter = createTransporter();
  const from = (process.env.SMTP_FROM || process.env.SMTP_USER).trim();
  const safeName = name ? String(name).trim() : 'User';

  const subject = 'College DailyCoding — Password Reset Code';
  const text = [
    `Hello ${safeName},`,
    '',
    `Your 6-digit password reset code is: ${otp}`,
    '',
    `This code expires in ${expiresInMinutes} minutes.`,
    'If you did not request a password reset, you can safely ignore this email.',
    '',
    '— College DailyCoding'
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #f8fafc; border-radius: 12px; border: 1px solid #e2e8f0;">
      <h2 style="margin: 0 0 12px 0; color: #1e293b;">College DailyCoding</h2>
      <p style="margin: 0 0 16px 0; color: #475569;">Hello <strong>${safeName.replace(/[&<>"']/g, '')}</strong>,</p>
      <p style="margin: 0 0 16px 0; color: #475569;">Use the 6-digit verification code below to reset your password:</p>
      <div style="background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 10px; padding: 16px; text-align: center; margin: 16px 0;">
        <span style="font-size: 28px; font-weight: 800; letter-spacing: 8px; color: #4338ca; font-family: monospace;">${otp}</span>
      </div>
      <p style="margin: 0 0 8px 0; color: #64748b; font-size: 13px;">This code expires in <strong>${expiresInMinutes} minutes</strong>.</p>
      <p style="margin: 0; color: #94a3b8; font-size: 12px;">If you did not request this password reset, you can safely ignore this email.</p>
    </div>
  `;

  return await transporter.sendMail({
    from,
    to,
    subject,
    text,
    html
  });
}

module.exports = {
  isSmtpConfigured,
  sendPasswordResetOtpEmail
};
