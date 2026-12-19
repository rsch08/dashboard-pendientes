// Inicio de sesión con Google.
//
// Modo normal (con el servidor configurado): la primera vez se abre la ventana
// de Google (flujo de "código"), el servidor de Vercel guarda un refresh token
// en una cookie httpOnly y desde entonces la app renueva el acceso sola, sin
// ventanas, cada vez que se abre. Solo hay que volver a entrar si se revoca el
// permiso en la cuenta de Google.
//
// Modo de respaldo (si el servidor no tiene GOOGLE_CLIENT_SECRET): el modelo de
// token de siempre, que dura ~1 hora y se renueva con un toque.

import { GOOGLE_CLIENT_ID, GOOGLE_SCOPES } from './config.js'

const CLAVE = 'pendientes-casta.token'
const MARGEN_MS = 60_000

let scriptPromesa
// undefined = no sabemos aún; true/false = el servidor tiene (o no) sesión larga
let servidorListo

export function cargarScript() {
  scriptPromesa ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve()
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      scriptPromesa = undefined
      reject(new Error('No se pudo cargar el inicio de sesión de Google. ¿Hay conexión?'))
    }
    document.head.appendChild(s)
  })
  return scriptPromesa
}

export function tokenGuardado() {
  try {
    const t = JSON.parse(localStorage.getItem(CLAVE) ?? 'null')
    if (t && t.vence - MARGEN_MS > Date.now()) return t.token
  } catch {
    // almacenamiento no disponible
  }
  return undefined
}

function guardarToken(token, segundos) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify({ token, vence: Date.now() + segundos * 1000 }))
  } catch {
    // sin almacenamiento, el token vive solo en esta sesión
  }
}

export function olvidarToken() {
  try {
    localStorage.removeItem(CLAVE)
  } catch {
    // nada que borrar
  }
}

async function llamarServidor(ruta, cuerpo) {
  const r = await fetch(`/api/google/${ruta}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo ?? {}),
  })
  // 404 en desarrollo local (vite no sirve /api) o 501 sin secreto: modo respaldo.
  if (r.status === 501 || r.status === 404) {
    servidorListo = false
    return null
  }
  servidorListo = true
  const datos = await r.json().catch(() => ({}))
  if (!r.ok || !datos.access_token) return null
  guardarToken(datos.access_token, datos.expires_in ?? 3600)
  return datos.access_token
}

// Sin ventana ni toque: usa la cookie de sesión. Devuelve undefined si no hay.
export async function renovarSilencioso() {
  const guardado = tokenGuardado()
  if (guardado) return guardado
  if (servidorListo === false) return undefined
  try {
    return (await llamarServidor('renovar')) ?? undefined
  } catch {
    return undefined
  }
}

function ventanaCodigo() {
  return new Promise((resolve, reject) => {
    const cliente = window.google.accounts.oauth2.initCodeClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: GOOGLE_SCOPES,
      ux_mode: 'popup',
      // "consent" garantiza que Google entregue el refresh token. Solo pasa
      // una vez: después la sesión se renueva sola.
      prompt: 'consent',
      callback: async (r) => {
        if (r.error || !r.code) return reject(new Error(r.error_description || r.error || 'Google no entregó el permiso'))
        try {
          const token = await llamarServidor('token', { code: r.code })
          if (token) resolve(token)
          else reject(new Error('No se pudo completar el inicio de sesión con Google'))
        } catch (e) {
          reject(e)
        }
      },
      error_callback: (e) => reject(errorVentana(e)),
    })
    cliente.requestCode()
  })
}

function ventanaToken() {
  return new Promise((resolve, reject) => {
    const cliente = window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: GOOGLE_SCOPES,
      callback: (r) => {
        if (r.error || !r.access_token) {
          return reject(new Error(r.error_description || r.error || 'Google no entregó el permiso'))
        }
        guardarToken(r.access_token, r.expires_in ?? 3600)
        resolve(r.access_token)
      },
      error_callback: (e) => reject(errorVentana(e)),
    })
    cliente.requestAccessToken({ prompt: '' })
  })
}

function errorVentana(e) {
  return new Error(
    e.type === 'popup_closed' ? 'Se cerró la ventana de Google sin dar permiso' : e.message || `Error de Google: ${e.type}`,
  )
}

// Para un toque: intenta en silencio y, si no hay sesión, abre la ventana.
export async function obtenerToken() {
  const silencioso = await renovarSilencioso()
  if (silencioso) return silencioso
  await cargarScript()
  return servidorListo ? ventanaCodigo() : ventanaToken()
}
