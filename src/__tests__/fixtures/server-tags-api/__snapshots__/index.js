import http from 'http';
import { _template, _scope_reason, _scope_id, _html, _text_mark, _el_mark, _script, _scope, _escape } from '@marko/runtime-tags/html';

var _counter = _template("Hl6VgpC", input => {
  _scope_reason();
  const $scope0_id = _scope_id();
  let count = 0;
  _html(`<button class=counter>${_text_mark($scope0_id, "b", count)}</button>${_el_mark($scope0_id, "a")}`);
  _script($scope0_id, "VxkuFo$");
  _scope($scope0_id, {
    c: count
  });
}, 1);

var template = _template("sdH2HWv", input => {
  _scope_reason();
  _scope_id();
  const label = "Count";
  _html(`<div class=page>${_escape(label)}: `);
  _counter({});
  _html("</div>");
}, 1);

http
  .createServer((req, res) => {
    template.render({}, res);
  })
  .listen();
