// three-d-compare.mjs 的页面那一半：照给的镜头矩阵和灯，用 three 画一张成图、一张「每个像素归哪个节点」。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

window.draw = async ({ view, proj, clip, time, width, height, light, background }) => {
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height);
  document.body.append(renderer.domElement);
  const loader = new GLTFLoader()
    .setDRACOLoader(new DRACOLoader().setDecoderPath('/three/examples/jsm/libs/draco/gltf/'))
    .setKTX2Loader(new KTX2Loader().setTranscoderPath('/three/examples/jsm/libs/basis/').detectSupport(renderer))
    .setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync('/model.glb');

  const linear = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
  const lamps = [];
  gltf.scene.traverse((o) => o.isLight && lamps.push(o)); // 文件自带的灯不点
  lamps.forEach((o) => o.removeFromParent());
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(`rgb(${background.join(',')})`);
  scene.add(gltf.scene);
  const sun = new THREE.DirectionalLight(0xffffff, 1), sky = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  sun.color.copy(linear(light.color));
  sun.position.fromArray(light.dir);
  sky.color.copy(linear(light.sky));
  sky.groundColor.copy(linear(light.ground));
  scene.add(sun, sky);
  if (gltf.animations[clip]) {
    const mixer = new THREE.AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations[clip]).play();
    // 指定的时刻超过片长就停在末尾，和三维画面跳到某一刻一样（mixer 自己会绕回开头）
    mixer.setTime(Math.max(0, Math.min(gltf.animations[clip].duration - 1e-3, time)));
  }

  const camera = new THREE.PerspectiveCamera();
  camera.matrixAutoUpdate = false;
  camera.matrix.fromArray(view).invert();
  camera.matrix.decompose(camera.position, camera.quaternion, camera.scale);
  camera.matrixWorld.copy(camera.matrix);
  camera.matrixWorldInverse.fromArray(view);
  camera.projectionMatrix.fromArray(proj);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.near = proj[14] / (proj[10] - 1);
  camera.far = proj[14] / (proj[10] + 1);
  scene.updateMatrixWorld(true);

  const meshes = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false; // 带骨骼的外框是没摆姿势时的
    let at = o;
    while (at && gltf.parser.associations.get(at)?.nodes === undefined) at = at.parent;
    meshes.push([o, at ? gltf.parser.associations.get(at).nodes : -1]);
  });
  renderer.render(scene, camera);
  const beauty = renderer.domElement.toDataURL('image/png');

  // 节点号图：每个节点一个不受光的纯色，单双面和镂空照原来的
  for (const [mesh, node] of meshes) {
    const flat = (m) => {
      const n = node + 1, made = new THREE.MeshBasicMaterial({ side: m.side, map: m.map, toneMapped: false });
      made.color.setRGB((n & 255) / 255, (n >> 8) / 255, 0, THREE.LinearSRGBColorSpace);
      made.alphaTest = m.alphaTest || (m.transparent ? 0.05 : 0);
      made.opacity = m.opacity;
      if (!made.alphaTest) made.map = null;
      made.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'gl_FragColor = vec4( diffuse, 1.0 );');
      };
      return made;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(flat) : flat(mesh.material);
  }
  scene.background = new THREE.Color(0);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.render(scene, camera);
  return { beauty, ids: renderer.domElement.toDataURL('image/png') };
};
