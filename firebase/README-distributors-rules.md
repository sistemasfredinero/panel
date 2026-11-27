# Catálogo de distribuidoras: regla preparada, no desplegada

El panel guarda únicamente una cadena por ID:

```json
{
  "Distribuidoras": {
    "TAMPICO": {
      "10016": "Primitiva Gonzalez"
    },
    "POZA": {
      "00123": "Nombre de ejemplo"
    }
  }
}
```

Los valores son nombres, no objetos ni nodos llamados como la persona. Los IDs se conservan como claves de texto. `POZA RICA` se normaliza a `POZA`, la clave operativa existente.

## Uso del panel

Entra con Soporte, abre **Catálogo de distribuidoras**, descarga el layout vacío y completa una sola hoja con **PLAZA, ID, NOMBRE**. Configura la columna ID como Texto antes de capturar IDs con ceros iniciales. La revisión local detecta encabezados incorrectos, fórmulas, plazas desconocidas, claves inválidas, campos vacíos y duplicados por plaza/ID. Cualquier error bloquea todo el guardado. Límites: 10,000 filas y 10 MiB.

Pulsa **Revisar layout**, revisa las primeras 100 filas y los conteos por plaza, marca la confirmación y pulsa **Importar distribuidoras faltantes**. Se procesan todas las filas validadas, no sólo las 100 visibles. Las transacciones son dirigidas a `Distribuidoras/PLAZA/ID`, con un máximo de seis simultáneas. Se crean sólo IDs faltantes; los existentes se conservan, incluso si su nombre difiere. No se descarga el catálogo completo ni se borran otras filas. Cada transacción puede leer el valor del ID que necesita verificar.

Un lote no es atómico entre IDs. Si ocurre un fallo, se detienen filas nuevas, pero las ya enviadas pueden terminar. El panel informa creadas, existentes y no confirmadas; no reintenta automáticamente. Revisa Firebase antes de intentar nuevamente. La importación no crea cuentas de Authentication ni cambia la app móvil.

## Seguridad del servidor

`distributors-rules.fragment.json` es sólo un fragmento para la rama `rules.Distribuidoras`; **no sustituye las reglas completas y no fue desplegado**. Exige el UID conocido de Soporte y su correo para leer por plaza y crear IDs, prohíbe sobrescrituras y borrados, valida plaza y nombre. Por ahora no abre la lectura a la app móvil: ese acceso corresponde a la futura integración solicitada por el usuario.

**Una concesión `.read` o `.write` en la raíz o en un ancestro prevalece sobre restricciones en los hijos.** Este fragmento no puede quitar permisos que otra regla superior ya concede. Antes de instalarlo hay que revisar las reglas efectivamente desplegadas. El panel sólo oculta y valida las acciones de su propia interfaz; no certifica que nadie más pueda escribir esa rama. No se consultó ni modificó Firebase de producción para las pruebas.

## Gráficos y reporte anual

Entrar a Actividades y abrir/cerrar el bloque de gráficos no solicitan actividades ni agenda. Primero se pulsa **Buscar**; después **Cargar gráficos del rango completo** si se necesitan todos los resultados. Los gráficos reutilizan las fichas ya consultadas y continúan únicamente dentro del rango. Los gráficos de respuestas leen sólo las hojas faltantes que consume el tipo solicitado. La agenda de hoy ahora tiene una acción manual independiente.

La retroalimentación anual tiene su propio año/sucursal y no requiere Buscar. Abrir el modal o cambiar esos filtros no descarga nada; el botón Cargar ejecuta consultas acotadas de fichas por plaza y año. Acumula conteos por UID/plaza sin conservar actividades completas ni todos los payloads. El directorio de personas usa el directorio ligero ya existente y claves de usuarios; si falta un perfil en ese directorio, sólo lee hojas mínimas de identidad/rol/plaza, nunca `users` entero con métricas y tokens.

**Limitación de RTDB:** no hay COUNT nativo ni selección de columnas de una ficha mediante la consulta. El conteo necesita leer las fichas ligeras del año; sus campos adicionales viajan dentro de esas fichas. No se consultan expedientes, fotos, firmas o bitácoras completos. Los históricos sin ficha o con ID no cronológico no se escanean ni reconstruyen: la interfaz avisa esa cobertura. No se implementó otro índice ni backend.

Caché de cinco minutos, aislada por sesión y año/sucursal, máximo tres reportes. **Actualizar conteos** realiza una lectura nueva explícita. Los archivos Excel se generan con los conteos ya cargados y no vuelven a consultar Firebase. El ahorro se comprobó con datos sintéticos y contadores de lecturas, no con la facturación real; no se certifica un máximo diario de MB.
