# Sprint 3 · Decisiones e historial de recomendaciones UML

Este informe registra el incremento técnico entregado y las comprobaciones realizadas. La aceptación funcional y la fecha de cierre del sprint quedan por registrar.

## Objetivo del sprint

Permitir que los colaboradores tomen y consulten decisiones sobre las recomendaciones UML, con un registro de quién decidió, cuándo y sobre qué versión del diagrama. La evaluación de las reglas, la colaboración y las sugerencias del modelo forma parte del alcance previsto.

## Resultado por historia

| Historia | Estado | Resultado y comprobación |
|---|---|---|
| HU-14 · Aceptar o rechazar recomendaciones | Implementada y verificada | Creadores y editores pueden registrar o cambiar la decisión compartida. Se comprobó el rechazo de escrituras de usuarios de solo lectura, el manejo de solicitudes repetidas y el conflicto al decidir sobre una revisión desactualizada. |
| HU-15 · Consultar el historial de decisiones | Implementada y verificada | Los miembros autorizados pueden consultar el historial paginado por proyecto. Cada entrada identifica la recomendación, la decisión, el autor, la fecha y la versión del diagrama. El historial conserva decisiones de versiones anteriores. |
| HU-16 · Aplicar una corrección desde el panel | Fuera del incremento | La historia es opcional. Las correcciones se realizan desde el editor. |
| HU-17 · Verificar reglas y recorridos de grafo | Verificación parcial | Pasaron las pruebas existentes de multiplicidades, duplicados, ciclos y desconexiones. Queda pendiente preparar y ejecutar el conjunto de diagramas previsto para la evaluación final. |
| HU-18 · Evaluar el análisis semántico y medir tiempos | Pendiente | Falta revisar diagramas etiquetados por el equipo, medir aciertos y falsas alarmas y registrar la latencia hasta el resultado final. Las pruebas simuladas de OpenAI cubren el manejo de sus respuestas, pero no miden la calidad de sus sugerencias. |
| HU-19 · Verificar la colaboración y las funciones existentes | Verificación parcial | Se probaron guardado, recarga, permisos, sincronización entre tres clientes y reconexión. Queda pendiente la revisión de la generación de proyectos con diagramas anteriores. |

## Configuración y uso

Se reutilizan las tablas de validación creadas en el sprint 1. Este incremento no requiere una migración adicional.

1. Inicia el backend y el frontend con la configuración descrita en el [informe de entrega del sprint 2](../sprint-02/informe-entrega.md).
2. Abre un proyecto, guarda el diagrama y entra en **Avisos UML**.
3. Selecciona un aviso de la revisión vigente. Con el rol de creador o editor, elige **Aceptar recomendación** o **Rechazar recomendación**.
4. Abre **Historial de decisiones** para consultar los registros. Los usuarios de solo lectura también pueden abrirlo.

## Flujo y organización

| Operación | Comportamiento |
|---|---|
| `GET /api/projects/:id/validation/decisions` | Devuelve el historial del proyecto para miembros autorizados. El filtro `noticeId` permite consultar la decisión más reciente de un aviso. |
| `POST /api/projects/:id/validation/notices/:noticeId/decisions` | Registra la decisión si el usuario puede editar y el aviso pertenece a la revisión vigente. Recibe el tipo de decisión y el identificador de la decisión que el usuario vio, o `null` si aún estaba pendiente. |
| Evento `validation-decisions-changed` | Indica a los miembros autorizados que vuelvan a consultar la decisión y el historial. El panel también los recupera al reconectarse. |

La decisión y su registro de auditoría se guardan en la misma transacción. Si llegan dos solicitudes iguales, se conserva una sola decisión. Si dos colaboradores intentan guardar decisiones distintas desde el mismo estado, el segundo recibe un conflicto y puede consultar el estado actualizado.

Aceptar o rechazar registra la decisión del equipo. La resolución del aviso depende de lo que encuentre una nueva validación del diagrama. El historial registra decisiones por aviso y versión. La identificación automática de un mismo problema a través de distintas versiones queda pendiente.

## Verificación

1. **Backend.** `npm run build` y `npm test` desde `backendia`, con `VALIDATION_TEST_DATABASE_URL` apuntando a una base PostgreSQL local y aislada. Pasaron **18 pruebas**, incluida la integración de decisiones con PostgreSQL y tres clientes Socket.IO.
2. **Contratos de interfaz.** `npm run test:validation` desde `diagramadoria`. Pasaron **4 pruebas**.
3. **Panel en Chrome.** `npm run test:validation:ui` desde `diagramadoria`, con Playwright disponible. Pasaron los recorridos de creador, editor y solo lectura. Esta prueba usa la interfaz real con respuestas HTTP simuladas. La persistencia y la comunicación entre clientes se comprobaron en la suite del backend.
4. **Comprobaciones de código.** Pasaron la compilación del backend, la comprobación de tipos de la aplicación frontend y `npm run lint:validation`.

La verificación técnica cubre el registro de decisiones, su consulta y los permisos. Quedan pendientes las pruebas de aceptación con usuarios y la evaluación final de calidad y tiempos del módulo.
