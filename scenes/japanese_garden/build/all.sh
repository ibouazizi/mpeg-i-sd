#!/bin/bash
# Builds the garden from nothing. The mpeg_sd add-on has to be installed in Blender.
#   all.sh            scene, baked light and the finished files
#   all.sh assemble   the same with the light that was baked before
#   all.sh author     only the MPEG-I features and the export
# OUT=<folder> and FILE=<name.gltf, .glb or .mp4> change the place and the format of the scene.
cd "$(dirname "$0")"; here=$(cygpath -m "$PWD"); garden=$(cygpath -m "$PWD/.."); blender="C:/Program Files/Blender Foundation/Blender 4.5/blender.exe"
viewer=${OUT:-$(cygpath -m "$PWD/../../../websd/public/samples/garden")}
export PYTHONPATH=$here PYTHONDONTWRITEBYTECODE=1
run() {
  local log=$(mktemp) r=0
  "$blender" -b $1 --python-use-system-env -y --python-exit-code 1 --python "$here/$2" -- "${@:3}" > $log 2>&1 || r=$?
  grep -v "^$\|Info: \|^Time\|^Blender\|^Read\|^Fra\|^Saved\|INFO\|ARF Exp\|PIL not\|More than one shader node\|active Vertex Color" $log || true
  rm $log; return $r
}
step=${1:-all}; set -e; set -o pipefail
if [ $step != author ]; then
  run --factory-startup scene.py $garden/build.blend | tail -${TAIL:-1}
  run $garden/build.blend bake.py unwrap $garden/unwrapped.blend > /dev/null
  if [ $step = all ]; then
    for a in house temple ground; do run $garden/unwrapped.blend bake.py bake $a & done; run $garden/unwrapped.blend bake.py plants | tail -1 & wait
    for a in house temple ground; do run --factory-startup bake.py pictures $a & done; wait
  fi
  run $garden/unwrapped.blend bake.py finish $garden/lit.blend
fi
run $garden/lit.blend author.py $garden/japanese_garden.blend $viewer/${FILE:-garden.mp4}
case ${FILE:-garden.mp4} in *.mp4) python "$here/../../../blender/tools/smaller.py" "$viewer/${FILE:-garden.mp4}";; esac
