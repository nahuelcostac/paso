/**
 * The agent demo's four requests: what the person sends, what goes with it, and what the agent says between its tool
 * calls. The calls themselves, and what each one did to the board, come from the recorded runs
 * (src/agent/timelines/, made by scripts/render-agent-demo.mjs). `{ calls: n }` plays the next n calls of the record.
 */
import type { Lang } from '../i18n';

export type ScenarioId = 'add' | 'steps' | 'file' | 'image';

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
    id: 'add',
    label: 'Add steps',
    request: 'Add one step per wave (P, PR, QRS and T), each with a card that explains it.',
    attachments: [],
    target: { number: 1, name: 'How the heart beats' },
    script: [
      { calls: 5 },
      { say: "I've duplicated the heart step for P, PR and QRS. Next I'll make the T step, then add the cards." },
      { calls: 1 },
      { say: "All four steps are made. Now I'll add a highlight, a card and an arrow to each." },
      { calls: 4 },
      { say: 'Some lines on the QRS, PR and T cards run long, so I’m rewrapping their text.' },
      { calls: 3 },
      { say: 'Done: **4 new steps** after “The heart”, one per wave: P, PR, QRS and T. Each has a card under the ECG that explains the wave, a box around it with an arrow from the card, and a circle on the part of the heart that is working, all in the wave’s colour.' },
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
      { calls: 2 },
      { say: "In both steps the blue arrows are the electrons. I'll add the current (I) in green under the wire, running the other way, and a line for it in the legend. The other six steps stay as they are." },
      { calls: 2 },
      { say: 'Both steps show the current now. In the preview the green arrows look thin next to the blue ones, so I\'ll make them thicker.' },
      { calls: 2 },
      { say: 'Done. In step 3 the current (I) runs from + to − through the phone, the opposite way to the electrons; in step 5 the charger turns both around. Inside the cell the Li⁺ ions carry the current, so it runs the same way as the orange arrow. I can label that too if you like.' },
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

/** The same four requests on the page in Spanish, played from the Spanish recordings (agent/*-es). */
export const SCENARIOS_ES: Scenario[] = [
  {
    id: 'add',
    label: 'Añadir pasos',
    request: 'Añade un paso por onda (P, PR, QRS y T) con una tarjeta que la explique.',
    attachments: [],
    target: { number: 1, name: 'Cómo late el corazón' },
    script: [
      { calls: 5 },
      { say: 'He duplicado el paso del corazón para P, PR y QRS. Ahora hago el paso de la T y luego añado las tarjetas.' },
      { calls: 1 },
      { say: 'Ya están los cuatro pasos. Ahora añado a cada uno un recuadro, una tarjeta y una flecha.' },
      { calls: 4 },
      { say: 'Algunas líneas de las tarjetas del QRS, el PR y la T son largas, así que reparto su texto.' },
      { calls: 3 },
      { say: 'Hecho: **4 pasos nuevos** después de «El corazón», uno por onda: P, PR, QRS y T. Cada uno tiene una tarjeta bajo el ECG que explica la onda, un recuadro en ella con una flecha desde la tarjeta y un círculo en la parte del corazón que actúa, todo del color de su onda.' },
    ],
  },
  {
    id: 'steps',
    label: 'Cambiar dos pasos',
    request: 'Muestra también la corriente en estos dos pasos. Mis alumnos la confunden con los electrones.',
    attachments: [
      { kind: 'step', stepId: 'b3-discharge', scene: 'Baterías', number: 3, title: 'Descarga: iones por dentro, electrones por fuera' },
      { kind: 'step', stepId: 'b5-charge', scene: 'Baterías', number: 5, title: 'Carga: el cargador los devuelve' },
    ],
    target: { number: 1, name: 'Baterías' },
    script: [
      { calls: 2 },
      { say: 'En los dos pasos, las flechas azules son los electrones. Añadiré la corriente (I) en verde bajo el cable, en sentido contrario, y una línea para ella en la leyenda. Los otros seis pasos se quedan como están.' },
      { calls: 2 },
      { say: 'Los dos pasos ya muestran la corriente. En la vista previa las flechas verdes se ven finas al lado de las azules, así que las haré más gruesas.' },
      { calls: 2 },
      { say: 'Hecho. En el paso 3 la corriente (I) va de + a − pasando por el móvil, al revés que los electrones; en el paso 5 el cargador invierte las dos. Dentro de la celda la corriente la llevan los iones Li⁺, así que va en el mismo sentido que la flecha naranja. Si quieres, también lo indico.' },
    ],
  },
  {
    id: 'file',
    label: 'Desde unos apuntes',
    request: 'Haz una escena con estos apuntes para mi clase.',
    attachments: [{ kind: 'document', name: 'packs-de-baterias.pdf', type: 'PDF', size: '50 KB', href: 'agent/files/packs-de-baterias.pdf' }],
    target: null,
    script: [
      { say: 'Los apuntes tienen cinco partes: una celda, en serie, en paralelo, las dos cosas a la vez y un pack de bici eléctrica. Haré un paso para cada una, con el mismo dibujo de celda de principio a fin, para que la clase vea crecer el pack.' },
      { calls: 3 },
      { say: 'Ahora serie y paralelo, cada uno con su suma debajo de las celdas.' },
      { calls: 6 },
      { say: 'Ahora 2S2P, construido sobre el paso en serie para que su primera fila no se mueva.' },
      { calls: 3 },
      { say: 'Por último, la bici eléctrica: 40 celdas en una cuadrícula de 10 por 4.' },
      { calls: 4 },
      { say: 'Hecho: **5 pasos**, uno por cada parte de los apuntes, con las cuentas exactas (10,8 Wh para una celda, 432 Wh para la bici). He dejado fuera la pregunta «Te toca» para que la escena no dé la respuesta. Si quieres, la añado como último paso.' },
    ],
  },
  {
    id: 'image',
    label: 'Desde un boceto',
    request: 'Convierte mi boceto en un diagrama limpio, una derivación por paso.',
    attachments: [{ kind: 'image', name: 'boceto-einthoven.jpg', src: 'agent/files/boceto-einthoven.jpg', alt: 'Un boceto a bolígrafo en papel cuadriculado del triángulo de Einthoven: los electrodos BD, BI y PI, las derivaciones I, II y III entre ellos, y II = I + III.' }],
    target: null,
    script: [
      { say: 'Tu boceto es el triángulo de Einthoven: electrodos en el brazo derecho, el brazo izquierdo y la pierna izquierda, las tres derivaciones entre ellos y II = I + III. Mantendré tu disposición: empiezo solo con los electrodos y añado una derivación en cada paso.' },
      { calls: 3 },
      { say: 'Cada derivación nueva se dibuja en negrita mientras la anterior se atenúa, para que la clase siga la más reciente.' },
      { calls: 11 },
      { say: 'Por último, las tres derivaciones juntas, con la ley de Einthoven.' },
      { calls: 3 },
      { say: 'Hecho: **5 pasos**, de los tres electrodos a la ley de Einthoven, escrita como fórmula. Los colores no cambian en toda la escena: la derivación I en azul, la II en naranja y la III en verde.' },
    ],
  },
];

/** The four requests in a language of the page. */
export const scenariosFor = (lang: Lang) => lang === 'es' ? SCENARIOS_ES : SCENARIOS;
