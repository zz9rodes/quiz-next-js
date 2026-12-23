import { Prisma } from '@prisma/client'

export function getIdempotencyKey(request: Request): string | undefined {
  const key = request.headers.get('idempotency-key')
  if (!key) return undefined
  const trimmed = key.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}
