// Primer inicio de sesión: recibe el código de autorización de Google (popup),
// lo cambia por tokens, guarda el refresh token en la cookie y devuelve el
// access token a la página.

import { guardarSesion, pedirAGoogle, validar } from '../_sesion.js'

export default async function handler(req, res) {
  if (!validar(req, res)) return
  const code = req.body?.code
  if (!code) return res.status(400).json({ error: 'sin_codigo' })
  const { ok, datos } = await pedirAGoogle({ code, grant_type: 'authorization_code', redirect_uri: 'postmessage' })
  if (!ok || !datos.access_token) {
    return res.status(401).json({ error: datos.error || 'google', detalle: datos.error_description })
  }
  if (datos.refresh_token) guardarSesion(res, datos.refresh_token)
  res.status(200).json({
    access_token: datos.access_token,
    expires_in: datos.expires_in ?? 3600,
    sesion: !!datos.refresh_token,
  })
}
