import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const LEVEL_FILE = fileURLToPath(new URL('./src/level.ts', import.meta.url));
const DEMO_LEVEL = fileURLToPath(new URL('./src/demo/spring/level.ts', import.meta.url));

/** Every import of the game's src/level.ts gets the demo's, which pins the stage to the island. */
const islandOnly: Plugin = {
  name: 'spring-demo-island',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (importer === DEMO_LEVEL || !/(^|\/)level(\.ts)?$/.test(source)) return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    return resolved?.id === LEVEL_FILE ? DEMO_LEVEL : null;
  },
};

/**
 * The spring-body demo (`spring-demo.html`), built on its own as one self-contained page for the
 * claude.ai artifact host: models inlined, Rapier's compat package (wasm inlined) in place of the
 * .wasm file. `npm run build:spring-demo` writes dist-spring/. The game's builds don't include it.
 */
export default defineConfig({
  base: './',
  plugins: [islandOnly],
  resolve: { alias: { '@dimforge/rapier3d': '@dimforge/rapier3d-compat' } },
  build: {
    assetsInlineLimit: Infinity,
    outDir: 'dist-spring',
    rolldownOptions: {
      input: 'spring-demo.html',
      output: { entryFileNames: 'assets/spring.js', chunkFileNames: 'assets/[name].js' },
    },
  },
});
