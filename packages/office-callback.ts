import { createRequire } from 'node:module';

const findGlobals: (code: string) => { name: string }[] = createRequire(import.meta.url)('acorn-globals');
const remote = new Set(
  `doc workbook presentation readSheet readPage renderPage renderRange text image console
  state fs components bash api kits undefined NaN Infinity Object Array String Number Boolean BigInt Symbol
  Math JSON Date RegExp Map Set WeakMap WeakSet Promise Error RangeError TypeError SyntaxError ReferenceError
  Intl ArrayBuffer Uint8Array TextEncoder TextDecoder parseInt parseFloat isFinite isNaN encodeURIComponent
  decodeURIComponent encodeURI decodeURI`.split(/\s+/),
);

// Runs inside Pi's QuickJS VM. Only explicit JSON arguments travel with the function source.
const prelude = `globalThis.office = {
  create: options => tools.office.create(options),
  export: file => tools.office.export({file}),
  exec(file, fn, args = null, intent) {
    if (typeof fn !== 'function') throw Error('office.exec expects an inline callback');
    const source = Function.prototype.toString.call(fn);
    const data = JSON.stringify(args);
    if (data === undefined) throw Error('Pass JSON-safe arguments');
    const code = '/*office-callback*/return await (' + source + '\\n)(JSON.parse(' + JSON.stringify(data) + '));';
    return tools.office.exec({file, code, ...(intent ? {intent} : {})});
  }
};`;

export function withOffice(script: string) {
  if (!/\boffice\s*\./.test(script)) return script;
  const header = script.match(/^\/\/\s*@options:[^\n]*\n/)?.[0] ?? '';
  return header + prelude + '\n' + script.slice(header.length);
}

// Catch accidental closures before remote edits. This is a lint check, not a sandbox.
export function checkCallback(code: string) {
  if (!code.startsWith('/*office-callback*/')) return;
  const missing = findGlobals(`(async () => {${code}\n})`)
    .map((x) => x.name)
    .filter((name) => !remote.has(name));
  if (missing.length)
    throw Error(
      `Office callback not sent. Unknown remote names: ${missing.join(', ')}. Pass local values explicitly: office.exec(file, ({rows}) => rows, {rows}).`,
    );
}
