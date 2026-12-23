import { _script, _on, _let, _text, init } from '@marko/runtime-tags/dom';

const $count = /*@__PURE__*/_let(2, $scope => _text($scope.b, $scope.c));
_script("Bmoxjgo", $scope => _on($scope.a, "click", function () {
  $count($scope, +$scope.c + 1);
}));

init();
