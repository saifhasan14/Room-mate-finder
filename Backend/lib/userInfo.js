// Keep the Prisma response shape, including null for an unset optional avatar.
export function userInfo({ id, username, email, avatar, createdAt }) {
  return { id, username, email, avatar: avatar ?? null, createdAt };
}
