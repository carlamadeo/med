import {defineConfig} from 'vite';

export default defineConfig({
    publicDir: false,
    resolve: {tsconfigPaths: true},
    build: {
        ssr: 'src/bot/lab-sync.ts',
        outDir: '.data/labs-build',
        emptyOutDir: true,
        target: 'node24',
        rollupOptions: {output: {entryFileNames: 'lab-sync.mjs'}},
    },
});
