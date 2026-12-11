import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { invalidarUsuarioCache } from '../middleware/auth.js'
import prisma from '../../prisma/client.js'
import { enviarEmail, sendVerificationEmail } from '../utils/mailer.js';
import { hashToken } from '../utils/tokens.js';
import { armarEmailSuspensionCuenta } from '../templates/emailSuspensionCuenta.js';
import { armarEmailCambioEstadoCuenta } from '../templates/emailCambioEstadoCuenta.js';

const esIdInvalido = (error) =>
  error.code === 'P2023' ||
  (typeof error.message === 'string' && error.message.includes('invalid input syntax for type uuid'));


const ESTADO_TURNO_CANCELADO = 'CAN';


const REGEX_SOLO_LETRAS = /^[a-zA-ZáéíóúÁÉÍÓÚñÑ\s]+$/
const LARGO_MAXIMO_NOMBRE = 100

// Validación de email. El largo se acota antes de evaluar la regex y la regex
// no tiene cuantificadores anidados ni ambiguos, para evitar ReDoS (SEC-013).
const LARGO_MAXIMO_EMAIL = 254
const REGEX_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

const esEmailValido = (valor) =>
  typeof valor === 'string' &&
  valor.length <= LARGO_MAXIMO_EMAIL &&
  REGEX_EMAIL.test(valor)
 
// Devuelve { valor } si es válido o { error } con el mensaje para el usuario.
const validarNombrePropio = (valor, etiqueta, minimo) => {
  if (typeof valor !== 'string') {
    return { error: `El ${etiqueta} no es válido.` }
  }
  const limpio = valor.trim()
  if (limpio.length < minimo || !REGEX_SOLO_LETRAS.test(limpio)) {
    return { error: `El ${etiqueta} debe tener al menos ${minimo} caracteres y contener solo letras.` }
  }
  if (limpio.length > LARGO_MAXIMO_NOMBRE) {
    return { error: `El ${etiqueta} no puede superar los ${LARGO_MAXIMO_NOMBRE} caracteres.` }
  }
  return { valor: limpio }
}

// GET /usuarios: listado paginado de usuarios
// "Gestion de Dueños" — MIGRADO 
export const listarUsuarios = async (req, res) => {
    try {
        const {
            nombre,
            email,
            telefono,
            estado,
            page = 1,
            limit = 10
        } = req.query;

        const pageNum = Math.max(parseInt(page, 10) || 1, 1);
        const limitNum = Math.max(parseInt(limit, 10) || 10, 1);

        const filtro = { rol: { nombre: 'dueno' } };

        if (nombre?.trim()) {
            filtro.nombre = { contains: nombre.trim(), mode: 'insensitive' };
        }
        if (email?.trim()) {
            filtro.email = { contains: email.trim(), mode: 'insensitive' };
        }
        if (telefono?.trim()) {
            filtro.telefono = { contains: telefono.trim(), mode: 'insensitive' };
        }
        if (estado === 'true' || estado === 'false') {
            filtro.active = estado === 'true';
        }

        const [total, usuarios] = await Promise.all([
            prisma.usuario.count({ where: filtro }),
            prisma.usuario.findMany({
                where: filtro,
                orderBy: { created_at: 'desc' },
                skip: (pageNum - 1) * limitNum,
                take: limitNum
            })
        ]);

        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);

        const data = await Promise.all(usuarios.map(async (usuario) => {
            const [cantidadMascotas, turnosProximos, turnosPasados] = await Promise.all([
                prisma.mascota.count({
                    where: { dueno_id: usuario.usuario_id }
                }),
                //  turno -> mascota -> dueno_id
                prisma.turno.count({
                    where: {
                        mascota: { dueno_id: usuario.usuario_id },
                        fecha: { gte: hoy },
                        estado_turno_id: { not: ESTADO_TURNO_CANCELADO }
                    }
                }),
                prisma.turno.count({
                    where: {
                        mascota: { dueno_id: usuario.usuario_id },
                        fecha: { lt: hoy },
                        estado_turno_id: { not: ESTADO_TURNO_CANCELADO }
                    }
                })
            ]);

            return {
                id: usuario.usuario_id,
                nombre: `${usuario.nombre} ${usuario.apellido}`.trim(),
                email: usuario.email,
                telefono: usuario.telefono || null,
                mascotas: cantidadMascotas,
                registro: usuario.created_at,
                turnos: {
                    proximos: turnosProximos,
                    pasados: turnosPasados
                },
                active: usuario.active
            };
        }));

        return res.status(200).json({
            success: true,
            data,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                totalPages: Math.ceil(total / limitNum)
            }
        });

    } catch (error) {
        console.error('Error en listarUsuarios:', error);
        return res.status(500).json({
            success: false,
            message: 'Error interno del servidor al listar usuarios'
        });
    }
};


//MIGRADOOOOOO  
export const obtenerPerfilUsuario = async (req, res) => {
  try {
    const { id } = req.params

    const esElMismoUsuario = req.user.id === id
    const esAdmin = req.user.rol === 'administrador'

    if (!esElMismoUsuario && !esAdmin) {
      return res.status(403).json({
        message: 'No tenés permisos para realizar esta acción.'
      })
    }

    const usuario = await prisma.usuario.findUnique({
      where: { usuario_id: id },
      include: { rol: true, zona: true }
    })

    if (!usuario) {
      return res.status(404).json({
        message: 'El recurso no existe.'
      })
    }

    let mascotas = []
    let veterinaria = null

    if (usuario.rol.nombre === 'dueno') {
      const mascotasDb = await prisma.mascota.findMany({
        where: { dueno_id: id, active: true },
        include: { raza: { include: { especie: true } } },
        orderBy: { nombre: 'asc' }
      })

      
      mascotas = mascotasDb.map((m) => ({
        _id: m.mascota_id,
        nombre: m.nombre,
        foto: m.foto,
        especie: m.raza?.especie?.nombre || null
      }))
    } else if (usuario.rol.nombre === 'veterinaria') {
      const vet = await prisma.veterinaria.findUnique({
        where: { usuario_id: id },
        include: { estado_veterinaria: true }
      })

      if (vet) {
        
        veterinaria = {
          nombre: vet.nombre,
          estado: vet.estado_veterinaria.nombre
        }
      }
    }

    res.status(200).json({
      success: true,
      data: {
        id: usuario.usuario_id,
        nombre: usuario.nombre,
        apellido: usuario.apellido,
        email: usuario.email,
        telefono: usuario.telefono || null,
        zona: usuario.zona?.nombre || null,
        zonaId: usuario.zona_id,
        fotoUrl: usuario.foto_url || null,
        rol: usuario.rol.nombre,
        active: usuario.active,
        fechaRegistro: usuario.created_at,
        asistenteVirtual: usuario.asistente_virtual_id === 'GAT' ? 'gato' : 'perro',
        mascotas,
        veterinaria
      }
    })
  } catch (error) {
    if (error.code === 'P2023') {
      return res.status(400).json({
        message: 'El id del usuario no es válido'
      })
    }
    console.error('Error en GET /usuarios/:id:', error)
    res.status(500).json({
      message: 'Error interno del servidor'
    })
  }
}

export const actualizarPerfilPropio = async (req, res) => {
  try {
    const usuarioId = req.user.id
    const { nombre, apellido, email, telefono, zonaId, fotoUrl, asistenteVirtual } = req.body
 
    const usuario = await prisma.usuario.findUnique({
      where: { usuario_id: usuarioId }
    })
 
    if (!usuario) {
      return res.status(404).json({
        success: false,
        message: 'El usuario no existe.'
      })
    }
 
    const validaciones = []
    const data = {}
 
    if (nombre !== undefined) {
      const resultado = validarNombrePropio(nombre, 'nombre', 3)
      if (resultado.error) {
        validaciones.push(resultado.error)
      } else {
        data.nombre = resultado.valor
      }
    }
 
    if (apellido !== undefined) {
      // Mínimo 2 porque hay apellidos reales de 2 letras. Si en el registro
      // se exige otro mínimo, conviene unificarlo.
      const resultado = validarNombrePropio(apellido, 'apellido', 2)
      if (resultado.error) {
        validaciones.push(resultado.error)
      } else {
        data.apellido = resultado.valor
      }
    }
 
    if (email !== undefined) {
      const emailLimpio = email.toLowerCase().trim()
      if (!esEmailValido(emailLimpio)) {
        validaciones.push('El formato del email no es válido.')
      } else {
        const emailOcupado = await prisma.usuario.findFirst({
          where: { email: emailLimpio, usuario_id: { not: usuarioId } }
        })
        if (emailOcupado) {
          return res.status(409).json({
            success: false,
            message: 'Ese email ya está en uso por otra cuenta.'
          })
        }
        data.email = emailLimpio
      }
    }
 
    if (telefono !== undefined) {
      const telefonoLimpio = telefono === null ? '' : telefono.trim()
      if (telefonoLimpio === '') {
        data.telefono = null
      } else if (!/^[\d\s()+-]{6,20}$/.test(telefonoLimpio)) {
        validaciones.push('El teléfono debe contener solo números, espacios, +, - o paréntesis (6 a 20 caracteres).')
      } else {
        data.telefono = telefonoLimpio
      }
    }
 
    if (zonaId !== undefined) {
      if (zonaId === null || zonaId === '') {
        data.zona_id = null
      } else {
        const zonaIdNum = Number(zonaId)
        if (!Number.isInteger(zonaIdNum)) {
          validaciones.push('La zona seleccionada no es válida.')
        } else {
          const zonaExiste = await prisma.zona.findUnique({ where: { zona_id: zonaIdNum } })
          if (!zonaExiste) {
            validaciones.push('La zona seleccionada no existe.')
          } else {
            data.zona_id = zonaIdNum
          }
        }
      }
    }
 
    if (fotoUrl !== undefined) {
      data.foto_url = (fotoUrl === null || fotoUrl === '') ? null : fotoUrl.trim()
    }
 
    if (asistenteVirtual !== undefined) {
      const idPorTipo = { perro: 'PER', gato: 'GAT' }
      const asistenteId = idPorTipo[asistenteVirtual]
      if (!asistenteId) {
        validaciones.push(`El asistente debe ser uno de los siguientes: ${Object.keys(idPorTipo).join(', ')}.`)
      } else {
        data.asistente_virtual_id = asistenteId
      }
    }
 
    if (validaciones.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Error de validación en los datos ingresados.',
        errors: validaciones
      })
    }
 
    const usuarioActualizado = await prisma.usuario.update({
      where: { usuario_id: usuarioId },
      data,
      include: { rol: true, zona: true }
    })
    invalidarUsuarioCache(usuarioActualizado.usuario_id)
    return res.status(200).json({
      success: true,
      message: 'Perfil actualizado correctamente.',
      data: {
        id: usuarioActualizado.usuario_id,
        nombre: usuarioActualizado.nombre,
        apellido: usuarioActualizado.apellido,
        email: usuarioActualizado.email,
        telefono: usuarioActualizado.telefono,
        fotoUrl: usuarioActualizado.foto_url,
        rol: usuarioActualizado.rol.nombre,
        zonaId: usuarioActualizado.zona_id,
        zona: usuarioActualizado.zona?.nombre || null,
        asistenteVirtual: usuarioActualizado.asistente_virtual_id === 'GAT' ? 'gato' : 'perro'
      }
    })
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({
        success: false,
        message: 'Ese email ya está en uso por otra cuenta.'
      })
    }
    console.error('Error en actualizarPerfilPropio:', error)
    return res.status(500).json({
      success: false,
      message: 'Error interno del servidor al intentar actualizar el perfil.'
    })
  }
}

const VERIFICACION_TOKEN_EXPIRATION_MS = 24 * 60 * 60 * 1000; // 24 hs

export const crearUsuarioAdmin = async (req, res) => {
    try {
        const { name, nombre, apellido, email, password, role, telefono } = req.body;

        // Compatibilidad: `name` ("Juan Pérez") o nombre+apellido por separado
        let nombreFinal = typeof nombre === 'string' ? nombre.trim() : '';
        let apellidoFinal = typeof apellido === 'string' ? apellido.trim() : '';
        if ((!nombreFinal || !apellidoFinal) && typeof name === 'string' && name.trim()) {
            const partes = name.trim().split(/\s+/);
            if (!nombreFinal) nombreFinal = partes.shift() || '';
            if (!apellidoFinal) apellidoFinal = partes.join(' ');
        }

        if (!nombreFinal || !email || !password || !role) {
            return res.status(400).json({
                success: false,
                message: 'Faltan campos obligatorios (nombre, email, password, role)'
            });
        }

        const validaciones = [];

        if (nombreFinal.length < 3 || !/^[a-zA-ZáéíóúÁÉÍÓÚñÑ\s]+$/.test(nombreFinal)) {
            validaciones.push('El nombre debe tener al menos 3 caracteres y contener solo letras.');
        }

        if (!esEmailValido(String(email).trim())) {
            validaciones.push('El formato del email no es válido.');
        }

        if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) {
            validaciones.push('La contraseña debe tener mínimo 8 caracteres, una mayúscula, una minúscula y un número.');
        }

        // El rol se valida contra la tabla rol (no hay códigos hardcodeados)
        const rolDb = await prisma.rol.findUnique({
            where: { nombre: String(role).trim() }
        });
        if (!rolDb) {
            validaciones.push('El rol enviado no existe en el sistema.');
        }

        if (telefono !== undefined && telefono !== null && String(telefono).trim() !== '') {
            if (!/^[\d\s()+-]{6,20}$/.test(String(telefono).trim())) {
                validaciones.push('El teléfono debe contener solo números, espacios, +, - o paréntesis (6 a 20 caracteres).');
            }
        }

        if (validaciones.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Error de validación en los datos ingresados',
                errors: validaciones
            });
        }

        const emailNormalizado = String(email).toLowerCase().trim();

        const existingUser = await prisma.usuario.findUnique({
            where: { email: emailNormalizado }
        });
        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: 'El email ya se encuentra registrado en el sistema'
            });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const tokenVerificacion = crypto.randomBytes(32).toString('hex');
        const tokenVerificacionHash = hashToken(tokenVerificacion);

        const nuevoUsuario = await prisma.$transaction(async (tx) => {
            const usuario = await tx.usuario.create({
                data: {
                    nombre: nombreFinal,
                    apellido: apellidoFinal,
                    email: emailNormalizado,
                    rol_id: rolDb.rol_id,
                    telefono: telefono ? String(telefono).trim() : null,
                    active: true,
                    verificado: false
                }
            });

            await tx.usuario_password.create({
                data: {
                    usuario_id: usuario.usuario_id,
                    password_hash: hashedPassword,
                    token_verificacion: tokenVerificacionHash,
                    token_verificacion_expires: new Date(Date.now() + VERIFICACION_TOKEN_EXPIRATION_MS)
                }
            });

            return usuario;
        });

        try {
            await sendVerificationEmail(nuevoUsuario.email, tokenVerificacion, nuevoUsuario.nombre);
        } catch (mailError) {
            console.error('Error al enviar el email de verificación:', mailError);
        }

        return res.status(201).json({
            success: true,
            message: 'Usuario creado exitosamente por el administrador',
            data: {
                usuario_id: nuevoUsuario.usuario_id,
                nombre: nuevoUsuario.nombre,
                apellido: nuevoUsuario.apellido,
                email: nuevoUsuario.email,
                rol: rolDb.nombre,
                active: nuevoUsuario.active
            }
        });

    } catch (error) {
        if (error.code === 'P2002') {
            return res.status(409).json({
                success: false,
                message: 'El email ya se encuentra registrado en el sistema'
            });
        }
        console.error('Error en crearUsuarioAdmin:', error);
        return res.status(500).json({
            success: false,
            message: 'Error interno del servidor al intentar crear el usuario'
        });
    }
};


// 3. BAJA LÓGICA (SOFT DELETE) POR ADMIN — MIGRADO 
export const darDeBajaUsuario = async (req, res) => {
    try {
        const { id } = req.params;

        const usuario = await prisma.usuario.findUnique({ where: { usuario_id: id } });

        if (!usuario) {
            return res.status(404).json({
                success: false,
                message: 'El usuario que intentas eliminar no existe.'
            });
        }

        if (!usuario.active) {
            return res.status(400).json({
                success: false,
                message: 'El usuario ya se encuentra desactivado.'
            });
        }

        const usuarioActualizado = await prisma.usuario.update({
            where: { usuario_id: id },
            data: { active: false }
        });

        invalidarUsuarioCache(usuarioActualizado.usuario_id);

        // Aviso por email al usuario suspendido (no debe bloquear la baja si falla)
        try {
            const nombreCompleto = `${usuarioActualizado.nombre} ${usuarioActualizado.apellido}`.trim();
            const { subject, html } = armarEmailSuspensionCuenta(nombreCompleto);
            await enviarEmail({ to: usuarioActualizado.email, subject, html });
        } catch (emailError) {
            console.error('Error al enviar email de suspensión de cuenta:', emailError);
        }

        return res.status(200).json({
            success: true,
            message: 'Cuenta de usuario desactivada exitosamente.',
            data: {
                id: usuarioActualizado.usuario_id,
                email: usuarioActualizado.email,
                active: usuarioActualizado.active,
                fechaBaja: usuarioActualizado.updated_at ?? new Date()
            }
        });

    } catch (error) {
        if (esIdInvalido(error)) {
            return res.status(400).json({
                success: false,
                message: 'El ID de usuario proporcionado no es válido.'
            });
        }
        console.error('Error en darDeBajaUsuario:', error);
        return res.status(500).json({
            success: false,
            message: 'Error interno del servidor al intentar desactivar la cuenta.'
        });
    }
};

// 4. MODIFICACI=N DE USUARIO (POR ADMIN) — MIGRADO
export const actualizarUsuarioAdmin = async (req, res) => {
    try {
        const { id } = req.params;
        const { active } = req.body;

        if (typeof active !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'El campo active debe ser true o false.'
            });
        }

        const usuario = await prisma.usuario.findUnique({ where: { usuario_id: id } });

        if (!usuario) {
            return res.status(404).json({
                success: false,
                message: 'El usuario que intentas modificar no existe.'
            });
        }

        if (usuario.active === active) {
            return res.status(400).json({
                success: false,
                message: active
                    ? 'El usuario ya se encuentra activo.'
                    : 'El usuario ya se encuentra desactivado.'
            });
        }

        const usuarioActualizado = await prisma.usuario.update({
            where: { usuario_id: id },
            data: { active }
        });
        invalidarUsuarioCache(usuarioActualizado.usuario_id);
       
        try {
            const nombreCompleto = `${usuarioActualizado.nombre} ${usuarioActualizado.apellido}`.trim();
            const { subject, html } = armarEmailCambioEstadoCuenta(nombreCompleto, active);
            await enviarEmail({ to: usuarioActualizado.email, subject, html });
        } catch (emailError) {
            console.error('Error al enviar email de cambio de estado de cuenta:', emailError);
        }

        return res.status(200).json({
            success: true,
            message: active
                ? 'Cuenta de usuario activada exitosamente.'
                : 'Cuenta de usuario desactivada exitosamente.',
            data: {
                id: usuarioActualizado.usuario_id,
                email: usuarioActualizado.email,
                active: usuarioActualizado.active
            }
        });

    } catch (error) {
        if (esIdInvalido(error)) {
            return res.status(400).json({
                success: false,
                message: 'El ID de usuario proporcionado no es válido.'
            });
        }
        console.error('Error en actualizarUsuarioAdmin:', error);
        return res.status(500).json({
            success: false,
            message: 'Error interno del servidor al intentar actualizar el usuario.'
        });
    }
};