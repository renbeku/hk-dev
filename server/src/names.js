// Как показывать имя (display_name — «Фамилия Имя Отчество»); то же правило, что и SQL-функции из миграции 041.
const words = (n) => String(n || '').trim().split(/\s+/).filter(Boolean);
export const drName = (n) => { const w = words(n); return w.length > 1 ? `Dr ${w[1]} ${w[0]}` : `Dr ${w[0] || ''}`.trim(); };
export const firstName = (n) => { const w = words(n); return w[1] || w[0] || ''; };
/** Публичное место: врач — «Dr Имя Фамилия», пациент — только имя. */
export const pubName = (n, role) => role === 'doctor' ? drName(n) : role === 'patient' ? firstName(n) : (n || '');
/** Переписка, приём, заказ: врач — «Dr Имя Фамилия», пациент — полностью. */
export const careName = (n, role) => role === 'doctor' ? drName(n) : (n || '');
