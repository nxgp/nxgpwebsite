import { AINote } from '@nxgp/ui/assistant/AINote'
import { sectionHeading } from './styles'

/** Static sample text, labelled as AI text that decides nothing. No model is called. */
export function AISummary({ text }: { text: string | undefined }) {
  if (!text) return null
  return (
    <section className="flex flex-col gap-3">
      <h2 className={sectionHeading}>AI summary</h2>
      <AINote
        variant="panel"
        label="Evidence summary · sample Scout text · not a decision"
        footer="Example text written by hand for this preview. No AI was used."
      >
        {text}
      </AINote>
    </section>
  )
}
