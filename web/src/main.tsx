import "@fontsource-variable/plus-jakarta-sans";
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/ledger.css'
import './styles/controls.css'
import './styles/charts.css'
import App from './App.tsx'
import { observeDemoSize } from './lib/demo-embed'

if (import.meta.env.MODE === 'pages-demo') observeDemoSize()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
