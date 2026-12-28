import { Outlet, createFileRoute } from '@tanstack/react-router'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'

export const Route = createFileRoute('/email')({
  component: () => (
    <FeatureGate feature="email">
      <AppShell>
        <header className="nx-page-header nx-animate-in">
          <div>
            <h1 className="font-display">Email</h1>
            <p>Write with AI or edit the HTML, preview it, then send a test and mail your clients.</p>
          </div>
        </header>
        <Outlet />
      </AppShell>
    </FeatureGate>
  ),
})
