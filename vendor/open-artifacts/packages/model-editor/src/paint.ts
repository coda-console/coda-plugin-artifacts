// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画：一盏平行光加天地光（数在 `lib/three-d/view.mjs`，后台画图用的同一份），不加环境光；描线是看得见的那一圈轮廓。 */
import type { ModelCode } from './host.ts';
import type { Camera, Color, Material, Mesh, Obj, Renderer, Three, Vec3 } from './three.ts';

/** 遮罩里单画那几件时借用的一层。 */
const ALONE = 5;
/** 清单的小图借用的一层，和它的边长。 */
const SMALL = 6;
const SIDE = 72;

export interface Marks { /** 选着的、正说着的：蓝。 */ sel: readonly Mesh[]; /** 助手指着的：紫。 */ tag: readonly Mesh[] }
export interface Paint {
  readonly gl: Renderer;
  readonly canvas: HTMLCanvasElement;
  show(root: Obj | null): void;
  size(w: number, h: number): void;
  theme(dark: boolean): void;
  draw(camera: Camera, marks: Marks): void;
  /** 每一组眼前露着几个像素：一组一个颜色画一张图，数一遍。 */
  seen(camera: Camera, groups: readonly (readonly Mesh[])[], w: number, h: number): Uint32Array;
  /** 只画这几片，从 `yaw`、`pitch` 看过去放满一张小图；`middle`、`radius` 是它们占的那一球。藏着的也画。 */
  thumb(meshes: readonly Mesh[], middle: Vec3, radius: number, yaw: number, pitch: number): HTMLCanvasElement;
  stop(): void;
}

/** 开不出 WebGL 时抛。`lost`：画面被系统收走了。 */
export function newPaint(T: Three, light: ModelCode['view']['LIGHT'], host: HTMLElement, lost: () => void): Paint {
  const canvas = document.createElement('canvas');
  canvas.className = 'td-canvas';
  const gl = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
  gl.autoClear = false;
  host.append(canvas);
  const scene = new T.Scene();
  const rgb = (color: Color, [r, g, b]: readonly number[]): unknown => color.setRGB(r!, g!, b!, T.LinearSRGBColorSpace);
  const sun = new T.DirectionalLight(0xffffff, 1);
  sun.position.fromArray(light.dir);
  rgb(sun.color, light.color);
  const sky = new T.HemisphereLight(0xffffff, 0xffffff, 1);
  rgb(sky.color, light.sky);
  rgb(sky.groundColor, light.ground);
  for (const one of [sun, sky]) one.layers.enableAll();
  scene.add(sun, sky);

  const mask = new T.WebGLRenderTarget(4, 4, { minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  const small = new T.WebGLRenderTarget(SIDE, SIDE);
  const ids = new T.WebGLRenderTarget(4, 4, { minFilter: T.NearestFilter, magFilter: T.NearestFilter });
  /** 编号图的颜色，一组一个（单面的和双面的各一份，看得见哪一面照原来的），用到才造。 */
  const colours = new Map<string, Material>();
  const colour = (n: number, like: Material | Material[]): Material => {
    const { side } = (Array.isArray(like) ? like[0] : like) as unknown as { side: number };
    const key = `${n}/${side}`;
    let material = colours.get(key) as ReturnType<typeof basic> | undefined;
    if (!material) {
      material = basic(side);
      rgb(material.color, [((n + 1) % 256) / 255, Math.floor((n + 1) / 256) / 255, 0]);
      colours.set(key, material);
    }
    return material;
  };
  function basic(side: number) {
    return new T.MeshBasicMaterial({ side, toneMapped: false });
  }
  const near = new T.PerspectiveCamera(28, 1, 0.1, 100);
  const pixels = new Uint8Array(SIDE * SIDE * 4);
  /** 画进离屏的是线性的颜色，屏幕上的那一套换算这里照做。 */
  const encode = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const black = new T.MeshBasicMaterial({ color: 0, side: T.DoubleSide, toneMapped: false });
  const flat = [[1, 0, 0], [0, 0, 1]].map((color) => {
    const material = new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false, depthFunc: T.LessEqualDepth, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, blending: T.AdditiveBlending, transparent: true });
    rgb(material.color, color);
    return material;
  });
  const uniforms = { m: { value: mask.texture }, px: { value: new T.Vector2() }, r: { value: 2 }, sel: { value: new T.Color() }, tag: { value: new T.Color() }, back: { value: new T.Color() } };
  const ring = new T.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 v; uniform sampler2D m; uniform vec2 px; uniform float r; uniform vec3 sel, tag, back;
      vec3 around(float k){ vec3 o = vec3(0.); for (int i = 0; i < 16; i++) { float a = float(i) * .392699; o += texture2D(m, v + vec2(cos(a), sin(a)) * px * k).rgb; } return o / 16.; }
      void main(){ vec3 c = texture2D(m, v).rgb; vec3 e = smoothstep(.04, .3, around(r)) * (1. - c), h = smoothstep(.02, .2, around(r * 2.)) * (1. - c);
        vec4 o = vec4(back, max(h.r, h.b) * .8); o = mix(o, vec4(tag, 1.), e.b); o = mix(o, vec4(sel, 1.), e.r); if (o.a < .01) discard; gl_FragColor = o; }`,
  });
  const sheet = new T.PlaneGeometry(2, 2);
  const quad = new T.Mesh(sheet, ring);
  quad.frustumCulled = false;
  const over = new T.Scene();
  over.add(quad);
  const facing = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** 那一层直接写进画布，不再过一遍颜色换算。 */
  const raw = (into: Color, hex: string): unknown => into.copy(new T.Color(hex).convertLinearToSRGB());

  let shown: Obj | null = null;
  let ground = new T.Color('#ececee');
  const gone = (event: Event): void => {
    event.preventDefault();
    lost();
  };
  canvas.addEventListener('webglcontextlost', gone);
  return {
    gl, canvas,
    show(root) {
      if (shown) scene.remove(shown);
      shown = root;
      if (root) scene.add(root);
    },
    size(w, h) {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      gl.setPixelRatio(ratio);
      gl.setSize(w, h, false);
      mask.setSize(Math.round(w * ratio), Math.round(h * ratio));
      uniforms.px.value.set(1 / (w * ratio), 1 / (h * ratio));
      uniforms.r.value = 1.9 * ratio;
    },
    theme(dark) {
      ground = new T.Color(dark ? '#1b1b1d' : '#ececee');
      raw(uniforms.sel.value, dark ? '#0a84ff' : '#007aff');
      raw(uniforms.tag.value, dark ? '#c084fc' : '#9333ea');
      raw(uniforms.back.value, dark ? '#111113' : '#ffffff');
    },
    draw(camera, { sel, tag }) {
      gl.setRenderTarget(null);
      gl.setClearColor(ground, 1);
      gl.clear();
      gl.render(scene, camera);
      if (sel.length + tag.length === 0) return;
      gl.setRenderTarget(mask);
      gl.setClearColor(0, 1);
      gl.clear();
      scene.overrideMaterial = black;
      gl.render(scene, camera);
      const all = camera.layers.mask;
      [sel, tag].forEach((list, n) => {
        if (list.length === 0) return;
        for (const mesh of list) mesh.layers.enable(ALONE);
        camera.layers.set(ALONE);
        scene.overrideMaterial = flat[n] as Material;
        gl.render(scene, camera);
        for (const mesh of list) mesh.layers.disable(ALONE);
      });
      camera.layers.mask = all;
      scene.overrideMaterial = null;
      gl.setRenderTarget(null);
      gl.render(over, facing);
    },
    seen(camera, groups, w, h) {
      const [wide, high] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
      ids.setSize(wide, high);
      const had = groups.map((meshes) => meshes.map((mesh) => mesh.material));
      groups.forEach((meshes, n) => { for (const mesh of meshes) mesh.material = colour(n, mesh.material); });
      gl.setRenderTarget(ids);
      gl.setClearColor(0, 1);
      gl.clear();
      gl.render(scene, camera);
      groups.forEach((meshes, n) => meshes.forEach((mesh, k) => { mesh.material = had[n]![k]!; }));
      const read = new Uint8Array(wide * high * 4);
      gl.readRenderTargetPixels(ids, 0, 0, wide, high, read);
      gl.setRenderTarget(null);
      const counts = new Uint32Array(groups.length);
      for (let i = 0; i < read.length; i += 4) {
        const n = read[i]! + read[i + 1]! * 256;
        if (n > 0 && n <= groups.length) counts[n - 1]! += 1;
      }
      return counts;
    },
    thumb(meshes, middle, radius, yaw, pitch) {
      const r = Math.max(1e-6, radius);
      near.near = r * 0.1;
      near.far = r * 12;
      near.updateProjectionMatrix();
      near.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(r * 4.1).add(middle);
      near.lookAt(middle);
      near.layers.set(SMALL);
      const had = meshes.map((mesh) => mesh.layers.mask);
      for (const mesh of meshes) mesh.layers.set(SMALL);
      gl.setRenderTarget(small);
      gl.setClearColor(0, 0);
      gl.clear();
      gl.render(scene, near);
      meshes.forEach((mesh, n) => { mesh.layers.mask = had[n]!; });
      gl.readRenderTargetPixels(small, 0, 0, SIDE, SIDE, pixels);
      gl.setRenderTarget(null);
      const out = document.createElement('canvas');
      out.width = out.height = SIDE;
      const into = out.getContext('2d')!;
      const image = into.createImageData(SIDE, SIDE);
      // 读出来的第一行是最底下那一行。
      for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
        const from = ((SIDE - 1 - y) * SIDE + x) * 4;
        const to = (y * SIDE + x) * 4;
        for (let k = 0; k < 3; k += 1) image.data[to + k] = encode(pixels[from + k]! / 255);
        image.data[to + 3] = pixels[from + 3]!;
      }
      into.putImageData(image, 0, 0);
      return out;
    },
    stop() {
      canvas.removeEventListener('webglcontextlost', gone);
      if (shown) scene.remove(shown);
      for (const one of [small, ids, mask, black, ...colours.values(), ...flat, ring, sheet]) one.dispose();
      gl.dispose();
      gl.forceContextLoss();
      canvas.remove();
    },
  };
}
