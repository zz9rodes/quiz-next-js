import { prisma } from '@/lib/prisma'
import { ApiError } from '@/utils/errors'
import { isUniqueConstraintError } from '@/lib/idempotency'

function formatSentMessage(message: { id: number; createdAt: Date }) {
  return {
    message: 'Message envoyé avec succès',
    data: {
      id: message.id,
      created_at: message.createdAt.toISOString(),
    },
  }
}

export class MessageService {
  static async sendMessage(publicKey: string, content: string, idempotencyKey?: string) {
    const user = await prisma.user.findUnique({
      where: { publicKey },
    })

    if (!user) {
      throw new ApiError(404, 'Utilisateur non trouvé', 'NOT_FOUND')
    }

    if (idempotencyKey) {
      const existing = await prisma.anonymousMessage.findUnique({ where: { idempotencyKey } })
      if (existing) {
        if (existing.recipientId !== user.id) {
          throw new ApiError(409, 'Clé d\'idempotence déjà utilisée', 'IDEMPOTENCY_CONFLICT')
        }
        return formatSentMessage(existing)
      }
    }

    try {
      const message = await prisma.anonymousMessage.create({
        data: {
          recipientId: user.id,
          content,
          ...(idempotencyKey && { idempotencyKey }),
        },
      })
      return formatSentMessage(message)
    } catch (error) {
      if (idempotencyKey && isUniqueConstraintError(error)) {
        const existing = await prisma.anonymousMessage.findUnique({ where: { idempotencyKey } })
        if (existing) return formatSentMessage(existing)
      }
      throw error
    }
  }

  static async getMessages(userId: string) {
    const messages = await prisma.anonymousMessage.findMany({
      where: { recipientId: userId },
      orderBy: { createdAt: 'desc' },
    })

    return {
      messages: messages.map((m) => ({
        id: m.id,
        content: m.content,
        created_at: m.createdAt.toISOString(),
      })),
    }
  }

  static async getMessage(messageId: number, userId: string) {
    const message = await prisma.anonymousMessage.findUnique({
      where: { id: messageId },
    })

    if (!message) {
      throw new ApiError(404, 'Message non trouvé', 'NOT_FOUND')
    }

    if (message.recipientId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de voir ce message", 'FORBIDDEN')
    }

    return {
      message: {
        id: message.id,
        content: message.content,
        created_at: message.createdAt.toISOString(),
      },
    }
  }

  static async deleteMessage(messageId: number, userId: string) {
    const message = await prisma.anonymousMessage.findUnique({
      where: { id: messageId },
    })

    if (!message) {
      throw new ApiError(404, 'Message non trouvé', 'NOT_FOUND')
    }

    if (message.recipientId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de supprimer ce message", 'FORBIDDEN')
    }

    await prisma.anonymousMessage.delete({
      where: { id: messageId },
    })

    return { message: 'Message supprimé avec succès' }
  }

  static async getUserMessages(publicKey: string, currentUserId: string, isAdmin: boolean) {
    const user = await prisma.user.findUnique({
      where: { publicKey },
      include: {
        anonymousMessages: {
          orderBy: { createdAt: 'desc' },
        },
      },
    })

    if (!user) {
      throw new ApiError(404, 'Utilisateur non trouvé', 'NOT_FOUND')
    }

    // Check access: admin or owner only
    if (!isAdmin && currentUserId !== user.id) {
      throw new ApiError(403, 'Accès non autorisé', 'FORBIDDEN')
    }

    return {
      user: {
        id: user.id,
        display_name: user.fullName,
        public_key: user.publicKey,
      },
      messages: user.anonymousMessages.map((m) => ({
        id: m.id,
        content: m.content,
        created_at: m.createdAt.toISOString(),
      })),
    }
  }
}
