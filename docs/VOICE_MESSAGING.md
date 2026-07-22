# WhatsApp Voice Messaging Feature

## Descripción

Esta feature permite a los usuarios registrar ingresos y gastos enviando mensajes de voz por WhatsApp. El sistema:

1. **Recibe el mensaje de voz** vía webhook de Twilio
2. **Transcribe el audio** usando OpenAI Whisper
3. **Interpreta el texto** usando el motor de AI para extraer: tipo, monto, moneda, descripción, etc.
4. **Solicita confirmación** al usuario mostrando los detalles interpretados
5. **Guarda la transacción** cuando el usuario responde "SI" o la descarta con "NO"

## Flujo de Usuario

```
Usuario envía nota de voz → Sistema transcribe → Sistema interpreta → Usuario confirma → Transacción guardada
```

### Ejemplo de Conversación

**Usuario:** [Envía nota de voz: "Gasto 500 pesos en gasolina"]

**Sistema:** 
```
¿Confirmas este registro?
Tipo: Gasto
Monto: $500.00 MXN
Descripción: gasolina
Confianza: 95% (openai)

Responde SI para guardar o NO para descartar.
```

**Usuario:** SI

**Sistema:** ✅ Transacción guardada exitosamente.

## Arquitectura

### Componentes Principales

#### 1. OpenAIAudioTranscriber (`src/audio/openai-transcriber.ts`)
- Descarga el audio desde la URL de Twilio
- Transcribe usando OpenAI Whisper API
- Soporta español por defecto
- Limpia archivos temporales automáticamente

#### 2. SessionManager (`src/services/session.ts`)
- Gestiona sesiones de confirmación pendientes
- Almacena el estado mientras se espera la respuesta del usuario
- Expira automáticamente después de 5 minutos
- Usa almacenamiento en memoria (para producción considerar Redis)

#### 3. Messaging Router Actualizado (`src/routes/messaging.ts`)
- Detecta mensajes de audio y los transcribe
- Maneja respuestas de confirmación (SI/NO)
- Crea sesiones de confirmación
- Guarda transacciones en Supabase
- Envía respuestas por WhatsApp

## Configuración

### Variables de Entorno

```env
# Twilio (requerido para WhatsApp)
TWILIO_ACCOUNT_SID=ACXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
TWILIO_AUTH_TOKEN=your_twilio_auth_token
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886

# OpenAI (requerido para transcripción y parsing)
OPENAI_API_KEY=your_openai_api_key
OPENAI_MODEL=gpt-4o-mini

# Supabase
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY

# Configuración de la app
DEFAULT_COMPANY_ID=00000000-0000-0000-0000-000000000001
DEFAULT_CURRENCY=MXN
```

### Instalación

```bash
# Instalar dependencias
npm install

# Configurar variables de entorno
cp .env.example .env
# Editar .env con tus credenciales

# Iniciar servidor
npm run dev
```

### Configuración de Twilio

1. Crear una cuenta en [Twilio Console](https://console.twilio.com)
2. Activar WhatsApp Sandbox
3. Configurar el webhook URL:
   - URL: `https://tu-dominio.com/webhook/whatsapp`
   - Método: POST
4. Agregar el número de Twilio a tus contactos de WhatsApp

## API Endpoints

### POST /webhook/whatsapp
Webhook que recibe mensajes de WhatsApp (audio y texto).

**Request (form-urlencoded):**
- `NumMedia`: Número de archivos multimedia (1 para audio)
- `MediaUrl0`: URL del archivo de audio
- `From`: Número del remitente (formato: whatsapp:+521234567890)
- `Body`: Texto del mensaje (opcional, si no hay audio)

**Response (TwiML XML):**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Message>¿Confirmas este registro?...</Message>
</Response>
```

## Estados de Sesión

### Sesiones Pendientes
- **Duración**: 5 minutos
- **Almacenamiento**: Memoria (Map)
- **Estructura**:
  ```typescript
  {
    userId: string,        // Número de teléfono del usuario
    parsed: ParsedTransaction, // Datos interpretados
    createdAt: number,     // Timestamp de creación
    expiresAt: number      // Timestamp de expiración
  }
  ```

### Flujo de Estados
1. **Pendiente**: Usuario envía mensaje → Se crea sesión
2. **Confirmado**: Usuario responde "SI" → Se guarda transacción
3. **Descartado**: Usuario responde "NO" → Se elimina sesión
4. **Expirado**: Pasan 5 minutos → Sesión se limpia automáticamente

## Manejo de Errores

### Transcripción Fallida
- Si Whisper no puede transcribir el audio, se envía mensaje de error
- El usuario puede reintentar enviando el audio nuevamente

### Parsing Fallido
- Si el AI no puede interpretar el texto, se sugiere un formato
- Ejemplo: "Gasto 500 en gasolina" o "Ingreso 1000 de cliente"

### Sesión Expirada
- Si el usuario responde después de 5 minutos, se informa que no hay confirmación pendiente
- Se sugiere enviar un nuevo mensaje

### Error al Guardar
- Si falla la inserción en Supabase, se informa al usuario
- Se sugiere reintentar

## Ejemplos de Uso

### Mensaje de Texto
```
Usuario: Gasto 250 en comida
Sistema: ¿Confirmas este registro?
         Tipo: Gasto
         Monto: $250.00 MXN
         Descripción: comida
         Confianza: 95% (rule)
         
         Responde SI para guardar o NO para descartar.
```

### Mensaje de Voz
```
Usuario: [Audio: "Recibí 1500 pesos de cliente Juan por diseño web"]
Sistema: ¿Confirmas este registro?
         Tipo: Ingreso
         Monto: $1500.00 MXN
         Descripción: diseño web de cliente Juan
         Confianza: 92% (openai)
         
         Responde SI para guardar o NO para descartar.
```

## Notas Técnicas

### Limitaciones Actuales
- Sesiones en memoria (se pierden al reiniciar el servidor)
- Solo soporta WhatsApp (no SMS)
- Solo soporta español
- Máximo 5 minutos para confirmar

### Mejoras Futuras
- [ ] Usar Redis para sesiones persistentes
- [ ] Soporte para imágenes (OCR de recibos)
- [ ] Recordatorios automáticos si no hay respuesta
- [ ] Historial de transacciones pendientes
- [ ] Soporte para corrección de monto ("era 600, no 500")

## Testing

### Probar con cURL
```bash
# Simular webhook de Twilio con audio
curl -X POST http://localhost:3001/webhook/whatsapp \
  -d "NumMedia=1" \
  -d "MediaUrl0=https://example.com/audio.ogg" \
  -d "From=whatsapp:+521234567890" \
  -d "To=whatsapp:+14155238886"

# Simular confirmación SI
curl -X POST http://localhost:3001/webhook/whatsapp \
  -d "Body=SI" \
  -d "From=whatsapp:+521234567890" \
  -d "To=whatsapp:+14155238886"
```

### Probar con Postman
1. Crear request POST a `http://localhost:3001/webhook/whatsapp`
2. Headers: `Content-Type: application/x-www-form-urlencoded`
3. Body (form-data):
   - `NumMedia`: 1
   - `MediaUrl0`: [URL de audio de prueba]
   - `From`: whatsapp:+521234567890
   - `To`: whatsapp:+14155238886

## Troubleshooting

### "No pude transcribir el audio"
- Verificar que la URL del audio sea accesible públicamente
- Verificar que OPENAI_API_KEY esté configurada
- Verificar que el archivo de audio sea un formato soportado (OGG, MP3, etc.)

### "No pude interpretar tu mensaje"
- Usar formato más explícito: "Gasto 500 en gasolina"
- Incluir el monto en números
- Especificar la moneda si no es MXN

### "No encontré una confirmación pendiente"
- Las sesiones expiran después de 5 minutos
- Enviar un nuevo mensaje para crear una nueva sesión

## Referencias

- [Twilio WhatsApp API](https://www.twilio.com/docs/whatsapp)
- [OpenAI Whisper API](https://platform.openai.com/docs/guides/speech-to-text)
- [OpenAI Chat Completions](https://platform.openai.com/docs/guides/gpt)