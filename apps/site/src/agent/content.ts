/**
 * The agent demo's four requests: what the person sends, what goes with it, and what the agent says between its tool
 * calls. The calls themselves, and what each one did to the board, come from the recorded runs
 * (src/agent/timelines/, made by scripts/render-agent-demo.mjs). `{ calls: n }` plays the next n calls of the record.
 */
export type ScenarioId = 'scratch' | 'steps' | 'file' | 'image';

export type DemoAttachment =
  | { kind: 'step'; stepId: string; scene: string; number: number; title: string }
  | { kind: 'document'; name: string; type: string; size: string; href: string }
  | { kind: 'image'; name: string; src: string; alt: string };

export type ScriptEntry = { say: string } | { calls: number };

export type Scenario = {
  id: ScenarioId;
  /** The request's name on its option. */
  label: string;
  /** The person's message. */
  request: string;
  attachments: DemoAttachment[];
  /** What the agent works on, as the chat's head names it: the scene, or the whole project while it has none. */
  target: { number: number; name: string } | null;
  script: ScriptEntry[];
};

export const SCENARIOS: Scenario[] = [
  {
    id: 'scratch',
    label: 'From scratch',
    request: 'Explain how an ECG reads the heart, step by step.',
    attachments: [],
    target: null,
    script: [
      { say: "I'll make a new scene in eight steps: first the heart's own wiring, then one wave of the trace per step, and at the end how to read the paper." },
      { calls: 4 },
      { say: 'Step 1 has the wiring: the SA node, the AV node and the bundle branches. Each next step starts as a copy of the one before, so the heart stays still and only the new part appears.' },
      { calls: 4 },
      { say: 'The P wave is in. Now the PR pause, the QRS and the T wave, one step each.' },
      { calls: 10 },
      { say: 'The trace is complete. Last, where the electrodes go and how to read the paper.' },
      { calls: 3 },
      { calls: 11 },
      { say: 'Done: **8 steps** in the new scene “ECG”. Step 7 zooms in on the paper strip, and step 8 works out the heart rate from the R waves: 300 ÷ 4 large squares = 75 beats per minute.' },
    ],
  },
  {
    id: 'steps',
    label: 'Change two steps',
    request: 'Show the current as well in these two steps. My students mix it up with the electrons.',
    attachments: [
      { kind: 'step', stepId: 'b3-discharge', scene: 'Batteries', number: 3, title: 'Discharging: ions inside, electrons outside' },
      { kind: 'step', stepId: 'b5-charge', scene: 'Batteries', number: 5, title: 'Charging: the charger pushes them back' },
    ],
    target: { number: 1, name: 'Batteries' },
    script: [
      { calls: 3 },
      { say: "In both steps the blue arrows are the electrons. I'll add the current in its own colour, running the other way, with a line saying why. The other six steps stay as they are." },
      { calls: 2 },
      { say: 'Step 3 is done. Now step 5, where the charger turns both around.' },
      { calls: 2 },
      { say: 'Done. In step 3 the current (I) now runs out of +, through the phone and into −; in step 5 the charger pushes it into +. Each has a note on why it runs against the electrons.' },
    ],
  },
  {
    id: 'file',
    label: 'From a handout',
    request: 'Make a scene from this handout for my class.',
    attachments: [{ kind: 'document', name: 'battery-packs.pdf', type: 'PDF', size: '47 KB', href: 'agent/files/battery-packs.pdf' }],
    target: null,
    script: [
      { say: "The handout has five parts: one cell, series, parallel, both at once, and an e-bike pack. I'll make one step for each, with the same cell drawing all the way through, so the class sees the pack grow." },
      { calls: 3 },
      { say: 'Series and parallel next, each with its sum under the cells.' },
      { calls: 6 },
      { say: 'Now 2S2P, built on the series step so its first row stays where it was.' },
      { calls: 3 },
      { say: 'Last, the e-bike: 40 cells as a grid of 10 by 4.' },
      { calls: 4 },
      { say: 'Done: **5 steps**, one per part of the handout, with the numbers worked out exactly (10.8 Wh for one cell, 432 Wh for the e-bike). I left out the “Your turn” question so the scene doesn\'t give the answer away. I can add it as a last step if you like.' },
    ],
  },
  {
    id: 'image',
    label: 'From a sketch',
    request: 'Turn my sketch into a clean diagram, one lead per step.',
    attachments: [{ kind: 'image', name: 'einthoven-sketch.jpg', src: 'agent/files/einthoven-sketch.jpg', alt: "A pen sketch on squared paper of Einthoven's triangle: electrodes RA, LA and LL, leads I, II and III between them, and II = I + III." }],
    target: null,
    script: [
      { say: "Your sketch is Einthoven's triangle: electrodes on the right arm, left arm and left leg, the three leads between them, and II = I + III. I'll keep your layout, start with the electrodes alone and add one lead per step." },
      { calls: 3 },
      { say: 'Each new lead is drawn bold while the one before fades, so the class follows the newest.' },
      { calls: 11 },
      { say: "Last, all three leads together, with Einthoven's law." },
      { calls: 3 },
      { say: "Done: **5 steps**, from the three electrodes to Einthoven's law, written as a formula. The colours stay the same throughout: lead I blue, II orange, III green." },
    ],
  },
];
