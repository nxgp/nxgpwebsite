import { Notice } from '@nxgp/ui/states/Notice'

/** Says what on an Nx Ops page is real, and what really resets a person's changes. */
export function SampleNotice() {
  return (
    <Notice tone="info">
      Sample data. These people and records are invented. Your changes are kept only in this tab while you move between
      the list and a record. They reset when you reload the page or use any link in the Nx Ops menu, including Vetting and
      Nx Exchange.
    </Notice>
  )
}
