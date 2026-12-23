import { clearSessionUser, loadSessionUser } from './local'

const LOGIN_PATH = '/api/auth/login'

function apiPathOf(input: RequestInfo | URL): string | null {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  try {
    const url = new URL(raw, window.location.origin)
    if (url.origin !== window.location.origin) return null
    return url.pathname.startsWith('/api/') ? url.pathname : null
  } catch {
    return null
  }
}

/**
 * Uygulamadaki tüm `/api` isteklerine oturum token'ını ekler. Sunucu token'ı
 * reddederse (401) oturum kapatılır ve giriş ekranına dönülür.
 */
export function installAuthFetch() {
  const originalFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = apiPathOf(input)
    if (!path || path === LOGIN_PATH) return originalFetch(input, init)

    const session = loadSessionUser()
    let nextInit = init
    if (session?.token) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      headers.set('Authorization', `Bearer ${session.token}`)
      nextInit = { ...init, headers }
    }

    const res = await originalFetch(input, nextInit)
    if (res.status === 401 && session) {
      clearSessionUser()
      window.location.reload()
    }
    return res
  }
}
