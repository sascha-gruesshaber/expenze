import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { magicLink } from 'better-auth/plugins';
import { passkey } from '@better-auth/passkey';
import { prisma } from './prisma.js';
import { seedDefaultCategoriesForUser } from './seedCategories.js';
import nodemailer from 'nodemailer';

const smtpConfigured = !!(process.env.SMTP_HOST && process.env.SMTP_USER);

const transporter = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587'),
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    })
  : null;

const trustedOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS
  ? process.env.BETTER_AUTH_TRUSTED_ORIGINS.split(',').map(s => s.trim())
  : [];

const authBaseURL = process.env.BETTER_AUTH_URL || 'http://localhost:5173';
const authOrigin = new URL(authBaseURL).origin;
const passkeyRpID = process.env.PASSKEY_RP_ID?.trim() || new URL(authBaseURL).hostname;
const passkeyRpName = process.env.PASSKEY_RP_NAME?.trim() || 'expenze';
export const authAllowSignup = process.env.AUTH_ALLOW_SIGNUP === 'true';

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  appName: passkeyRpName,
  baseURL: authBaseURL,
  trustedOrigins,
  database: prismaAdapter(prisma, { provider: 'sqlite' }),
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await seedDefaultCategoriesForUser(user.id, user.email);
        },
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: !authAllowSignup,
    minPasswordLength: 12,
  },
  plugins: [
    magicLink({
      disableSignUp: !authAllowSignup,
      sendMagicLink: async ({ email, url }) => {
        if (transporter) {
          await transporter.sendMail({
            from: process.env.SMTP_FROM || 'noreply@expenze.local',
            to: email,
            subject: 'Dein Login-Link für expenze',
            html: `<p>Klicke <a href="${url}">hier</a> um dich bei expenze einzuloggen.</p><p>Oder kopiere diesen Link: ${url}</p>`,
          });
          console.log('  Magic link email sent.');
          return;
        }

        throw new Error('SMTP must be configured to send magic links.');
      },
    }),
    passkey({
      rpID: passkeyRpID,
      rpName: passkeyRpName,
      origin: authOrigin,
    }),
  ],
});
