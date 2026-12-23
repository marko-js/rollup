import http from 'http';
import { t, f } from 'marko/dist/runtime/html/index.js';
import _marko_tag from 'marko/dist/runtime/helpers/render-tag.js';

const _marko_componentType$2 = "dQwi16a",
  _marko_template$2 = t(_marko_componentType$2);
const _marko_component$2 = {
  onMount() {
    console.log("mounted");
  }
};
_marko_template$2._ = f(function (input, out, _componentDef, _component, state, $global) {
  out.w("<div id=class></div>");
}, {
  t: _marko_componentType$2
}, _marko_component$2);

const _marko_componentType$1 = "ef8h8cn",
  _marko_template$1 = t(_marko_componentType$1);
const _marko_component$1 = {};
_marko_template$1._ = f(function (input, out, _componentDef, _component, state, $global) {
  out.w("<div id=implicit>");
  _marko_tag(_marko_template$2, {}, out, _componentDef, "1");
  out.w("</div>");
}, {
  t: _marko_componentType$1,
  i: true
}, _marko_component$1);

const _marko_componentType = "IHY8C54",
  _marko_template = t(_marko_componentType);
const _marko_component = {};
_marko_template._ = f(function (input, out, _componentDef, _component, state, $global) {
  out.w("<div id=page>");
  _marko_tag(_marko_template$1, {}, out, _componentDef, "1");
  out.w("</div>");
}, {
  t: _marko_componentType,
  i: true
}, _marko_component);

http
  .createServer((req, res) => {
    _marko_template.render({}, res);
  })
  .listen();
