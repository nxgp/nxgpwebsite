import { z } from 'zod'

/**
 * The places résumé parsing may read from. `linkedin` is reserved for the LinkedIn
 * import planned in NXGP-26 (2.1). Nothing supplies LinkedIn material yet, so
 * parse-resume rejects any answer that cites it.
 */
export const RESUME_SOURCE_KINDS = ['resume_upload', 'github', 'linkedin'] as const
export type ResumeSourceKind = (typeof RESUME_SOURCE_KINDS)[number]

const source = z.enum(RESUME_SOURCE_KINDS)

/** A year and month, for example 2021-03. Null when the résumé does not say. */
const yearMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected a date as YYYY-MM')
  .nullable()

const sourced = <T extends z.ZodType>(value: T) =>
  z.object({ value, source }).strict().nullable()

/**
 * Application fields to prefill, each with the source it came from. The values are
 * text from the material, not checked as a real email, phone or URL: the application
 * form checks them, as it does anything typed by hand.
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
          startDate: yearMonth,
          endDate: yearMonth,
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
