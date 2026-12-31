import { prisma } from '@/lib/prisma'
import { ApiError } from '@/utils/errors'
import { isUniqueConstraintError } from '@/lib/idempotency'

type StoredAnswer = { question_id: string; selected_option_index: number }

function formatCreatedQuiz(quiz: {
  id: string
  title: string
  timeLimitSeconds: number | null
  createdAt: Date
}) {
  return {
    id: quiz.id,
    title: quiz.title,
    time_limit_seconds: quiz.timeLimitSeconds,
    question_count: 0,
    participant_count: 0,
    created_at: quiz.createdAt.toISOString(),
  }
}

export class QuizService {
  static async getAllQuizzesPaginated(page: number = 1, perPage: number = 8) {
    const skip = (page - 1) * perPage

    const where = { isPublic: true }

    const [quizzes, total] = await Promise.all([
      prisma.quiz.findMany({
        where,
        skip,
        take: perPage,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          timeLimitSeconds: true,
          user: {
            select: { fullName: true,publicKey:true },
          },
          _count: {
            select: { questions: true },
          },
        },
      }),
      prisma.quiz.count({ where }),
    ])

    return {
      quizzes: quizzes.map((q) => ({
        id: q.id,
        title: q.title,
        time_limit_seconds: q.timeLimitSeconds,
        author_name: q.user.fullName,
        author_public_key: q.user.publicKey,  
        question_count: q._count.questions,
      })),
      pagination: {
        page,
        per_page: perPage,
        total,
        total_pages: Math.ceil(total / perPage),
      },
    }
  }

  static async createQuiz(
    userId: string,
    title: string,
    timeLimitSeconds?: number | null,
    idempotencyKey?: string
  ) {
    if (idempotencyKey) {
      const existing = await prisma.quiz.findUnique({ where: { idempotencyKey } })
      if (existing) {
        if (existing.userId !== userId) {
          throw new ApiError(409, 'Clé d\'idempotence déjà utilisée', 'IDEMPOTENCY_CONFLICT')
        }
        return formatCreatedQuiz(existing)
      }
    }

    try {
      const quiz = await prisma.quiz.create({
        data: {
          userId,
          title,
          timeLimitSeconds: timeLimitSeconds ?? null,
          ...(idempotencyKey && { idempotencyKey }),
        },
      })
      return formatCreatedQuiz(quiz)
    } catch (error) {
      if (idempotencyKey && isUniqueConstraintError(error)) {
        const existing = await prisma.quiz.findUnique({ where: { idempotencyKey } })
        if (existing) return formatCreatedQuiz(existing)
      }
      throw error
    }
  }

  static async importQuiz(
    userId: string,
    title: string,
    timeLimitSeconds: number | null | undefined,
    questions: {
      question_text: string
      type: 'mcq' | 'true_false' | 'poll'
      options: string[]
      correct_option_index?: number | null
    }[]
  ) {
    const quiz = await prisma.$transaction(async (tx) => {
      const created = await tx.quiz.create({
        data: {
          userId,
          title,
          timeLimitSeconds: timeLimitSeconds ?? null,
        },
      })

      await tx.question.createMany({
        data: questions.map((q, index) => ({
          quizId: created.id,
          questionText: q.question_text.trim(),
          type: q.type,
          options: q.type === 'true_false' ? ['Vrai', 'Faux'] : q.options.map((o) => o.trim()),
          correctOptionIndex: q.type === 'poll' ? null : (q.correct_option_index ?? null),
          orderIndex: index,
        })),
      })

      return created
    })

    return {
      id: quiz.id,
      title: quiz.title,
      time_limit_seconds: quiz.timeLimitSeconds,
      question_count: questions.length,
      created_at: quiz.createdAt.toISOString(),
    }
  }

  static async getUserQuizzes(userId: string) {
    const quizzes = await prisma.quiz.findMany({
      where: { userId },
      include: {
        questions: true,
        participants: true,
      },
      orderBy: { createdAt: 'desc' },
    })

    return quizzes.map((q) => ({
      id: q.id,
      title: q.title,
      time_limit_seconds: q.timeLimitSeconds,
      question_count: q.questions.length,
      participant_count: q.participants.length,
      created_at: q.createdAt.toISOString(),
      updated_at: q.updatedAt.toISOString(),
    }))
  }

  static async getQuizById(quizId: string, userId?: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: {
          orderBy: { orderIndex: 'asc' },
        },
        participants: true,
      },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (userId && quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas accès à ce quiz", 'FORBIDDEN')
    }

    return {
      id: quiz.id,
      title: quiz.title,
      time_limit_seconds: quiz.timeLimitSeconds,
      question_count: quiz.questions.length,
      participant_count: quiz.participants.length,
      created_at: quiz.createdAt.toISOString(),
      questions: quiz.questions.map((q) => ({
        id: q.id,
        question_text: q.questionText,
        type: q.type,
        options: q.options,
        correct_option_index: q.correctOptionIndex,
        order_index: q.orderIndex,
      })),
    }
  }

  static async getQuizForPlay(quizId: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: {
          orderBy: { orderIndex: 'asc' },
        },
        user: true,
      },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    return {
      id: quiz.id,
      title: quiz.title,
      time_limit_seconds: quiz.timeLimitSeconds,
      creator_name: quiz.user.fullName,
      questions: quiz.questions.map((q) => ({
        id: q.id,
        question_text: q.questionText,
        type: q.type,
        options: q.options,
      })),
    }
  }

  static async updateQuiz(quizId: string, userId: string, title: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de modifier ce quiz", 'FORBIDDEN')
    }

    const updated = await prisma.quiz.update({
      where: { id: quizId },
      data: { title },
    })

    return {
      id: updated.id,
      title: updated.title,
      updated_at: updated.updatedAt.toISOString(),
    }
  }

  static async deleteQuiz(quizId: string, userId: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de supprimer ce quiz", 'FORBIDDEN')
    }

    await prisma.quiz.delete({
      where: { id: quizId },
    })

    return { message: 'Quiz supprimé avec succès' }
  }

  static async getQuizStats(quizId: string, userId: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        participants: {
          orderBy: { score:'desc' },
        },
        questions: true,
      },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de voir les statistiques de ce quiz", 'FORBIDDEN')
    }

    // Calculate statistics (only graded questions count; polls are excluded)
    const participantCount = quiz.participants.length
    const gradableQuestions = quiz.questions.filter(
      (q) => q.type !== 'poll' && q.correctOptionIndex !== null
    )
    const totalScore = quiz.participants.reduce((sum, p) => sum + p.score, 0)
    const averageScore = participantCount > 0 ? totalScore / participantCount : 0
    const averagePercentage =
      participantCount > 0 && gradableQuestions.length > 0
        ? (totalScore / (participantCount * gradableQuestions.length)) * 100
        : 0

    // Find most missed question (graded questions only)
    let mostMissedQuestion = null
    if (gradableQuestions.length > 0) {
      const missedCounts = new Map<string, number>()
      const questionsMap = new Map(quiz.questions.map((q) => [q.id, q]))

      quiz.participants.forEach((p) => {
        const answers = Array.isArray(p.answers) ? (p.answers as unknown as StoredAnswer[]) : []
        answers.forEach((answer) => {
          const question = questionsMap.get(answer.question_id)
          if (
            question &&
            question.type !== 'poll' &&
            question.correctOptionIndex !== null &&
            answer.selected_option_index !== question.correctOptionIndex
          ) {
            missedCounts.set(question.id, (missedCounts.get(question.id) || 0) + 1)
          }
        })
      })

      let maxMissed = 0
      let mostMissedId: string | null = null
      missedCounts.forEach((count, qId) => {
        if (count > maxMissed) {
          maxMissed = count
          mostMissedId = qId
        }
      })

      if (mostMissedId) {
        const q = quiz.questions.find((q) => q.id === mostMissedId)
        if (q) {
          mostMissedQuestion = {
            id: q.id,
            question_text: q.questionText,
            miss_count: maxMissed,
          }
        }
      }
    }

    // Aggregate vote counts for poll questions
    const pollResults = quiz.questions
      .filter((q) => q.type === 'poll' || q.correctOptionIndex === null)
      .map((q) => {
        const options = q.options as string[]
        const votes = new Array(options.length).fill(0)
        let totalVotes = 0
        quiz.participants.forEach((p) => {
          const answers = Array.isArray(p.answers) ? (p.answers as unknown as StoredAnswer[]) : []
          answers.forEach((answer) => {
            if (
              answer.question_id === q.id &&
              typeof answer.selected_option_index === 'number' &&
              answer.selected_option_index >= 0 &&
              answer.selected_option_index < options.length
            ) {
              votes[answer.selected_option_index]++
              totalVotes++
            }
          })
        })
        return {
          question_id: q.id,
          question_text: q.questionText,
          options,
          votes,
          total_votes: totalVotes,
        }
      })

    return {
      quiz: {
        id: quiz.id,
        title: quiz.title,
      },
      participantCount,
      questionCount: quiz.questions.length,
      gradableCount: gradableQuestions.length,
      averageScore: Number(averageScore.toFixed(2)),
      averagePercentage: Number(averagePercentage.toFixed(2)),
      mostMissedQuestion,
      pollResults,
      participants: quiz.participants.map((p) => ({
        id: p.id,
        participant_name: p.participantName,
        score: p.score,
        total_questions: p.totalQuestions,
        duration_seconds: p.durationSeconds,
        time_expired: p.timeExpired,
        percentage:
          p.totalQuestions > 0
            ? Number(((p.score / p.totalQuestions) * 100).toFixed(2))
            : 0,
        completed_at: p.completedAt.toISOString(),
      })),
    }
  }

  static async getPublicQuizStats(quizId: string) {
    console.log("\n\nQuizId ",quizId);
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId, isPublic: true },
      include: {
        participants: {
          orderBy: { score: 'desc' },
          take: 5,
        },
        questions: true,
      },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    const participantCount = await prisma.participant.count({ where: { quizId } })
    const allParticipants = await prisma.participant.findMany({
      where: { quizId },
      select: { score: true, totalQuestions: true },
    })
    const gradableQuestions = quiz.questions.filter(
      (q) => q.type !== 'poll' && q.correctOptionIndex !== null
    )
    const totalScore = allParticipants.reduce((sum, p) => sum + p.score, 0)
    const averageScore = participantCount > 0 ? totalScore / participantCount : 0
    const averagePercentage =
      participantCount > 0 && gradableQuestions.length > 0
        ? (totalScore / (participantCount * gradableQuestions.length)) * 100
        : 0

    return {
      quiz: {
        id: quiz.id,
        title: quiz.title,
      },
      participantCount,
      questionCount: quiz.questions.length,
      gradableCount: gradableQuestions.length,
      averageScore: Number(averageScore.toFixed(2)),
      averagePercentage: Number(averagePercentage.toFixed(2)),
      top5: quiz.participants.map((p) => ({
        participant_name: p.participantName,
        score: p.score,
        total_questions: p.totalQuestions,
        duration_seconds: p.durationSeconds,
        time_expired: p.timeExpired,
        percentage:
          p.totalQuestions > 0
            ? Number(((p.score / p.totalQuestions) * 100).toFixed(2))
            : 0,
        completed_at: p.completedAt.toISOString(),
      })),
    }
  }

  static async getQuizParticipants(quizId: string, userId: string) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        participants: {
          orderBy: { completedAt: 'desc' },
        },
      },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (quiz.userId !== userId) {
      throw new ApiError(403, "Vous n'avez pas le droit de voir les participants de ce quiz", 'FORBIDDEN')
    }

    return {
      participants: quiz.participants.map((p) => ({
        id: p.id,
        participant_name: p.participantName,
        score: p.score,
        total_questions: p.totalQuestions,
        duration_seconds: p.durationSeconds,
        time_expired: p.timeExpired,
        percentage: Number(((p.score / p.totalQuestions) * 100).toFixed(2)),
        completed_at: p.completedAt.toISOString(),
      })),
    }
  }
}
