# Roles, permisos y quién tiene cuenta

## Cómo está en la base

- `rol` es el **puesto** (`nombre_rol`, `es_mando`, `area_trabajo`). Cada `empleado` tiene uno (`empleado.rol_id`).
- `usuario_admin` es la **cuenta** para entrar al sistema de gestión. Es opcional: un empleado puede no tener cuenta (`usuario_admin.empleado_id` es único y admite nulo).
- `permiso` + `rol_permiso` dicen **qué puede hacer** cada puesto. El sistema lee los permisos del rol de la cuenta al iniciar sesión.
- `usuario_admin.complejo_id` dice **dónde**: nulo = toda la cadena; con valor = solo ese complejo.

Así, quién entra, qué hace y en qué complejo se deciden por separado.

## Puestos típicos en un complejo

Por las vacantes públicas de Cinépolis, en un complejo trabajan gerente, subgerente, supervisores o coordinadores y colaboradores de taquilla, dulcería, limpieza y proyección. Cómo maneja Cinépolis sus sistemas internos no es público; lo siguiente es la propuesta para este proyecto.

## Recomendación: cuenta solo para mandos

No todos los empleados necesitan cuenta en el sistema de gestión. Sí deben estar **registrados como empleados** (los da de alta su gerente en *Empleados*), pero la cuenta es solo para quien administra.

| Puesto (`rol`) | `es_mando` | ¿Cuenta? | Alcance | Permisos (`rol_permiso`) |
| --- | --- | --- | --- | --- |
| Administrador general | sí | Sí | Toda la cadena | Todos |
| Gerente de complejo | sí | Sí | Su complejo | Panel, funciones, dulcería, tarifas, salas, empleados |
| Subgerente | sí | Sí | Su complejo | Panel, funciones, dulcería |
| Supervisor | sí | Opcional | Su complejo | Panel y funciones (solo consulta, si se agrega ese permiso) |
| Taquilla, dulcería, proyección, limpieza | no | No | — | Usan la taquilla o el punto de venta, que es otro sistema |

Reglas que conviene aplicar:

1. Solo se crea cuenta a empleados con un puesto `es_mando = true` y estatus activo.
2. Al dar de baja a un empleado, su cuenta se desactiva (`usuario_admin.activo = false`).
3. Los permisos se asignan **por puesto**, no por persona: si se cambia el puesto, cambian los permisos.
4. Menos cuentas = menos riesgo: cada cuenta es una puerta de entrada a precios y personal.
