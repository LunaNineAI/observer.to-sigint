import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import { App } from './App'
import { captureDemoQuery } from './demo'
import { installTracker } from './analytics'
import { LegalGate } from './LegalGate'
import { installOutputLog } from './sessionLog'
import './styles.css'

installOutputLog()

captureDemoQuery()
installTracker()

function Root() {
  return (
    <LegalGate>
      <App />
    </LegalGate>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
