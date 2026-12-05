// Обратная совместимость: вся логика темы живёт в theme-sync.js и используется
// также подсайтами, чтобы один и тот же ключ localStorage давал одну и ту же тему.
export { getTheme, applyTheme, setTheme, watchSystemTheme } from './theme-sync.js';
