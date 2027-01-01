import * as THREE from 'three';
import type { PropDef, PropMotion } from '../sim/props';
import { makeBlobShadowTexture, makeInkTexture, makeRuledPaperTexture, makeRulerTickTexture, makeWearTexture } from './textures';

/**
 * The stationery as flat vector art (§10): every prop is a handful of primitives, not a model, and every prop is
 * recognisable at a glance from the fixed 3/4 view — a book stack reads as a book stack, a ruler reads as a ruler.
 *
 * A prop is built in its own frame and then placed, so the builder only has to think in L/W/H. Inside that frame the
 * prop's **forward** direction (its sim heading, `rot`) is local `-z` and its **right** side is local `+x`, which is
 * the same convention the car mesh uses (`group.rotation.y = -heading`), so `size[0]` runs along `-z` and `size[1]`
 * along `+x`.
 */
export interface PropsVisual {
  group: THREE.Group;
  /** The dynamic line-up (§8.7), keyed by prop id: the sim writes these poses every frame, the static props never move. */
  dynamic: Map<string, PropVisualNode>;
}

/** One moving prop: what to place, and which part of it the sim rocks or spins. */
export interface PropVisualNode {
  group: THREE.Group;
  /** seesaw only: the plank, rocked about its own across axis by the sim's tilt */
  tiltNode?: THREE.Object3D;
  /** roller only: the pen, spun about its own long axis by the sim's `spin` */
  spinner?: THREE.Object3D;
}

const SHADOW_Y = 0.002;

/** The models drawn as boxes, which are the ones an ink outline improves. */
const BOXED_MODELS = new Set<PropDef['model']>(['bookStack', 'stapler', 'tapeDispenser', 'eraser', 'pencilCase']);

function flat(color: number, opacity = 1): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity });
}

/** Local box helper: `along` runs with the prop's forward axis, `across` with its right axis. */
function slab(
  parent: THREE.Group,
  material: THREE.Material,
  along: number,
  across: number,
  tall: number,
  centreAlong = 0,
  centreAcross = 0,
  base = 0,
  tiltX = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(across, tall, along), material);
  mesh.position.set(centreAcross, base + tall / 2, -centreAlong);
  mesh.rotation.x = tiltX;
  parent.add(mesh);
  return mesh;
}

/** Soft contact shadow so a prop looks like it rests on the desk rather than floating above it (§10). */
function contactShadow(parent: THREE.Group, texture: THREE.Texture, along: number, across: number): void {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(across * 1.35, along * 1.35),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = SHADOW_Y;
  parent.add(mesh);
}

/**
 * The flat-art outline of a boxy object (§10): a thin ink frame straddling its footprint, drawn on the desk rather than
 * as an edge on the object itself, because from a fixed 3/4 view an unlit outline is what makes a slab read as a drawn
 * object instead of as untextured geometry.
 */
function outline(parent: THREE.Group, along: number, across: number): void {
  const pen = 0.011;
  const ink = new THREE.MeshBasicMaterial({ color: 0x1b2129, transparent: true, opacity: 0.5 });
  const base = 0.0048;
  const reachAlong = along / 2 + pen / 2;
  const reachAcross = across / 2 + pen / 2;
  slab(parent, ink, along + pen * 2, pen, 0.0006, 0, reachAcross, base);
  slab(parent, ink, along + pen * 2, pen, 0.0006, 0, -reachAcross, base);
  slab(parent, ink, pen, across + pen * 2, 0.0006, reachAlong, 0, base);
  slab(parent, ink, pen, across + pen * 2, 0.0006, -reachAlong, 0, base);
}

/**
 * Where the object has been shoved (§10 wear): a rubbed drag arc on the desk beside its footprint, spun to a direction
 * derived from the prop id so the wear is part of the desk's design rather than flickering between loads.
 */
function dragWear(parent: THREE.Group, texture: THREE.Texture, along: number, across: number, spin: number): void {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(across * 1.8, along * 1.8),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  // YXZ so the drag mark spins in the prop's own frame before the plane is laid flat on the desk
  mesh.rotation.order = 'YXZ';
  mesh.rotation.y = spin;
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = SHADOW_Y + 0.0016;
  parent.add(mesh);
}

/** Deterministic direction for a prop's wear mark, from its id. */
function wearSpin(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (Math.abs(hash) % 360) * (Math.PI / 180);
}

// ---------------------------------------------------------------------------
// one builder per object on the desk
// ---------------------------------------------------------------------------

function bookStack(g: THREE.Group, L: number, W: number, H: number): void {
  const covers = [0x2f6f8f, 0xb2452f, 0x3f7d4f];
  const pages = 0xf2ead6;
  const perBook = H / 3;
  for (let i = 0; i < 3; i++) {
    const shrink = 1 - i * 0.12;
    const base = i * perBook;
    // cover: the book itself, nudged so the stack looks hand-piled
    slab(g, flat(covers[i]!), L * shrink, W * shrink, perBook * 0.8, (i - 1) * 0.02, (i % 2 === 0 ? 1 : -1) * 0.015, base);
    // page block: inset, so each book reads as a cover with paper inside it
    slab(g, flat(pages), L * shrink * 0.94, W * shrink * 0.9, perBook * 0.55, (i - 1) * 0.02 + 0.005, 0, base + perBook * 0.12);
  }
}

function stapler(g: THREE.Group, L: number, W: number, H: number): void {
  const base = flat(0x39424e);
  slab(g, base, L, W, H * 0.42, 0, 0, 0);
  // the arm lies almost over the base, tilted up at the front: that silhouette is what reads as a stapler from above,
  // whereas an arm narrower than its base reads as a grey slab in a black frame
  slab(g, flat(0x9fa8b4), L * 0.98, W * 0.9, H * 0.34, 0, 0, H * 0.5, -0.1);
  // staple trough, then the hinge lump at the back
  slab(g, flat(0x2b323b), L * 0.7, W * 0.32, H * 0.14, L * 0.06, 0, H * 0.76);
  slab(g, flat(0x6d7683), L * 0.12, W * 0.78, H * 0.3, -L * 0.44, 0, H * 0.45);
}

function tapeDispenser(g: THREE.Group, L: number, W: number, H: number): void {
  const body = flat(0x4d5560);
  slab(g, body, L, W, H * 0.8, 0, 0, 0);
  // the cutting edge slopes down to the front lip
  slab(g, flat(0x8f97a3), L * 0.45, W * 0.9, H * 0.35, -L * 0.3, 0, H * 0.72, -0.28);
  // tape roll: a cylinder lying across the body
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(H * 0.42, H * 0.42, W * 0.8, 20), flat(0xe8dcc0));
  roll.rotation.x = Math.PI / 2;
  roll.position.set(0, H * 0.45, L * 0.1);
  g.add(roll);
  slab(g, flat(0xa8b0ba), L * 0.1, W * 0.95, H * 0.25, -L * 0.46, 0, H * 0.55);
}

function notebook(g: THREE.Group, L: number, W: number, H: number, texture: THREE.Texture): void {
  // cover, then the ruled page on top of it: the driveable surface is the paper
  slab(g, flat(0x2f7fd6), L, W, H, 0, 0, 0);
  const page = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.96, L * 0.96), new THREE.MeshLambertMaterial({ map: texture }));
  page.rotation.x = -Math.PI / 2;
  page.position.y = H + 0.0004;
  g.add(page);
}

function ruler(g: THREE.Group, L: number, W: number, H: number, texture: THREE.Texture): void {
  slab(g, flat(0xc9a45e), L, W, H, 0, 0, 0);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.96, L), new THREE.MeshLambertMaterial({ map: texture }));
  face.rotation.x = -Math.PI / 2;
  face.position.y = H + 0.0004;
  g.add(face);
  // the metal edge along the far side, which is the part a car clips
  slab(g, flat(0xaeb6c1), L, W * 0.1, H * 1.3, 0, -W * 0.45, 0);
}

function eraser(g: THREE.Group, L: number, W: number, H: number): void {
  slab(g, flat(0xf0e6d2), L, W, H, 0, 0, 0);
  slab(g, flat(0x3d6fa0), L * 0.98, W * 0.7, H * 0.55, 0, 0, H);
  slab(g, flat(0x2b4a70), L * 0.4, W * 0.72, H * 0.12, -L * 0.28, 0, H * 1.5);
}

function penRail(g: THREE.Group, L: number, W: number, H: number): void {
  const pen = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.5, W * 0.55, L, 14), flat(0x2f7fd6));
  pen.rotation.x = Math.PI / 2;
  pen.position.y = H * 0.9;
  g.add(pen);
  // cap and tip: a pen is unmistakable from a 3/4 view
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.62, W * 0.62, L * 0.18, 12), flat(0xe0413a));
  cap.rotation.x = Math.PI / 2;
  cap.position.set(0, H * 0.95, L * 0.42);
  g.add(cap);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(W * 0.5, L * 0.1, 12), flat(0x2c3138));
  tip.rotation.x = -Math.PI / 2;
  tip.position.set(0, H * 0.9, -L * 0.48);
  g.add(tip);
}

function pencilPile(g: THREE.Group, L: number, W: number, H: number): void {
  const wood = [0xe8c33b, 0xd98b2f, 0xe07a3a];
  for (let i = 0; i < 3; i++) {
    const pencil = new THREE.Mesh(new THREE.CylinderGeometry(H * 0.9, H * 0.9, L * 1.3, 6), flat(wood[i]!));
    pencil.rotation.x = Math.PI / 2;
    pencil.rotation.y = (i - 1) * 0.22;
    pencil.position.set((i - 1) * W * 0.34, H, -((i - 1) % 2) * L * 0.08);
    g.add(pencil);
    const lead = new THREE.Mesh(new THREE.ConeGeometry(H * 0.7, H * 2.2, 6), flat(0x2c3138));
    lead.rotation.x = -Math.PI / 2;
    lead.position.set((i - 1) * W * 0.34, H, -L * 0.72);
    g.add(lead);
  }
}

/**
 * Crumpled paper ball: a faceted dome, not a sphere. The facets are what make it read as folded paper at this
 * zoom, and they are why the vertices are pushed along a function of *direction* rather than index — an icosahedron
 * here is non-indexed, so jittering by index would split each shared vertex and crack the surface open.
 */
function paperBall(g: THREE.Group, L: number, W: number, H: number): void {
  const radius = Math.min(L, W) * 0.5;
  const geometry = new THREE.IcosahedronGeometry(radius, 1);
  const position = geometry.attributes.position!;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const crumple = 1 + 0.16 * Math.sin(x * 23.1 + z * 11.7) * Math.cos(y * 17.3 + x * 7.9);
    position.setXYZ(i, x * crumple, y * crumple, z * crumple);
  }
  geometry.computeVertexNormals();

  const paper = flat(0xf7f2e6);
  paper.flatShading = true;
  const ball = new THREE.Mesh(geometry, paper);
  const rise = (H * 1.6) / (2 * radius);
  ball.scale.set(1, rise, 1);
  ball.position.y = radius * rise;
  g.add(ball);
  // two fold flaps: the flat planes are what read as paper rather than as a stone
  slab(g, flat(0xe4dbc7), L * 0.46, W * 0.3, H * 0.12, -L * 0.08, W * 0.16, H * 1.02, 0.1);
  slab(g, flat(0xe4dbc7), L * 0.3, W * 0.34, H * 0.12, L * 0.16, -W * 0.12, H * 0.94, -0.08);
}

/** Pencil case: a flat zippered pouch. Soft like a paper ball, but unmistakably not one. */
function pencilCase(g: THREE.Group, L: number, W: number, H: number): void {
  slab(g, flat(0x8f4f7d), L, W, H, 0, 0, 0);
  slab(g, flat(0xe8dcc0), L * 0.94, W * 0.18, H * 0.3, 0, 0, H);
  slab(g, flat(0x9aa1ab), L * 0.1, W * 0.12, H * 0.2, L * 0.38, 0, H * 1.25);
}

/**
 * A loose pen lying on the desk (§8.7): a barrel, a cap and a tip, all at rest height. The sim spins the whole
 * `spinner` group about the pen's own axis, so the model has to be built inside that group.
 */
function loosePen(g: THREE.Group, L: number, W: number, H: number): void {
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.5, W * 0.5, L * 0.78, 12), flat(0xf2ead6));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, W * 0.5, L * 0.06);
  g.add(barrel);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.52, W * 0.52, L * 0.14, 12), flat(0x2f7fd6));
  grip.rotation.x = Math.PI / 2;
  grip.position.set(0, W * 0.5, -L * 0.36);
  g.add(grip);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.6, W * 0.6, L * 0.1, 12), flat(0xe0413a));
  cap.rotation.x = Math.PI / 2;
  cap.position.set(0, W * 0.56, -L * 0.46);
  g.add(cap);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(W * 0.45, L * 0.12, 12), flat(0x2c3138));
  tip.rotation.x = -Math.PI / 2;
  tip.position.set(0, W * 0.5, L * 0.46);
  g.add(tip);
  void H;
}

/**
 * A ruler balanced on a pivot (§8.7): the plank is the driveable face, and the `tiltNode` is what the sim rocks. The fulcrum
 * is drawn outside it, because the pivot is the one part of a seesaw that does not move.
 */
function seesawRuler(g: THREE.Group, tiltNode: THREE.Group, L: number, W: number, H: number, texture: THREE.Texture): void {
  // the pencil it is balanced on: a cylinder across the ruler, which is the pivot the sim rocks about
  const plank = 0.01;
  const pivot = H - plank;
  const pencil = new THREE.Mesh(new THREE.CylinderGeometry(pivot * 0.55, pivot * 0.55, W * 0.92, 12), flat(0xe8c33b));
  pencil.rotation.z = Math.PI / 2;
  pencil.position.y = pivot * 0.55;
  g.add(pencil);
  slab(g, flat(0x9aa1ab), W * 0.12, W * 0.9, pivot * 0.2, 0, 0, pivot * 0.45);

  // the plank is built around its own origin, and that origin is lifted to the pivot, so rocking the group rocks the ruler
  // about the pencil rather than about the desk surface
  tiltNode.position.y = pivot;
  slab(tiltNode, flat(0xc9a45e), L, W, plank, 0, 0, 0);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.94, L * 0.98), new THREE.MeshLambertMaterial({ map: texture }));
  face.rotation.x = -Math.PI / 2;
  face.position.y = plank + 0.0004;
  tiltNode.add(face);
  // the metal edge along one side, which is the part a car clips
  slab(tiltNode, flat(0xaeb6c1), L, W * 0.1, plank * 1.6, 0, -W * 0.45, 0);
}

/** The paper aeroplane (§8.7): two delta wings and a keel, from a folded sheet. Flat art, so the wings are unlit paper. */
function paperPlane(g: THREE.Group, L: number, W: number, H: number): void {
  const paper = new THREE.MeshLambertMaterial({ color: 0xf7f2e6, side: THREE.DoubleSide });
  // one wing: the nose at the front tip, the tail corner out at the back, and the notch cut back in to the keel. The shape is
  // drawn (across, along) because laying a plane flat with `rotation.x = -π/2` maps its y onto the prop's forward axis, so the
  // outline seen from the 3/4 view is the paper plane's outline.
  const wing = (side: number): void => {
    const shape = new THREE.Shape();
    shape.moveTo(0, L * 0.5);
    shape.lineTo(W * 0.5 * side, -L * 0.34);
    shape.lineTo(W * 0.07 * side, -L * 0.2);
    shape.closePath();
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), paper);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = H + 0.001;
    g.add(mesh);
  };
  wing(1);
  wing(-1);
  // the keel: the folded spine down the middle, which is what gives the plane its silhouette from a 3/4 view
  slab(g, flat(0xe4dbc7), L * 0.86, W * 0.09, H * 3, L * 0.06, 0, 0);
}

/** A notebook folded into a jump ramp: the sloped face is the driveable part (§8.4). */
function ramp(g: THREE.Group, L: number, W: number, angle: number, texture: THREE.Texture): void {
  const h = L * Math.tan(angle);
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(L, 0);
  shape.lineTo(L, h);
  shape.closePath();
  const wedge = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false }), flat(0x2f6f8f));
  // the shape is (along-track, height) extruded across; rotate those axes into the prop frame, then centre the wedge
  wedge.rotation.y = Math.PI / 2;
  wedge.position.set(-W / 2, 0, L / 2);
  g.add(wedge);

  // paper laid over the slope, so the ramp reads as a folded notebook rather than a generic wedge
  const face = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.94, L * 0.98), new THREE.MeshLambertMaterial({ map: texture }));
  face.rotation.x = -Math.PI / 2 + angle;
  face.position.set(0, h / 2 + 0.0006 * Math.cos(angle), 0.0006 * Math.sin(angle));
  g.add(face);
}

/**
 * Spilled ink: a flat puddle that stains the desk rather than sitting on it. The 3/4 view makes any crisp dark polygon
 * read as a boulder, so the whole spill is one soft-edged texture laid on three overlapping quads: a faint soak wider
 * than the patch, the puddle inside it, and a deeper pool. Unlit, so the ink reads the same in every corner of the desk.
 */
function inkSpill(g: THREE.Group, L: number, W: number, texture: THREE.Texture): void {
  // the dark part is drawn to the footprint the sim gives the low-grip patch; only the faint soak reaches past it
  const quad = (scale: number, opacity: number, spin: number, y: number): void => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(W * scale, L * scale),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity, depthWrite: false }),
    );
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = spin;
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    g.add(mesh);
  };

  quad(1.16, 0.34, 0, 0.0056); // the soak, fading into bare wood
  quad(0.95, 0.8, Math.PI * 0.42, 0.006); // the puddle, turned so the two silhouettes disagree
  quad(0.62, 0.66, -Math.PI * 0.24, 0.0064); // the deeper pool in the middle
}

/** A ruled or ticked face, tiled to a fixed real-world spacing so every prop's markings are the same size. */
function tiled(base: THREE.Texture, across: number, along: number, tile: number): THREE.Texture {
  const texture = base.clone();
  texture.needsUpdate = true;
  texture.repeat.set(Math.max(1, across / tile), Math.max(1, along / tile));
  return texture;
}

/** Build the whole desk line-up. Static: props do not move, so this runs once per race (§7.5). */
export function createPropsVisual(props: PropDef[]): PropsVisual {
  const group = new THREE.Group();
  const dynamic = new Map<string, PropVisualNode>();
  const blobShadow = makeBlobShadowTexture();
  const inkBlob = makeInkTexture();
  const wear = makeWearTexture();
  const paper = makeRuledPaperTexture();
  const rulerFace = makeRulerTickTexture();

  for (const prop of props) {
    const [along, across, tall] = prop.size;
    const holder = new THREE.Group();
    let node: PropVisualNode | undefined;

    switch (prop.model) {
      case 'bookStack':
        bookStack(holder, along, across, tall);
        break;
      case 'stapler':
        stapler(holder, along, across, tall);
        break;
      case 'tapeDispenser':
        tapeDispenser(holder, along, across, tall);
        break;
      case 'notebook':
        notebook(holder, along, across, tall, tiled(paper, across, along, 0.4));
        break;
      case 'ruler':
        ruler(holder, along, across, tall, tiled(rulerFace, across, along, 0.32));
        break;
      case 'eraser':
        eraser(holder, along, across, tall);
        break;
      case 'penRail':
        penRail(holder, along, across, tall);
        break;
      case 'ramp':
        ramp(holder, along, across, prop.angle ?? 0, tiled(paper, across, along, 0.4));
        break;
      case 'pencilPile':
        pencilPile(holder, along, across, tall);
        break;
      case 'paperBall':
        paperBall(holder, along, across, tall);
        break;
      case 'pencilCase':
        pencilCase(holder, along, across, tall);
        break;
      case 'inkSpill':
        inkSpill(holder, along, across, inkBlob);
        break;
      case 'loosePen': {
        // the pen is built inside its own spinner group: the sim rolls it about its long axis (§8.7)
        const spinner = new THREE.Group();
        holder.add(spinner);
        loosePen(spinner, along, across, tall);
        node = { group: holder, spinner };
        break;
      }
      case 'seesawRuler': {
        // the fulcrum stays put, the plank rocks: the sim's tilt drives the plank group (§8.7)
        const plank = new THREE.Group();
        holder.add(plank);
        seesawRuler(holder, plank, along, across, tall, tiled(rulerFace, across, along, 0.32));
        node = { group: holder, tiltNode: plank };
        break;
      }
      case 'paperPlane':
        paperPlane(holder, along, across, tall);
        node = { group: holder };
        break;
    }

    // only objects that stand *on* the desk get a contact shadow: road dressings are the desk itself
    if (prop.kind === 'solid' || prop.kind === 'soft' || prop.kind === 'bumper' || prop.kind === 'roller' || prop.kind === 'seesaw') {
      contactShadow(holder, blobShadow, along, across);
      // the ink outline suits the boxy stationery; a pen or a paper ball already reads from its own silhouette
      if (BOXED_MODELS.has(prop.model)) outline(holder, along, across);
      dragWear(holder, wear, along, across, wearSpin(prop.id));
    }

    holder.position.set(prop.pos[0], 0, prop.pos[1]);
    holder.rotation.y = -prop.rot;
    group.add(holder);
    if (node) dynamic.set(prop.id, node);
  }

  return { group, dynamic };
}

/**
 * Write this step's dynamic poses onto the drawn props (§8.7). Cheap by construction: only the loose stationery is touched, and
 * a line-up with none of it costs one map lookup. A prop waiting to respawn is off the desk (`gone`), so it is simply not drawn —
 * the desk never shows a pen hovering in mid-air.
 */
export function updatePropsVisual(visual: PropsVisual, motions: Map<string, PropMotion>): void {
  for (const [id, node] of visual.dynamic) {
    const motion = motions.get(id);
    if (!motion) continue;
    node.group.visible = !motion.gone;
    if (motion.gone) continue;
    node.group.position.set(motion.x, motion.y, motion.z);
    node.group.rotation.y = -motion.rot;
    if (node.tiltNode) node.tiltNode.rotation.x = -motion.tilt;
    if (node.spinner) node.spinner.rotation.z = -motion.spin;
  }
}
