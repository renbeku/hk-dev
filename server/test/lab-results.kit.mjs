// Отдельная копия модулей шифрования кабинета для каждого «компьютера» в lab-results.test.js: адрес с ?pc=N передаётся и тому, что модуль подключает сам.
import { registerHooks } from 'node:module';
registerHooks({ resolve(name, ctx, next) { const r = next(name, ctx), pc = /\?pc=\d+/.exec(ctx.parentURL || ''); return pc && name.endsWith('crew-keys.mjs') ? { ...r, url: r.url.split('?')[0] + pc[0] } : r; } });
export const pcModules = async (n) => { const at = (f) => new URL(`../../clinic/${f}.mjs?pc=${n}`, import.meta.url).href; return { Results: (await import(at('result-keys'))).Results, Crew: (await import(at('crew-keys'))).Crew }; };
