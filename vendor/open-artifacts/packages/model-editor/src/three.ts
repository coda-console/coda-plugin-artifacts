// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * three 不打进这个包，也不写 `import … from 'three'`：由宿主从服务地址载好（钉 0.188.0）交进来（host.ts 的 `libs`）。
 * 这里只写用得到的那几样的样子，照 0.188.0；多用一样就在这里添一样。
 */
export interface Vec2 { x: number; y: number; set(x: number, y: number): this }
export interface Vec3 {
  x: number; y: number; z: number;
  set(x: number, y: number, z: number): this;
  copy(v: Vec3): this; clone(): Vec3; add(v: Vec3): this; sub(v: Vec3): this; dot(v: Vec3): number; normalize(): this; length(): number;
  lengthSq(): number; multiplyScalar(k: number): this; addScaledVector(v: Vec3, k: number): this; distanceTo(v: Vec3): number; distanceToSquared(v: Vec3): number;
  applyMatrix4(m: Mat4): this; applyQuaternion(q: Quat): this; transformDirection(m: Mat4): this; project(camera: Camera): this;
  setFromMatrixColumn(m: Mat4, n: number): this; fromBufferAttribute(a: Attribute, n: number): this; fromArray(a: readonly number[]): this; toArray(): [number, number, number]; toArray(into: Float64Array, at: number): Float64Array; set(x: number, y: number, z: number): this;
}
export interface Quat { clone(): Quat; invert(): this; setFromEuler(e: Euler): this }
export interface Euler { set(x: number, y: number, z: number, order?: string): this }
export interface Mat4 { clone(): Mat4; copy(m: Mat4): this; invert(): this; multiply(m: Mat4): this; fromArray(a: readonly number[]): this; determinant(): number; readonly elements: number[] }
export interface Color { set(c: string | number): this; copy(c: Color): this; setRGB(r: number, g: number, b: number, space?: string): this; convertLinearToSRGB(): this }
export interface Layers { mask: number; set(n: number): void; enable(n: number): void; disable(n: number): void; enableAll(): void }
export interface Attribute { count: number; array: ArrayLike<number>; getX(n: number): number; getComponent(n: number, k: number): number }
export interface Geometry { attributes: Record<string, Attribute | undefined>; index: Attribute | null; dispose(): void }
export interface Source { data: { width?: number; height?: number; close?(): void } | null; needsUpdate: boolean }
export interface Texture { isTexture: true; isCompressedTexture?: true; source: Source; mipmaps: { width: number; height: number; data: unknown }[]; image: { width: number; height: number }; needsUpdate: boolean; dispose(): void }
export interface Material { transparent: boolean; uuid: string; clone(): Material; dispose(): void; [key: string]: unknown }
export interface Obj {
  name: string; parent: Obj | null; children: Obj[]; layers: Layers; matrix: Mat4; matrixAutoUpdate: boolean; matrixWorld: Mat4; position: Vec3; rotation: Euler; up: Vec3;
  isMesh?: boolean; isSkinnedMesh?: boolean; isInstancedMesh?: boolean; isLight?: boolean; frustumCulled: boolean; visible: boolean;
  add(...o: Obj[]): this; remove(...o: Obj[]): this; traverse(run: (o: Obj) => void): void;
  updateMatrixWorld(force?: boolean): void; localToWorld(v: Vec3): Vec3; worldToLocal(v: Vec3): Vec3; getWorldDirection(v: Vec3): Vec3; lookAt(at: Vec3): void;
}
export interface Mesh extends Obj {
  isMesh: true; geometry: Geometry; material: Material | Material[]; count: number; morphTargetInfluences?: number[];
  skeleton?: { dispose(): void; bones: Obj[]; boneInverses: Mat4[] }; bindMatrix?: Mat4; boundingSphere: unknown; boundingBox: unknown;
  getVertexPosition(n: number, v: Vec3): Vec3; getMatrixAt(n: number, m: Mat4): void; dispose?(): void;
}
export interface Camera extends Obj {
  aspect: number; near: number; far: number;
  setViewOffset(fw: number, fh: number, x: number, y: number, w: number, h: number): void; updateProjectionMatrix(): void;
}
export interface Hit { distance: number; point: Vec3; object: Mesh; face: { a: number; b: number; c: number; normal: Vec3 } | null; instanceId?: number }
export interface Raycaster { readonly ray: { origin: Vec3; direction: Vec3 }; far: number; near: number; set(from: Vec3, dir: Vec3): void; setFromCamera(at: Vec2, camera: Camera): void; intersectObjects(list: readonly Obj[], deep: boolean): Hit[] }
export interface Target { width: number; height: number; texture: Texture; setSize(w: number, h: number): void; dispose(): void }
export interface Renderer {
  autoClear: boolean; readonly info: { memory: { geometries: number; textures: number } };
  setPixelRatio(r: number): void; setSize(w: number, h: number, style?: boolean): void; setRenderTarget(t: Target | null): void; setClearColor(c: Color | number, a: number): void;
  clear(): void; render(scene: Obj, camera: Obj): void; dispose(): void; forceContextLoss(): void;
  readRenderTargetPixels(target: Target, x: number, y: number, w: number, h: number, into: Uint8Array): void;
}
export interface Scene extends Obj { overrideMaterial: Material | null }
export interface Clip { name: string; duration: number }
export interface Action { time: number; reset(): Action; play(): Action }
export interface Mixer { clipAction(c: Clip): Action; update(dt: number): void; stopAllAction(): void; uncacheRoot(o: Obj): void }
export interface Manager { setURLModifier(f: (url: string) => string): unknown }

export interface Three {
  REVISION: string;
  Vector2: new (x?: number, y?: number) => Vec2;
  Vector3: new (x?: number, y?: number, z?: number) => Vec3;
  Quaternion: new () => Quat;
  Euler: new (x?: number, y?: number, z?: number, order?: string) => Euler;
  Matrix4: new () => Mat4;
  Color: new (c?: string | number) => Color;
  Scene: new () => Scene;
  Group: new () => Obj;
  Mesh: new (g: Geometry, m: Material) => Mesh;
  PlaneGeometry: new (w: number, h: number) => Geometry;
  PerspectiveCamera: new (fov: number, aspect: number, near: number, far: number) => Camera;
  OrthographicCamera: new (l: number, r: number, t: number, b: number, near: number, far: number) => Obj;
  DirectionalLight: new (c: number, k: number) => Obj & { color: Color };
  HemisphereLight: new (sky: number, ground: number, k: number) => Obj & { color: Color; groundColor: Color };
  MeshBasicMaterial: new (o: object) => Material & { color: Color };
  ShaderMaterial: new (o: object) => Material & { uniforms: Record<string, { value: unknown }> };
  WebGLRenderer: new (o: object) => Renderer;
  WebGLRenderTarget: new (w: number, h: number, o?: object) => Target;
  Raycaster: new (from?: Vec3, dir?: Vec3, near?: number, far?: number) => Raycaster;
  Triangle: { new (): { a: Vec3; b: Vec3; c: Vec3; closestPointToPoint(p: Vec3, out: Vec3): Vec3 }; getBarycoord(p: Vec3, a: Vec3, b: Vec3, c: Vec3, out: Vec3): Vec3 | null };
  AnimationMixer: new (o: Obj) => Mixer;
  LoadingManager: new () => Manager;
  LinearSRGBColorSpace: string; DoubleSide: number; LinearFilter: number; NearestFilter: number; LessEqualDepth: number; AdditiveBlending: number;
}

/** 载入器里记着的：每个对象是文件里的第几个节点。 */
export interface Gltf { scene: Obj; animations: Clip[]; parser: { associations: Map<unknown, { nodes?: number; primitives?: number } | undefined> } }
export interface Decoder { dispose(): void }
export interface DracoLoader extends Decoder { setDecoderPath(path: unknown): DracoLoader }
export interface Ktx2Loader extends Decoder { detectSupport(gl: Renderer): Ktx2Loader }
export interface GltfLoader { setDRACOLoader(d: DracoLoader): GltfLoader; setKTX2Loader(k: Ktx2Loader): GltfLoader; setMeshoptDecoder(m: unknown): GltfLoader; parseAsync(bytes: ArrayBuffer, path: string): Promise<Gltf> }
/** 宿主载好的那几个模块，原样交来。 */
export interface Libs {
  three: Three;
  GLTFLoader: new (m?: Manager) => GltfLoader;
  DRACOLoader: new () => DracoLoader;
  /** 几何压缩用小的那一份解码器（`libs/draco/gltf/`）：默认指的是大的，名单上没有。 */
  DRACO_GLTF_CONFIG: unknown;
  KTX2Loader: new () => Ktx2Loader;
  MeshoptDecoder: unknown;
}
