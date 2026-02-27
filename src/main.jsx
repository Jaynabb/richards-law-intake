import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import IntakeCommandCenter from './IntakeCommandCenter'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <IntakeCommandCenter />
  </StrictMode>,
)
