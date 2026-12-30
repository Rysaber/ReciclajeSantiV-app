# Planta de Procesamiento de Polímeros Santi V

Aplicación web para registrar compras y ventas por cliente, continuar viajes abiertos y anotar pesajes consecutivos desde un celular o un computador. El inicio asigna la única sede activa. Cada material conserva sus descuentos durante el viaje en el navegador del operador.

## Funcionalidades

- Búsqueda y creación de clientes, historial individual y filtros por fecha, material y operación.
- Peso bruto, peso fijo opcional, tulas configurables, porcentaje y otros descuentos. El formulario muestra el neto antes de guardar.
- Numeración de pesajes y totales por viaje y material, confirmación del cierre y recuperación de envíos pendientes.
- Catálogo de materiales y precios, exportación CSV, correcciones administrativas con auditoría y acceso mediante Supabase Auth y RLS.

## Estructura

| Ruta | Contenido |
| --- | --- |
| app/ | Aplicación actual, estilos, lógica y configuración pública de conexión |
| app/assets/ | Logo WebP |
| sql/ | Esquema base 01 y migraciones incrementales 03 y 04 |
| tests/ | Recorrido en navegador con PGlite o PostgreSQL y PostgREST locales |
| index.html | Prototipo anterior conservado en la raíz |

## Instalación y actualización

Desde la raíz, ejecuta `python -m http.server 8000 --bind 127.0.0.1 --directory app` y abre http://127.0.0.1:8000. No hay compilación ni dependencias de ejecución del frontend. La aplicación usa la conexión pública de app/cloud-config.js. Para probar sin escribir datos reales, utiliza el entorno aislado de las pruebas automatizadas.

En una instalación nueva de Supabase, aplica en orden los archivos 01, 03 y 04 en una base autorizada. Configura las cuentas de Auth, sus perfiles activos, una sede activa y el catálogo. Para actualizar una instalación que ya tiene viajes, aplica únicamente 04-descuentos.sql antes de servir el nuevo frontend.

Para desplegar en un alojamiento estático, utiliza **app/** como directorio público e incluye assets/. Las instrucciones y comandos de prueba están en [Actualización de viajes](ACTUALIZACION-VIAJES.md). Consulta los resultados en el [informe de pruebas](INFORME-DE-PRUEBAS.md).