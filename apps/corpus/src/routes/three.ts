import * as THREE from "three";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(200, 200);
  renderer.setClearColor(0x00_00_ff);
  root.append(renderer.domElement);
  probe.equal("webgl2", renderer.capabilities.isWebGL2, true);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.z = 5;
  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 1.5, 1.5),
    new THREE.MeshBasicMaterial({ color: 0xff_00_00 }),
  );
  scene.add(cube);
  const light = new THREE.Mesh(
    new THREE.SphereGeometry(0.5, 16, 16),
    new THREE.MeshStandardMaterial({ color: 0xff_ff_ff }),
  );
  light.position.set(-1.8, 1.8, 0);
  scene.add(light, new THREE.AmbientLight(0xff_ff_ff, 1));
  renderer.render(scene, camera);
  const canvas = renderer.domElement;
  probe.color("cube", canvas, 100, 100, [255, 0, 0]);
  probe.color("clear color", canvas, 5, 195, [0, 0, 255]);
  const frames = await new Promise<number>((resolve) => {
    let count = 0;
    renderer.setAnimationLoop(() => {
      cube.rotation.y += 0.1;
      renderer.render(scene, camera);
      count += 1;
      if (count !== 10) {
        return;
      }

      renderer.setAnimationLoop(null);
      resolve(count);
    });
  });
  probe.equal("animation loop", frames, 10);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  probe.equal("raycast", raycaster.intersectObject(cube).length > 0, true);
  probe.equal("program errors", renderer.info.programs?.length ?? 0, 2);
  renderer.dispose();
};

export default route;
