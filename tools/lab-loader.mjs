/** Registers the extension-resolution hooks so `node --experimental-strip-types` can run a tool against `src/sim`. */
import { register } from 'node:module';

register('./ts-resolution.mjs', import.meta.url);
