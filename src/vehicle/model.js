import * as THREE from 'three';

// Coordinates are metres: the front wheel points toward -Z and each axle runs on X.
const C = {
  black: 0x16181a,
  steel: 0xaeb5ba,
  darkSteel: 0x3b3532,
  woodLight: 0xb08b5c,
  woodMid: 0xa37c4d,
  woodDark: 0x6b4e2e,
  folkRed: 0xbc2824,
  folkYellow: 0xf2c638,
  folkGreen: 0x1d8a42,
  saddle: 0x252b24,
  battery: 0x424744,
  lampLens: 0xfef4cc,
};

function builder() {
  const positions = [], normals = [], colors = [];
  const matrix = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const color = new THREE.Color();
  return {
    add(geometry, tint, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1]) {
      const source = geometry.index ? geometry.toNonIndexed() : geometry;
      matrix.compose(
        new THREE.Vector3(...position),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
        new THREE.Vector3(...scale),
      );
      normalMatrix.getNormalMatrix(matrix);
      color.setHex(tint);
      const p = source.getAttribute('position'), n = source.getAttribute('normal');
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i).applyMatrix4(matrix);
        normal.fromBufferAttribute(n, i).applyMatrix3(normalMatrix).normalize();
        positions.push(point.x, point.y, point.z);
        normals.push(normal.x, normal.y, normal.z);
        colors.push(color.r, color.g, color.b);
      }
      if (source !== geometry) source.dispose();
    },
    mesh(name, material) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    },
  };
}

let sharedVanMaterial = null;
function getSharedVanMaterial() {
  if (!sharedVanMaterial) {
    sharedVanMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.77, metalness: 0.14, side: THREE.DoubleSide });
    sharedVanMaterial.name = 'electric-van-shared-vcol';
  }
  return sharedVanMaterial;
}

export function createElectricVanModel({ livery = {} } = {}) {
  const railBase = livery.primary ? C.folkRed : C.folkRed;
  const trim = livery.trim ?? C.folkYellow;
  const accent = livery.accent ?? C.folkGreen;
  const material = getSharedVanMaterial();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const tube = new THREE.CylinderGeometry(1, 1, 1, 8);
  const wheelTire = new THREE.TorusGeometry(0.365, 0.035, 8, 28);
  const wheelRim = new THREE.TorusGeometry(0.32, 0.009, 5, 28);
  const wheelHub = new THREE.CylinderGeometry(0.044, 0.044, 1, 10);

  const group = new THREE.Group();
  group.name = 'electricCargoTricycle';
  const body = new THREE.Group();
  body.name = 'cargoTricycleBody';
  group.add(body);
  const steering = new THREE.Group();
  steering.name = 'steering';
  steering.position.set(0, 0, -1.27);
  group.add(steering);

  function block(target, color, x, y, z, sx, sy, sz, rot = [0, 0, 0]) {
    target.add(box, color, [x, y, z], rot, [sx, sy, sz]);
  }
  function rod(target, color, a, b, radius) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const midpoint = start.clone().add(end).multiplyScalar(0.5);
    const direction = end.sub(start);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
    const euler = new THREE.Euler().setFromQuaternion(quaternion);
    target.add(tube, color, midpoint.toArray(), [euler.x, euler.y, euler.z], [radius, direction.length(), radius]);
  }

  const chassis = builder();
  // Elevated wooden plank flatbed (*pataton*, top surface at y = 0.828 m) on dark-wood crossbeams.
  block(chassis, C.woodDark, 0, 0.772, 0.93, 1.43, 0.042, 1.61);
  for (let i = 0; i < 6; i++) {
    const px = -0.55 + i * 0.22;
    block(chassis, i % 2 ? C.woodMid : C.woodLight, px, 0.812, 0.93, 0.202, 0.032, 1.59);
  }
  // Traditional Bangladeshi folk-art painted side & end rails (red frame with yellow/green accents).
  for (const x of [-0.72, 0.72]) {
    block(chassis, railBase, x, 0.826, 0.93, 0.056, 0.072, 1.64);
    for (let z = 0.24; z <= 1.62; z += 0.28) {
      block(chassis, trim, x + (x > 0 ? 0.029 : -0.029), 0.828, z, 0.008, 0.038, 0.038, [Math.PI / 4, 0, 0]);
      block(chassis, accent, x + (x > 0 ? 0.03 : -0.03), 0.828, z + 0.14, 0.008, 0.032, 0.046);
    }
  }
  for (const z of [0.11, 1.745]) {
    block(chassis, railBase, 0, 0.826, z, 1.47, 0.072, 0.05);
    for (let dx = -0.52; dx <= 0.52; dx += 0.26) {
      block(chassis, trim, dx, 0.828, z + (z > 0.9 ? 0.026 : -0.026), 0.038, 0.038, 0.008, [0, 0, Math.PI / 4]);
      block(chassis, accent, dx + 0.13, 0.828, z + (z > 0.9 ? 0.027 : -0.027), 0.046, 0.032, 0.008);
    }
  }
  // Rear axle tube + weathered dark-steel under-deck truss supports joining the rear hubs cleanly at y = 0.40 m.
  rod(chassis, C.darkSteel, [-0.69, 0.40, 0.95], [0.69, 0.40, 0.95], 0.02);
  for (const x of [-0.57, 0.57]) {
    rod(chassis, C.darkSteel, [x, 0.77, 0.18], [x * 0.92, 0.40, 0.95], 0.017);
    rod(chassis, C.darkSteel, [x, 0.77, 1.66], [x * 0.92, 0.40, 0.95], 0.017);
    rod(chassis, C.darkSteel, [x * 0.92, 0.40, 0.95], [0, 0.46, 0.26], 0.014);
  }
  // Weathered dark-steel bicycle diamond frame & chainstay.
  const crank = [0, 0.47, -0.23];
  const saddleStem = [0, 1.19, -0.39];
  const headTop = [0, 1.30, -1.11];
  const headBottom = [0, 0.75, -1.21];
  rod(chassis, C.darkSteel, crank, saddleStem, 0.026);
  rod(chassis, C.darkSteel, saddleStem, headTop, 0.025);
  rod(chassis, C.darkSteel, crank, headBottom, 0.028);
  rod(chassis, C.darkSteel, saddleStem, headBottom, 0.018);
  rod(chassis, C.darkSteel, headTop, headBottom, 0.026);
  rod(chassis, C.darkSteel, [0, 0.46, -0.23], [0, 0.46, 0.58], 0.015);
  // Saddle, compact e-assist battery under seat, and rear motor housing.
  rod(chassis, C.steel, [0, 1.15, -0.41], [0, 1.37, -0.41], 0.014);
  block(chassis, C.saddle, 0, 1.40, -0.43, 0.24, 0.055, 0.36);
  block(chassis, C.battery, 0, 0.58, -0.42, 0.16, 0.19, 0.27);
  block(chassis, C.darkSteel, 0, 0.52, 0.02, 0.22, 0.16, 0.18);
  body.add(chassis.mesh('openSlatCargoBedAndBicycleFrame', material));

  const steerParts = builder();
  // Steering coordinates are relative to the front axle at Z = -1.27, bottom of front wheel at y = 0.00.
  rod(steerParts, C.darkSteel, [0, 0.75, 0.06], [0, 1.31, 0.16], 0.023);
  for (const x of [-0.085, 0.085]) {
    rod(steerParts, C.darkSteel, [x, 0.40, 0], [x * 0.45, 0.76, 0.06], 0.015);
  }
  rod(steerParts, C.darkSteel, [-0.045, 0.76, 0.06], [0.045, 0.76, 0.06], 0.018);
  // Wide chrome bicycle handlebars + black rubber handgrips at y = 1.53 (x = ±0.38).
  rod(steerParts, C.steel, [0, 1.30, 0.16], [0, 1.52, 0.10], 0.017);
  rod(steerParts, C.steel, [-0.38, 1.53, 0.08], [0.38, 1.53, 0.08], 0.017);
  for (const x of [-0.38, 0.38]) {
    rod(steerParts, C.black, [x, 1.53, 0.08], [x, 1.53, -0.07], 0.021);
  }
  // Connected round chrome dynamo headlight mounted cleanly onto the upper fork neck (zero floating cubes).
  rod(steerParts, C.steel, [0, 1.24, 0.15], [0, 1.24, 0.04], 0.012);
  steerParts.add(tube, C.steel, [0, 1.24, 0.015], [Math.PI / 2, 0, 0], [0.052, 0.075, 0.052]);
  steerParts.add(tube, C.lampLens, [0, 1.24, -0.024], [Math.PI / 2, 0, 0], [0.042, 0.012, 0.042]);
  steering.add(steerParts.mesh('handlebarAndFork', material));

  function makeWheel(name, x, z, parent) {
    const wheel = new THREE.Group();
    wheel.name = name;
    wheel.position.set(x, 0.40, z);
    const details = builder();
    details.add(wheelTire, C.black, [0, 0, 0], [0, Math.PI / 2, 0]);
    details.add(wheelRim, C.steel, [0, 0, 0], [0, Math.PI / 2, 0]);
    details.add(wheelHub, C.darkSteel, [0, 0, 0], [0, 0, Math.PI / 2], [1, 0.09, 1]);
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5;
      rod(details, C.steel, [0, 0, 0], [0, Math.cos(angle) * 0.315, Math.sin(angle) * 0.315], 0.005);
    }
    wheel.add(details.mesh(`${name}TireRimAndSpokes`, material));
    wheel.children[0].userData.isVanWheel = true;
    parent.add(wheel);
    return wheel;
  }

  const frontWheel = makeWheel('frontWheel', 0, 0, steering);
  const rearWheels = [makeWheel('rearWheelLeft', -0.69, 0.95, group), makeWheel('rearWheelRight', 0.69, 0.95, group)];
  const wheels = [frontWheel, ...rearWheels];
  const dispose = () => {
    group.traverse(object => { if (object.isMesh) object.geometry.dispose(); });
    // Shared material stays alive across all fleet vans.
  };
  for (const geometry of [box, tube, wheelTire, wheelRim, wheelHub]) geometry.dispose();
  return { group, body, steering, wheels, frontWheel, rearWheels, dispose };
}
