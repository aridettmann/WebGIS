// Coworker copy of the app (docs/dev/coworker-setup.md): lets the server find the shared geometry package without the
// development computer's workspace link. On the development computer `@webgis/geometry` is a link in node_modules to
// app/geometry; a copied folder cannot keep such a link reliably (Explorer copies follow it), and Node does not run
// TypeScript from inside node_modules. So the copy has no @webgis folder in node_modules and these hooks send
// `@webgis/geometry` and `@webgis/geometry/<part>` straight to app/geometry/src (from its package.json "exports").
// Loaded with `node --import <this file>`; plain JavaScript, no dependencies.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const NAME = '@webgis/geometry';
const geometryDir = new URL('./app/geometry/', import.meta.url);
const exportsMap = JSON.parse(readFileSync(new URL('package.json', geometryDir), 'utf8')).exports ?? {};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === NAME || specifier.startsWith(`${NAME}/`)) {
      const sub = specifier === NAME ? '.' : `./${specifier.slice(NAME.length + 1)}`;
      const target = exportsMap[sub];
      if (typeof target === 'string') return { url: new URL(target, geometryDir).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
