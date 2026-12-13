import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveUiLanguage, setLanguage } from '../../shared/i18n'
import App from './App'

document.documentElement.dataset.platform = window.api.platform

// the interface language before the first paint, so it does not start in English and switch
void window.api
  .getSettings()
  .catch(() => null)
  .then((s) => {
    const lang = resolveUiLanguage(s?.uiLanguage, window.api.systemLanguages)
    setLanguage(lang)
    document.documentElement.lang = lang
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>
    )
  })
