# Oportunidades de producto

[Contexto](PRODUCT_OVERVIEW.md) · [Evidencia A01–A18](FEATURE_AUDIT.md) · [Matriz y secuencia](PRODUCT_ROADMAP.md)

**Recomendación.** Empezar por decisiones que la persona necesita tomar con información completa. Qué sale de su dispositivo, qué revisó, qué guardó realmente, qué puede llevar y qué estudio responde a una orden. A partir de ahí se puede mejorar la continuidad entre consultas.

Los hechos remiten al inventario y al código activo. **Impacto** y **beneficio** son efectos esperados. **Validación** identifica cómo refutar la hipótesis antes de ampliar el alcance. Los ejemplos son ficticios. Confianza alta indica una brecha reproducible o una regla inequívoca con solución acotada. Media indica incertidumbre de uso o de solución. Baja requiere descubrir primero si existe suficiente interés. No son probabilidades.

El esfuerzo incluye diseño, implementación y pruebas. **XS** es un ajuste aislado, **S** un flujo sin migración, **M** varios componentes o persistencia acotada, **L** cambios de modelo y sincronización y **XL** migración y recuperación entre entidades. **P0** protege decisiones inmediatas, **P1** completa el flujo principal, **P2** amplía su utilidad y **P3** requiere validación previa. Las estimaciones se basan en la infraestructura actual. Se desconoce la capacidad del equipo.

## O01 · Elegir dónde se analiza cada documento

**Brecha funcional · P0 · Impacto alto · M · Confianza alta**

**Problema y evidencia.** La explicación de lectura local no alcanza para anticipar un envío a Gemini. A18 muestra que [la elección del motor](../../src/data/pdf-analysis.ts#L64) depende de la clave y la conexión. [Preferencias](../../src/presentation/components/PreferencesDialog.tsx#L185) explica el uso de la clave una vez. Un lote puede involucrar varios documentos.

**Solución y ejemplo.** Mostrar el destino antes de procesar. Para un PDF, ofrecer lectura local como opción inicial y «Enviar a Gemini» como alternativa. En un lote de seis, permitir elegir dos, identificar qué datos adicionales se adjuntan al pedido y aclarar el posible consumo de cuota. Si la tarea solo admite Gemini, ofrecer cancelar o completar a mano. Rectificar el texto público y explicar cómo borrar la clave.

**Beneficio e impacto.** La persona puede limitar cada envío sin desconfigurar la aplicación. Reduce la distancia entre la promesa de privacidad y la operación real.

**Viabilidad y riesgos.** Reutilizar los clientes y separar selección de motor de disponibilidad de clave en editor, lote y análisis de órdenes/recetas. Sin servidor nuevo. Preferencia local, elección por ejecución. No arrastrar autorización ni clave visible a otra sesión. El riesgo es generar fatiga por avisos o confundir una descarga de Drive con análisis externo. Distinguir ambos destinos. Costo variable solo al invocar al proveedor.

**Aceptación preliminar**

- Con clave y red, elegir local o cancelar genera cero solicitudes a Gemini. El OCR ordinario conserva su comportamiento local.
- La confirmación de lote describe archivos y contexto enviado. Una modificación de selección, cuenta o sesión invalida la confirmación anterior. Un fallo local nunca deriva a la nube por sí solo.
- Órdenes y recetas muestran el proveedor antes de enviar. La política pública, Preferencias y la acción explican los mismos destinos. La clave se puede retirar.

**Validación.** Pedir que predigan quién recibirá cada uno de tres archivos antes de confirmar. Si hay errores, cambiar la decisión visible antes de habilitarla.

## O02 · Distinguir resultados pendientes de resultados revisados

**Mejora central · P0 · Impacto alto · M · Confianza alta**

**Problema y evidencia.** A14 documenta que [la lista](../../src/presentation/components/LaboratoryView.tsx#L51) usa el último punto y [el historial](../../src/presentation/components/LabSeriesDetail.tsx#L343) suprime el aviso de revisión. El estado, la página de origen y la casilla «Revisado» ya existen.

**Solución y ejemplo.** Separar «Último revisado» de «Pendiente de cotejo», con fecha y referencia de cada punto. Desde una serie abrir el informe y volver al indicador del editor. Si en abril hay un dato revisado y en junio uno provisional, ambos quedan visibles. Junio no sustituye la referencia de abril en el resumen de revisados.

**Beneficio e impacto.** Permite cotejar la transcripción antes de reutilizarla. Hace más confiables las series sin agregar interpretación médica.

**Viabilidad y riesgos.** Reutilizar `biomarkerSeries`, `source.page`, `pendingReview`, detalle y guardado por revisión. Aplicar la misma regla en favoritos, lista, gráfico y recuentos. Sin migración ni IA adicional. No llamar «verificado por un profesional» a lo que marcó la persona. Evitar ocultar mediciones nuevas y revisar el tratamiento de registros antiguos sin procedencia.

**Aceptación preliminar**

- Una serie solo provisional muestra «Sin resultados revisados» y acceso al original. Los pendientes tienen texto además de color y no cuentan como revisados fuera de rango.
- En una serie mixta, gráfico, valor, fecha, unidad y referencia del resumen usan el mismo punto revisado. Las advertencias de escala siguen vigentes.
- Corregir y guardar actualiza todas las vistas. Cancelar, perder conexión o encontrar una revisión más nueva conserva la distinción y explica qué falta sincronizar.

**Validación.** Presentar series mixtas y pedir identificar el último dato cotejado, localizar su fuente y corregir un valor inventado. Registrar confusiones y tiempo de recorrido.

## O03 · Mostrar qué se podrá recuperar antes de descargar o restaurar

**Mejora rápida · P0 · Impacto alto · S · Confianza alta**

**Problema y evidencia.** A16 muestra que [la exportación](../../src/presentation/components/ExportDialog.tsx) cuenta turnos y adjuntos de estudios. [El plan de restauración](../../src/domain/backup-restore.ts) no reconstruye archivos de turno. La vista de cantidades no explica todas las omisiones ni los vínculos inciertos.

**Solución y ejemplo.** Añadir un resumen de cobertura calculado a partir de la selección real. Para un turno con una receta y dos estudios, indicar «2 informes incluidos · 1 receta sin archivo · avisos no incluidos». Antes de restaurar distinguir coincidencias, elementos omitidos y relaciones que no se pueden asegurar. Orientar a Documentos para obtener una orden aparte cuando esté disponible.

**Beneficio e impacto.** Permite decidir si la copia sirve antes de cambiar de dispositivo o confiarla a otra persona. Reduce falsas expectativas sin esperar a un nuevo formato.

**Viabilidad y riesgos.** Extender las vistas previas de `selectExportSnapshot` y `buildBackupRestorePlan` con metadatos ya cargados. Sin cambiar el ZIP ni consultar cada archivo remoto. Una ficha declarada con adjunto no demuestra que los bytes estén disponibles. Si el ZIP antiguo no permite inferir la cantidad, mostrar «cobertura desconocida».

**Aceptación preliminar**

- Cambiar entre total, filtrado y sin adjuntos actualiza incluidos y excluidos. Explicar cuándo se incluyen notas o costos de registros relacionados y cuándo se omiten ficha, episodios o archivos.
- Antes de la primera escritura se advierte si los turnos apuntan a estudios aún sin correspondencia. Se puede cancelar sin cambios. Ningún ZIP v1 se presenta como copia íntegra.
- El resumen distingue metadatos y archivos recuperables con un ZIP ficticio que contiene turnos, órdenes y estudios.

**Validación.** Mostrar tres configuraciones, pedir anticipar qué se recuperará y contrastarlo con el ZIP. Si se sigue interpretando como respaldo total, revisar el nombre de la acción.

## O04 · Explicar por qué falta un documento al preparar la consulta

**Mejora rápida · P1 · Impacto alto · S · Confianza alta**

**Problema y evidencia.** A02 y A11. [Resumen](../../src/presentation/components/Resumen.tsx#L343) permite seleccionar fichas. [PrepareAppointment](../../src/presentation/components/AppointmentStudies.tsx#L138) omite la acción en demo y solo muestra el botón si reunió fuentes. Una selección puede quedar sin salida.

**Solución y ejemplo.** Mostrar «3 seleccionados · 1 listo · 2 sin archivo disponible» y una causa por ficha. Conservar la selección al reintentar. En demo ofrecer una vista previa estática y rotulada del paquete ficticio de rodilla, sin simular que se guardó o envió algo.

**Beneficio e impacto.** La persona puede corregir la selección mientras prepara el turno. Alguien que explora sin cuenta puede evaluar el resultado antes de conectar Drive.

**Viabilidad y riesgos.** Reutilizar la clasificación de fuentes, los cambios pendientes y los estados vacíos de `ConsultationPackageDialog`. Sin nuevos archivos persistentes ni servidor. Evitar doble conteo de adjunto y visor, distinguir fichas de recursos y no prometer que un enlace externo abrirá.

**Aceptación preliminar**

- Con cero fuentes se explica si falta adjunto, conexión, sincronización o acceso. Ofrecer la acción aplicable, como editar o reintentar. Si la causa es incierta, expresarlo.
- Con selección mixta se enumeran las exclusiones antes de generar el paquete. Un visor válido puede utilizarse sin PDF. Los enlaces siguen requiriendo selección.
- La demo funciona sin red externa y nunca ofrece enviar documentos reales. El lector de pantalla recibe el cambio de disponibilidad.

**Validación.** Dar un caso con una ficha vacía, un visor y una orden. Pedir explicar qué se podrá llevar y resolver la ausencia sin asistencia.

## O05 · Vincular un estudio ya archivado a una orden

**Brecha funcional · P1 · Impacto alto · M · Confianza media**

**Problema y evidencia.** A05 y A10. [La acción actual](../../src/presentation/components/AppointmentDetailDialog.tsx#L283) inicia una carga con identificadores de origen. Un estudio traído antes por lote, Bandeja o Telegram puede figurar en Biblioteca y dejar la orden abierta. Asociarlo como estudio del turno no completa el par de IDs de la orden.

**Solución y ejemplo.** Junto a «Cargar resultado», ofrecer «Elegir de Biblioteca». Buscar por fecha, título e institución, previsualizar y confirmar. Si el laboratorio ya llegó por lote, relacionar esa misma ficha sin subir otra copia. En la primera versión explicar que el vínculo da por resuelta la orden y ofrecer cancelar si aún faltan resultados.

**Beneficio e impacto.** Evita repetir la carga y permite que varios canales de entrada converjan en el mismo historial. La frecuencia real de este problema se desconoce.

**Viabilidad y riesgos.** Depende de orden vigente y estudio sincronizado de la misma cuenta. Reutilizar selector de estudios, par de origen, revisión y repositorio. Empezar conectado. La [persistencia actual](../../src/data/drive-study-repository.ts) hereda el origen anterior si se omite el campo. Desvincular requiere una instrucción explícita y preservar otros vínculos. Hay riesgo de que dos dispositivos elijan estudios diferentes. Detectar ambigüedad tras recargar y no resolverla por orden de llegada.

**Aceptación preliminar**

- Un estudio elegible conserva ID, adjunto, biomarcadores y relación con la operación. No se crea otra ficha. Al recargar se puede llegar desde la orden al estudio y ver el origen desde el estudio.
- Un vínculo ajeno, una revisión desactualizada o una orden retirada impiden confirmar en silencio. Ante dos coincidencias mostrar revisión requerida.
- Deshacer restablece el pendiente si no quedan resultados. No elimina el estudio ni modifica los estudios previos del turno.

**Validación.** Reconstruir con datos ficticios casos de carga anterior al turno y órdenes simples. Si predominan órdenes con entregas parciales, lanzar junto con O06.

## O06 · Mantener abierta una orden con entregas parciales

**Mejora central · P1 · Impacto alto · L · Confianza media**

**Problema y evidencia.** A10. [findOrderStudy](../../src/domain/medical-orders.ts) devuelve una coincidencia y `pendingMedicalOrders` descarta la orden al encontrarla. El modelo permite que varios estudios indiquen el mismo origen, pero el detalle ofrece un único resultado.

**Solución y ejemplo.** Reunir los resultados por orden y permitir «Faltan resultados», «Completar» y «Reabrir». Si una orden incluye dos prácticas que llegan en días diferentes, al adjuntar la primera se elige mantener el pendiente. Evitar obligar a desglosar prácticas o inferirlas por IA.

**Beneficio e impacto.** Visibiliza lo que falta y evita que el primer documento determine el cierre de toda la tarea.

**Viabilidad y riesgos.** Reutilizar O05. Persistir estado de cierre por adjunto con revisión de turno, extender cola, reglas, búsqueda, Resumen y respaldo. Las órdenes antiguas con resultado conservan el comportamiento previo hasta revisión explícita. Los guardados separados pueden quedar incompletos. Reconciliar antes de retirar un aviso y conservar el estado más prudente ante conflicto.

**Aceptación preliminar**

- El primer resultado parcial sigue en Pendientes. Dos resultados se abren por separado. Completar retira el pendiente sin borrar originales.
- Desvincular el último resultado de una orden completada pide revisar el cierre. No se duplican avisos tras reintento ni se confunde un ID local con el primer estudio ya sincronizado.
- En otro dispositivo se conserva el estado tras sincronizar. Una orden antigua se puede reabrir sin crear otra.

**Validación.** Contrastar cierre explícito con una pregunta al vincular. Si el caso múltiple es excepcional, dejar la elección tras una acción secundaria.

## O07 · Convertir un control configurado en una acción desde Resumen

**Mejora rápida · P1 · Impacto medio · S · Confianza media**

**Problema y evidencia.** A02 y A13. [preventiveStatus](../../src/domain/health-tracking.ts) calcula último estudio compatible y próxima fecha. [La ficha](../../src/presentation/components/HealthProfileView.tsx#L627) muestra ese resultado, separado de la acción de pedir turno.

**Solución y ejemplo.** Mostrar controles próximos y atrasados en Resumen. Explicar qué estudio motivó el cálculo y abrir el editor existente para pedir turno. Para «Laboratorio anual» configurado por la persona, mostrar la fecha estimada y dejar elegir cuándo actuar.

**Beneficio e impacto.** Reduce la necesidad de recordar en qué sección consultar una fecha y favorece un regreso ligado a un objetivo personal.

**Viabilidad y riesgos.** Reutilizar el cálculo, `visibleStudies` y el aviso de tipo `booking`. Sin nuevas tablas. El alcance S no incluye sincronizar un estado de cumplimiento nuevo. Un criterio amplio puede encontrar otro estudio. No llamar «cumplido» a una coincidencia inferida ni crear avisos automáticos.

**Aceptación preliminar**

- Sin control configurado no aparece una invitación genérica. Sin coincidencia se muestra «Sin registro», nunca un atraso inventado.
- Se explica el criterio y se puede abrir la ficha. Si hay especialidad, se precarga. Si solo hay tipo, pedir el dato requerido por el aviso.
- El formulario requiere confirmación y muestra avisos similares existentes. Un archivo incompleto advierte la incertidumbre del cálculo.

**Validación.** Pedir que identifiquen qué estudio contó. Si aparecen coincidencias incorrectas frecuentes, validar primero una asignación manual.

## O08 · Abrir la coincidencia exacta desde la búsqueda global

**Mejora central · P2 · Impacto medio · M · Confianza alta**

**Problema y evidencia.** A07. [La paleta](../../src/presentation/components/CommandPalette.tsx#L203) reconoce varias entidades y luego navega a una sección. Las acciones también integran el conteo de resultados. En la demo una consulta inexistente dejó solo la opción de buscar en Biblioteca.

**Solución y ejemplo.** Conservar el identificador en memoria, abrir o enfocar el episodio u operación elegidos y devolver el foco al salir. Al buscar «rodilla», distinguir la intervención del episodio aunque compartan nombre. Separar comandos de registros y anunciar cero coincidencias.

**Beneficio e impacto.** Elimina una segunda búsqueda y vuelve más útil el archivo a medida que crece.

**Viabilidad y riesgos.** Extender `ArchiveSearchResult` y el patrón de destino pendiente de Turnos. Empezar con episodio y operación. Sin índices remotos. Proteger modo consultorio, cambio de cuenta y navegación hacia atrás. No incluir nombres o identificadores clínicos en la URL.

**Aceptación preliminar**

- Con dos elementos de igual nombre se abre el elegido mediante teclado y toque. Si desapareció, se explica y se ofrece volver.
- Cero registros anuncia «Sin coincidencias» aunque quede el comando de Biblioteca. Activarlo conserva el texto y permite limpiar filtros.
- Volver recupera el contexto en la misma sesión. Salir borra el destino temporal.

**Validación.** Medir aperturas equivocadas y pasos hasta el elemento correcto con una biblioteca sintética de más de una página.

## O09 · Preparar una consulta a partir del episodio

**Diferenciador · P2 · Impacto alto · L · Confianza media**

**Problema y evidencia.** A11–A13. [El resumen imprimible](../../src/presentation/components/ClinicalSummaryDialog.tsx#L24) elige los ocho estudios más recientes. El paquete reúne documentos y los [episodios](../../src/domain/models.ts) ya conectan eventos, estudios y turnos. Ninguna selección por relevancia para esa consulta reúne las tres fuentes.

**Solución y ejemplo.** Desde un turno, elegir episodio, revisar antecedentes vinculados y anotar preguntas privadas. Ofrecer una hoja opcional con período, observaciones y documentos seleccionados. En un control de rodilla puede interesar una radiografía antigua y dos observaciones recientes, aunque haya ocho estudios posteriores sin relación.

**Beneficio e impacto.** Reduce la reconstrucción manual del contexto. Permite explicar una secuencia con las propias palabras y entregar solo lo elegido.

**Viabilidad y riesgos.** Parte de O04. Reutilizar vínculos, resumen de episodio, impresión y paquete. Primera prueba con selección efímera. Guardar preguntas por turno exige distinguirlas de `notes`, que puede viajar a Calendar, y definir revisión, respaldo y borrado. Sin modelo generativo ni servidor adicional. La exposición excesiva es el riesgo principal.

**Aceptación preliminar**

- Se puede empezar sin adjuntos y agregar un estudio antiguo. Las sugerencias indican su origen y admiten exclusión.
- Preguntas, cobertura, contacto e importes quedan fuera de la entrega por defecto. Preguntas privadas nunca pasan a Calendar. La vista previa enumera cada sección y archivo final.
- Una referencia borrada aparece como faltante. Descargar no modifica los registros originales ni publica enlaces.

**Validación.** Comparar la tarea con el paquete actual. Exigir selección correcta y ausencia de material ajeno antes de atribuir valor al ahorro de tiempo.

## O10 · Restaurar un archivo con documentos y relaciones verificables

**Oportunidad de largo plazo · P1 por riesgo · Impacto alto · XL · Confianza media**

**Problema y evidencia.** A16. La exportación no contiene todos los binarios y el orden de escritura de [restore](../../src/presentation/components/BackupRestoreDialog.tsx#L256) puede dejar IDs antiguos. El plan omite coincidencias por claves que también podrían representar estudios distintos.

**Solución y ejemplo.** Primero asegurar los vínculos de v1. Después ofrecer respaldo versionado con inventario de archivos, integridad, órdenes, recetas, estado y avisos. Simular antes de escribir y mostrar conflictos. Al recuperar una consulta con dos estudios y una orden, cada enlace debe apuntar al registro del destino y la orden debe abrir el archivo correcto.

**Beneficio e impacto.** Da una salida comprobable a quien necesita recuperar o trasladar el archivo. La corrección de vínculos no debe esperar a la entrega completa.

**Viabilidad y riesgos.** Extender O03 con `JSZip`, repositorios de adjuntos, reservas de ID y un plan reanudable. Resolver mapas de turno, estudio, orden y evento antes de persistir vínculos. Incluir el estado de O06 si existe. Requiere versionar formato y almacenamiento local de progreso, sin base central. Costos de descarga, memoria, cuota de Drive y soporte. No conservar una copia local adicional sin informar. Tratar archivos importados como contenido no confiable.

**Aceptación preliminar**

- ZIP v1 sigue siendo legible. Un duplicado dudoso se puede comparar antes de unirlo. La simulación no escribe y reporta referencias sin destino, archivos inválidos y límites de tamaño.
- En un destino vacío con ID distintos, el ensayo exportar → restaurar → volver a exportar conserva relaciones, recuentos y bytes declarados. No arrastra permisos, claves ni identificadores de calendario de origen.
- Un corte y reintento no duplican registros. Cambiar de cuenta detiene el proceso. Los avisos recuperados requieren confirmación antes de generar notificaciones.
- Ningún archivo incompleto recibe el estado «Restauración completa». Se ofrece detalle de lo recuperado y pendiente.

**Validación.** Empezar con archivos sintéticos v1, colisiones de título y fecha, segundo destino, ZIP truncado y red interrumpida. Determinar tamaños viables en móvil antes de ofrecer migración masiva.

## O11 · Corregir el tipo faltante sin perder el borrador

**Mejora rápida · P1 · Impacto medio · S · Confianza alta**

**Problema y evidencia.** A03. En el intento vacío se observó el error al pie. [El guardado](../../src/presentation/pages/LibraryPage.tsx#L233) muestra el primer mensaje de validación. La dificultad para volver al campo en móvil es una hipótesis.

**Solución y ejemplo.** Asociar el error al selector de tipos y llevar el foco al primer campo corregible. Si una foto no permitió inferir el tipo, conservar la vista previa, la fecha y el nombre al elegirlo.

**Beneficio e impacto.** Facilita completar la primera carga con teclado o pantalla pequeña y reduce reintentos a ciegas.

**Viabilidad y riesgos.** Reutilizar reglas de dominio y controles del editor con claves de campo. Sin persistencia nueva. Evitar doble anuncio, salto de foco durante OCR y confundir errores de formulario con sesión o conflicto.

**Aceptación preliminar**

- Al guardar sin tipo se identifica y enfoca el control visible. El mensaje asociado se entiende sin color. La fecha futura y el visor inválido reciben tratamiento equivalente.
- Corregir conserva adjunto y demás campos. Escape cierra primero el selector. Los mensajes de sincronización conservan su acción específica.

**Validación.** Probar a 320 y 390 px, con teclado y lector de pantalla. Contar intentos hasta guardar y verificar que el archivo no se vuelva a seleccionar.

## O12 · Continuar el seguimiento después de una consulta sin orden

**Nueva capacidad · P2 · Impacto medio · M · Confianza media**

**Problema y evidencia.** A09–A10. [ReminderSource](../../src/domain/reminders.ts) permite un aviso independiente de reserva o uno ligado a un documento. Un pedido de volver más adelante sin orden no conserva su consulta de origen como parte del aviso.

**Solución y ejemplo.** Desde la consulta realizada elegir «Recordarme volver», precargar profesional y especialidad, y proponer revisar avisos existentes. Si la persona anota «volver en tres meses», elige la fecha y luego puede transformar el aviso en turno manteniendo el origen.

**Beneficio e impacto.** Evita transcribir datos y conserva el motivo del regreso dentro del archivo. Crea una ocasión natural para retomar el uso.

**Viabilidad y riesgos.** Extender el aviso `booking` con origen opcional, su validación, repositorio, cola y futura restauración O10. Reutilizar creación de turno desde aviso. Mantener título genérico en Calendar. Si la consulta desaparece, conservar el aviso independiente. Evitar duplicaciones con O07.

**Aceptación preliminar**

- Desde un turno realizado sin documentos se abre un aviso editable. Cancelar no crea nada. Ninguna nota clínica se copia al calendario por esta acción.
- Al agendar desde el aviso queda un solo turno y el aviso se completa después de guardar. Reintentar sin conexión no duplica eventos.
- Los avisos antiguos sin origen siguen funcionando. Si ya hay uno equivalente, se puede abrir o reprogramar.

**Validación.** Comparar el recorrido con «Recordarme pedir un turno» independiente. Descartar el nuevo vínculo si la precarga sola resuelve la tarea.
