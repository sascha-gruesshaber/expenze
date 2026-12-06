import { prisma } from './prisma.js';

/** Einstellungen je Nutzer; `userId = null` sind Einstellungen der Installation. */
export async function getSetting(userId: string | null, key: string): Promise<string | undefined> {
  return (await prisma.setting.findFirst({ where: { userId, key } }))?.value;
}

export async function setSetting(userId: string | null, key: string, value: string): Promise<void> {
  const existing = await prisma.setting.findFirst({ where: { userId, key }, select: { id: true } });
  if (existing) await prisma.setting.update({ where: { id: existing.id }, data: { value } });
  else await prisma.setting.create({ data: { userId, key, value } });
}

export async function deleteSetting(userId: string, key: string): Promise<void> {
  await prisma.setting.deleteMany({ where: { userId, key } });
}
