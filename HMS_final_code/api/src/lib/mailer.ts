import nodemailer, { Transporter } from 'nodemailer';

type MailConfig = {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from?: string;
};

function getConfigFromEnv(): MailConfig {
  return {
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || process.env.MAIL_FROM,
  };
}

let transporter: Transporter | null = null;
let mailFrom: string | undefined;

function init() {
  const cfg = getConfigFromEnv();
  mailFrom = cfg.from;
  if (cfg.host && cfg.port && cfg.user && typeof cfg.pass === 'string') {
    transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure ?? cfg.port === 465,
      auth: {
        user: cfg.user,
        pass: cfg.pass,
      },
    });
  } else {
    transporter = null;
  }
}

export async function sendMail(to: string, subject: string, text: string, html?: string): Promise<{ ok: boolean; info?: any }> {
  if (!transporter) {
    if (process.env.NODE_ENV !== 'test') {
      // eslint-disable-next-line no-console
      console.warn('Email not configured; skipping send', { to, subject });
    }
    return { ok: false };
  }
  const from = mailFrom || 'no-reply@hms.local';
  const info = await transporter.sendMail({
    from,
    to,
    subject,
    text,
    ...(html ? { html } : {}),
  });
  return { ok: true, info };
}

// initialize on module load
init();


