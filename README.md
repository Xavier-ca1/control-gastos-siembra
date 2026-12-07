# 🌱 Control de Gastos de Siembra (PWA)

Aplicación web progresiva (**PWA**) *mobile-first* y *offline-first* diseñada para gestionar campañas agrícolas independientes por lote y registrar gastos de inversión en campo, incluso sin conexión a internet.

🔗 **Demo en vivo:** [Ver aplicación desplegada en Vercel]https://control-gastos-siembra.vercel.app/

## ✨ Características Principales
- **Gestión Independiente por Lote:** Cada lote (`Lote 1`, `Lote 2`, `Lote 3`) administra su propia campaña con fechas de inicio, cierre y estado (`Activa` / `Cerrada`).
- **Registro Táctil Rápido:** Formulario optimizado para uso en campo con teclado numérico, selección rápida de conceptos (`Fertilizante`, `Químicos`, `Jornal`, `Semilla`, `Riego`) y moneda en Soles (`S/`).
- **Arquitectura Offline-First:** Caché local en `localStorage` y Service Worker (`sw.js`) con cola de sincronización automática hacia PostgreSQL al recuperar señal.
- **Historial y Auditoría:** Filtros combinados por lote y estado con desglose detallado de gastos por campaña.

## 🛠️ Stack Tecnológico
- **Frontend:** HTML5 Semántico, Tailwind CSS, JavaScript Vanilla (ES6+).
- **Backend & Base de Datos:** Supabase (PostgreSQL en `sa-east-1` con Row Level Security).
- **PWA & Despliegue:** Web App Manifest, Service Worker API, GitHub y Vercel.