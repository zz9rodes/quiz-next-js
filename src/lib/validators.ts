import { z } from 'zod'

// Auth Validators
export const signupValidator = z.object({
  email: z.string().email('Email invalide'),
  password: z.string().min(6, 'Le mot de passe doit faire au moins 6 caractères'),
  display_name: z.string().min(2, 'Le nom doit faire au moins 2 caractères').max(100),
})

export const loginValidator = z.object({
  email: z.string().email('Email invalide'),
  password: z.string().min(1, 'Mot de passe requis'),
})

export const updateProfileValidator = z.object({
  display_name: z.string().min(2).max(100).optional(),
  avatar: z.string().url().max(500).optional(),
})

// Quiz Validators
export const createQuizValidator = z.object({
  title: z.string().min(3, 'Le titre doit faire au moins 3 caractères').max(255),
  time_limit_seconds: z.number().int().min(10, 'La durée minimale est de 10 secondes').max(3600, 'La durée maximale est de 60 minutes').nullable().optional(),
})

export const updateQuizValidator = z.object({
  title: z.string().min(3).max(255).optional(),
})

// Question Validators
export const questionTypeSchema = z.enum(['mcq', 'true_false', 'poll'])

export const createQuestionValidator = z
  .object({
    question_text: z.string().min(5, 'La question doit faire au moins 5 caractères').max(500),
    type: questionTypeSchema.optional().default('mcq'),
    options: z.array(z.string().min(1).max(200)).min(2).max(4),
    correct_option_index: z.number().int().min(0).max(3, 'Index entre 0 et 3').nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'mcq') {
      if (data.options.length !== 4) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Il faut exactement 4 options' })
      }
      if (data.correct_option_index === null || data.correct_option_index === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'La bonne réponse est requise' })
      }
    } else if (data.type === 'true_false') {
      if (data.options.length !== 2) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Il faut exactement 2 options (Vrai / Faux)' })
      }
      if (data.correct_option_index === null || data.correct_option_index === undefined || data.correct_option_index > 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'La bonne réponse doit être Vrai (0) ou Faux (1)' })
      }
    } else {
      // poll: no correct answer allowed
      if (data.correct_option_index !== null && data.correct_option_index !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'Un sondage n\'a pas de bonne réponse' })
      }
    }
  })

export const updateQuestionValidator = z
  .object({
    question_text: z.string().min(5).max(500).optional(),
    type: questionTypeSchema.optional(),
    options: z.array(z.string().min(1).max(200)).min(2).max(4).optional(),
    correct_option_index: z.number().int().min(0).max(3).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'poll' && data.correct_option_index !== null && data.correct_option_index !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'Un sondage n\'a pas de bonne réponse' })
    }
    if (data.type === 'mcq') {
      if (data.correct_option_index === null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'La bonne réponse est requise' })
      }
      if (
        data.options &&
        data.correct_option_index !== null &&
        data.correct_option_index !== undefined &&
        data.correct_option_index >= data.options.length
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'Index de bonne réponse invalide' })
      }
    }
    if (data.type === 'true_false' && data.correct_option_index !== undefined && data.correct_option_index !== null && data.correct_option_index > 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['correct_option_index'], message: 'Index invalide pour Vrai/Faux' })
    }
    if (data.options && data.type === 'mcq' && data.options.length !== 4) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Il faut exactement 4 options' })
    }
    if (data.options && data.type === 'true_false' && data.options.length !== 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Il faut exactement 2 options' })
    }
  })

// Participation Validators
export const participateValidator = z.object({
  participant_name: z.string().min(2, 'Le nom doit faire au moins 2 caractères').max(100),
  answers: z.array(
    z.object({
      question_id: z.string(),
      selected_option_index: z.number().min(0).max(3),
    })
  ),
  duration_seconds: z.number().int().min(0).max(86400).nullable().optional(),
})

// Message Validators
export const createMessageValidator = z.object({
  content: z.string().min(1, 'Le message ne peut pas être vide').max(1000),
})

export type SignupInput = z.infer<typeof signupValidator>
export type LoginInput = z.infer<typeof loginValidator>
export type UpdateProfileInput = z.infer<typeof updateProfileValidator>
export type CreateQuizInput = z.infer<typeof createQuizValidator>
export type UpdateQuizInput = z.infer<typeof updateQuizValidator>
export type CreateQuestionInput = z.infer<typeof createQuestionValidator>
export type UpdateQuestionInput = z.infer<typeof updateQuestionValidator>
export type ParticipateInput = z.infer<typeof participateValidator>
export type CreateMessageInput = z.infer<typeof createMessageValidator>
