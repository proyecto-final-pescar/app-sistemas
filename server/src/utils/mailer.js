import { emailVerificacionCuenta } from '../templates/emailVerificacionCuenta.js'
import { emailRecordatorio } from '../templates/emailRecordatorio.js'
// nota: mailer.js vive en src/utils/, y la plantilla en src/templates/
// (carpeta nueva, al mismo nivel que controllers/models/routes/utils)

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'

// --- Diagnóstico de variables de entorno (solo presencia, sin valores) ---
console.log('[MAIL] Config cargada:', {
  hasApiKey: Boolean(process.env.BREVO_API_KEY),
  hasMailFrom: Boolean(process.env.MAIL_FROM),
  hasClientUrl: Boolean(process.env.CLIENT_URL)
})

function enmascararEmail(email) {
  if (typeof email !== 'string') return 'desconocido'
  const limpio = email.trim()
  const atIndex = limpio.indexOf('@')
  if (atIndex <= 0) return 'invalido'

  const local = limpio.slice(0, atIndex)
  const dominio = limpio.slice(atIndex + 1)
  return `${local[0]}***@${dominio}`
}

function resumirEstadoProveedor(status) {
  if (status === 401 || status === 403) return 'auth_error'
  if (status === 400 || status === 404) return 'payload_or_sender_error'
  if (status === 429) return 'rate_limit'
  if (status >= 500) return 'provider_unavailable'
  return 'provider_error'
}

/**
- Envia un email generico usando la API de Brevo (HTTPS, no usa puertos SMTP)
- @param {Object} params
- @param {string} params.to - Email del destinatario
- @param {string} params.subject - Asunto del email
- @param {string} params.html - Contenido HTML del email
 */
export async function enviarEmail({ to, subject, html }) {
  const destino = typeof to === 'string' ? to.trim() : ''
  const destinoMasked = enmascararEmail(destino)

  if (!destino || !subject || !html) {
    console.warn('[MAIL] Parámetros inválidos para envío | destino:', destinoMasked)
    throw new Error('Parámetros de correo inválidos')
  }

  const apiKey = process.env.BREVO_API_KEY?.trim()
  const mailFrom = process.env.MAIL_FROM?.trim()

  if (!apiKey || !mailFrom) {
    console.error('[MAIL] Configuración incompleta | destino:', destinoMasked)
    throw new Error('Configuración de correo incompleta')
  }

  console.log('[MAIL] Intento de envío | destino:', destinoMasked)

  let res
  try {
    res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify({
        sender: { name: 'My Pet', email: mailFrom },
        to: [{ email: destino }],
        subject,
        htmlContent: html
      }),
      signal: AbortSignal.timeout(15000)
    })
  } catch (err) {
    const esTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    console.error('[MAIL] Fallo de transporte', {
      destino: destinoMasked,
      motivo: esTimeout ? 'timeout' : 'network_error'
    })
    throw new Error('No se pudo contactar al proveedor de correo')
  }

  if (!res.ok) {
    // Consumimos el body para liberar el socket, pero no lo logueamos ni lo propagamos
    await res.text().catch(() => '')
    console.error('[MAIL] Error del proveedor', {
      destino: destinoMasked,
      status: res.status,
      categoria: resumirEstadoProveedor(res.status)
    })
    throw new Error(`Error del proveedor de correo (${res.status})`)
  }

  const data = await res.json().catch(() => ({}))
  console.log('[MAIL] Envío aceptado', {
    destino: destinoMasked,
    hasMessageId: Boolean(data?.messageId)
  })
  return data
}

/**
- Envía el email de verificación de cuenta con el link que incluye el token (SX-06).
- @param {string} to - Email del destinatario
- @param {string} token - Token de verificación generado
- @param {string} nombre - Nombre del usuario, para personalizar el saludo
 */
export async function sendVerificationEmail(to, token, nombre) {
  console.log('[MAIL] Preparando email de verificación | destino:', enmascararEmail(to))

  if (!process.env.CLIENT_URL) {
    console.warn('[MAIL] CLIENT_URL no está definido: el link de verificación va a salir roto')
  }

  const baseUrl = (process.env.CLIENT_URL || '').trim().replace(/\/+$/, '')
  const verificationUrl = `${baseUrl}/verificar-cuenta?token=${encodeURIComponent(token)}`

  const { subject, html } = emailVerificacionCuenta({ nombre, verificationUrl })
  return enviarEmail({ to, subject, html })
}

/**
- Envía el email de recordatorio de turno 24hs antes.
- @param {object} datos - Datos del turno y del dueño
 */
export async function sendRecordatorioTurnoEmail({
  to, nombreDuenio, nombreMascota, nombreVeterinaria, direccionVeterinaria, fecha, hora
}) {
  console.log('[MAIL] Preparando recordatorio de turno | destino:', enmascararEmail(to))

  const { subject, html } = emailRecordatorio({
    nombreDuenio, nombreMascota, nombreVeterinaria, direccionVeterinaria, fecha, hora
  })
  return enviarEmail({ to, subject, html })
}