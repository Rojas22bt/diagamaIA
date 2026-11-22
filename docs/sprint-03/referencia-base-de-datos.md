# Referencia para las reglas de base de datos y el historial de decisiones

Calle Terrazas, E. (2024). *Fundamentos y diseño de base de datos: Diseño conceptual, diseño lógico y diseño físico* (1.ª ed.). Santa Cruz, Bolivia.

Se mantiene la referencia del [sprint 2](../sprint-02/referencia-base-de-datos.md). La unidad 2, secciones 2.3 y 2.3.1 (pp. impresas 16–17, páginas 19–20 del PDF), sirve de base para preparar los casos de asociaciones y multiplicidades del sprint 3. El libro respalda la interpretación de los diagramas. Las tablas de decisiones e historial corresponden al diseño de Diagramador Inteligente.

## Casos para verificar asociaciones

| Caso | Lectura esperada |
|---|---|
| `Cliente (1) ─── (1..*) NotaVenta` | Cada cliente tiene una o más notas de venta. Cada nota corresponde a exactamente un cliente. |
| `Alumno (1..*) ─── (1..*) Materia` | Ambos extremos admiten varias instancias. La relación es válida en el modelo conceptual. La conveniencia de representar la relación con una clase intermedia se revisa según el contexto. |
| `Categoría (1..*) ─── (1..1) Producto` | Cada categoría tiene exactamente un producto y cada producto puede pertenecer a varias categorías. La regla R07 sugiere invertir las multiplicidades si cada producto debe pertenecer a una sola categoría. Si se permiten categorías vacías, corresponde `0..*` junto a Producto. |
| `Categoría (1..1) ─── (1..1) Producto` | Cada categoría queda limitada a un producto. La regla R07 recomienda permitir varios productos si así funciona el catálogo. Una asociación uno a uno puede ser válida en otros casos. |
| `3..1` | Los límites están invertidos. El motor debe señalar la multiplicidad inválida y localizar la relación. |

La multiplicidad de un extremo indica cuántas instancias de esa clase se relacionan con una instancia del otro extremo. La navegabilidad se interpreta por separado. Sigue pendiente decidir cómo tratar los intervalos separados por comas que aparecen en la tabla de la p. 16.

## Datos del historial

| Registro | Información que conserva |
|---|---|
| `Proyecto` | El diagrama guardado que sirve de base para la revisión. |
| `ValidationRun` | El proyecto, la versión del contenido, el catálogo de reglas y el estado de la revisión. |
| `ValidationNotice` | La regla, la explicación, la recomendación y las referencias a los elementos señalados. |
| `ValidationAction` | La decisión, el aviso, el autor, la fecha y la versión del diagrama. |
| `Acciones_Proyecto` | La entrada de auditoría vinculada a la decisión. |

Una decisión y su entrada de auditoría se guardan juntas en PostgreSQL. Se comprueba el permiso de edición y la versión del aviso antes de registrar la acción. Las solicitudes repetidas que mantienen la decisión vigente reutilizan el registro existente. Si la decisión cambia, se agrega una entrada para conservar lo que sucedió antes.

Las decisiones de versiones anteriores permanecen disponibles en el historial del proyecto. Las tablas y sus relaciones provienen de la migración del sprint 1.

## Comprobaciones del sprint

- **Verificado.** Un editor puede cambiar una decisión. El historial conserva ambas entradas, con sus autores y la versión del aviso.
- **Verificado.** Un usuario de solo lectura puede consultar el historial. Una solicitud de escritura con ese rol se rechaza.
- **Verificado.** Un cambio de diagrama impide decidir sobre un aviso anterior y conserva las decisiones ya registradas.
- **Pendiente.** Completar el conjunto de diagramas previsto y usar casos revisados por el equipo para evaluar los aciertos, las omisiones y las falsas alarmas de OpenAI.

Los resultados y los comandos de prueba están en el [informe de entrega del sprint 3](informe-entrega.md).
