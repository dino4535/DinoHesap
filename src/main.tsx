import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './style.css'
import './nakit.css'
import './iptal.css'
import './telefon.css'
import { ErrorBoundary } from './components/ErrorBoundary'
import { installAuthFetch } from './data/authFetch'

installAuthFetch()

ReactDOM.createRoot(document.getElementById('app')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)
