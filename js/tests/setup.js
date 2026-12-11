/**
 * Vitest setup.
 *
 * Node 24+ ships its own experimental `localStorage` global, which is
 * `undefined` unless the process was started with `--localstorage-file`. That
 * global shadows the one jsdom installs, so under a `@vitest-environment
 * jsdom` test on a recent Node, `localStorage` reads as undefined and any test
 * touching web storage fails with "Cannot read properties of undefined".
 *
 * CI runs Node 20/22, where the global does not exist and jsdom's own
 * implementation is used, so this only bites local runs on newer Node.
 *
 * Install a minimal in-memory shim for exactly that case: a jsdom-like
 * environment (a `window` exists) where storage is missing. Node-environment
 * tests are left alone, so a test that genuinely should not have web storage
 * still fails as it should.
 */

function memoryStorage() {
    let store = new Map();
    return {
        get length() { return store.size; },
        key: (i) => [...store.keys()][i] ?? null,
        getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
        setItem: (k, v) => { store.set(String(k), String(v)); },
        removeItem: (k) => { store.delete(String(k)); },
        clear: () => { store = new Map(); },
    };
}

if (typeof window === 'object' && window) {
    for (const name of ['localStorage', 'sessionStorage']) {
        let usable = false;
        try {
            usable = typeof globalThis[name]?.getItem === 'function';
        } catch {
            // Accessing a blocked storage can throw; treat it as unusable.
        }
        if (!usable) {
            const shim = memoryStorage();
            Object.defineProperty(globalThis, name, { value: shim, configurable: true, writable: true });
            Object.defineProperty(window, name, { value: shim, configurable: true, writable: true });
        }
    }
}
