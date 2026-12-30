# Actualizar la versión con viajes de Santi V

Esta actualización parte de una instalación que ya tiene clientes, viajes y pesajes.

1. Con la actualización autorizada y entre viajes, aplica una sola vez `sql/04-descuentos.sql`. Añade al catálogo existente el estado activo y una marca única para la configuración del peso por tula. Los pesos fijos existentes quedan activos. La migración conserva las relaciones, las políticas y los pesajes anteriores.
2. Actualiza el sitio con el contenido completo de `app/`, incluida la carpeta `assets/` con el logo WebP y el archivo de conexión existente. La aplicación es estática y no requiere compilación.
3. Recarga el navegador. En Ajustes → Pesos fijos puedes cambiar los kilogramos por tula, que inicialmente son 2. Los elementos del catálogo anterior siguen siendo pesos fijos. Si antes se utilizaba un elemento del catálogo para representar las tulas, desactívalo al adoptar el nuevo control independiente.
4. Al iniciar un viaje, elige el cliente y la operación. Cada material comienza sin descuentos. La aplicación recuerda la selección en ese navegador por cuenta, viaje y material. Después de confirmar un pesaje, puedes escribir el siguiente peso directamente. Si se corta la conexión, usa Reintentar envío.
5. En Viajes, abre un viaje para consultar sus pesajes. En Clientes, abre Historial para consultar compras y ventas del cliente por separado. Los filtros de fecha se aplican al inicio del viaje, inclusive.

## Repetir las pruebas locales

Desde la raíz de la entrega, con Python y Node disponibles:

```sh
python -m pip install playwright
python -m playwright install chromium
npm install --prefix tests --no-save --package-lock=false @electric-sql/pglite@0.6.4
python tests/test_postgrest.py
```

En Windows la prueba usa Edge si está instalado. Esta modalidad usa PostgreSQL en memoria mediante PGlite y un adaptador que reproduce las respuestas REST. También se puede ejecutar la misma interfaz contra PostgREST real, incluidos los casos de concurrencia:

1. Instala PostgreSQL con `initdb` y `pg_ctl`, el ejecutable de PostgREST y las dependencias Python con `python -m pip install "psycopg[binary]" PyJWT playwright`.
2. Define `PG_TEST_BIN` con el directorio de los binarios PostgreSQL y `POSTGREST_TEST_BIN` con la ruta completa al ejecutable PostgREST. En Windows añade el directorio PostgreSQL que contiene `libpq.dll` a `PATH`.
3. Ejecuta `python tests/test_postgrest.py`. El proceso crea y cierra una base temporal por tamaño de pantalla. Todas las solicitudes de la aplicación se dirigen al entorno de prueba.
