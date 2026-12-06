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
      // Optional: TLS-Servername (SNI), wenn das Zertifikat des Mailservers nicht
      // auf SMTP_HOST lautet (z. B. Plesk: Host plesk.onl1.eu, Zertifikat gruesshaber.eu)
      ...(process.env.SMTP_TLS_SERVERNAME
        ? { tls: { servername: process.env.SMTP_TLS_SERVERNAME } }
        : {}),
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    })
  : null;

const trustedOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS
  ? process.env.BETTER_AUTH_TRUSTED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
  : [];

const baseURL = process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:5173';

// Passkeys gehören zu einer Domain (rpID) und prüfen die Herkunft der Anfrage. Beides leitet better-auth aus
// BETTER_AUTH_URL ab; fehlt die Variable, gilt localhost und Passkeys gehen auf jeder anderen Adresse nicht.
if (!process.env.BETTER_AUTH_URL?.trim() && process.env.NODE_ENV === 'production') {
  console.warn('  ⚠ BETTER_AUTH_URL ist nicht gesetzt: Login-Links und Passkeys funktionieren nur unter http://localhost:5173. Bitte auf die Adresse setzen, unter der expenze erreichbar ist (z. B. https://expenze.example.com).');
}

/** Registrierung neuer Konten per Login-Link abschalten (nur bestehende Konten können sich anmelden). */
const disableSignUp = ['1', 'true', 'yes', 'ja', 'on'].includes((process.env.AUTH_DISABLE_SIGNUP || '').trim().toLowerCase());

export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL,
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
  emailAndPassword: { enabled: false },
  plugins: [
    magicLink({
      disableSignUp,
      sendMagicLink: async ({ email, url }) => {
        if (transporter) {
          await transporter.sendMail({
            from: process.env.SMTP_FROM || 'noreply@expenze.local',
            to: email,
            subject: 'Dein Login-Link für expenze',
            html: `<p>Klicke <a href="${url}">hier</a> um dich bei expenze einzuloggen.</p><p>Oder kopiere diesen Link: ${url}</p>`,
          });
          console.log('  Login-Link verschickt');
        } else {
          // Ohne SMTP (z. B. beim Entwickeln) kommt der Link nur hier an
          console.log(`\n  Login-Link:\n  ${url}\n`);
        }
      },
    }),
    passkey({
      rpName: process.env.PASSKEY_RP_NAME?.trim() || 'expenze',
      // Optional: andere Passkey-Domain als der Host von BETTER_AUTH_URL, z. B. die Hauptdomain
      ...(process.env.PASSKEY_RP_ID?.trim() ? { rpID: process.env.PASSKEY_RP_ID.trim() } : {}),
    }),
  ],
});
