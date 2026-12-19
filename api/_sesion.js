// Utilidades compartidas por las funciones de /api/google: intercambio con
// Google y la cookie cifrada que guarda el refresh token.
//
// El refresh token vive solo en una cookie httpOnly (el JavaScript de la página
// no la puede leer) y va cifrado con AES-256-GCM usando una llave derivada del
// client secret. Así la sesión dura meses sin volver a pasar por Google.

import crypto from 'node:crypto'

export const CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID ||
  process.env.VITE_GOOGLE_CLIENT_ID ||
  '877190936336-434c0sdmvce0g13vhjuhpcdkhf48fc7q.apps.googleusercontent.com'
export const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || ''

const COOKIE = 'pc_sesion'
const DURACION_S = 60 * 60 * 24 * 365 // un año; Google la invalida si se revoca

function llave() {
  return crypto.createHash('sha256').update(`pendientes-casta:${CLIENT_SECRET}`).digest()
}

function cifrar(texto) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', llave(), iv)
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), datos]).toString('base64url')
}

function descifrar(valor) {
  try {
    const b = Buffer.from(valor, 'base64url')
    const d = crypto.createDecipheriv('aes-256-gcm', llave(), b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
  } catch {
    return null
  }
}

export function leerSesion(req) {
  const cookies = Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter(([k, v]) => k && v),
  )
  return cookies[COOKIE] ? descifrar(cookies[COOKIE]) : null
}

export function guardarSesion(res, refreshToken) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${cifrar(refreshToken)}; Path=/api/google; Max-Age=${DURACION_S}; HttpOnly; Secure; SameSite=Strict`,
  )
}

export function borrarSesion(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/api/google; Max-Age=0; HttpOnly; Secure; SameSite=Strict`)
}

export async function pedirAGoogle(parametros) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...parametros }),
  })
  return { ok: r.ok, datos: await r.json().catch(() => ({})) }
}

// Respuestas comunes. 501 = el servidor no tiene client secret configurado:
// la app usa entonces el inicio de sesión anterior (token de 1 hora).
export function validar(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'metodo' })
    return false
  }
  if (!CLIENT_SECRET) {
    res.status(501).json({ error: 'sin_configurar' })
    return false
  }
  return true
}
