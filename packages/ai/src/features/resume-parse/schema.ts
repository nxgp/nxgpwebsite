import { z } from 'zod'

/** The only places résumé parsing may read from. LinkedIn is deliberately absent. */
export const RESUME_SOURCE_KINDS = ['resume_upload', 'github'] as const
export type ResumeSourceKind = (typeof RESUME_SOURCE_KINDS)[number]

const source = z.enum(RESUME_SOURCE_KINDS)

const sourced = <T extends z.ZodType>(value: T) =>
  z.object({ value, source }).strict().nullable()

/**
 * Application fields to prefill, each with the source it came from.
 *
 * The schema is strict and has no score, rating, ranking, tier or decision
 * field: parsing cannot screen or reject anyone, and a model that adds such a
 * field makes the call fail.
 */
export const resumePrefillSchema = z
  .object({
    fullName: sourced(z.string().min(1)),
    email: sourced(z.string().min(1)),
    phone: sourced(z.string().min(1)),
    location: sourced(z.string().min(1)),
    headline: sourced(z.string().min(1)),
    githubUrl: sourced(z.string().min(1)),
    skills: z.array(z.object({ name: z.string().min(1), source }).strict()),
    experience: z.array(
      z
        .object({
          company: z.string().min(1),
          title: z.string().min(1),
          startDate: z.string().nullable(),
          endDate: z.string().nullable(),
          summary: z.string().nullable(),
          source,
        })
        .strict(),
    ),
    education: z.array(
      z
        .object({
          institution: z.string().min(1),
          credential: z.string().nullable(),
          source,
        })
        .strict(),
    ),
  })
  .strict()

export type ResumePrefill = z.infer<typeof resumePrefillSchema>
