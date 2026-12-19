// Renovación silenciosa: con el refresh token de la cookie pide un access
// token nuevo a Google. No necesita ventana ni toque.

import { borrarSesion, leerSesion, pedirAGoogle, validar } from '../_sesion.js'

export default async function handler(req, res) {
  if (!validar(req, res)) return
  const refreshToken = leerSesion(req)
  if (!refreshToken) return res.status(401).json({ error: 'sin_sesion' })
  const { ok, datos } = await pedirAGoogle({ refresh_token: refreshToken, grant_type: 'refresh_token' })
  if (!ok || !datos.access_token) {
    // invalid_grant = se revocó o venció: hay que volver a entrar.
    if (datos.error === 'invalid_grant') borrarSesion(res)
    return res.status(401).json({ error: datos.error || 'google' })
  }
  res.status(200).json({ access_token: datos.access_token, expires_in: datos.expires_in ?? 3600 })
}
