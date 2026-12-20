import * as THREE from 'three';
import { column, ring } from '../dunes/markers';
import { terrainHeight } from '../world/terrain';
import { DISPLAY_ROCKS } from './layout';

/**
 * The display rocks' glow, like the dunes' safe points but showing progress (the user's ask
 * 2026-12-20): a faint amber ring and low column round each rock still to win, a teal pulse round
 * one whose male is beaten and that stands vacant, and a bright gold column over each rock once
 * claimed, which stays lit for the run whoever stands on it after.
 */
export type RockGlowState = 'held' | 'free' | 'claimed';

const LOOK: Record<RockGlowState, { colour: number; ring: number; column: number; height: number }> = {
  held: { colour: 0xffb35a, ring: 0.3, column: 0.12, height: 0.25 },
  free: { colour: 0x7fe3d4, ring: 0.55, column: 0.3, height: 0.45 },
  claimed: { colour: 0xffd35a, ring: 0.8, column: 0.6, height: 0.9 },
};

export class RockGlow {
  private rings: THREE.ShaderMaterial[] = [];
  private columns: THREE.Mesh[] = [];
  private states: (RockGlowState | null)[] = DISPLAY_ROCKS.map(() => null);
  private time = 0;

  constructor(scene: THREE.Scene) {
    for (const [i, d] of DISPLAY_ROCKS.entries()) {
      const group = new THREE.Group();
      group.name = `rock-glow-${i}`;
      const r = ring(d.x, d.z, d.r + 0.07, 0.016, LOOK.held.colour, terrainHeight);
      const c = column(d.r + 0.04, 1, LOOK.held.colour, 0);
      c.position.set(d.x, terrainHeight(d.x, d.z) - 0.01, d.z);
      group.add(r, c);
      scene.add(group);
      this.rings.push(r.material as THREE.ShaderMaterial);
      this.columns.push(c);
    }
  }

  /** Each frame: every rock's state, and the shimmer. */
  update(dt: number, states: RockGlowState[]) {
    this.time += dt;
    for (const [i, st] of states.entries()) {
      const look = LOOK[st];
      const ringU = this.rings[i].uniforms;
      const col = this.columns[i];
      const colU = (col.material as THREE.ShaderMaterial).uniforms;
      ringU.time.value = colU.time.value = this.time;
      if (st !== this.states[i]) {
        this.states[i] = st;
        ringU.colour.value.set(look.colour);
        colU.colour.value.set(look.colour);
        col.scale.y = look.height;
      }
      // A vacant rock pulses, to say "stand here".
      const pulse = st === 'free' ? 0.7 + 0.3 * Math.sin(this.time * 4) : 1;
      ringU.strength.value = look.ring * pulse;
      colU.strength.value = look.column * pulse;
    }
  }
}
