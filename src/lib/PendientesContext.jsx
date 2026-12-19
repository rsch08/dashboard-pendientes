// Estado global: los datos de pendientes.json, la conexión con Drive y la
// cola de escrituras. La última copia leída se guarda en localStorage para
// mostrar los pendientes al instante (y sin conexión) aunque no haya token.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { cargarScript, obtenerToken, olvidarToken, renovarSilencioso, tokenGuardado } from './auth.js'
import { ErrorDrive, escribirJson, leerJson, respaldarSiHaceFalta, ubicarDatos } from './drive.js'
import { normalizar } from './datos.js'

const CLAVE_CACHE = 'pendientes-casta.cache'
const Ctx = createContext(null)

function leerCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CLAVE_CACHE) ?? 'null')
    return c ? normalizar(c) : null
  } catch {
    return null
  }
}

function guardarCache(datos) {
  try {
    localStorage.setItem(CLAVE_CACHE, JSON.stringify(datos))
  } catch {
    // sin almacenamiento
  }
}

export function PendientesProvider({ children }) {
  const [datos, setDatos] = useState(leerCache)
  // estado: 'desconectado' | 'cargando' | 'listo' | 'guardando' | 'error'
  const [estado, setEstado] = useState('cargando')
  const [error, setError] = useState(null)
  const cola = useRef(Promise.resolve())
  const confirmados = useRef(datos)
  // Escrituras en curso. Mientras haya alguna, una lectura de Drive no debe
  // reemplazar lo que se ve: traería la copia de antes del cambio y el check
  // "se quitaría solo".
  const pendientes = useRef([])

  // Lo que se ve = lo confirmado en Drive + los cambios que aún se guardan.
  const mostrar = useCallback(() => {
    const base = confirmados.current
    setDatos(base ? pendientes.current.reduce((d, op) => op(d), base) : base)
  }, [])

  const aplicar = useCallback(
    (nuevos) => {
      // Nunca retroceder a una versión más vieja que la ya confirmada.
      if (confirmados.current && nuevos.version < confirmados.current.version) return
      confirmados.current = nuevos
      guardarCache(nuevos)
      mostrar()
    },
    [mostrar],
  )

  const manejarError = useCallback((e) => {
    if (e instanceof ErrorDrive && e.estado === 401) {
      olvidarToken()
      setEstado('desconectado')
      setError(null)
    } else {
      setEstado('error')
      setError(e.message)
    }
  }, [])

  const sincronizar = useCallback(
    async ({ interactivo = false } = {}) => {
      if (pendientes.current.length > 0) return // al terminar de guardar ya queda al día
      setEstado('cargando')
      setError(null)
      try {
        const token = interactivo ? await obtenerToken() : await renovarSilencioso()
        if (!token) {
          setEstado('desconectado')
          return
        }
        const { archivo } = await ubicarDatos(token)
        const remoto = normalizar(await leerJson(token, archivo.id))
        if (pendientes.current.length > 0) return
        aplicar(remoto)
        setEstado('listo')
      } catch (e) {
        if (pendientes.current.length > 0) return
        manejarError(e)
      }
    },
    [aplicar, manejarError],
  )

  useEffect(() => {
    // Precarga el script de Google para que renovar el token tras un toque sea inmediato.
    cargarScript().catch(() => {})
    sincronizar()
    // Al volver a la app (p. ej. después de hablar con Claude), recarga.
    const alVolver = () => document.visibilityState === 'visible' && sincronizar()
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [sincronizar])

  // Aplica una operación: primero en pantalla, luego en Drive. Para guardar,
  // vuelve a leer el archivo vigente y reaplica la operación sobre él, así no
  // se pisa lo que Claude haya cambiado mientras tanto.
  const mutar = useCallback(
    (op) => {
      pendientes.current = [...pendientes.current, op]
      setDatos((d) => (d ? op(d) : d))
      const quitar = () => {
        pendientes.current = pendientes.current.filter((o) => o !== op)
      }
      // Si el token venció, se pide uno nuevo AQUÍ, todavía dentro del toque
      // que disparó el cambio (si se pide después, el navegador bloquea la ventana).
      const tokenNuevo = tokenGuardado() ? null : obtenerToken()
      tokenNuevo?.catch(() => {})
      const tarea = cola.current.then(async () => {
        setEstado('guardando')
        setError(null)
        try {
          const token = tokenGuardado() ?? (tokenNuevo ? await tokenNuevo : null) ?? (await renovarSilencioso())
          if (!token) throw new ErrorDrive('Sin sesión', 401)
          const { raizId, archivo } = await ubicarDatos(token)
          const remoto = normalizar(await leerJson(token, archivo.id))
          await respaldarSiHaceFalta(token, raizId, archivo.id).catch(() => {})
          const siguiente = {
            ...op(remoto),
            esquema: remoto.esquema,
            version: remoto.version + 1,
            updated_at: new Date().toISOString(),
            updated_by: 'app',
          }
          await escribirJson(token, archivo.id, siguiente)
          quitar()
          aplicar(siguiente)
          setEstado(pendientes.current.length > 0 ? 'guardando' : 'listo')
        } catch (e) {
          quitar()
          // revierte este cambio (los demás que siguen en cola se quedan)
          mostrar()
          manejarError(e)
          throw e
        }
      })
      cola.current = tarea.catch(() => {})
      return tarea
    },
    [aplicar, manejarError, mostrar],
  )

  const conectar = useCallback(() => sincronizar({ interactivo: true }), [sincronizar])
  // Se puede editar aunque el token haya vencido: al tocar se renueva solo.
  const puedeEditar = !!datos && estado !== 'cargando'

  return (
    <Ctx.Provider value={{ datos, estado, error, conectar, recargar: sincronizar, mutar, puedeEditar }}>
      {children}
    </Ctx.Provider>
  )
}

export function usePendientes() {
  return useContext(Ctx)
}
