import { NextRequest } from 'next/server'
import { verifyAuthToken } from '@/middleware/auth'
import { createdResponse } from '@/lib/response'
import { handleError } from '@/utils/errors'
import { importQuizValidator } from '@/lib/validators'
import { QuizService } from '@/services/quiz.service'

export async function POST(request: NextRequest) {
  try {
    const authResult = verifyAuthToken(request)
    if (authResult.error) return authResult.error
    const { payload } = authResult

    const body = await request.json()
    const validated = importQuizValidator.parse(body)

    const quiz = await QuizService.importQuiz(
      payload!.userId,
      validated.title,
      validated.time_limit_seconds,
      validated.questions
    )

    return createdResponse({ quiz }, 'Quiz importé avec succès')
  } catch (error) {
    return handleError(error)
  }
}
