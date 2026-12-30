/// <reference types="vite/client" />
import type { ReactNode } from 'react'
import {
  Outlet,
  createRootRoute,
  HeadContent,
  Scripts,
} from '@tanstack/react-router'
import { AssistantSessionProvider } from '~/components/AssistantSession'
import { BinProvider } from '~/components/BinProvider'
import { DeskProvider } from '~/components/DeskProvider'
import { FeaturesProvider } from '~/components/FeaturesProvider'
import { LOOK_SCRIPT } from '~/lib/look'
import appCss from '../styles/app.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      {
        title: 'NotioX Front Desk',
      },
      {
        name: 'description',
        content:
          'Owner console for coaches, ADHD trainers, clinicians, and UGC creators — separate from the NotioX client app.',
      },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&family=Libre+Franklin:wght@500;600;700&display=swap',
      },
    ],
  }),
  component: RootComponent,
})

function RootComponent() {
  return (
    <RootDocument>
      <FeaturesProvider>
        <DeskProvider>
          <BinProvider>
            <AssistantSessionProvider>
              <Outlet />
            </AssistantSessionProvider>
          </BinProvider>
        </DeskProvider>
      </FeaturesProvider>
    </RootDocument>
  )
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The script below sets the saved look on <html> before React starts.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
