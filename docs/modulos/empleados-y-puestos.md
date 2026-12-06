# Módulo de Empleados y puestos

Todo el personal se registra, pero **solo los puestos de mando entran al sistema**: administrador general, gerente, subgerente y, si se quiere, supervisor. Taquilla, dulcería, proyección y limpieza quedan registrados sin cuenta (usan la taquilla o el punto de venta, que son otros sistemas). Ver también [roles-y-cuentas.md](roles-y-cuentas.md).

## Casos de uso

| Caso de uso | Quién | Pasos | Endpoint |
| --- | --- | --- | --- |
| Registrar a una persona | Gerente (su complejo) o administrador | 1. Registrar empleado · 2. Nombre, puesto y salario · 3. Guardar | `POST /employees` |
| Editar | Igual | 1. Editar · 2. Cambiar · 3. Guardar | `PUT /employees/{id}` |
| Dar de baja | Igual | 1. Editar · 2. *Baja* · 3. Guardar · 4. Confirmar | `PUT /employees/{id}` con `status = inactive` |
| Dar acceso al sistema | Igual, si el puesto es de mando | 1. *Dar acceso* en su fila · 2. Confirmar · 3. Entregar la contraseña temporal en persona | `POST /employees/{id}/account` |
| Olvidó su contraseña | Igual | 1. Ícono de llave en su fila · 2. Confirmar | `POST /employees/{id}/account/password` |
| Quitar o devolver el acceso | Igual | 1. Ícono de escudo en su fila · 2. Confirmar | `PUT /employees/{id}/account` |
| Definir un puesto y sus permisos | Solo administrador | 1. Editar en la tarjeta del puesto · 2. Elegir qué puede hacer · 3. Guardar (confirma si ya hay cuentas) | `POST/PUT /roles` |

### Qué se quitó para ahorrar pasos

- **Filtros con un clic**: Activos / Con permiso / Baja (con su conteo) y *Con cuenta*. El complejo solo aparece para el administrador; el gerente ya está en el suyo.
- **El acceso se da desde la fila**, sin abrir el formulario. El sistema arma el usuario a partir del correo y genera la contraseña.
- **Puesto y estado como botones**, no listas desplegables. Al elegir el puesto se dice si entra o no al sistema.
- **Permisos como botones** con el nombre del módulo, en la tarjeta del puesto.

## Diagrama E-R

```mermaid
erDiagram
  complejo ||--o{ empleado : "trabaja en"
  rol ||--o{ empleado : "puesto"
  rol ||--o{ rol_permiso : ""
  permiso ||--o{ rol_permiso : ""
  empleado ||--o| usuario_admin : "cuenta (opcional)"
  rol ||--o{ usuario_admin : "permisos de la cuenta"
  complejo ||--o{ usuario_admin : "alcance (nulo = toda la cadena)"
  usuario_admin ||--o{ sesion_admin : "sesiones"

  empleado {
    int empleado_id PK
    varchar nombre
    varchar correo "con él entra, si tiene cuenta"
    varchar estatus "activo, inactivo (permiso), baja"
    int complejo_id FK
    int rol_id FK
  }
  rol {
    int rol_id PK
    varchar nombre_rol
    boolean es_mando "solo los de mando tienen cuenta"
  }
  usuario_admin {
    int usuario_admin_id PK
    int empleado_id FK "UNIQUE"
    varchar username "UNIQUE"
    varchar correo "UNIQUE"
    varchar password_hash "nunca la contraseña"
    int rol_id FK
    int complejo_id FK "nulo = administrador"
    boolean activo
  }
```

No se cambió nada en la base.

## Cómo funciona

- **La cuenta sigue al empleado**: al cambiarle el puesto o el complejo, su cuenta cambia igual (los permisos salen del puesto). Al darlo de baja o pasarlo a un puesto sin mando, la cuenta se desactiva y se cierran sus sesiones abiertas.
- **Contraseña temporal**: 15 caracteres al azar (generador criptográfico), en tres grupos fáciles de dictar. Se muestra una sola vez; en la base solo queda su huella (`password_hash`). La persona la cambia al entrar en *Cambiar contraseña*.
- **Usuario**: lo de antes de la @ del correo, sin acentos; si ya existe se le agrega un número.
- **Permisos por puesto**: `rol_permiso`. Una cuenta de complejo, aunque tenga un permiso, solo cambia lo de su complejo; lo que es de toda la cadena (películas, banners, promociones, puestos) lo exige el servidor por separado.

## Seguridad

| Riesgo | Cómo se cubre |
| --- | --- |
| Demasiadas cuentas (cada una es una puerta) | Solo puestos de mando, activos y con correo. El servidor lo vuelve a revisar. |
| Un gerente se da poder de más | Nadie puede dar cuenta ni cambiar a un puesto con permisos que él mismo no tiene (`403`). Los puestos solo los edita el administrador. |
| Un gerente toca al administrador de la cadena | La cuenta de toda la cadena solo la modifica el administrador. En la pantalla ni siquiera aparece *Editar*. |
| Quedarse sin acceso por error | Nadie cambia su propio puesto, complejo, estado o permisos; eso lo hace otro administrador. |
| Alguien que ya no trabaja sigue entrando | La baja desactiva la cuenta y cierra sus sesiones al momento. |
| La contraseña temporal se filtra | Se muestra una vez, no se guarda en el navegador ni en la base, y se pide entregarla en persona. Restablecerla cierra las sesiones abiertas. |
| Cambiar permisos sin darse cuenta | Si el puesto ya tiene cuentas, se confirma diciendo qué podrán y qué ya no podrán hacer. |
| Saber quién dio acceso a quién | `auditoria_cambio` (área *Acceso*): dar, quitar, devolver y restablecer. Los cambios de permisos guardan el antes y el después. |

## Recomendaciones

1. **Obligar a cambiar la contraseña temporal** al primer acceso: necesita una columna (`debe_cambiar_password`) en `usuario_admin`. Cambio de base, queda fuera por ahora.
2. **Vencer la contraseña temporal** si no se usa en 48 horas (misma columna con fecha).
