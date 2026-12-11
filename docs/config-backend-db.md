# Configuración del Backend y Base de Datos

Este documento explica cómo configurar el entorno local del backend y su conexión con la base de datos. MyPet usa **PostgreSQL con Prisma**, y la base local corre en un contenedor de Docker.

> La guía completa de Docker (instalación en Windows, uso diario y problemas frecuentes) está en Notion, en el documento "Docker y entorno local – MyPet". Este documento resume lo necesario para trabajar con el backend y la base de datos.

## 1. Requisitos previos

- Docker Desktop instalado y abierto (esperar el indicador *Engine running*).
- Git, y el repositorio clonado.
- Estar parado en la raíz del proyecto (`app-sistemas`), en la rama `develop` actualizada (`git pull origin develop`).
- Node.js solo hace falta si se va a ejecutar el backend fuera de Docker.

## 2. Configuración del entorno

Desde la **raíz del proyecto** (no desde `/server`), copia las plantillas de variables:

```bash
cp .env.example .env
cp server/.env.docker.example server/.env.docker
```

1. Edita `.env` y completa `POSTGRES_PASSWORD` con una contraseña para tu base local. Usa solo letras y números: la contraseña se usa dentro de una URL de conexión y los caracteres especiales la rompen. Deja `POSTGRES_USER` y `POSTGRES_DB` como están.
2. Edita `server/.env.docker` y completa las variables que indica la plantilla, empezando por `JWT_SECRET`. Las claves de servicios externos (Brevo, Cloudinary, Google, MercadoPago, Groq) son opcionales en local.

Aclaración: no borres los archivos `.example`.

## 3. Levantar el entorno

```bash
docker compose up -d --build --wait
docker compose ps
```

Se levantan tres servicios, que deben figurar como *healthy*:

| Servicio | Tecnología | Dirección |
| --- | --- | --- |
| db | PostgreSQL 17 | localhost:5432 |
| server | Node.js, Express y Prisma | http://localhost:3000 (API en `/api`, estado en `/health`) |
| client | React y Vite | http://localhost:5173 |

La primera vez tarda varios minutos, porque descarga imágenes y crea la base.

## 4. Base de datos local

- **Creación automática:** al crearse por primera vez, la base ejecuta los scripts de `server/db/`: `01_schema_mypet_local.sql` (tablas, restricciones, índices y vistas, como `vw_rating_veterinaria`) y `02_catalogos_mypet_local.sql` (catálogos). No incluye datos de usuarios.
- **Conexión:** `DATABASE_URL` y `DIRECT_URL` las define `docker-compose.yml` y apuntan siempre al contenedor `db`. No hace falta pedirle una cadena de conexión a nadie, y la base local nunca se conecta a Testing ni a Producción.
- **Consultas rápidas:**
  ```bash
  docker compose exec -T db psql -U mypet -d mypet -c "SELECT 1;"
  ```
- **Rehacer la base desde cero** (se pierden los datos locales):
  ```bash
  docker compose down -v
  docker compose up -d --build --wait
  ```
  Si un script SQL falla al crear la base, corrígelo y ejecuta `docker compose down -v` antes de volver a levantar; si no, la base queda a medio crear y los scripts no se repiten.
- **Cuando cambia el esquema:** MyPet no usa migraciones de Prisma, y la estructura local sale de los scripts SQL. Si una funcionalidad modifica la base (tablas, columnas, vistas), el mismo Pull Request debe actualizar `server/db/01_schema_mypet_local.sql` (o el `02_` si son catálogos) y `server/prisma/schema.prisma` cuando corresponda. Cada integrante rehace su base con `docker compose down -v` al bajar esos cambios.
- **No ejecutes `prisma db push`** sobre la base local: podría eliminar restricciones e índices que Prisma no modela. Tampoco ejecutes comandos que cambien el esquema contra Testing o Producción desde este entorno.

## 5. Archivos sensibles

Los archivos `.env` y `server/.env.docker` contienen información sensible, por lo que **no los subas nunca al repositorio**. Ya están configurados para ser ignorados por Git. Si alguna clave llegara a subirse por error, avisa al equipo para rotarla.

Ante cualquier duda, consulta a la persona a cargo del entorno o revisa la guía de Docker en Notion.
