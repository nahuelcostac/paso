import type { Scene } from '@paso/shared';
import { describe, expect, it } from 'vitest';
import { presentScenes, scenesBeyond } from './scenes';

const scene = (id: string, steps = 1): Scene => ({ schemaVersion: 1, id, name: id.toUpperCase(), stepIds: Array.from({ length: steps }, (_, index) => `${id}-${index}`) });
const ids = (scenes: Array<{ id: string }>) => scenes.map(({ id }) => id);

describe('the scenes of a presentation', () => {
  it('puts those that cannot be read in their place', () => {
    const broken = (id: string, name?: string) => ({ id, name, message: 'no' });
    const listed = presentScenes(['x', 'a', 'y', 'z', 'b'], [scene('a'), scene('b')], [broken('x', 'First'), broken('z'), broken('y'), broken('unlisted')]);
    expect(ids(listed)).toEqual(['x', 'a', 'y', 'z', 'b']);
    expect(listed[0]).toEqual({ id: 'x', name: 'First', stepIds: [], unreadable: true });
    expect(listed[2].name).toBe('y');
  });
  it('keeps a scene the project document does not list yet, and leaves out the ones not given, such as other loose diagrams', () => {
    expect(ids(presentScenes(['a', 'other'], [scene('a'), scene('new')], []))).toEqual(['a', 'new']);
  });
  it('finds the ones beyond each end, nearest first, without the empty ones', () => {
    const scenes = [scene('a'), scene('b', 0), scene('c'), scene('d', 0), scene('e'), scene('f')];
    expect(ids(scenesBeyond(scenes, 'c', 'next'))).toEqual(['e', 'f']);
    expect(ids(scenesBeyond(scenes, 'e', 'previous'))).toEqual(['c', 'a']);
    expect(scenesBeyond(scenes, 'a', 'previous')).toEqual([]);
    expect(scenesBeyond(scenes, 'f', 'next')).toEqual([]);
    expect(scenesBeyond(scenes, 'gone', 'next')).toEqual([]);
  });
});
