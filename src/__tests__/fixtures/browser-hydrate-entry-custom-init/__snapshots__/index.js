import { init } from 'marko/dist/runtime/components/index.js';
import { t, f } from 'marko/dist/runtime/vdom/index.js';
import _marko_constElement from 'marko/dist/runtime/vdom/helpers/const-element.js';
import { r } from 'marko/dist/runtime/components/registry.js';
import _marko_defineComponent from 'marko/dist/runtime/components/defineComponent.js';

const _marko_componentType = "phgloxp",
  _marko_template = t(_marko_componentType);
const _marko_node = _marko_constElement("div", {
  "id": "class"
}, 0);
r(_marko_componentType, () => _marko_template);
const _marko_component = {
  onMount() {
    console.log("mounted");
  }
};
_marko_template._ = f(function (input, out, _componentDef, _component, state, $global) {
  out.n(_marko_node, _component);
}, {
  t: _marko_componentType
}, _marko_component);
_marko_template.Component = _marko_defineComponent(_marko_component, _marko_template._);

init("SOME_COMPONENTS");
