# Tapo: si sigue "Solo en Local"

La nube de TP-Link devuelve -20571 cuando el dispositivo no está en la nube
(control remoto desactivado o desconectado del Wi-Fi). Ningún cambio en el
Worker puede encenderlo así: el panel corre en Cloudflare, fuera de casa.

Opciones, en orden:
1. Activar Control remoto en la app Tapo (enchufe > ajustes) y reconectar el
   Wi-Fi 2,4 GHz si sale Desconectado. Es lo único que necesita la vía cloud.
2. Puente en casa (si se quiere control local sin nube): un equipo siempre
   encendido en la red local —Raspberry Pi, mini-PC o Home Assistant— que
   hable el protocolo local Tapo/KLAP con los enchufes y exponga una API
   mínima. El panel le llamaría vía túnel saliente (p. ej. Cloudflare Tunnel)
   con token; las credenciales Tapo quedan en casa, no en Cloudflare.
   El iPad de pared no sirve como puente: iOS no deja un servidor en segundo
   plano permanente.
