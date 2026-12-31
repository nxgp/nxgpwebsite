import { Avatar } from '@nxgp/ui/basic/Avatar'
import { Chip } from '@nxgp/ui/basic/Chip'
import { TierBadge } from '@nxgp/ui/basic/TierBadge'
import { shortlist } from './content'

// Invented people, labeled as an example twice: the chip and the note.
export function ExampleShortlist() {
  return (
    <aside aria-labelledby="example-shortlist" className="chamfer-tr min-w-0 bg-bg text-ink">
      <div className="flex items-center justify-between gap-3 border-b border-line py-4 pr-8 pl-6">
        <h2 id="example-shortlist" className="label-app m-0 text-accent">
          {shortlist.heading}
        </h2>
        <Chip label={shortlist.chip} />
      </div>
      <ul className="m-0 list-none p-0">
        {shortlist.people.map((person) => (
          <li
            key={person.name}
            className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 border-b border-line px-6 py-4"
          >
            <Avatar name={person.name} decorative />
            <div className="min-w-0">
              <p className="m-0 text-app-small font-medium text-navy">{person.name}</p>
              <p className="m-0 text-app-caption text-muted">{person.role}</p>
            </div>
            <TierBadge tier={person.tier} />
          </li>
        ))}
      </ul>
      <p className="m-0 px-6 py-4 text-app-small text-ink-soft">{shortlist.note}</p>
    </aside>
  )
}
