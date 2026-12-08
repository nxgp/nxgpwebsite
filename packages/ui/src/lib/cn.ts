export type ClassValue = string | false | null | undefined

/** Join class names, skipping falsy values. No conflict merging: components own their classes. */
export function cn(...classes: ClassValue[]): string {
  return classes.filter(Boolean).join(' ')
}
