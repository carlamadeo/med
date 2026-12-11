# Pendientes con aviso en Google Calendar

**Objetivo.** Elegir fecha y hora para actuar sobre una receta, una orden o un turno por pedir.

**Diseño acordado.** Mis estudios guarda los pendientes y muestra su estado. El calendario Turnos envía el aviso con el título «Pendiente en Mis estudios». Se puede reprogramar, completar o abrir el formulario de turno con el profesional precargado.

- Probar el flujo desde Turnos, incluida la actualización del mismo evento, su retiro y la precarga del profesional.
- Guardar los pendientes en Drive, con copia por sesión y cambios sin conexión en la cola existente. Conservar la identidad del aviso durante los reintentos.
- Usar la zona horaria de Mis estudios y programar una notificación al comienzo del evento. Mostrar avisos por sincronizar y ofrecer un reintento.
- Verificar que los fallos de Calendar permitan reintentar y que las consultas confirmadas conserven su flujo.
