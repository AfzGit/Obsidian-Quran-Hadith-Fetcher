// Loaded through a dynamic import so fflate's module-level lookup tables are
// not built during plugin startup. Keeping the named import in a small module
// also lets esbuild tree-shake unused compression code.
import { gunzipSync } from 'fflate';

export { gunzipSync };
