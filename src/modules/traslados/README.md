# Traslados internos

## Instalación y alcance

1. En una copia de pruebas de MySQL, ejecutar una vez [instalar.sql](instalar.sql) antes de desplegar la API. TypeORM tiene desactivada la sincronización. La validación de ventas con serie también depende de traslado_lineas. Si se revierte el despliegue, revertir la aplicación primero y conservar los datos de los viajes.
2. Verificar los permisos activos en inicio_modulo_users para las claves logistica_admin, logistica_driver y logistica. Los responsables de envío y recepción necesitan usuario activo, acceso a logistica y colaborador asociado a la sucursal correspondiente. El conductor necesita acceso a logistica_driver y debe ser distinto de ambos.
3. Verificar Spaces privado, las URL firmadas y los límites del proxy para fotos de hasta 40 MiB más los encabezados. Los videos MP4, MOV y WebM admiten hasta 200 MiB en partes de 5 MiB, con dos reintentos por parte ante errores de red o servidor. El navegador procesa el lote en secuencia. Mantener abierta la pantalla durante la carga. Configurar la limpieza periódica de cargas multipart incompletas si se cierra el navegador. Probar la cámara del conductor y del receptor desde un móvil. Los enlaces de consulta duran 15 minutos y se renuevan al actualizar el detalle.
4. Desplegar el panel de tilkv5 con la API v2. La ruta base es /api/logistica/traslados. El tablero consulta cada 30 segundos mientras está visible sin un diálogo abierto. El detalle se actualiza al guardar o con Actualizar.

La orden y la guía comparten una cabecera. TI y GR usan el mismo identificador con prefijos diferentes. La guía nace al confirmar fecha y tres responsables. Son números internos y la impresión del navegador incluye espacios para las firmas. El corte diario usa la fecha de Honduras.

Se conservan las tablas anteriores transferencia_articulos, cuerpo_transferencias, remision_transferencias y remision_art_traslados. Sus estados numéricos y archivos históricos no se migran. guia_remisions corresponde a órdenes de entrada. Las nuevas tablas separan cabecera, líneas, evidencias e historial. La vista de logística cubre tanto origen como destino con acceso de consulta por sucursal y recepción solo por usuario asignado.

## Conciliación en pruebas

- Crear una orden sin fecha con unidades nuevas, consignadas, de reingreso y una línea sin serie. Comprobar que no cambia el stock. Una línea con serie representa una unidad. Si hay remisiones en la sucursal para ese artículo y estado se exige seleccionar la serie. Separar cantidades en líneas distintas cuando puedan tener decisiones diferentes.
- Emitir la guía y comprobar los tableros con usuarios distintos. Una guía de hoy sigue programada hasta la carga. Intentar avanzar sin fotos o sin justificar una línea dejada.
- Al salir, verificar que solo lo cargado genere SALIDA en kardex_articulos y se descuente de stock_actual, stock_consignado o stock_reingreso según corresponda. La serie sigue en origen, bloqueada en ventas de NestJS. Comprobar que un segundo intento no duplique movimientos.
- Al llegar, comprobar que un video no sustituya la foto de entrega. Finalizar y verificar que permanezca en llegada. Revisar, devolver una línea, confirmar y tomar la selfie. Al cerrar se registra ENTRADA para toda la carga física y se cambia remision_articulos.sucursal_id sin modificar estado_articulo_id. Revisar el kardex por documento_tipo TRASLADO_INTERNO y documento_id de la orden.
- Comprobar que solo las líneas devueltas formen la guía inversa del mismo día. La serie queda bloqueada para el retorno hasta la siguiente salida y recepción, o hasta que se deje en origen al salir la devolución. Las unidades sin serie no tienen reserva individual. Repetir el ciclo y conciliar ambos saldos.

## Pendientes operativos recomendados

Antes de habilitar ventas simultáneas desde otros sistemas, comprobar que respeten las series en tránsito y conciliar el tratamiento de reingresos. La venta existente de NestJS descuenta el estado 3 de stock_actual, mientras traslados usa stock_reingreso. Evaluar una ubicación de cuarentena para mercancía dañada, reservas por cantidad, reprogramación con historial, alertas de vencimiento y un plazo de conservación para fotos y selfies.
