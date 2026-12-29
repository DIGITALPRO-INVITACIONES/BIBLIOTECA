# Mi biblioteca

App de lectura familiar. Cada persona entra con su nombre y un PIN de 4 números, agrega libros en PDF y sigue donde se quedó desde cualquier aparato.

- Página: https://digitalpro-invitaciones.github.io/BIBLIOTECA/
- Los libros y el avance no están en este repositorio. Se guardan en un depósito privado de Supabase (proyecto `biblioteca`).
- `config.js`: dirección del servidor. No contiene claves.
- `servidor/`: tablas, depósito y función que se instalan en Supabase. La función `biblioteca` va con la verificación JWT desactivada, porque comprueba ella misma el nombre, el PIN y la sesión.
- Límites del plan gratis de Supabase: 50 MB por libro y 1 GB en total. El proyecto se pausa tras una semana sin uso y se reactiva desde el panel de Supabase.

No subas aquí libros con derechos de autor: este repositorio es público.
