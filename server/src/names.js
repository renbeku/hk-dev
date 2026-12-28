// Как показывать имя (display_name — «Фамилия Имя Отчество»); то же правило, что и SQL-функции из миграции 119.
/** Метка демо аккаунта в конце имени. Короткое имя её не теряет. */
export const DEMO = ' · Демо';
const mark = (n) => (String(n || '').endsWith(DEMO) ? DEMO : '');
const words = (n) => String(n || '').replace(/ · Демо$/, '').trim().split(/\s+/).filter(Boolean);
export const drName = (n) => { const w = words(n); return (w.length > 1 ? `Dr ${w[1]} ${w[0]}` : `Dr ${w[0] || ''}`.trim()) + mark(n); };
export const firstName = (n) => { const w = words(n); return (w[1] || w[0] || '') + mark(n); };
/** Публичное место: врач — «Dr Имя Фамилия», пациент — только имя. */
export const pubName = (n, role) => role === 'doctor' ? drName(n) : role === 'patient' ? firstName(n) : (n || '');
/** Переписка, приём, заказ: врач — «Dr Имя Фамилия», пациент — полностью. */
export const careName = (n, role) => role === 'doctor' ? drName(n) : (n || '');
