# Verificación local de Santi V

El recorrido automatizado utiliza Edge a 1280 × 800, 375 × 812 y 320 × 720. Las dimensiones móviles corresponden a ventanas de navegador. Cada recorrido parte de una base de prueba nueva con un pesaje anterior a la introducción de viajes. La autenticación se simula localmente.

| Recorrido | Comprobación |
| --- | --- |
| Captura continua | Un viaje de compra con 40 pesajes: PET (25), Soplado (10) y Cartón (5). Un segundo viaje de venta contiene un único pesaje de 24 kg. |
| Descuentos | El primer PET pesa 100 kg brutos. Con 70 kg de peso fijo y dos tulas de 2 kg quedan 26 kg. Los otros 24 PET pesan 10 kg brutos cada uno y conservan una tula de 2 kg. |
| Totales | PET suma 218 kg netos, Soplado 100 y Cartón 50. General suma 368 kg. El último PET conserva el número 40 al filtrar. |
| Recuperación | Se corta la respuesta después de guardar el cuarto pesaje. Tras recargar se recuperan las tulas y el mismo envío. Al terminar siguen existiendo exactamente 40 filas. |
| Ajustes | Se crea, renombra, cambia de peso y desactiva un elemento del catálogo. Tras cambiar el peso por tula a 3 kg, el primer viaje conserva sus 368 kg históricos. |
| Clientes | La selección de material, operación y fecha filtra el historial individual. El detalle del viaje oculta la vista general y permite volver al cliente. |
| Interoperabilidad | Se prueban respuestas HTTP vacías, rechazos de identificadores reutilizados, cierre de viajes y exportación de registros anteriores. |
| Acceso | Se comprueba la separación de acciones del administrador y del operador. Una corrección administrativa registra el motivo y preserva el precio histórico. |
| Identidad | El navegador carga el WebP y encuentra el nombre oficial en el formulario de acceso. |

Los comandos para repetir los recorridos con PGlite o con PostgreSQL y PostgREST están en [las instrucciones de actualización](ACTUALIZACION-VIAJES.md).
