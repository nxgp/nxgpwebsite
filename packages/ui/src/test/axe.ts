import axe from 'axe-core'

/**
 * Run axe-core on a rendered container and throw a readable list if anything is wrong.
 * The `color-contrast` rule is off because jsdom cannot compute layout or colours;
 * the token pairs are contrast-checked, and the Storybook a11y addon can check contrast in a real
 * browser (it reports in its panel; it does not fail the build).
 */
export async function expectNoAxeViolations(container: Element): Promise<void> {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
  if (results.violations.length === 0) return
  const lines = results.violations.map((v) => {
    const targets = v.nodes.map((n) => `    ${n.target.join(' ')}`).join('\n')
    return `- ${v.id} (${v.impact ?? 'unknown'}): ${v.help}\n${targets}`
  })
  throw new Error(`axe found ${results.violations.length} violation(s):\n${lines.join('\n')}`)
}
