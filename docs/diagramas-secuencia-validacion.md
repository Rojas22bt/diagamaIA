# Diagramas de secuencia de la validación UML

El recorrido usa el código actual de Diagramadoria. El ejemplo inicial crea una clase `Cliente` con `nombre: String` y `Nombre: Int`. Ambos atributos se guardan y la regla `R05` detecta que sus nombres coinciden.

## 1. Crear un proyecto y abrir el editor

```mermaid
sequenceDiagram
    actor U as Usuario
    participant P as Panel de proyectos
    participant A as API de proyectos
    participant B as PostgreSQL
    participant E as Editor UML
    U->>P: Nuevo proyecto
    U->>P: Escribe el título y una descripción opcional del tema
    P->>A: POST /api/projects con name y description
    A->>A: Autentica y valida los datos de creación
    alt Datos válidos
        A->>B: Crea Proyecto y guarda la descripción
        A->>B: Asigna el rol creador y registra la creación
        A-->>P: 201 con ID, título, descripción y rol
        P->>A: GET /api/projects
        A-->>P: Lista de proyectos actualizada
        U->>P: Abre el proyecto
        P->>E: Navega a /diagram/{id}
        E->>A: GET /api/projects/{id}
        A->>B: Comprueba acceso y lee el proyecto
        B-->>A: Proyecto, diagrama y permisos
        A-->>E: Proyecto autorizado
        E-->>U: Muestra el lienzo y las herramientas del rol
    else Datos de creación inválidos
        A-->>P: 400 con el motivo
    end
```

El formulario vive en [ProjectDashboard.tsx](../diagramadoria/src/pages/ProjectDashboard.tsx#L77). La creación y la consulta pasan por [project.controllers.ts](../backendia/src/controllers/project.controllers.ts#L33). El diagrama queda en `Proyecto.diagrama_json` y el texto del tema en `Proyecto.descripcion`.

## 2. Crear la clase, repetir un atributo y guardar

```mermaid
sequenceDiagram
    actor U as Creador o editor
    participant E as Editor UML
    participant A as API de proyectos
    participant B as PostgreSQL
    participant V as Coordinador de validación
    U->>E: Pulsa + Clase
    E->>E: Asigna displayId y dibuja la clase
    U->>E: Edita Cliente y añade nombre String y Nombre Int
    U->>E: Pulsa Guardar cambios en la clase
    E->>E: Actualiza el lienzo y programa el autoguardado
    alt El usuario pulsa Guardar proyecto
        E->>E: Cancela el temporizador y prepara el modelo actual
    else El usuario deja que se autoguarde
        E->>E: Espera 900 ms y prepara el modelo actual
    end
    E->>A: PUT /api/projects/{id}/diagram con el JSON
    A->>B: Verifica permiso de edición y guarda diagrama_json
    A->>V: Programa la revisión de la versión guardada
    A-->>E: Confirma el guardado
    E->>E: Actualiza la revisión guardada que observa el panel
```

El editor guarda la lista de atributos, incluida la repetición, y serializa clases, relaciones y demás datos del modelo. El autoguardado usa una cola para ordenar las escrituras. Para colaborar, el editor también puede emitir cambios por Socket.IO. La revisión toma el diagrama guardado en PostgreSQL. El coordinador agrupa los guardados cercanos durante 500 ms por defecto, y abrir el panel también puede solicitar la revisión por HTTP. Véanse [la cola de autoguardado](../diagramadoria/src/pages/ConnectedDiagramPage.tsx#L498), [la edición de atributos](../diagramadoria/src/pages/ConnectedDiagramPage.tsx#L2971) y [el guardado del diagrama](../backendia/src/controllers/project.controllers.ts#L241).

## 3. Detectar R05 y mostrar el aviso

```mermaid
sequenceDiagram
    actor U as Usuario
    participant P as Panel Avisos
    participant A as API de validación
    participant V as Coordinador
    participant B as PostgreSQL
    participant R as Reglas locales
    U->>P: Abre Avisos
    P->>A: GET /api/projects/{id}/validation
    A->>B: Comprueba acceso al proyecto
    A->>V: Solicita la revisión vigente
    V->>B: Lee el diagrama y la descripción
    V->>V: Normaliza el diagrama y calcula la versión de revisión
    alt Ya existe una revisión utilizable
        V-->>A: Reutiliza la revisión y sus avisos vigentes
    else Se necesita una nueva revisión
        V->>R: Ejecuta checkRules sobre el diagrama normalizado
        R->>R: Agrupa atributos por clase y nombre normalizado
        R->>R: nombre y Nombre quedan en el mismo grupo
        R-->>V: R05 error con explicación y referencias
        V->>V: Ejecuta checkGraph y reúne los avisos locales
        V-->>A: Devuelve el resultado local y el estado de la revisión
    end
    A-->>P: Avisos de la revisión vigente
    P->>P: Comprueba el proyecto y la clave del diagrama visible
    P-->>U: Muestra Nombre repetido y permite ver detalles
    U->>P: Consulta la explicación y la recomendación
    P-->>U: Sugiere distinguir ambos atributos o revisar cuál sobra
    U->>U: Corrige los atributos desde Editar clase y vuelve a guardar
```

El guardado también inicia la revisión en segundo plano, aunque el panel esté cerrado. El coordinador reutiliza una revisión en curso o completa cuando corresponde a la misma versión. El panel abierto recibe `validation-result` por Socket.IO y consulta por HTTP mientras espera un resultado vigente. `R05` compara nombres tras recortar espacios y normalizar mayúsculas y acentos. La corrección de `R05` se hace en el editor porque el aviso indica que hay una coincidencia y la persona decide qué atributo necesita. Véanse [checkRules](../backendia/src/validation/rules.ts#L15), [el coordinador](../backendia/src/validation/coordinator.ts#L122) y [useLiveValidation](../diagramadoria/src/features/validation/hooks/useLiveValidation.ts#L8).

## 4. Revisar atributos, identidad heredada y normalización

```mermaid
sequenceDiagram
    participant V as Coordinador
    participant R as checkRules
    participant T as Tipos de atributos
    participant H as Herencia
    participant N as Normalización
    V->>R: Revisa las clases del diagrama guardado
    R->>N: Examina atributos y clases de asociación
    N-->>R: Indicios de 1FN, 2FN y 3FN
    R->>T: Aplica reglas de tipos a cada campo elegible
    T-->>R: R08 con tipo sugerido cuando hay evidencia
    R->>H: Sigue la herencia de subclase a superclase
    H->>H: Busca declaraciones repetidas y el ID de la clase base
    opt Coincide el nombre de un atributo heredado
        H-->>R: R11 con ambos atributos y una acción si procede
    end
    opt La subclase declara otro posible ID técnico
        H-->>R: R12 con el ID propio y la identidad heredada
    end
    R-->>V: Devuelve los hallazgos con sus referencias
```

`R08` puede proponer `Date` para una fecha de calendario o `Decimal` para un importe. `R11` detecta `estudiante.nombre` si `usuario` ya declara `nombre`. `R12` detecta un posible segundo ID como `estudiante.id_estudiante` si la identidad ya viene de `usuario.id_usuario`. Los casos ambiguos se explican para revisión manual. La normalización usa indicios del modelo y recomienda confirmar las claves y dependencias del negocio. Véanse [atributos](../backendia/src/validation/attribute-types.ts#L70), [atributos heredados](../backendia/src/validation/inherited-attributes.ts) y [normalización](../backendia/src/validation/normalization.ts).

## 5. Revisar relaciones, multiplicidades y asociaciones faltantes

```mermaid
sequenceDiagram
    participant V as Coordinador
    participant R as checkRules
    participant M as Multiplicidades
    participant F as Reglas de asociaciones
    V->>R: Revisa la estructura de cada relación guardada
    R->>R: Valida tipo y extremos
    opt Tipo desconocido o extremo ausente
        R->>R: Añade R02 o R03 con la relación afectada
    end
    opt La relación admite multiplicidades
        R->>M: Interpreta mínimo y máximo junto a cada extremo
        M-->>R: Rangos válidos o inválidos
        R->>R: Emite R01 si el rango es inválido
        R->>R: Revisa muchos a muchos y el caso Categoría Producto
        R->>R: Propone corregir extremos de Cliente NotaVenta si están invertidos
    end
    R->>F: Busca asociaciones de venta que faltan
    F-->>R: R10 con extremos, multiplicidades y fundamento
    R-->>V: Hallazgos y propuestas disponibles
```

`R07` y `R09` revisan relaciones ya dibujadas. `R10` sugiere crear una asociación faltante como `Categoría–Producto` o `NotaVenta–Producto`. Las multiplicidades cuentan las instancias de la clase junto a la cual están escritas, por cada instancia del extremo opuesto. Para una asociación muchos a muchos, el modelo normalizado puede generar su clase de asociación. `R04` cubre el caso en que la regla recibe una asociación muchos a muchos sin esa clase. Véanse [reglas estructurales](../backendia/src/validation/rules.ts#L45), [multiplicidades](../backendia/src/validation/multiplicity.ts) y [asociaciones faltantes](../backendia/src/validation/missing-associations.ts).

## 6. Recorrer el grafo con BFS y DFS

```mermaid
sequenceDiagram
    participant V as Coordinador
    participant G as checkGraph
    participant B as BFS con cola
    participant D as DFS con pila
    V->>G: Envía clases y relaciones válidas
    G->>G: Comprueba la navegabilidad declarada de las asociaciones
    opt Ambos sentidos están marcados como no navegables
        G->>G: Añade G04
    end
    opt Hay asociaciones con navegabilidad explícita
        G->>B: Sigue los sentidos navegables desde cada clase
        B-->>G: Clases que quedan fuera de alcance
        G->>G: Añade G05 cuando corresponde
    end
    G->>D: Recorre herencia y composición por separado
    D->>D: Detecta un enlace hacia una clase de la ruta activa
    D-->>G: Ruta del ciclo para G01
    G->>B: Agrupa clases por conexiones sin dirección
    B-->>G: Componentes del diagrama
    opt Hay más de un componente
        G->>G: G02 para una clase sola y G03 para un grupo
    end
    G-->>V: Devuelve los hallazgos locales de grafo
```

Ejemplo de DFS. Con `A → B → C → A`, la pila conserva `A, B, C`. El último enlace vuelve a `A`, que está en la ruta activa, y el aviso muestra el ciclo. Ejemplo de BFS. Con dos grupos `A–B` y `C–D`, la cola iniciada en `A` alcanza `B` y se agota. La siguiente cola encuentra `C–D` y el sistema detecta dos componentes. Los recorridos están en [graph.ts](../backendia/src/validation/graph.ts).

## 7. Consultar a OpenAI y convertir la respuesta en avisos

```mermaid
sequenceDiagram
    participant V as Coordinador
    participant S as Servicio semántico
    participant I as OpenAI
    participant B as PostgreSQL
    participant P as Panel Avisos
    V->>S: Selecciona el contexto semántico
    S->>S: Prepara clases, relaciones, componentes y descripción del tema
    alt Hay clases seleccionadas para el análisis semántico
        V-->>P: Publica los avisos locales mientras espera el análisis
        V->>S: Solicita el análisis semántico
        S->>I: POST /v1/responses con el contexto del proyecto
        alt Respuesta válida
            I-->>S: Sugerencias estructuradas con referencias y fundamento
            S->>S: Comprueba referencias y valida las propuestas de edición
            S-->>V: Devuelve hallazgos S02 a S07 aplicables al contexto
            V->>V: Integra avisos locales y semánticos y evita duplicar vínculos
        else La consulta falla o la respuesta es inválida
            S-->>V: Informa el fallo de análisis
            V->>V: Conserva los avisos locales con estado parcial
        end
    else No hay clases seleccionadas
        V->>V: Conserva el resultado de la revisión local
    end
    V->>B: Verifica la versión actual del diagrama y la descripción
    alt La versión sigue vigente
        V->>B: Guarda ValidationRun y ValidationNotice
        V-->>P: Publica la revisión vigente
    else El proyecto cambió durante la consulta
        V->>V: Descarta el resultado anterior
    end
```

La existencia de `R05` u otro aviso local no determina si hay consulta a la IA. La consulta se hace cuando el contexto semántico contiene clases seleccionadas. Una descripción como «Cada préstamo pertenece a un único socio» aporta evidencia para revisar una multiplicidad. Si el dominio deja una condición decisiva abierta, una sugerencia estructural puede pedir que se confirme antes de ofrecer un cambio. Véanse [contexto y llamada a OpenAI](../backendia/src/validation/semantic.ts), [versión de la revisión](../backendia/src/validation/project-context.ts) y [guardado de avisos](../backendia/src/validation/service.ts#L76).

## 8. Aceptar, conservar o aplicar una recomendación

```mermaid
sequenceDiagram
    actor U as Creador o editor
    participant P as Panel Avisos
    participant A as API de validación
    participant D as Servicio de decisiones
    participant B as PostgreSQL
    participant E as Editor y colaboradores
    U->>P: Abre un aviso y revisa las acciones disponibles
    P->>A: GET /api/projects/{id}/validation/decisions
    A-->>P: Última decisión para el aviso
    U->>P: Elige aplicar, aceptar, rechazar o conservar
    P->>A: POST /api/projects/{id}/validation/notices/{noticeId}/decisions
    Note over P,A: Envía la decisión, la opción elegida y el ID previo
    A->>D: Procesa la decisión
    D->>B: Bloquea el proyecto en una transacción
    D->>D: Comprueba el rol, la opción y la versión vigente
    alt El aviso y la decisión siguen vigentes
        opt El usuario acepta una corrección disponible
            D->>D: Revalida y aplica la propuesta guardada en el servidor
            D->>B: Actualiza diagrama_json
        end
        D->>B: Registra la decisión y resuelve el aviso
        D-->>P: Notifica que cambió el historial
        opt Cambió el diagrama
            D->>D: Programa una revisión de la versión nueva
            D-->>E: Sincroniza el cambio por Socket.IO
        end
        D-->>A: Devuelve la decisión y el cambio cuando lo hay
        A-->>P: Confirma y cierra el detalle
        opt La respuesta incluye un cambio
            P->>E: Aplica el cambio devuelto por la API
        end
    else El usuario carece de permiso de edición
        D-->>A: Rechaza con 403
        A-->>P: Informa que el rol no permite decidir
    else La decisión o versión ya cambió
        D-->>A: Conflicto 409
        A-->>P: Pide revisar el estado actual
    end
```

El servicio acepta decisiones de creador y editor. Los miembros con permiso de vista pueden consultar los avisos y el historial. Una propuesta puede cambiar un tipo, quitar un atributo, corregir una relación, crear un vínculo o eliminar una clase aislada cuando la opción sea válida. Por ejemplo, **Quitar ID propio de la subclase** en `R12` pasa a `applyReview()`, que elimina el atributo concreto de la subclase indicada en la propuesta. Las propuestas de creación de `R10` y `S07` pasan por `applyNewRelation()`. Un aviso informativo permite resolverlo sin modificar el diagrama. El historial registra autor, fecha, aviso y versión. Véanse [el componente de decisiones](../diagramadoria/src/features/validation/components/ValidationDecisions.tsx#L75), [la transacción](../backendia/src/validation/decisions.ts#L26) y [la sincronización](../backendia/src/validation/service.ts#L25).

## Catálogo de casos para seguir las secuencias

| Código | Ejemplo que activa la comprobación | Qué ofrece el aviso |
|---|---|---|
| `R01` | Multiplicidad `3..1`. | Pide corregir el rango. |
| `R02` | El JSON usa un tipo de relación que el editor desconoce. | Sugiere elegir un tipo reconocido. |
| `R03` | Una relación apunta a una clase ausente. | Pide revisar los extremos o quitar la relación. |
| `R04` | La regla recibe una asociación muchos a muchos sin clase de asociación. | Sugiere revisar si hace falta describir los datos del vínculo. |
| `R05` | `nombre` y `Nombre` en una clase o clase de asociación, o nombres repetidos entre clases. | Identifica la coincidencia y orienta la edición manual. |
| `R07` | `Categoría–Producto` está dibujada uno a uno y el escenario admite varios productos por categoría. | Explica cuántas instancias indica cada extremo y qué multiplicidad revisar. |
| `R08` | `fecha: String` o `monto: Float` en un contexto de dinero. | Propone un tipo como `Date` o `Decimal` y permite aplicar una opción disponible. |
| `R09` | Cada nota queda vinculada a muchos clientes y cada cliente a una nota, con los extremos del caso habitual invertidos. | Ofrece corregir las multiplicidades junto a las clases correspondientes. |
| `R10` | Falta `Categoría–Producto` o `NotaVenta–Producto` en un modelo que contiene ambas clases. | Propone una asociación con multiplicidades y, cuando corresponde, una clase de asociación. |
| `R11` | La subclase y un ancestro declaran `nombre`. | Explica la coincidencia y puede ofrecer quitar la declaración de la subclase. |
| `R12` | `estudiante.id_estudiante` parece duplicar la identidad de `usuario.id_usuario`. | Propone reutilizar la identidad heredada y, en el caso elegible, quitar el ID propio. |
| `1FN` | `telefono1`, `telefono2` o un atributo con tipo `List`. | Pide revisar si cada valor corresponde a una fila relacionada. |
| `2FN` | Una clase de asociación contiene un dato que parece depender solo de uno de los extremos. | Pide comprobar la dependencia respecto de la clave compuesta. |
| `3FN` | `Producto.categoriaNombre` reproduce `Categoria.nombre` a través de la relación. | Pide confirmar la dependencia y si el dato copiado conserva un valor histórico. |
| `G01` | Un ciclo de herencia o composición. | Muestra la ruta del ciclo para revisarla. |
| `G02` | Una clase aislada en un diagrama con otros componentes. | Permite revisar si conviene conectarla, conservarla o eliminarla según el caso. |
| `G03` | Dos grupos de clases conectados internamente y separados entre sí. | Muestra el grupo y las alternativas de conexión disponibles. |
| `G04` | Ambos sentidos de una asociación están marcados explícitamente como no navegables. | Pide confirmar si la asociación representa solo estructura. |
| `G05` | Desde una clase no se alcanza a otra siguiendo las asociaciones con navegación declarada. | Identifica las clases fuera de alcance. |
| `S02` | Dos atributos de una clase parecen representar el mismo dato o un campo tiene un tipo improbable por su significado. | Explica qué verificar y, si existe un cambio concreto, ofrece editar el atributo. |
| `S03` | La descripción indica que un jugador conserva su registro aunque se disuelva el equipo, y el diagrama los une por composición. | Revisa el tipo, la multiplicidad o la dirección. Puede ofrecer una corrección sustentada. |
| `S04` | La IA encuentra un vínculo razonable para una clase o grupo desconectado, o una clase aislada que conviene eliminar. | Presenta una alternativa que se puede aplicar desde el detalle de la desconexión. |
| `S05` | La IA identifica razones para conservar una clase aislada. | Presenta esa alternativa en el detalle de la desconexión. |
| `S06` | Los roles de una asociación, su navegación u otros elementos UML parecen inconsistentes con el modelo. | Explica qué verificar y puede proponer una edición cuando existe evidencia. |
| `S07` | Falta una asociación, herencia, composición o agregación con fundamento propio. | Propone crear el vínculo incluso cuando las clases ya están conectadas por un camino indirecto. |

Para reproducir `R11` y `R12` juntos y revisar ejemplos de herencia, agregación y composición, importa el [diagrama de Biblioteca](../ejemplo-biblioteca-validacion.json) en un proyecto de prueba.
