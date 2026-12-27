import cloudinary from '../config/cloudinary.js'

// Whitelist de carpetas validas en Cloudinary. si no matchea aca, cae al default.
const CARPETAS_PERMITIDAS = {
  mascotas: 'mypet/mascotas',
  perfiles: 'mypet/perfiles',
  estudios: 'mypet/estudios',
}
const CARPETA_POR_DEFECTO = CARPETAS_PERMITIDAS.mascotas

// Red de seguridad: si llega una imagen más grande, Cloudinary la achica al guardarla.
// "limit" nunca agranda: las imágenes más chicas quedan como están.
const LADO_MAXIMO_PX = 1600
const MIMETYPES_PERMITIDOS = new Set(['image/jpeg', 'image/png', 'image/webp'])

const tieneFirmaDeImagenValida = (archivo) => {
  const buffer = archivo?.buffer
  if (!buffer) return false

  if (archivo.mimetype === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }

  if (archivo.mimetype === 'image/png') {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }

  return buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
}

// Sube el buffer directo a Cloudinary, sin convertirlo a base64.
const subirBuffer = (buffer, opciones) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(opciones, (error, resultado) => {
      if (error) return reject(error)
      resolve(resultado)
    })
    stream.end(buffer)
  })

export const uploadImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        message: 'No se envió ninguna imagen'
      })
    }

    if (!MIMETYPES_PERMITIDOS.has(req.file.mimetype) || !tieneFirmaDeImagenValida(req.file)) {
      return res.status(400).json({
        message: 'El archivo no es una imagen JPEG, PNG o WEBP válida'
      })
    }

    const carpetaDestino = CARPETAS_PERMITIDAS[req.body.carpeta] || CARPETA_POR_DEFECTO

    const resultado = await subirBuffer(req.file.buffer, {
      folder: carpetaDestino,
      resource_type: 'image',
      transformation: [
        { width: LADO_MAXIMO_PX, height: LADO_MAXIMO_PX, crop: 'limit' }
      ]
    })

    return res.status(200).json({
      url: resultado.secure_url
    })

  } catch {
    // No se registra ni se devuelve el detalle del proveedor: puede contener
    // datos internos de la cuenta o de la infraestructura.
    console.error('Error en POST /upload')
    return res.status(502).json({
      message: 'No se pudo subir la imagen. Intentá nuevamente más tarde.'
    })
  }
}
