import { prisma } from '@/lib/prisma'
import { ApiError } from '@/utils/errors'
import { isUniqueConstraintError } from '@/lib/idempotency'

type QuestionRow = {
  id: string
  quizId: string
  questionText: string
  type: string
  options: unknown
  correctOptionIndex: number | null
  orderIndex: number
}

function formatCreatedQuestion(question: QuestionRow) {
  return {
    id: question.id,
    quiz_id: question.quizId,
    question_text: question.questionText,
    type: question.type,
    options: question.options,
    correct_option_index: question.correctOptionIndex,
    order_index: question.orderIndex,
  }
}

export class QuestionService {
  static async createQuestion(
    quizId: string,
    userId: string,
    questionText: string,
    type: 'mcq' | 'true_false' | 'poll',
    options: string[],
    correctOptionIndex?: number | null,
    idempotencyKey?: string
  ) {
    // Verify quiz ownership
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit d'ajouter des questions à ce quiz", 'FORBIDDEN')
    }

    if (idempotencyKey) {
      const existing = await prisma.question.findUnique({ where: { idempotencyKey } })
      if (existing) {
        if (existing.quizId !== quizId) {
          throw new ApiError(409, 'Clé d\'idempotence déjà utilisée', 'IDEMPOTENCY_CONFLICT')
        }
        return formatCreatedQuestion(existing)
      }
    }

    // Normalize per type
    let finalOptions = options
    let finalCorrectIndex: number | null = correctOptionIndex ?? null

    if (type === 'true_false') {
      finalOptions = ['Vrai', 'Faux']
      finalCorrectIndex = correctOptionIndex === 1 ? 1 : 0
    } else if (type === 'poll') {
      finalCorrectIndex = null
    }

    // Get max order index
    const lastQuestion = await prisma.question.findFirst({
      where: { quizId },
      orderBy: { orderIndex: 'desc' },
    })

    const orderIndex = (lastQuestion?.orderIndex || -1) + 1

    try {
      const question = await prisma.question.create({
        data: {
          quizId,
          questionText,
          options: finalOptions,
          type,
          correctOptionIndex: finalCorrectIndex,
          orderIndex,
          ...(idempotencyKey && { idempotencyKey }),
        },
      })

      return formatCreatedQuestion(question)
    } catch (error) {
      if (idempotencyKey && isUniqueConstraintError(error)) {
        const existing = await prisma.question.findUnique({ where: { idempotencyKey } })
        if (existing) return formatCreatedQuestion(existing)
      }
      throw error
    }
  }

  static async updateQuestion(
    questionId: string,
    userId: string,
    questionText?: string,
    type?: 'mcq' | 'true_false' | 'poll',
    options?: string[],
    correctOptionIndex?: number | null
  ) {
    const question = await prisma.question.findUnique({
      where: { id: questionId },
      include: { quiz: true },
    })

    if (!question) {
      throw new ApiError(404, 'Question non trouvée', 'NOT_FOUND')
    }

    if (question.quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de modifier cette question", 'FORBIDDEN')
    }

    const nextType = type ?? question.type
    let nextOptions: string[] =
      options ?? (Array.isArray(question.options) ? (question.options as string[]) : [])
    let nextCorrectIndex: number | null =
      correctOptionIndex !== undefined ? correctOptionIndex : question.correctOptionIndex

    if (nextType === 'true_false') {
      nextOptions = ['Vrai', 'Faux']
      nextCorrectIndex = nextCorrectIndex === 1 ? 1 : 0
    } else if (nextType === 'poll') {
      nextCorrectIndex = null
    } else if (nextCorrectIndex === null || nextCorrectIndex === undefined) {
      throw new ApiError(400, 'La bonne réponse est requise pour un QCM', 'VALIDATION_ERROR')
    }

    if (nextType !== 'true_false' && nextCorrectIndex !== null && nextCorrectIndex >= nextOptions.length) {
      throw new ApiError(400, 'Index de bonne réponse invalide', 'VALIDATION_ERROR')
    }

    const updated = await prisma.question.update({
      where: { id: questionId },
      data: {
        ...(questionText !== undefined && { questionText }),
        ...(type !== undefined && { type }),
        options: nextOptions,
        correctOptionIndex: nextCorrectIndex,
      },
    })

    return {
      id: updated.id,
      question_text: updated.questionText,
      type: updated.type,
      options: updated.options,
      correct_option_index: updated.correctOptionIndex,
    }
  }

  static async deleteQuestion(questionId: string, userId: string) {
    const question = await prisma.question.findUnique({
      where: { id: questionId },
      include: { quiz: true },
    })

    if (!question) {
      throw new ApiError(404, 'Question non trouvée', 'NOT_FOUND')
    }

    if (question.quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de supprimer cette question", 'FORBIDDEN')
    }

    await prisma.question.delete({
      where: { id: questionId },
    })

    return { message: 'Question supprimée avec succès' }
  }
}
