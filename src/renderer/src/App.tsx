import { lazy, Suspense } from 'react'
import { AccountSignIn } from './onboarding/AccountSignIn'

const Spaces = lazy(() => import('./spaces/Spaces').then(({ Spaces }) => ({ default: Spaces })))

const platform = navigator.platform.startsWith('Mac')
  ? 'mac'
  : navigator.platform.startsWith('Win')
    ? 'win'
    : 'other'

function App(): React.JSX.Element {
  const workspace = (
    <Suspense fallback={null}>
      <Spaces />
    </Suspense>
  )
  return (
    <div className="app-shell" data-platform={platform}>
      <AccountSignIn>{workspace}</AccountSignIn>
    </div>
  )
}

export default App
