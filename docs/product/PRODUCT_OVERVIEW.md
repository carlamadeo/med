# Mis estudios · Qué producto estamos construyendo

**Decisión recomendada.** Concentrar la próxima etapa en que una persona pueda confiar en su archivo y usarlo para resolver una consulta de principio a fin. La aplicación ya permite juntar documentos, registrar lo que pasó y preparar lo que viene. Las mayores brechas aparecen cuando hay que saber qué se envió, qué dato se revisó, qué sigue pendiente y qué volvería a estar disponible al recuperar una copia.

Corte del 17 de diciembre de 2026 · Repositorio `mis-estudios` · Revisión `3f684de`. [Inventario y pruebas](FEATURE_AUDIT.md) · [Propuestas](FEATURE_OPPORTUNITIES.md) · [Prioridades y secuencia](PRODUCT_ROADMAP.md).

## Problema y propuesta de valor

Un informe puede llegar como PDF, foto o enlace a un portal. La fecha del archivo puede diferir de la del estudio. La orden puede estar en otra consulta y el próximo turno en el calendario. Mis estudios usa el **estudio** como ficha recuperable por fecha, tipo, profesional o institución, aunque todavía no tenga un adjunto. Conserva los documentos en el Drive de la persona y permite volver a usarlos en otros contextos.

La ventaja que vale la pena probar es la continuidad. Una persona puede adjuntar una orden a un turno, registrar el resultado, encontrarlo por su relación con el turno y llevarlo a otra consulta. Una carpeta organiza archivos y un calendario organiza fechas. Aquí la relación entre ambos se puede volver observable. Esta comparación describe tareas, sin atribuir ventajas medidas frente a competidores.

## Para quién y para qué

El diseño, los textos en español rioplatense, la demo y el modelo de cuenta apuntan a uso personal. Los siguientes segmentos describen situaciones posibles de una misma persona. No hay entrevistas, cifras de uso ni demanda comprobada en esta auditoría.

| Situación inferida                          | Tarea que importa                                           | Evidencia del diseño                                              | Pregunta a validar                                                     |
| ------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Primera carga o mudanza de archivo          | Incorporar años de documentos sin reescribir ni duplicar    | Lotes, OCR, huellas opcionales y borradores                       | ¿Qué le permite confiar en la primera importación y retomarla después? |
| Consulta cercana, con el celular en la mano | Abrir el informe correcto o dejar listo un conjunto acotado | Búsqueda, favoritos, estudios previos, paquete y modo consultorio | ¿Encuentra el archivo y entiende qué va a compartir antes de llegar?   |
| Seguimiento durante meses                   | Relacionar indicación, resultado, evolución y próximo paso  | Órdenes, episodios, series, controles configurables y avisos      | ¿Cómo distingue un resultado parcial de una orden resuelta?            |
| Persona que configura su propia instalación | Elegir servicios, costos y lugar de procesamiento           | Pages, cliente OAuth, bot personal, clave Gemini opcional         | ¿Qué complejidad tolera y qué datos aceptaría enviar?                  |

El profesional aparece como contacto, autor o destinatario posible del material. No se encontró un espacio de trabajo para profesionales, roles de equipo ni separación por pacientes dentro de una misma cuenta. Compartir archivos no equivale a delegar acceso al archivo.

## Cuatro recorridos que explican el producto

1. **Entrar y formar el archivo.** Acceso con Google o prueba sin cuenta → alta individual, lote o Bandeja → lectura y corrección → validación → guardado. Si se trabaja sin red en un flujo compatible, el cambio queda en el navegador hasta sincronizar. Salir de la demo reinicia su contenido.
2. **Encontrar y entregar.** Resumen o búsqueda global → detalle o Biblioteca → filtrar y seleccionar → elegir adjuntos y enlaces → descargar, imprimir o compartir según el contexto. Una exportación para respaldo tiene un alcance distinto de un paquete para consulta.
3. **Cerrar una consulta.** Turno programado → registrar asistencia y datos de la consulta → adjuntar orden o receta → programar aviso → cargar resultado o marcar compra. Hoy el primer estudio vinculado basta para retirar la orden de pendientes. Un resultado importado por otra vía no adquiere ese vínculo por coincidencia de nombre.
4. **Revisar el tiempo transcurrido.** Historia clínica reúne registros. Episodios agrupa síntomas, medicación y eventos. Laboratorio ordena valores y referencias por serie. Ficha médica calcula controles con intervalos elegidos por la persona. Estas perspectivas conviven, pero preparar un resumen relevante para un turno todavía requiere combinar varias vistas.

## Dónde se guarda cada decisión

| Lugar                          | Qué conserva                                                                                                              | Consecuencia para el producto                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Drive de la cuenta conectada   | Fichas, adjuntos y relaciones. Las revisiones permiten detectar cambios de otra sesión                                    | Es la referencia entre dispositivos. Un cambio local en espera todavía no está disponible en el otro equipo                                     |
| Navegador                      | Sesión temporal, caché, cola por cuenta, borradores opcionales, favoritos locales por cuenta y preferencias del navegador | Cerrar sesión y borrar datos del sitio producen efectos distintos. Las preferencias, incluida la clave opcional, no se aíslan igual que la cola |
| Servicios opcionales           | Calendar recibe eventos, Gemini puede recibir documentos y Telegram recibe lo que se manda al bot                         | La elección de canal cambia quién recibe información. La lectura local de metadatos no describe todos los recorridos                            |
| Entrega fuera de la aplicación | ZIP, archivos, enlaces, resumen impreso                                                                                   | La persona necesita anticipar contenido y omisiones. Ocultar campos en pantalla no garantiza excluirlos de un archivo                           |

Ver [modelos](../../src/domain/models.ts), [sesión y sincronización](../../README.md), [preferencias](../../src/presentation/state/preferencesStore.ts), [favoritos](../../src/presentation/state/favorites.ts) y [bot](../telegram.md).

## Criterio de éxito

**Indicador propuesto** · Proporción de participantes que, en una segunda sesión, encuentran y preparan el documento correcto para un turno sin incluir material ajeno. El denominador son quienes reciben el mismo caso de prueba con archivo previamente cargado. Registrar por separado los bloqueos de conexión, de selección y de comprensión. Observar también si identifican una orden parcial y un dato sin revisar. Un envío inesperado o un archivo ajeno invalida el éxito de la tarea.

Empezar con sesiones observadas y expedientes ficticios, sin recopilar historiales, búsquedas, nombres, documentos ni claves. La frecuencia de apertura diaria sería una señal ambigua en un archivo de uso episódico. Medir el regreso cuando llega un resultado o se acerca una consulta.

## Límites estratégicos

- Mantener la lectura local y la decisión explícita sobre servicios externos. Las sugerencias deben poder corregirse y rastrearse al original.
- Favorecer portabilidad, recuperación y acceso básico. No hay evidencia suficiente para introducir pagos. Ver la [evaluación de crecimiento](PRODUCT_ROADMAP.md#crecimiento-y-modelo-de-negocio).
- Mantener la responsabilidad clínica fuera del producto. Un intervalo configurado, una antigüedad o una referencia transcripta no constituyen por sí mismos una indicación médica.
- Separar hallazgos de hipótesis. El [inventario](FEATURE_AUDIT.md) explica lo que se comprobó. Los [beneficios y prioridades](FEATURE_OPPORTUNITIES.md) son juicios de producto sujetos a validación.
