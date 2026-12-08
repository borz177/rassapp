// Общие значения по умолчанию. Явные настройки окружения сохраняют приоритет.
// Каталог OpenRouter проверен 07.12.2026: обе модели поддерживают инструменты,
// изображения и аудио. Gemini 2.5 Flash больше не обслуживается провайдерами.
const PRIMARY_MODEL = 'google/gemini-3.1-flash-lite';
const RECOVERY_MODEL = 'google/gemini-3.5-flash-lite';
module.exports = { PRIMARY_MODEL, RECOVERY_MODEL };
