<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

This project is already instrumented. To connect it, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It writes the app key and secret into `.env` and makes every `nest start` script (`start`, `start:dev`, `start:debug`) load it. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand: create an application and an API key at [observe.nestjs.com](https://observe.nestjs.com), and set the pair as `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment the app runs in.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Buzones de Cloudron en Crear usuario

Configura estas variables en el entorno del contenedor de `tilk-api-v2`.

```dotenv
CLOUDRON_ENABLED=true
CLOUDRON_BASE_URL=https://my.example.com
CLOUDRON_API_TOKEN=
CLOUDRON_API_TIMEOUT=15000
```

Usa la URL HTTPS del panel y un token con permiso de lectura de dominios de correo y buzones. `CLOUDRON_API_TIMEOUT` se expresa en milisegundos. En el frontend, `NUXT_PUBLIC_API2_BASE` apunta a la misma API v2 que usan los demás módulos.

El selector está disponible para administradores activos. Un buzón libre en Tilk puede seguir teniendo un propietario en Cloudron. Verifica la titularidad y el acceso a la cuenta de Cloudron antes de compartir el enlace de configuración.

Cuando se confirma una reasignación, el usuario anterior se desactiva, sus sesiones OAuth se revocan y su registro conserva un correo de retiro con dominio `.invalid`. Así, el correo real identifica a una sola cuenta al iniciar sesión. Los buzones asociados a cuentas protegidas se muestran como no asignables.

## Enlaces de contraseña

Ejecuta este SQL antes de desplegar el backend actualizado.

```sql
ALTER TABLE users
  ADD COLUMN password_reset_hash CHAR(64) NULL,
  ADD COLUMN password_reset_email VARCHAR(50) NULL,
  ADD COLUMN password_reset_expires_at DATETIME NULL,
  ADD COLUMN password_reset_cloudron TINYINT NOT NULL DEFAULT 0,
  ADD COLUMN password_reset_intentos TINYINT UNSIGNED NOT NULL DEFAULT 0,
  ADD UNIQUE INDEX users_password_reset_hash_uq (password_reset_hash);
```

El alta con buzón y la opción **Restablecer contraseña** en administración generan un enlace válido durante 24 horas. Un hash presente indica un cambio pendiente. Durante ese período, el hash de contraseña de Tilk corresponde a un valor aleatorio que se descarta. El enlace permite establecer la contraseña definitiva y se invalida al completarse o al emitir otro.

### Cambio de contraseña en un solo paso

Agrega el identificador del propietario de Cloudron antes de actualizar el backend.

```sql
ALTER TABLE users
  ADD COLUMN cloudron_user_id VARCHAR(128) NULL,
  ADD UNIQUE INDEX users_cloudron_user_id_uq (cloudron_user_id);
```

Configura `CLOUDRON_SYNC_PASSWORD=true` y utiliza un token de Cloudron con permisos de lectura y escritura. Para una cuenta existente, abre **Administración de usuarios → Configuración → Vincular cuenta de Cloudron**, revisa el propietario que muestra Tilk y confirma. Luego selecciona **Restablecer contraseña**. Al crear una cuenta con un buzón, Tilk registra automáticamente el ID del propietario. El cambio directo requiere una cuenta ordinaria y activa administrada por Cloudron, con un único buzón. Tilk vuelve a comprobar la titularidad antes del cambio. El colaborador escribe una contraseña en Tilk y el backend guarda su hash tras recibir la confirmación de Cloudron.

Genera un enlace nuevo para reemplazar los que se emitieron con el flujo anterior de verificación SMTP. Comparte el enlace con el colaborador por un canal al que ya tenga acceso. El cambio directo no depende del correo de recuperación ni de que se haya usado el buzón antes.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).

## Web pública de Surtilaínez

Nuxt consume las rutas de `/api/web` mediante el puerto 3100 publicado en
`compose.yaml`. Para habilitar las fichas, configura en el entorno de NestJS:

- `WEB_RECAPTCHA_SECRET` con la clave secreta correspondiente a la clave pública v3 de Shofy.
- `WEB_GARANTIAS_SECRET` con un secreto aleatorio de al menos 32 caracteres para firmar sesiones.
- `WEB_RECAPTCHA_HOSTS` con los dominios permitidos separados por comas si difieren de `surtilainez.com,www.surtilainez.com`.

La aplicación utiliza la configuración existente de DigitalOcean Spaces. Las
evidencias quedan privadas y se guardan en `ficha_garantia_archivos` al enviar
la ficha. Los QR de recibos impresos conservan la ruta `/surti/qr/:token`.

## Certificados de dispositivos en NestJS

El módulo usa las tablas existentes `dispositivos`, `dispositivo_users`,
`dispositivo_solicitudes`, `dispositivo_eventos`, `dispositivo_inscripciones`
y `dispositivo_certificados`. Reutiliza los dispositivos, enlaces e historial
existentes en la misma base de datos.

Para habilitar el firmador interno en pruebas, configura
`TILK_SIGNER_CA_DIR=/app/tilk-signer-ca` en el entorno de NestJS y monta un
volumen persistente y privado en esa ruta. El usuario del contenedor necesita
permiso de escritura sobre el directorio. En la primera emisión, NestJS crea
`tilk-ca.pem` y lo reutiliza en las siguientes. Este archivo contiene la clave
privada de la autoridad y debe quedar fuera del repositorio y de las rutas
públicas. Conserva el volumen al reconstruir o reemplazar el contenedor.

El navegador envía el CSR al mismo backend. NestJS verifica su firma y emite
un certificado de cliente vinculado al UUID del dispositivo. Si la emisión
falla, el enlace queda disponible hasta su vencimiento.

## Inscripción de navegadores por enlace

1. En una base de pruebas, ejecuta `src/database/sql/inscripcion-navegadores.sql`.
2. En NestJS, configura `TILK_BROWSER_ORIGINS` con los orígenes exactos de
   Nuxt separados por comas, sin barra final. El dominio de acceso debe usar
   HTTPS de confianza. Para desarrollo en la misma computadora,
   `http://localhost:3000` también funciona.
3. En Nuxt, configura `NUXT_TILK_APP_ORIGIN` con ese mismo origen,
   `NUXT_PUBLIC_API2_BASE` con la URL de NestJS que usa el navegador
   y `NUXT_PUBLIC_TILK_BROWSER_ENROLLMENT=true`. El usuario 2 abre
   **Administración → Dispositivos → detalle → Inscripción**. Elige una cuenta con acceso permitido en ese equipo y usa **Generar enlace** y **Copiar
   enlace**. El enlace existente se puede pegar si el portapapeles automático
   está bloqueado. El enlace vence a los 15 minutos y se acepta una sola vez.
4. El usuario abre el enlace en el navegador que usará, inicia sesión en el
   formulario de inscripción y solicita acceso. La clave privada de Web Crypto
   se guarda en IndexedDB como no exportable. El administrador pulsa
   **Recargar** y **Autorizar** en ese equipo. En otro navegador, origen o
   perfil nuevo se necesita una inscripción nueva.
5. Antes de exigir la inscripción, registra y aprueba primero el navegador
   del usuario 2. Configura `TILK_BROWSER_PROOF_SECRET` en NestJS y
   `NUXT_TILK_BROWSER_PROOF_SECRET` en Nuxt con el mismo secreto aleatorio de
   al menos 32 caracteres. En Nuxt, configura `NUXT_TILK_BROWSER_PROOF_API_BASE`
   con la URL interna de NestJS incluyendo el prefijo /api.
6. Para exigir la prueba, activa `TILK_BROWSER_ACCESS_REQUIRED=true` en NestJS
   y `NUXT_PUBLIC_TILK_BROWSER_ACCESS_REQUIRED=true` en Nuxt durante el mismo
   despliegue. Reinicia los servicios. Inicia sesión de nuevo en el navegador
   aprobado. Comprueba el rechazo en un navegador sin registrar y después de
   revocar una inscripción. Cerrar sesión o cambiar de navegador exige iniciar
   sesión de nuevo. Las sesiones anteriores al despliegue deben renovarse
   mediante un nuevo inicio de sesión.

El control cubre el login y la renovación de Nuxt y las rutas autenticadas de
NestJS. Los endpoints directos de Laravel conservan su propia autenticación.
Antes de exigir este control a todo el ERP, deben restringirse los accesos
directos a Laravel y migrarse o protegerse sus consumidores. La prueba de
navegador demuestra posesión de la clave creada en ese perfil y requiere
aprobación administrativa. No certifica la propiedad física del equipo.
# Acceso al portal por certificado de dispositivo

En el portal HTTPS, Nginx solicita el certificado al navegador y verifica que
pertenezca a la CA de dispositivos. NestJS comprueba en MySQL la huella SHA-256,
la vigencia, la revocación y el estado autorizado del equipo. El login conserva
la autenticación de usuario existente. La excepción local aplica a Nuxt en
modo desarrollo, accedido directamente desde loopback.

Para reutilizar los certificados existentes con la BD compartida, instala
**solo el certificado público** de la CA que los emitió en el servidor que
termina HTTPS. Extrae el certificado público del firmador de pruebas:

```bash
sudo openssl x509 -in /var/lib/tilk-signer-test/tilk-ca.pem \
  -out /etc/nginx/tilk-dispositivos-ca.crt
```

Si Nginx está en otro host, exporta a un archivo con extensión `.crt` y
transfiere solo ese archivo. El PEM original contiene también la clave privada.
Para nuevas emisiones desde producción, el firmador necesita su propia CA
persistente o acceso controlado al firmador existente. Si usas una CA nueva,
configura la confianza en ambas CA públicas durante la transición.

Configura dos secretos aleatorios distintos de al menos 32 caracteres (por
ejemplo, genera cada uno con `openssl rand -hex 32`). El secreto de Nest
`TILK_DEVICE_ACCESS_PROXY_SECRET` se usa únicamente en el subrequest de Nginx.
El secreto de Nitro `NUXT_TILK_DEVICE_ACCESS_PROXY_SECRET` se envía únicamente
al upstream Nuxt en ubicaciones ya autorizadas. Guarda los valores reales en
configuración privada del servidor.

En el vhost HTTPS que recibe directamente la conexión del navegador:

```nginx
ssl_client_certificate /etc/nginx/tilk-dispositivos-ca.crt;
ssl_verify_client optional;
error_page 495 =403 /dispositivo-no-registrado;

location = /_tilk/verificar-dispositivo {
    internal;
    proxy_pass http://127.0.0.1:3100/api/dispositivos/acceso;
    proxy_method GET;
    proxy_pass_request_body off;
    proxy_pass_request_headers off;
    proxy_set_header Content-Length "";
    proxy_set_header X-Tilk-Acceso-Proxy "SECRETO_NEST";
    proxy_set_header X-Tilk-Cert-Verificado $ssl_client_verify;
    proxy_set_header X-Tilk-Cert-Cliente $ssl_client_escaped_cert;
}
```

Usa el upstream Nest real del entorno (`3101` para la API de pruebas en el host
descrito). Si el proxy y Nest están en hosts diferentes, usa un canal privado
cifrado. Si un CDN termina TLS antes de Nginx, aplica mTLS en el punto que
recibe el certificado del navegador o configura acceso directo al proxy.

En las ubicaciones existentes del portal privado y de la API de sesión de
Nuxt agrega, al mismo nivel de sus otros `proxy_set_header`:

```nginx
auth_request /_tilk/verificar-dispositivo;
proxy_set_header X-Tilk-Acceso-Portal "SECRETO_NITRO";
proxy_cache off;
```

Para ubicaciones que sirven páginas privadas, agrega además
`error_page 403 =303 /dispositivo-no-registrado;`. Conserva sin
`auth_request` la ruta `/dispositivo-no-registrado`, los recursos estáticos de
Nuxt, las rutas públicas existentes y la inscripción por enlace. Si la
ubicación actual `/` incluye todo, separa esas ubicaciones públicas antes
de protegerla. Protege también `/api/dispositivo/acceso` y las rutas privadas
de API del portal en sus respectivos vhosts, incluso si tienen ubicaciones
propias. Mantén los procesos de origen accesibles únicamente por loopback o
red privada. En cualquier ubicación pública que haga proxy a Nuxt, elimina
el encabezado de entrada con `proxy_set_header X-Tilk-Acceso-Portal "";`.
Recarga también el proceso Nuxt con su secreto de entorno al desplegar.

Antes de aplicar a producción, valida la configuración con `sudo nginx -t`
y prueba en el vhost de pruebas un equipo ya inscrito, otro sin certificado
y un certificado revocado de un equipo de prueba. Comprueba el acceso directo
al login, el POST de sesión y la inscripción desde un equipo nuevo.
