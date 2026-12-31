// Browser side: 3D figure + captions composed on one 1080×1920 canvas.
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {pivots as P} from '../axon/src/pose.mjs';
import meta from '../axon/public/assets/anatomy.json' with {type: 'json'};
import {episodes, STAGES} from './episodes.mjs';
import {timeline, FPS} from './timeline.mjs';
import {loopBand} from './poses-b4.mjs';
import {solve, stateAt, deformRest, spineBlend, gauss, vec} from './rig.mjs';

const W = 1080, H = 1920, VIEW = {y: 470, w: 1080, h: 790};
const MINT = '#67eed4', SOFT = '#a7c4da', RED = '#ff897d', GOLD = '#ffac3c';
const clamp = T.MathUtils.clamp;
const ease = x => .5 - .5 * Math.cos(Math.PI * clamp(x, 0, 1));
const TRUNK_BONES = ['pelvis', 'chest', 'lumbar1', 'lumbar2', 'lumbar3', 'lumbar4', 'lumbar5'];
const ERROR_SPOT = {EP01: 1.41, EP02: 1.2, EP03: 1.49, EP04: 1.16, EP05: 1.1, EP06: .9, EP07: .45, EP08: 1.04, EP09: .92, EP10: 1.05};

function loft(rings, segments = 40) {
  // Catmull-Rom through the ring table gives a smooth body silhouette.
  const fine = [];
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < 4; k++) {
      const t = k / 4;
      fine.push(rings[i].map((_, c) => {
        const p = [rings[Math.max(0, i - 1)][c], rings[i][c], rings[i + 1][c], rings[Math.min(rings.length - 1, i + 2)][c]];
        return .5 * (2 * p[1] + (p[2] - p[0]) * t + (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3]) * t * t + (3 * p[1] - p[0] - 3 * p[2] + p[3]) * t ** 3);
      }));
    }
  }
  fine.push(rings.at(-1));
  const points = [], index = [];
  fine.forEach(([y, x, z, w, d], j) => {
    for (let k = 0; k < segments; k++) {
      const a = k / segments * Math.PI * 2;
      points.push(x + w * Math.cos(a), y, z + d * Math.sin(a));
      if (j) {
        const p = j * segments + k, q = j * segments + (k + 1) % segments;
        index.push(p - segments, p, q, q, q - segments, p - segments);
      }
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function glassMaterial(shared) {
  return new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.FrontSide, uniforms: shared,
    vertexShader: 'attribute float ry; varying vec3 n; varying float r; void main(){r=ry; n=normalMatrix*normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform float err; uniform float spot; uniform float fade; varying vec3 n; varying float r; void main(){float f=pow(1.-abs(normalize(n).z),2.); float m=err*exp(-pow((r-spot)/.085,2.)); vec3 c=mix(vec3(.05+.26*f,.30+.5*f,1.),vec3(1.,.24+.3*f,.2),m); gl_FragColor=vec4(c,(.14+.62*f+.28*m)*fade);}',
  });
}

export async function init(canvas) {
  const gl = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas: gl, antialias: true, alpha: true, preserveDrawingBuffer: true});
  renderer.setSize(VIEW.w, VIEW.h, false);
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 30);
  const loader = new GLTFLoader();
  const load = async name => (await loader.loadAsync('/assets/' + name + '.glb')).scene;
  const [body, core] = await Promise.all(['anatomy', 'core-muscles'].map(load));
  scene.add(new T.HemisphereLight(0xddeeff, 0x2d4f99, 1.55));
  for (const [x, y, z, i] of [[-2, 4, 1, 2.0], [2, 1.5, -1, 2.6]]) {
    const light = new T.DirectionalLight(0xc3eaff, i);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const bone = new T.MeshPhongMaterial({color: 0x3f86e4, shininess: 34, specular: 0x3978a0});
  const ribGlass = new T.MeshPhongMaterial({color: 0x4f98f0, shininess: 40, transparent: true, opacity: .26, depthWrite: false});
  const gold = new T.MeshPhongMaterial({color: 0xffac3c, emissive: 0xff5511, emissiveIntensity: .5, side: T.DoubleSide});
  const goldSheet = gold.clone();
  goldSheet.transparent = true; goldSheet.opacity = .88;
  const shared = {err: {value: 0}, spot: {value: 1}, fade: {value: 1}};
  const glass = glassMaterial(shared);
  // Limbs share rest heights with the trunk, so they tint only for knee errors.
  const limbShared = {err: {value: 0}, spot: shared.spot, fade: {value: 1}};
  const limbGlass = glassMaterial(limbShared);
  const mirror = new T.MeshBasicMaterial({color: 0x2f6cc4, transparent: true, opacity: .13, depthWrite: false});
  const mirrorGold = new T.MeshBasicMaterial({color: 0xff8a2a, transparent: true, opacity: .12, depthWrite: false, side: T.DoubleSide});
  const flip = new T.Matrix4().makeScale(1, -1, 1);

  // Every mesh is either rigid (one bone matrix) or deformed in rest space then spine-skinned.
  const items = [];
  function add(geometry, material, options) {
    const item = {geometry, material, ...options};
    item.mesh = new T.Mesh(geometry, material);
    item.mesh.matrixAutoUpdate = false;
    item.mesh.frustumCulled = false;
    scene.add(item.mesh);
    if (options.reflect !== false) {
      item.ghost = new T.Mesh(geometry, options.muscle ? mirrorGold : mirror);
      item.ghost.matrixAutoUpdate = false;
      item.ghost.frustumCulled = false;
      item.ghost.renderOrder = -2;
      scene.add(item.ghost);
    }
    if (options.deform) item.rest = geometry.attributes.position.array.slice();
    items.push(item);
    return item;
  }
  const strip = geometry => {
    const g = geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
    return g;
  };
  const byBone = {};
  body.updateMatrixWorld(true);
  body.traverse(o => {
    const b = meta.parts[o.name]?.bone;
    if (b) (byBone[b] ??= []).push(strip(o.geometry).applyMatrix4(o.matrixWorld));
  });
  for (const [name, list] of Object.entries(byBone)) {
    add(mergeGeometries(list), bone, {bone: name, deform: TRUNK_BONES.includes(name) ? 'bone' : null, isBone: true});
  }
  const muscles = {};
  core.updateMatrixWorld(true);
  core.traverse(o => {
    if (!o.isMesh) return;
    const group = o.name.split('_')[0];
    (muscles[group] ??= []).push(strip(o.geometry).applyMatrix4(o.matrixWorld));
  });
  for (const [group, list] of Object.entries(muscles)) {
    add(mergeGeometries(list), ['diaphragm', 'rectus', 'quadratus', 'gluteus', 'erector'].includes(group) ? gold : goldSheet,
      {muscle: group, deform: group === 'diaphragm' ? 'diaphragm' : 'muscle'});
  }
  function addSkin(geometry, options) {
    const p = geometry.attributes.position;
    geometry.setAttribute('ry', new T.Float32BufferAttribute(Array.from({length: p.count}, (_, i) => p.getY(i)), 1));
    add(geometry, options.limb ? limbGlass : glass, {...options, skin: true, reflect: false}).mesh.renderOrder = 2;
  }
  addSkin(loft([[.775, 0, -.004, .08, .055], [.82, 0, 0, .152, .112], [.9, 0, 0, .165, .127], [.985, 0, .005, .141, .112], [1.08, 0, .01, .14, .117], [1.19, 0, .012, .165, .134], [1.29, 0, .008, .18, .133], [1.36, 0, -.005, .196, .107], [1.4, 0, -.015, .172, .083], [1.447, 0, -.022, .067, .069], [1.50, 0, -.022, .058, .062]]), {deform: 'skin', soft: true});
  addSkin(loft([[1.46, 0, .02, .04, .048], [1.52, 0, .013, .077, .1], [1.59, 0, -.008, .088, .109], [1.65, 0, -.012, .073, .089], [1.688, 0, -.018, .032, .05], [1.697, 0, -.018, .002, .002]]), {bone: 'head'});
  for (const side of ['l', 'r']) {
    for (const [b, end, w0, w1] of [['thigh', 'shin', .098, .056], ['shin', 'foot', .058, .033], ['upper', 'fore', .055, .037], ['fore', 'hand', .045, .026]]) {
      const u = P[b + side], v = P[end + side];
      addSkin(loft([-.05, 0, .25, .55, .85, 1, 1.04].map(t => {
        const q = u.clone().lerp(v, t);
        const r = (w0 + (w1 - w0) * clamp(t, 0, 1)) * (t < 0 || t > 1 ? .62 : t === .25 ? 1.1 : 1);
        return [q.y, q.x, q.z, r * .92, r];
      }).sort((a, c) => a[0] - c[0])), {bone: b + side, limb: true});
    }
  }

  const mat = new T.Mesh(new T.BoxGeometry(1, .012, 1), new T.MeshPhongMaterial({color: 0x0f2546, transparent: true, opacity: .80, depthWrite: false}));
  mat.renderOrder = -1;
  scene.add(mat);
  const edges = new T.LineSegments(new T.EdgesGeometry(mat.geometry), new T.LineBasicMaterial({color: 0x367899}));
  scene.add(edges);
  // Lumbar gap marker: a lens between the mat and the small of the back.
  const gapMaterial = new T.MeshBasicMaterial({color: 0x67eed4, transparent: true, opacity: .55, side: T.DoubleSide, depthWrite: false, depthTest: false});
  const gap = new T.Mesh(new T.BufferGeometry(), gapMaterial);
  gap.renderOrder = 5;
  scene.add(gap);

  const temp = new T.Vector3(), other = new T.Vector3();
  function applyPose(solved, episode) {
    for (const item of items) {
      if (item.muscle) item.mesh.visible = item.ghost.visible = item.muscle === episode.muscle;
      if (item.isBone) item.mesh.material = episode.muscle === 'diaphragm' && item.bone === 'chest' ? ribGlass : bone;
      if (item.deform) {
        const out = item.geometry.attributes.position;
        for (let i = 0; i < out.count; i++) {
          temp.fromArray(item.rest, i * 3);
          const restY = temp.y;
          deformRest(temp, item.deform, solved.soft);
          if (item.muscle === 'gluteus') {
            // Origin follows the pelvis, insertion follows the femur.
            const thigh = solved.T[temp.x > 0 ? 'thighl' : 'thighr'];
            const t = T.MathUtils.smoothstep(-restY, -.90, -.74);
            other.copy(temp).applyMatrix4(thigh);
            temp.applyMatrix4(solved.T.pelvis).lerp(other, t);
          } else if (item.isBone) temp.applyMatrix4(solved.T[item.bone]);
          else {
            const [a, b, t] = spineBlend(temp, restY);
            other.copy(temp).applyMatrix4(solved.T[b]);
            // The neck skin follows the skull where a curl-up or bridge bends the neck.
            const neck = item.skin && episode.kit && restY > 1.42 ? T.MathUtils.smoothstep(restY, 1.42, 1.50) : 0;
            const skull = neck ? temp.clone().applyMatrix4(solved.T.head) : null;
            temp.applyMatrix4(solved.T[a]).lerp(other, t);
            if (skull) temp.lerp(skull, neck);
            if (item.skin && !['quad', 'plank'].includes(episode.posture) && temp.y < .004) temp.y = .004;
          }
          out.setXYZ(i, temp.x, temp.y, temp.z);
        }
        out.needsUpdate = true;
        item.geometry.computeVertexNormals();
        item.mesh.matrix.identity();
      } else item.mesh.matrix.copy(solved.T[item.bone]);
      item.mesh.matrixWorldNeedsUpdate = true;
      if (item.ghost) {
        item.ghost.matrix.multiplyMatrices(flip, item.mesh.matrix);
        item.ghost.matrixWorldNeedsUpdate = true;
      }
    }
  }

  function setMat(posture) {
    const [x, z, w, d] = {supine: [0, .22, 1.04, 1.9], prone: [0, -.2, 1.04, 1.95], side: [-.1, .13, .95, 1.9], quad: [0, -.1, .72, 1.45], plank: [0, -.1, .8, 2.1], stand: [-.1, .1, 1.3, 1.0], sideplank: [-.05, .02, .95, 2.05]}[posture];
    mat.position.set(x, -.007, z);
    mat.scale.set(w, 1, d);
    edges.position.copy(mat.position);
    edges.scale.copy(mat.scale);
  }

  // Elastic band: two strands from a low anchor behind the head to the hands.
  const bandMaterial = new T.MeshPhongMaterial({color: 0x67eed4, emissive: 0x1c8f7c, emissiveIntensity: .5});
  const strands = [0, 1].map(() => new T.Mesh(new T.CylinderGeometry(1, 1, 1, 12), bandMaterial));
  const post = new T.Mesh(new T.BoxGeometry(.16, .16, .05), new T.MeshPhongMaterial({color: 0x2a4f7d}));
  scene.add(...strands, post);
  const POST = vec(0, .13, -1.12);
  // Anchor for the standing presses: a pole at the body's left, band at chest height.
  const sidePost = episode => episode.anchor ? vec(...episode.anchor) : vec(1.12, episode.stance === 'kneel' ? .87 : 1.24, .16);
  const anchorOf = episode => episode.band === 'side' ? sidePost(episode) : POST;
  const loopMesh = new T.Mesh(new T.BufferGeometry(), bandMaterial);
  scene.add(loopMesh);
  function setLoop(solved, episode) {
    loopMesh.visible = episode.band === 'loop';
    if (!loopMesh.visible) return;
    loopMesh.geometry.dispose();
    loopMesh.geometry = new T.TubeGeometry(new T.CatmullRomCurve3(loopBand(solved), true), 72, .011, 10, true);
  }
  // Line through both hip joints: shows whether the pelvis stays level.
  const bar = new T.Mesh(new T.CylinderGeometry(.007, .007, 1, 10), new T.MeshBasicMaterial({color: 0x67eed4, depthTest: false}));
  bar.renderOrder = 6;
  scene.add(bar);
  function setBar(solved, episode, shot) {
    bar.visible = !!episode.levelBar && shot.cam === 'toes';
    if (!bar.visible) return;
    const span = solved.joints.hipl.clone().sub(solved.joints.hipr);
    bar.position.copy(solved.joints.hipr).addScaledVector(span, .5);
    bar.quaternion.setFromUnitVectors(vec(0, 1, 0), span.normalize());
    bar.scale.y = .46;
    bar.material.color.set(shot.s === 'error' || shot.s === 'hook' ? 0xff6b5e : 0x67eed4);
  }
  function setBand(solved, episode) {
    setLoop(solved, episode);
    if (episode.band === 'loop') { post.visible = strands[0].visible = strands[1].visible = false; return; }
    const side_ = episode.band === 'side', foot = episode.band === 'foot';
    post.visible = !!episode.band && !foot;
    post.position.copy(anchorOf(episode));
    post.scale.set(1, 1, 1);
    if (side_) { post.scale.set(.35, 9.4, 1.1); post.position.y = .752; }
    strands.forEach((mesh, i) => {
      mesh.visible = !!episode.band;
      if (!episode.band) return;
      const side = i || foot ? 'r' : 'l';
      const grip = vec((i || foot ? -1 : 1) * .27, .775, .035).applyMatrix4(solved.T['hand' + side]);
      const from = foot ? vec(-.012, .012 - P.footr.y, i ? .10 : .02).add(P.footr).applyMatrix4(solved.T.footr) : anchorOf(episode);
      const span = grip.clone().sub(from), length = span.length();
      mesh.position.copy(from).addScaledVector(span, .5);
      mesh.quaternion.setFromUnitVectors(vec(0, 1, 0), span.normalize());
      const r = .0095 / Math.sqrt(length); // stretches thinner as it lengthens
      mesh.scale.set(r, length, r);
    });
  }

  function setGap(solved, episode, shot) {
    const show = episode.posture === 'supine' && (episode.gap || ['EP06', 'EP08'].includes(episode.id))
      && shot.cam.startsWith('side');
    gap.visible = show;
    if (!show) return;
    const points = [], index = [], n = 14;
    for (let i = 0; i <= n; i++) {
      const y = .955 + i / n * .19;
      const back = deformRest(vec(0, y, -.112 + .004 * Math.sin(i / n * Math.PI)), 'skin', solved.soft).applyMatrix4(solved.T.lumbar3);
      const top = Math.max(.003, back.y * Math.sin(i / n * Math.PI) ** .5);
      points.push(-.17, .002, back.z, -.17, top, back.z);
      if (i) { const b = i * 2; index.push(b - 2, b, b + 1, b + 1, b - 1, b - 2); }
    }
    gap.geometry.dispose();
    gap.geometry = new T.BufferGeometry();
    gap.geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    gap.geometry.setIndex(index);
    gapMaterial.color.set(shot.s === 'error' || shot.s === 'hook' ? 0xff6b5e : 0x67eed4);
  }

  // ---- camera: pick a direction and the points to frame; fit is automatic --------
  function view(name, solved, episode, progress) {
    if (name.endsWith('L')) {
      return viewFrom(name.slice(0, -1), solved, episode, progress, -1);
    }
    return viewFrom(name, solved, episode, progress, 1);
  }
  function viewFrom(name, solved, episode, progress, mirror) {
    const {T: M, joints: j} = solved;
    const at = (bone, x, y, z) => vec(x, y, z).applyMatrix4(M[bone]);
    const trunk = [at('chest', .2, 1.32, .12), at('chest', -.2, 1.32, -.12), at('pelvis', .19, .86, .13), at('pelvis', -.19, .86, -.12)];
    const all = [at('head', 0, 1.71, 0), at('head', 0, 1.6, .12), at('head', 0, 1.6, -.12), ...trunk,
      j.kneel, j.kneer, j.anklel, j.ankler, j.wristl, j.wristr, j.elbowl, j.elbowr,
      at('footl', .08, 0, .14), at('footr', -.08, 0, .14)];
    const p = {plank: 'quad', sideplank: 'side'}[episode.posture] ?? episode.posture;
    const upright = p === 'stand', propped = episode.posture === 'sideplank';
    const post_ = episode.band === 'side' ? [anchorOf(episode)] : [];
    const back = episode.muscle === 'multifidus';
    let dir, focus = all, up = vec(0, 1, 0), margin = 1.1;
    const overhead = p === 'quad' ? vec(0, 0, 1) : vec(0, 0, p === 'prone' ? 1 : -1);
    if (name === 'full') dir = {supine: vec(-.62, .55, .56), prone: vec(-.62, .55, -.56), side: vec(-.82, .45, .36), quad: vec(-.72, .3, .62), stand: vec(-.55, .2, .82)}[p];
    else if (upright && name === 'side') { dir = vec(-1, .1, .12); margin = 1.02; }
    else if (name === 'side') { dir = vec(-1, .07, 0); focus = [all[0], all[1], all[2], ...trunk, j.kneel, j.kneer]; margin = 1.03;
      // Whole-body lines and moving limbs must stay in frame.
      if (episode.support === 'foot') focus.push(j.anklel, j.ankler);
      if (propped) focus.push(at('footl', .08, 0, .14), at('footr', -.08, 0, .14));
      if (episode.kit === 'bridge' || episode.kit === 'curl') focus.push(j.anklel, j.ankler, at('footr', -.08, 0, .14), ...(episode.arms === 'b4thigh' ? [j.wristr] : []));
      if (episode.planted || episode.support) focus.push(j.wristl, j.wristr, j.anklel, j.ankler);
      if (episode.arms === 'bug') focus.push(...(episode.band ? [POST] : []), j.wristl, j.wristr, j.anklel, j.ankler); }
    else if (name === 'top') {
      if (p === 'side') { dir = vec(0, 1, .001); up = vec(0, 0, -1); focus = [all[0], ...trunk, j.kneel, j.kneer, j.wristl]; margin = 1.06; }
      else { dir = vec(0, 1, .001); up = overhead; focus = [all[0], ...trunk, at('pelvis', 0, .72, .05), j.wristl, j.wristr, j.elbowl, j.elbowr]; margin = 1.04; }
    } else if (name === 'under' && episode.muscle === 'gluteus') { // from below the mat, to see the buttocks
      dir = vec(-.8, -.5, .3); focus = [trunk[2], trunk[3], j.kneel, j.kneer, at('chest', 0, 1.15, 0)]; margin = 1.12;
    } else if (name === 'under') { // from below the mat, to see the front of the trunk
      dir = vec(-.62, -.72, .3); focus = [...trunk, all[0]]; margin = 1.1;
    } else if (name === 'back') {
      dir = vec(-.42, .86, -.3); focus = trunk; margin = 1.12;
    } else if (name === 'neck') { // straight side view of head, neck and ribs
      dir = vec(-1, .1, -.08); focus = [all[0], all[1], all[2], trunk[0], trunk[1], at('chest', 0, 1.15, .1)]; margin = 1.2;
    } else if (name === 'toes') { // from the foot end: knee direction and level hips
      dir = vec(-.2, .34, 1); focus = [...trunk, all[0].clone().add(vec(0, .1, 0)), j.kneel, j.kneer, j.anklel, j.ankler, at('footl', .08, 0, .14), at('footr', -.08, 0, .14)]; margin = 1.12;
    } else if (name === 'knees') { // low close-up of the gap between knees and mat
      dir = vec(-.9, .12, .3); focus = [j.kneel, j.kneer, j.anklel, j.ankler, at('footl', .08, 0, .14), at('footr', -.08, 0, .14)]; margin = 1.35;
    } else if (name === 'bearhead') { // from the head end, whole body
      dir = vec(-.55, .4, .85); margin = 1.05;
    } else if (name === 'above') { // straight down, body lying across the screen
      dir = vec(0, 1, 0); up = vec(1, 0, 0); margin = 1.05;
    } else if (name === 'high') { // high front: shows whether chest and hands face forward
      dir = vec(-.22, .85, .62); focus = [all[0], ...trunk, j.wristl, j.wristr, ...post_]; margin = 1.05;
    } else if (name === 'rear') {
      dir = upright ? vec(-.25, .12, -1) : vec(-.75, .38, -.8);
      focus = upright ? [...trunk, all[0], j.wristl, j.wristr] : [...all, all[0].clone().add(vec(0, .22, 0))]; margin = 1.08;
    } else if (name === 'feet') {
      dir = vec(-.8, .42, .5); focus = [j.kneel, j.kneer, j.anklel, j.ankler, at('footl', .08, 0, .14), at('footr', -.08, 0, .14)]; margin = 1.15;
    } else if (propped && name === 'head') {
      dir = vec(-.62, .3, -.72); margin = 1.05;
    } else if (name === 'head') { // from the head end: shows whether the shoulders stay level
      dir = vec(-.62, .42, .8); focus = [...trunk, all[0], j.wristl, j.wristr, j.kneel, j.kneer]; margin = 1.08;
    } else if (upright && name === 'front') {
      dir = vec(-.06, .08, 1); margin = 1.04;
    } else if (name === 'front') {
      // Above and slightly from the feet: side-to-side knee motion reads across the screen.
      dir = vec(0, 1, .36); up = vec(0, 0, -1);
      focus = [all[0], ...trunk, j.kneel, j.kneer, at('footl', .08, 0, .14), at('footr', -.08, 0, .14)];
      margin = 1.04;
    } else if (name === 'trunk') {
      dir = {supine: vec(-.66, .66, .36), prone: vec(-.66, .66, -.36), side: vec(-.95, .22, .22), quad: vec(-.9, .12, .42), stand: vec(-.5, .15, .86)}[p];
      focus = trunk; margin = 1.14;
    } else if (name === 'upper') {
      dir = {supine: vec(-.78, .55, -.3), prone: vec(-.92, .3, .25), side: vec(-.85, .45, -.28), quad: vec(-.9, .2, .4), stand: vec(-.6, .3, .75)}[p];
      focus = [all[0], all[1], all[2], trunk[0], trunk[1], j.shoulderr, j.wristl, j.wristr, at('chest', 0, 1.15, 0)];
      margin = 1.12;
    } else { // orbit
      const a = T.MathUtils.lerp(-.55, .75, ease(progress));
      const toFeet = p === 'prone' || episode.muscle === 'quadratus' ? -1 : 1;
      dir = vec(-Math.cos(a), back ? .95 : upright ? .16 : propped ? .3 : p === 'quad' ? .25 : .72, Math.sin(a) * toFeet);
      focus = trunk; margin = 1.22;
    }
    if (['curl', 'bridge'].includes(episode.kit) && name === 'full') focus = [...focus, all[0].clone().add(vec(0, .16, 0))];
    // Headroom so labels clear raised hips, and elbows in frame for the diagonal pulls.
    if (['bear', 'climb'].includes(episode.support) && ['side', 'bearhead', 'upper'].includes(name)) focus = [...focus, vec(0, .92, j.hipr.z), vec(0, .92, j.shoulderr.z)];
    if (episode.arms === 'diagonal' && name === 'high') focus = [...focus, j.elbowl, j.elbowr];
    // Headroom for the labels above a standing figure.
    if (upright && ['full', 'front', 'side'].includes(name)) focus = [...focus, all[0].clone().add(vec(0, .2, 0))];
    if (upright && ['full', 'front'].includes(name)) focus = [...focus, ...post_];
    dir.x *= mirror;
    const probe = new T.PerspectiveCamera();
    probe.position.copy(dir.normalize());
    probe.up.copy(up);
    probe.lookAt(0, 0, 0);
    probe.updateMatrixWorld();
    const q = probe.quaternion.clone(), inverse = q.clone().invert();
    const box = new T.Box3();
    for (const v of focus) box.expandByPoint(v.clone().applyQuaternion(inverse));
    const center = box.getCenter(new T.Vector3()).applyQuaternion(q);
    const size = box.getSize(new T.Vector3());
    const half = Math.max(size.x / 2 + .06, (size.y / 2 + .08) * VIEW.w / VIEW.h) * margin;
    return {q, center, half};
  }

  function frameCamera(plan, solved, episode, shot, frame) {
    const progress = (frame - shot.start) / shot.frames;
    let now = view(shot.cam, solved, episode, progress);
    const blend = ease((frame - shot.start) / (FPS * .8));
    if (shot.index && blend < 1) {
      const before = view(plan.shots[shot.index - 1].cam, solved, episode, 1);
      now = {q: before.q.slerp(now.q, blend), center: before.center.lerp(now.center, blend), half: T.MathUtils.lerp(before.half, now.half, blend)};
    }
    const half = now.half * (1 - .035 * ease(progress));
    camera.left = -half; camera.right = half;
    camera.top = half * VIEW.h / VIEW.w; camera.bottom = -camera.top;
    camera.quaternion.copy(now.q);
    camera.position.copy(now.center).add(vec(0, 0, 6).applyQuaternion(now.q));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  // ---- 2D composition -------------------------------------------------------------
  const ctx = canvas.getContext('2d');
  const font = (px, weight = 700) => `${weight} ${px}px "Liberation Sans", "Noto Sans CJK TC", sans-serif`;
  function text(s, x, y, px, color, {align = 'center', max = 920, weight = 700} = {}) {
    ctx.font = font(px, weight);
    while (ctx.measureText(s).width > max && px > 20) ctx.font = font(--px, weight);
    ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
    ctx.fillText(s, x, y);
  }
  function wrap(s, px, max, chinese) {
    ctx.font = font(px);
    if (ctx.measureText(s).width <= max) return [s];
    // Break near the middle, preferring a position just after punctuation.
    const cuts = [];
    for (let i = 1; i < s.length - 1; i++) {
      if (chinese ? '，、；：。 '.includes(s[i - 1]) : s[i] === ' ') cuts.push(i);
    }
    if (!cuts.length) cuts.push(Math.ceil(s.length / 2));
    const score = i => Math.abs(i - s.length / 2) - (/[.,，；。]/.test(s[i - 1]) ? 7 : 0);
    const k = cuts.sort((a, b) => score(a) - score(b))[0];
    return [s.slice(0, k).trim(), s.slice(k).trim()];
  }
  function pill(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
  }
  const project = v => {
    const n = v.clone().project(camera);
    return [(n.x + 1) / 2 * VIEW.w, VIEW.y + (1 - n.y) / 2 * VIEW.h];
  };
  function clock(solved, strength) {
    const centre = vec(0, .955, .15).applyMatrix4(solved.T.chest);
    const point = (x, y) => project(centre.clone().add(vec(x * .12, .02, -y * .12)));
    ctx.save();
    ctx.globalAlpha = strength;
    ctx.strokeStyle = MINT; ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) ctx[i ? 'lineTo' : 'moveTo'](...point(Math.sin(i / 48 * Math.PI * 2), Math.cos(i / 48 * Math.PI * 2)));
    ctx.stroke();
    for (const [label, x, y] of [['12', 0, 1.36], ['3', 1.32, 0], ['6', 0, -1.36], ['9', -1.32, 0]]) {
      text(label, ...point(x, y), 34, 'white');
    }
    const dot = point(solved.state.clockX, solved.state.clockY);
    ctx.strokeStyle = 'white'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(...point(0, 0)); ctx.lineTo(...dot); ctx.stroke();
    ctx.fillStyle = 'white';
    ctx.beginPath(); ctx.arc(...dot, 15, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  const plans = new Map();
  let current;
  function load_(index, durations) {
    const episode = episodes[index];
    current = {episode, plan: timeline(episode, durations)};
    plans.set(episode.id, current.plan);
    setMat(episode.posture);
    return current.plan.frames;
  }

  function draw(frame) {
    const {episode, plan} = current;
    const t = frame / FPS;
    const {state, shot} = stateAt(plan, frame);
    const breathing = state.strain > .05 ? 0 : .07 * Math.max(0, Math.sin(t * 1.7));
    const solved = solve(episode, {...state, inhale: state.inhale + breathing}, t);
    solved.state = state;
    const bad = shot.s === 'error' || shot.s === 'hook';
    const local = (frame - shot.start) / FPS;
    shared.err.value = bad ? clamp(local / 1.2, 0, 1) * (.8 + .2 * Math.sin(t * 5)) : 0;
    shared.spot.value = episode.spot ?? ERROR_SPOT[episode.id];
    limbShared.err.value = shared.spot.value < .6 ? shared.err.value : 0;
    const pulse = shot.s === 'target' ? .35 : shot.s === 'move' || shot.s === 'replay' ? .12 : 0;
    gold.emissiveIntensity = goldSheet.emissiveIntensity = .42 + pulse + .12 * Math.sin(t * 3);
    applyPose(solved, episode);
    setGap(solved, episode, shot);
    frameCamera(plan, solved, episode, shot, frame);
    const now3 = vec(0, 0, 1).applyQuaternion(camera.quaternion);
    const below = now3.y < -.05;
    mat.visible = edges.visible = !below;
    // Little light reaches the underside; keep the target gold so it never reads as error red.
    for (const m of [gold, goldSheet]) m.emissive.set(below ? 0xe08a20 : 0xff5511);
    for (const item of items) if (item.ghost && below) item.ghost.visible = false;
      else if (item.ghost) item.ghost.visible = item.mesh.visible;
    setBand(solved, episode);
    setBar(solved, episode, shot);
    renderer.render(scene, camera);

    const bg = ctx.createRadialGradient(520, 860, 40, 540, 900, 1050);
    bg.addColorStop(0, '#102c4e'); bg.addColorStop(.55, '#07152a'); bg.addColorStop(1, '#030812');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // Soft top and bottom edges so close-ups fade out instead of being cut.
    const layer = document.createElement('canvas');
    layer.width = VIEW.w; layer.height = VIEW.h;
    const l = layer.getContext('2d');
    l.drawImage(gl, 0, 0);
    const fade = l.createLinearGradient(0, 0, 0, VIEW.h);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(.06, '#000'); fade.addColorStop(.92, '#000'); fade.addColorStop(1, 'rgba(0,0,0,0)');
    l.globalCompositeOperation = 'destination-in';
    l.fillStyle = fade; l.fillRect(0, 0, VIEW.w, VIEW.h);
    ctx.drawImage(layer, 0, VIEW.y);

    text('AXON', 80, 190, 46, MINT, {align: 'left'});
    text('/  CORE TRAINING', 232, 192, 30, SOFT, {align: 'left'});
    text(episode.id, 940, 192, 36, SOFT, {align: 'right'});
    text(episode.title, 510, 290, 76, '#f6fbff', {max: 880});
    text(episode.zh, 510, 370, 46, SOFT);
    const badge = `${episode.level} · ${episode.gear} · 目標：${episode.muscleName[1]} ${episode.muscleName[0]}`;
    ctx.font = font(28);
    const bw = Math.min(900, ctx.measureText(badge).width) + 92;
    pill(510 - bw / 2, 420, bw, 52, '#0d2240');
    pill(510 - bw / 2 + 24, 437, 18, 18, GOLD);
    text(badge, 525, 447, 28, '#e9f2fb', {max: 840});

    if (state.clockShow > .02) clock(solved, clamp(state.clockShow, 0, 1));
    if (shot.s === 'error') {
      pill(380, 500, 260, 56, '#3a1620');
      text('SLOW MOTION', 510, 529, 30, RED);
    }
    if (shot.cam.endsWith('L')) {
      pill(80, 500, 210, 50, '#0d2240');
      text('左側視角', 185, 526, 28, SOFT);
    }
    if (shot.s === 'dose') {
      pill(310, 500, 400, 70, '#0d2a3c');
      text(episode.dose, 510, 536, 40, MINT, {max: 360});
    }

    const colour = bad ? RED : MINT;
    text(STAGES[shot.s][0], 80, 1282, 36, colour, {align: 'left', max: 430});
    text(STAGES[shot.s][1], 940, 1282, 34, colour, {align: 'right', max: 420});
    pill(80, 1316, 860, 8, '#284461');
    pill(80, 1316, 8 + 852 * frame / (plan.frames - 1), 8, colour);
    const en = wrap(shot.en, 56, 880, false), zh = wrap(shot.zh, 46, 880, true);
    en.forEach((line, i) => text(line, 510, 1398 + i * 68 + (en.length === 1 ? 24 : 0), 56, '#f6fbff', {max: 880}));
    zh.forEach((line, i) => text(line, 510, 1552 + i * 58, 46, MINT, {max: 880}));
    text('亮色為示意，不代表用力程度 · 如疼痛、麻木或暈眩請停止', 510, 1700, 24, '#86a3bd', {weight: 400});
    text('Anatomy: Z-Anatomy / Gauthier Kervyn et al. · CC BY-SA 4.0', 510, 1740, 22, '#7090a8', {weight: 400});
  }

  // ---- website look: white bones and orange muscle on flat black, no captions ----
  const LIFT = {bone: 0xfaf4ea, glow: 'vec3(1.,.93,.85)', muscle: 0xff6a13};
  let fadeRibs = null;
  function siteLook() {
    scene.traverse(o => {
      if (o.isHemisphereLight) { o.color.set(0xffffff); o.groundColor.set(0x8a8580); o.intensity = 1.5; }
      if (o.isDirectionalLight) { o.color.set(0xffffff); o.intensity = o.position.z > 0 ? 1.9 : 1.1; }
    });
    bone.color.set(LIFT.bone); bone.specular.set(0x222222);
    ribGlass.color.set(LIFT.bone); ribGlass.opacity = .3;
    for (const m of [gold, goldSheet]) { m.color.set(LIFT.muscle); m.emissive.set(0xff4a00); m.emissiveIntensity = .38; }
    for (const m of [glass, limbGlass]) {
      m.fragmentShader = `uniform float err; uniform float spot; uniform float fade; varying vec3 n; varying float r; void main(){float f=pow(1.-abs(normalize(n).z),2.4); gl_FragColor=vec4(${LIFT.glow},(.07+.62*f)*fade);}`;
      m.needsUpdate = true;
    }
    mat.material.color.set(0x1b1a1c); mat.material.opacity = 1; edges.material.color.set(0x4a4745);
    bandMaterial.color.set(0xffd23f); bandMaterial.emissive.set(0x4a3500);
    post.material.color.set(0x5a5654);
    gapMaterial.opacity = 0;
  }
  const shotOut = (type, q, ground) => {
    if (!ground) return gl.toDataURL(type, q).split(',')[1];
    const c = document.createElement('canvas');
    c.width = gl.width; c.height = gl.height;
    const x = c.getContext('2d');
    x.fillStyle = ground; x.fillRect(0, 0, c.width, c.height); x.drawImage(gl, 0, 0);
    return c.toDataURL(type, q).split(',')[1];
  };
  // One frame of a clean loop: the move shots only, one fixed camera, easing back to the first pose.
  function moves() {
    const list = current.plan.shots.filter(s => s.s === 'move');
    const pick = list.map(s => s.cam).find(c => !/orbit|under|upper|trunk|top/.test(c)) ?? 'full';
    return {start: list[0].start, end: list.at(-1).start + list.at(-1).frames - 1, cam: pick.replace(/L$/, '')};
  }
  function loopFrame(frame, cam, ground, measure) {
    const {episode, plan} = current, m = moves();
    const {state} = stateAt(plan, frame), first = stateAt(plan, m.start).state;
    const back = ease((frame - (m.end - 24)) / 24);
    for (const k of Object.keys(state)) if (typeof state[k] === 'number') state[k] = T.MathUtils.lerp(state[k], first[k], back);
    state.clockShow = 0;
    const solved = solve(episode, state, 0);
    solved.state = state;
    shared.err.value = limbShared.err.value = 0;
    applyPose(solved, episode);
    for (const item of items) if (item.ghost) item.ghost.visible = false;
    setBand(solved, episode);
    gap.visible = bar.visible = false; mat.visible = edges.visible = true;
    const v = view(cam ?? m.cam, solved, episode, .5);
    if (loopFrame.id !== episode.id) loopFrame.box = null, loopFrame.id = episode.id;
    if (measure) { // grow one box over the whole loop so hands and feet never leave the frame
      const inv = v.q.clone().invert(), pad = .035;
      loopFrame.box ??= new T.Box3();
      loopFrame.q = v.q;
      const pts = [vec(0, 1.71, 0), vec(0, 1.6, .13), vec(0, 1.6, -.13)].map(p => p.applyMatrix4(solved.T.head));
      for (const side of ['l', 'r']) {
        const x = side === 'l' ? 1 : -1;
        pts.push(vec(x * .28, .68, .03).applyMatrix4(solved.T['hand' + side]), vec(x * .08, 0, .17).applyMatrix4(solved.T['foot' + side]), vec(x * .08, 0, -.05).applyMatrix4(solved.T['foot' + side]));
      }
      for (const p of [...Object.values(solved.joints).filter(j => j?.isVector3), ...pts, ...(['side'].includes(episode.band) || episode.arms === 'bug' && episode.band ? [anchorOf(episode)] : []), vec(.17, 1.32, .12).applyMatrix4(solved.T.chest), vec(-.17, 1.32, -.12).applyMatrix4(solved.T.chest), vec(0, .86, .13).applyMatrix4(solved.T.pelvis), vec(0, .86, -.13).applyMatrix4(solved.T.pelvis)]) {
        const q = p.clone().applyQuaternion(inv);
        loopFrame.box.expandByPoint(q.clone().addScalar(pad)).expandByPoint(q.addScalar(-pad));
      }
      return null;
    }
    const size = loopFrame.box.getSize(new T.Vector3());
    const c = {q: loopFrame.q, center: loopFrame.box.getCenter(new T.Vector3()).applyQuaternion(loopFrame.q)};
    const half = Math.max(size.x / 2, size.y / 2 * VIEW.w / VIEW.h) * 1.09;
    camera.left = -half; camera.right = half; camera.top = half * VIEW.h / VIEW.w; camera.bottom = -camera.top;
    camera.quaternion.copy(c.q);
    camera.position.copy(c.center).add(vec(0, 0, 6).applyQuaternion(c.q));
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    renderer.render(scene, camera);
    return shotOut('image/jpeg', .95, ground);
  }
  // One frame of the scroll story: standing figure at `angle`, each muscle group at its own strength.
  function storyFrame({angle, on, w = 720, h = 900, y = 1.2, half = .4}) {
    renderer.setSize(w, h, false);
    const {episode, plan} = current;
    const state = {...stateAt(plan, 0).state, ...stateAt(plan, plan.shots.find(s => s.s === 'setup').start + 60).state};
    const solved = solve(episode, state, 0);
    solved.state = state;
    shared.err.value = limbShared.err.value = 0;
    applyPose(solved, episode);
    for (const item of items) {
      if (item.ghost) item.ghost.visible = false;
      if (item.muscle) {
        const k = on[item.muscle] ?? 0;
        item.mesh.visible = k > .01;
        item.own ??= item.material.clone();
        item.own.copy(item.material); item.own.transparent = true; item.own.opacity = k * (item.material.opacity ?? 1);
        item.own.depthWrite = k > .5;
        item.mesh.material = item.own;
        item.mesh.renderOrder = 1;
      }
      if (item.isBone && item.bone === 'chest') {
        fadeRibs ??= bone.clone();
        fadeRibs.color.copy(bone.color); fadeRibs.transparent = true;
        fadeRibs.opacity = 1 - .72 * (on.diaphragm ?? 0); fadeRibs.depthWrite = fadeRibs.opacity > .9;
        item.mesh.material = fadeRibs;
      }
    }
    for (const m of [mat, edges, gap, bar, post, loopMesh, ...strands]) m.visible = false;
    const a = angle * Math.PI / 180;
    camera.left = -half; camera.right = half; camera.top = half * h / w; camera.bottom = -camera.top;
    camera.up.set(0, 1, 0);
    camera.position.set(Math.sin(a) * 6, y + .5, Math.cos(a) * 6);
    camera.lookAt(0, y, 0);
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    renderer.render(scene, camera);
    return shotOut('image/webp', .74);
  }

  return {
    siteLook, moves, loopFrame, storyFrame,
    load: load_,
    draw,
    jpeg: frame => { draw(frame); return canvas.toDataURL('image/jpeg', .95).split(',')[1]; },
  };
}
