#!/bin/bash
# usage: tests/run.sh probe-name   (headless; "shot" renders under Xvfb and saves /tmp/godot_shot.png; 60 s cap)
cd "$(dirname "$0")/.."
if [ "$1" = shot ] || [[ "$*" == *shoot=* ]]; then
  timeout 60 xvfb-run -a ../tools/godot --rendering-driver opengl3 --audio-driver Dummy --resolution ${RES:-960x540} --fixed-fps ${FPS:-60} --path . -- probe "$@" 2>&1 | grep -vE 'V-Sync|gl_manager|^OpenGL|^Godot|^$'
else
  timeout 60 ../tools/godot --headless --path . -- probe "$@" 2>&1 | grep -vE '^Godot|^$'
fi
