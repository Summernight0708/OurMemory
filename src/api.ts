export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export const sessionExpired = 'ourmemory-session-expired'

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...options })
  if (!response.ok) {
    if (response.status === 401 && !['/api/me', '/api/auth/login', '/api/auth/logout'].includes(path)) {
      window.dispatchEvent(new Event(sessionExpired))
    }
    const payload = await response.json().catch(() => null)
    throw new ApiError(response.status, payload?.message || '请求失败，请重试。')
  }
  return response.json() as Promise<T>
}

export function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}
