import type { Meta, StoryObj } from '@storybook/react-vite'
import { SkipLink } from './SkipLink'

const meta: Meta<typeof SkipLink> = {
  title: 'Shells/SkipLink',
  component: SkipLink,
  parameters: { layout: 'fullscreen' },
}
export default meta

type Story = StoryObj<typeof SkipLink>

/** Press Tab: the link appears at the top left and jumps to the main region. */
export const Default: Story = {
  render: (args) => (
    <div className="relative min-h-40 bg-bg p-6">
      <SkipLink {...args} />
      <p className="m-0 mb-4 text-app-small text-ink-soft">Press Tab once to see the skip link.</p>
      <main id="content" tabIndex={-1} className="text-app-body text-ink">
        The main region.
      </main>
    </div>
  ),
}

export const CustomTarget: Story = {
  args: { targetId: 'results', children: 'Skip to results' },
  render: (args) => (
    <div className="relative min-h-40 bg-bg p-6">
      <SkipLink {...args} />
      <p className="m-0 mb-4 text-app-small text-ink-soft">Press Tab once to see the skip link.</p>
      <section id="results" tabIndex={-1} className="text-app-body text-ink">
        The results.
      </section>
    </div>
  ),
}
