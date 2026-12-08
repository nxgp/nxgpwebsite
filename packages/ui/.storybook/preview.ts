import './preview.css'
import type { Preview } from '@storybook/react-vite'

// The app is fluid from 360 to 1440 px, so the toolbar offers those widths.
const viewports = {
  w360: { name: '360 px', styles: { width: '360px', height: '800px' }, type: 'mobile' },
  w768: { name: '768 px', styles: { width: '768px', height: '1024px' }, type: 'tablet' },
  w1024: { name: '1024 px', styles: { width: '1024px', height: '768px' }, type: 'desktop' },
  w1440: { name: '1440 px', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
} as const

const preview: Preview = {
  parameters: { layout: 'padded', viewport: { options: viewports } },
}

export default preview
