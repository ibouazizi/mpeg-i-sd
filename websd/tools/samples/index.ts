import { interaction } from './interaction.ts';
import { materials } from './materials.ts';
import { cinema, sound } from './media.ts';
import { people } from './people.ts';
import { anchors, splats } from './spaces.ts';
import { timed, updates } from './timed.ts';

export interface Sample { id: string; title: string; text: string; extensions: string[]; main: string; make(): Map<string, Uint8Array> }

export const SAMPLES: Sample[] = [materials, interaction, timed, updates, cinema, sound, people, anchors, splats];
