// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 画：一盏平行光加天地光（数在 `lib/three-d/view.mjs`，后台画图用的同一份），不加环境光；描线是看得见的那一圈轮廓。 */
import type { ModelCode } from './host.ts';
import type { Camera, Color, Material, Mesh, Obj, Renderer, Texture, Three } from './three.ts';

/** 遮罩里单画那几件时借用的一层。 */
const ALONE = 5;

export interface Marks { /** 选着的、正说着的：蓝。 */ sel: readonly Mesh[]; /** 助手指着的：紫。 */ tag: readonly Mesh[] }
export interface Paint {
  readonly gl: Renderer;
  readonly canvas: HTMLCanvasElement;
  show(root: Obj | null): void;
  size(w: number, h: number): void;
  theme(dark: boolean): void;
  draw(camera: Camera, marks: Marks): void;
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
  /**
   * three 自己有一张全页共用的查表贴图，画过它的每个渲染器都挂在它上面：不放掉，每开关一次就多留一份渲染器在内存里。
   * 它不导出，画过一次以后从材质的记录里找出来，关的时候放掉（再开自己会传回去）。
   */
  let shared: Texture | null = null;
  let looked = false;
  function look(): void {
    if (looked || shared) return;
    looked = true;
    shown?.traverse((one) => {
      for (const material of 'material' in one ? [(one as Mesh).material].flat() : []) shared ??= gl.properties.get(material).uniforms?.dfgLUT?.value ?? null;
    });
  }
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
      looked = false;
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
      look();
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
    stop() {
      canvas.removeEventListener('webglcontextlost', gone);
      if (shown) scene.remove(shown);
      shared?.dispose();
      for (const one of [mask, black, ...flat, ring, sheet]) one.dispose();
      gl.dispose();
      gl.forceContextLoss();
      canvas.remove();
    },
  };
}
