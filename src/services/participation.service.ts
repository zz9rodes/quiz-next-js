import { prisma } from '@/lib/prisma'
import { ApiError } from '@/utils/errors'
import { isUniqueConstraintError } from '@/lib/idempotency'

export type ParticipationAnswer = {
  question_id: string
  selected_option_index: number
}

export type ParticipationResult = {
  question_id: string
  question_text: string
  type: string | null
  selected_option_index: number
  correct_option_index: number | null
  is_correct: boolean | null
  options: unknown
}

type QuestionRow = {
  id: string
  questionText: string
  type: string
  options: unknown
  correctOptionIndex: number | null
}

type ParticipantRow = {
  id: string
  participantName: string
  score: number
  totalQuestions: number
  durationSeconds: number | null
  timeExpired: boolean
  completedAt: Date
  answers: unknown
}

function formatSubmittedParticipation(
  participation: ParticipantRow,
  quizId: string,
  results: ParticipationResult[]
) {
  const percentage =
    participation.totalQuestions > 0
      ? Number(((participation.score / participation.totalQuestions) * 100).toFixed(2))
      : 0

  return {
    id: participation.id,
    quiz_id: quizId,
    participant_name: participation.participantName,
    score: participation.score,
    total_questions: participation.totalQuestions,
    percentage,
    duration_seconds: participation.durationSeconds,
    time_expired: participation.timeExpired,
    completed_at: participation.completedAt.toISOString(),
    results,
  }
}

export class ParticipationService {
  static buildResultsFromAnswers(
    questions: QuestionRow[],
    answers: ParticipationAnswer[]
  ): ParticipationResult[] {
    const questionsMap = new Map(questions.map((q) => [q.id, q]))
    const results: ParticipationResult[] = []

    answers.forEach((answer) => {
      const question = questionsMap.get(answer.question_id)
      if (!question) return
      const isPoll = question.type === 'poll' || question.correctOptionIndex === null
      results.push({
        question_id: question.id,
        question_text: question.questionText,
        type: question.type,
        selected_option_index: answer.selected_option_index,
        correct_option_index: question.correctOptionIndex,
        is_correct: isPoll ? null : question.correctOptionIndex === answer.selected_option_index,
        options: question.options,
      })
    })

    return results
  }

  static async submitParticipation(
    quizId: string,
    participantName: string,
    answers: ParticipationAnswer[],
    durationSeconds?: number | null,
    idempotencyKey?: string
  ) {
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: {
          orderBy: { orderIndex: 'asc' },
        },
      },
    })

    if (!quiz) {
      throw new ApiError(404, 'Quiz non trouvé', 'NOT_FOUND')
    }

    if (idempotencyKey) {
      const existing = await prisma.participant.findUnique({ where: { idempotencyKey } })
      if (existing) {
        if (existing.quizId !== quizId) {
          throw new ApiError(409, 'Clé d\'idempotence déjà utilisée', 'IDEMPOTENCY_CONFLICT')
        }
        const storedAnswers = Array.isArray(existing.answers)
          ? (existing.answers as unknown as ParticipationAnswer[])
          : []
        return formatSubmittedParticipation(
          existing,
          quiz.id,
          ParticipationService.buildResultsFromAnswers(quiz.questions, storedAnswers)
        )
      }
    }

    // Calculate score (poll questions are not graded)
    let score = 0
    const results: ParticipationResult[] = []
    const processedAnswers: ParticipationAnswer[] = []

    const questionsMap = new Map(quiz.questions.map((q) => [q.id, q]))

    answers.forEach((answer) => {
      const question = questionsMap.get(answer.question_id)

      if (question) {
        const isPoll = question.type === 'poll' || question.correctOptionIndex === null
        let isCorrect: boolean | null = null

        if (!isPoll) {
          isCorrect = question.correctOptionIndex === answer.selected_option_index
          if (isCorrect) {
            score++
          }
        }

        results.push({
          question_id: question.id,
          question_text: question.questionText,
          type: question.type,
          selected_option_index: answer.selected_option_index,
          correct_option_index: question.correctOptionIndex,
          is_correct: isCorrect,
          options: question.options,
        })

        processedAnswers.push({
          question_id: question.id,
          selected_option_index: answer.selected_option_index,
        })
      }
    })

    // Only graded (non-poll) questions count toward the score
    const totalQuestions = quiz.questions.filter(
      (q) => q.type !== 'poll' && q.correctOptionIndex !== null
    ).length

    const normalizedDuration =
      typeof durationSeconds === 'number' ? Math.max(0, Math.round(durationSeconds)) : null
    const timeExpired =
      quiz.timeLimitSeconds !== null &&
      normalizedDuration !== null &&
      normalizedDuration >= quiz.timeLimitSeconds

    let participation
    try {
      participation = await prisma.participant.create({
        data: {
          quizId: quiz.id,
          participantName,
          score,
          totalQuestions,
          answers: processedAnswers,
          durationSeconds: normalizedDuration,
          timeExpired,
          ...(idempotencyKey && { idempotencyKey }),
        },
      })
    } catch (error) {
      if (idempotencyKey && isUniqueConstraintError(error)) {
        const existing = await prisma.participant.findUnique({ where: { idempotencyKey } })
        if (existing) {
          const storedAnswers = Array.isArray(existing.answers)
            ? (existing.answers as unknown as ParticipationAnswer[])
            : []
          return formatSubmittedParticipation(
            existing,
            quiz.id,
            ParticipationService.buildResultsFromAnswers(quiz.questions, storedAnswers)
          )
        }
      }
      throw error
    }

    return formatSubmittedParticipation(participation, quiz.id, results)
  }

  static async getParticipation(participationId: string) {
    const participation = await prisma.participant.findUnique({
      where: { id: participationId },
      include: {
        quiz: {
          include: {
            questions: {
              orderBy: { orderIndex: 'asc' },
            },
          },
        },
      },
    })

    if (!participation) {
      throw new ApiError(404, 'Participation non trouvée', 'NOT_FOUND')
    }

    const questionsMap = new Map(
      participation.quiz.questions.map((q) => [q.id, q])
    )
    const results: ParticipationResult[] = []

    if (Array.isArray(participation.answers)) {
      const answers = participation.answers as unknown as ParticipationAnswer[]
      answers.forEach((answer) => {
        const question = questionsMap.get(answer.question_id)
        if (question) {
          const isPoll = question.type === 'poll' || question.correctOptionIndex === null
          results.push({
            question_id: question.id,
            question_text: question.questionText,
            type: question.type,
            selected_option_index: answer.selected_option_index,
            correct_option_index: question.correctOptionIndex,
            is_correct: isPoll ? null : question.correctOptionIndex === answer.selected_option_index,
            options: question.options,
          })
        }
      })
    }

    const percentage =
      participation.totalQuestions > 0
        ? Number(((participation.score / participation.totalQuestions) * 100).toFixed(2))
        : 0

    return {
      id: participation.id,
      quiz_title: participation.quiz.title,
      participant_name: participation.participantName,
      score: participation.score,
      total_questions: participation.totalQuestions,
      percentage,
      duration_seconds: participation.durationSeconds,
      time_expired: participation.timeExpired,
      completed_at: participation.completedAt.toISOString(),
      results,
    }
  }

  static async getParticipationDetails(participationId: string, userId: string) {
    const participation = await prisma.participant.findUnique({
      where: { id: participationId },
      include: {
        quiz: {
          include: {
            questions: {
              orderBy: { orderIndex: 'asc' },
            },
          },
        },
      },
    })

    if (!participation) {
      throw new ApiError(404, 'Participation non trouvée', 'NOT_FOUND')
    }

    // Check ownership
    if (participation.quiz.userId !== userId) {
      throw new ApiError(
        403,
        "Vous n'avez pas le droit de voir les détails de cette participation",
        'FORBIDDEN'
      )
    }

    const questionsMap = new Map(
      participation.quiz.questions.map((q) => [q.id, q])
    )
    const results: ParticipationResult[] = []

    if (Array.isArray(participation.answers)) {
      const answers = participation.answers as unknown as ParticipationAnswer[]
      answers.forEach((answer) => {
        const question = questionsMap.get(answer.question_id)
        if (question) {
          const isPoll = question.type === 'poll' || question.correctOptionIndex === null
          results.push({
            question_id: question.id,
            question_text: question.questionText,
            type: question.type,
            selected_option_index: answer.selected_option_index,
            correct_option_index: question.correctOptionIndex,
            is_correct: isPoll ? null : question.correctOptionIndex === answer.selected_option_index,
            options: question.options,
          })
        }
      })
    }

    const percentage =
      participation.totalQuestions > 0
        ? Number(((participation.score / participation.totalQuestions) * 100).toFixed(2))
        : 0

    return {
      id: participation.id,
      quiz_title: participation.quiz.title,
      participant_name: participation.participantName,
      score: participation.score,
      total_questions: participation.totalQuestions,
      percentage,
      duration_seconds: participation.durationSeconds,
      time_expired: participation.timeExpired,
      completed_at: participation.completedAt.toISOString(),
      results,
    }
  }
}
