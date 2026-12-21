# Relay Tapo para Panel Casa

La nube Tapo V2 (`n-*.i.tplinkcloud.com`) usa una CA privada de TP-Link.
Cloudflare Workers valida TLS en modo estricto y devuelve **HTTP 526**;
no hay opción de CA propia ni de desactivar la verificación en un Worker
(Custom Origin Trust Store exige zona propia + Advanced Certificate
Manager, y el panel vive en workers.dev). Por eso el Worker no puede
hablar directamente con la nube V2: este relay Node, fuera de Cloudflare,
confía en las CA raíz públicas de TP-Link (`tplink-*-root-ca.pem`) y hace
login, lista de dispositivos y passthrough V2.

## Despliegue (una vez, gratis)

Opción Render (hay `render.yaml` en la raíz del repo): Render → New →
Blueprint → este repo. Pide `TAPO_EMAIL` y `TAPO_PASSWORD` (los de la app
Tapo) y genera `TAPO_RELAY_SECRET`. El plan free duerme tras inactividad:
la primera llamada puede tardar ~1 min en despertar.

Alternativas equivalentes: Vercel (importar repo, Root Directory `relay`,
variables de entorno iguales; la función es `api/tapo.js`, ojo: las rutas
quedan bajo `/api/tapo`, así que `TAPO_RELAY_URL` debe incluir ese sufijo),
Railway, Fly.io o cualquier equipo siempre encendido en casa
(`npm start`, puerto `PORT`).

## Conectar el panel

En Cloudflare → panel-casa → Settings → Runtime variables and secrets,
añadir como Secret:

- `TAPO_RELAY_URL`: URL pública del relay (sin barra final)
- `TAPO_RELAY_SECRET`: el mismo secreto generado en el relay

Con eso el Worker usa el relay para listar y mandar los Tapo; sin relay
sigue la ruta V1, que lista nombres pero da -20571 en dispositivos Tapo
actuales. El candado `HOME_IPS` sigue protegiendo los mandos.
