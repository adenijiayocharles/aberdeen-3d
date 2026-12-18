// Lets Node import the browser modules: maps the bare "three" specifier (the page uses an import map) and marks public/js as ES modules.
import { register } from 'node:module';
register('./loader.mjs', import.meta.url);
