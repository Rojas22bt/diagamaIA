# Sprint 3

## Objetivo del sprint

Permitir que los colaboradores registren y consulten sus decisiones sobre las recomendaciones UML. Comprobar que el módulo detecte los casos esperados, mantenga los avisos sincronizados y entregue sugerencias de OpenAI que ayuden a revisar el diagrama.

## Arquitectura C4 del Sprint 3

El backend conserva la revisión del Sprint 2 y añade el registro de decisiones y la consulta de historial. Creadores y editores pueden aceptar o rechazar recomendaciones de la revisión vigente. Los miembros del proyecto pueden consultar el historial. Prisma registra la decisión y su entrada de auditoría en la misma transacción. Socket.IO notifica a los colaboradores que deben actualizar la información.

Los diagramas representan `OPENAI_MODEL=gpt-5.4-mini` dentro del servicio externo OpenAI. El C3 toma como alcance de este incremento el registro de decisiones y la consulta del historial, correspondientes a HU-14 y HU-15.

[Abrir los tres niveles en diagrams.net](c4-sprint-03.drawio) · [Informe de entrega](informe-entrega.md)

### C1 · Contexto

![Creadores y editores que deciden sobre recomendaciones, usuarios lectores y el servicio externo de OpenAI.](c1-contexto.png)

### C2 · Contenedores

![Frontend Web, Backend API, almacenamiento de las decisiones auditadas en PostgreSQL y OpenAI como sistema externo.](c2-contenedores.png)

### C3 · Componentes del Backend API

![Componentes del motor de validación con el servicio de decisiones e historial y sus relaciones con la API y Prisma.](c3-componentes.png)

## Historias de usuario

### HU-14

**Nombre de la historia de usuario:** Aceptar o rechazar recomendaciones.

**Como:** Creador o editor del proyecto.

**Quiero:** Aceptar o rechazar la recomendación de un aviso vigente.

**Para:** Dejar constancia de la decisión del equipo.

**Criterios de aceptación:**

- El creador y el editor pueden registrar o cambiar una decisión. Un usuario de solo lectura puede verla.
- La decisión queda asociada al autor, la fecha, el aviso y la versión del diagrama.
- Repetir la misma decisión no genera otro registro.
- Si otro colaborador cambió la decisión o el aviso ya no corresponde a la versión guardada, el sistema pide revisar el estado antes de volver a decidir.

**Conversación o reglas:**

- La decisión es compartida por el proyecto. Los cambios posteriores se agregan al historial.
- Aceptar o rechazar registra una decisión. Los cambios al diagrama se realizan desde el editor.

### HU-15

**Nombre de la historia de usuario:** Consultar el historial de decisiones.

**Como:** Miembro autorizado del proyecto.

**Quiero:** Consultar las decisiones sobre las recomendaciones del diagrama.

**Para:** Saber qué decidió el equipo, quién lo hizo y a qué versión correspondía.

**Criterios de aceptación:**

- El historial muestra el aviso, la decisión, el autor, la fecha y la versión del diagrama.
- Se pueden consultar decisiones de versiones anteriores, empezando por las más recientes.
- Los miembros con acceso de solo lectura también pueden consultar el historial.

**Conversación o reglas:**

- Se reutilizan los registros de decisiones y auditoría del proyecto.
- Una decisión anterior permanece vinculada al aviso y a la versión en que se tomó.

### HU-16

**Nombre de la historia de usuario:** Aplicar una corrección desde el panel.

**Como:** Creador o editor del proyecto.

**Quiero:** Ver y confirmar una corrección disponible para un aviso.

**Para:** Cambiar el diagrama sabiendo qué elementos se modificarán.

**Criterios de aceptación previstos:**

- Se muestra una vista previa antes de confirmar el cambio.
- Solo se ofrecen correcciones definidas por el sistema.
- Si el diagrama cambió después de la vista previa, se pide revisar la corrección antes de aplicarla.
- Después de guardar la corrección se vuelve a revisar el diagrama.

**Conversación o reglas:**

- Historia opcional, fuera del incremento entregado. Las correcciones se realizan desde el editor.

### HU-17

**Nombre de la historia de usuario:** Verificar las reglas de validación UML.

**Como:** Integrante del equipo de pruebas.

**Quiero:** Revisar diagramas con errores conocidos, ejemplos correctos y excepciones.

**Para:** Comprobar cuáles problemas detecta el motor y cuándo genera avisos innecesarios.

**Criterios de aceptación:**

- Se prepara el conjunto previsto de 15 diagramas con problemas conocidos, junto con casos correctos y excepciones.
- Se comprueba que los avisos señalen la clase o relación correcta.
- Se incluyen diagramas vacíos, de una sola clase y con grupos desconectados.
- Para cada caso se registra el resultado esperado, el observado y las diferencias.

**Conversación o reglas:**

- Ya pasaron las pruebas existentes de multiplicidades, duplicados, ciclos y desconexiones. El conjunto final queda pendiente.
- La conectividad se comprueba sin importar el sentido de las flechas. La navegabilidad se considera por separado.

### HU-18

**Nombre de la historia de usuario:** Evaluar las sugerencias de OpenAI y el tiempo de revisión.

**Como:** Integrante del equipo de desarrollo.

**Quiero:** Comparar las sugerencias con ejemplos revisados por el equipo y medir cuánto tarda el análisis.

**Para:** Saber cuándo la IA aporta sugerencias útiles y qué casos requieren mejorar.

**Criterios de aceptación:**

- El equipo define el resultado esperado antes de ejecutar cada ejemplo.
- Se registran los aciertos, los casos omitidos y las falsas alarmas.
- Se comparan los resultados y tiempos con y sin OpenAI usando los mismos ejemplos.
- Se mide el tiempo hasta recibir la revisión final y se informa el percentil 95.

**Conversación o reglas:**

- La evaluación final está pendiente. Las pruebas simuladas ya realizadas permiten comprobar cómo responde la aplicación ante fallos del servicio.

### HU-19

**Nombre de la historia de usuario:** Verificar la colaboración y las funciones existentes.

**Como:** Colaborador de un proyecto.

**Quiero:** Seguir abriendo, guardando y compartiendo diagramas después de incorporar las decisiones.

**Para:** Continuar trabajando con mis compañeros y recuperar los avisos al volver a conectarme.

**Criterios de aceptación:**

- Tres usuarios del proyecto pueden consultar los avisos de la misma versión.
- El historial se actualiza tras guardar una decisión y sigue disponible después de la reconexión.
- Un diagrama creado antes del módulo puede abrirse, guardarse y utilizarse para generar un proyecto.
- Los usuarios sin acceso al proyecto no reciben sus avisos ni decisiones.

**Conversación o reglas:**

- La sincronización, la reconexión, los permisos, el guardado y la recarga ya se comprobaron. Queda pendiente revisar la generación de proyectos con diagramas anteriores.

## Sprint Backlog

**Sprint número:** 3  
**Tiempo programado:** Por confirmar.  
**Fecha de inicio:** Por confirmar.  
**Fecha de fin:** Por confirmar.

| ID | Tareas | Estimación (horas) | Responsable | Estado |
|---|---|---:|---|---|
| HU-14-T01 | Registrar decisiones, comprobar permisos y evitar registros duplicados o respuestas a avisos desactualizados. | Por estimar | Por asignar | Implementado y verificado |
| HU-14-T02 | Incorporar las opciones de aceptar y rechazar al panel de avisos. | Por estimar | Por asignar | Implementado y verificado |
| HU-15-T01 | Mostrar el historial del proyecto con el autor, la fecha y la versión de cada decisión. | Por estimar | Por asignar | Implementado y verificado |
| HU-16-T01 | Definir las correcciones disponibles, la vista previa y la confirmación. | Por estimar | Por asignar | Fuera del incremento |
| HU-17-T01 | Completar el conjunto de diagramas y registrar los resultados de las reglas. | Por estimar | Por asignar | Verificación parcial |
| HU-18-T01 | Evaluar las sugerencias de OpenAI y medir el tiempo hasta la revisión final. | Por estimar | Por asignar | Pendiente |
| HU-19-T01 | Comprobar sincronización, reconexión, permisos, guardado y recarga. | Por estimar | Por asignar | Verificado |
| HU-19-T02 | Comprobar la generación de proyectos con diagramas anteriores. | Por estimar | Por asignar | Pendiente |

## Daily Scrum

Formato para registrar el seguimiento cuando se confirmen el periodo y las intervenciones del equipo.

| Día | ¿Qué hicimos para lograr el objetivo del sprint? | ¿Qué haremos para mejorar? | ¿Impedimento? |
|---|---|---|---|
| Por registrar | | | |

Consulta el [informe de entrega](informe-entrega.md) para ver los resultados técnicos y la [referencia de base de datos](referencia-base-de-datos.md) para revisar los ejemplos y el registro de decisiones.
