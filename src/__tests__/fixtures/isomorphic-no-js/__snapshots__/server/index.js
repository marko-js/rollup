import http from 'http';
import { t, f } from 'marko/dist/runtime/html/index.js';
import _marko_tag from 'marko/dist/runtime/helpers/render-tag.js';
import _marko_attr from 'marko/dist/runtime/html/helpers/attr.js';
import _of_fallback from 'marko/dist/runtime/helpers/of-fallback.js';
import _marko_dynamic_tag from 'marko/dist/runtime/helpers/dynamic-tag.js';
import _flush_here_and_after__ from 'marko/dist/core-tags/core/__flush_here_and_after__.js';
import _initComponents from 'marko/dist/core-tags/components/init-components-tag.js';
import _awaitReorderer from 'marko/dist/core-tags/core/await/reorderer-renderer.js';
import _preferredScriptLocation from 'marko/dist/core-tags/components/preferred-script-location-tag.js';

const _marko_componentType$4 = "jbqaWdw",
  _marko_template$4 = t(_marko_componentType$4);
const _marko_component$4 = {};
_marko_template$4._ = f(function (input, out, _componentDef, _component, state, $global) {
  out.w("<div id=implicit></div>");
}, {
  t: _marko_componentType$4,
  i: true
}, _marko_component$4);

const _marko_componentType$3 = "MMMpi8i",
  _marko_template$3 = t(_marko_componentType$3);
const _marko_component$3 = {};
_marko_template$3._ = f(function (input, out, _componentDef, _component, state, $global) {
  const {
    renderBody
  } = input;
  const entries = out.global.__rollupEntries || (out.global.__rollupEntries = []);
  let writtenEntries = entries.length;
  for (let _steps = (writtenEntries - 1 - 0) / 1, _step = 0; _step <= _steps; _step++) {
    const i = 0 + _step * 1;
    const _keyScope = `[${i}]`;
    _marko_dynamic_tag(out, renderBody, null, null, [entries[i], ...__MARKO_MANIFEST__], null, _componentDef, "0" + _keyScope);
  }
  _marko_tag(_flush_here_and_after__, {
    "renderBody": out => {
      const lastWrittenEntry = writtenEntries;
      writtenEntries = entries.length;
      for (let _steps2 = (writtenEntries - 1 - lastWrittenEntry) / 1, _step2 = 0; _step2 <= _steps2; _step2++) {
        const i = lastWrittenEntry + _step2 * 1;
        const _keyScope2 = `[${i}]`;
        _marko_dynamic_tag(out, renderBody, null, null, [entries[i], ...__MARKO_MANIFEST__], null, _componentDef, "2" + _keyScope2);
      }
    }
  }, out, _componentDef, "1");
}, {
  t: _marko_componentType$3,
  i: true
}, _marko_component$3);

const _marko_componentType$2 = "B_ACRve",
  _marko_template$2 = t(_marko_componentType$2);
const _marko_component$2 = {};
_marko_template$2._ = f(function (input, out, _componentDef, _component, state, $global) {
  out.w("<!DOCTYPE html><html lang=en><head>");
  _marko_tag(_marko_template$3, {
    "renderBody": (out, entry, chunks) => {
      const jsChunk = chunks.find(chunk => chunk.name === entry);
      if (jsChunk.size) {
        for (const fileName of _of_fallback(jsChunk.imports)) {
          out.w(`<link rel=modulepreload href="/static/${_marko_attr.d(fileName)}">`);
        }
        out.w(`<script async type=module src="/static/${_marko_attr.d(jsChunk.fileName)}"></script>`);
      }
      out.w(`<link rel=stylesheet href="/static/${_marko_attr.d(chunks.find(chunk => /\.css$/.test(chunk.fileName)).fileName)}">`);
    }
  }, out, _componentDef, "2");
  out.w("</head><body>");
  _marko_dynamic_tag(out, input.renderBody, null, null, null, null, _componentDef, "7");
  _marko_tag(_initComponents, {}, out, _componentDef, "8");
  _marko_tag(_awaitReorderer, {}, out, _componentDef, "9");
  _marko_tag(_preferredScriptLocation, {}, out, _componentDef, "10");
  out.w("</body></html>");
}, {
  t: _marko_componentType$2,
  i: true
}, _marko_component$2);

const _marko_componentType$1 = "ybRqP9m",
  _marko_template$1 = t(_marko_componentType$1);
const _marko_component$1 = {};
_marko_template$1._ = f(function (input, out, _componentDef, _component, state, $global) {
  _marko_tag(_marko_template$2, {
    "renderBody": out => {
      out.w("<div id=page>");
      _marko_tag(_marko_template$4, {}, out, _componentDef, "2");
      out.w("</div>");
    }
  }, out, _componentDef, "0");
}, {
  t: _marko_componentType$1,
  i: true
}, _marko_component$1);

const _marko_componentType = "Os_j8Oi",
  _marko_template = t(_marko_componentType);
function setGlobals($global) {
  ($global.__rollupEntries ||= []).push("src_TqeW");
}
const _marko_component = {};
_marko_template._ = f(function (input, out, _componentDef, _component, state, $global) {
  setGlobals(out.global);
  _marko_tag(_marko_template$1, input, out, _componentDef, "0");
  _marko_tag(_initComponents, {}, out, _componentDef, "1");
  _marko_tag(_awaitReorderer, {}, out, _componentDef, "2");
}, {
  t: _marko_componentType,
  i: true
}, _marko_component);

http
  .createServer((req, res) => {
    _marko_template.render({}, res);
  })
  .listen();
;var __MARKO_MANIFEST__=[[{"type":"chunk","fileName":"src_TqeW.js","name":"src_TqeW","imports":[],"isEntry":true,"dynamicImports":[],"isDynamicEntry":false,"referencedFiles":[],"isImplicitEntry":false,"implicitlyLoadedBefore":[],"size":0},{"type":"asset","fileName":"src_TqeW.css","size":24}]];
