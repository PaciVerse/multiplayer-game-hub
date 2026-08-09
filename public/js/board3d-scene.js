// public/js/board3d-scene.js
// Shared Three.js board renderer for chess (8x8) and checkers (10x10).
// Black outer frame, gold trim line, a padded border (color configurable
// per game — red for chess, black for checkers), and alternating
// red/black squares. Chess/checkers-specific piece meshes are added by
// chess-3d.js / checkers-3d.js on top of this.

window.Board3D = (function () {
  const SQUARE_SIZE = 1;

  function createScene(containerEl, boardSize) {
    const width = containerEl.clientWidth;
    const height = containerEl.clientHeight;

    const scene = new THREE.Scene();
    scene.background = null;

    const boardPixelSize = boardSize * SQUARE_SIZE;
    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 100);
    camera.position.set(0, boardPixelSize * 1.35, boardPixelSize * 1.25);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    containerEl.innerHTML = '';
    containerEl.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0xffffff, 0.65);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff4e0, 0.9);
    keyLight.position.set(boardPixelSize * 0.6, boardPixelSize * 1.4, boardPixelSize * 0.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -boardPixelSize;
    keyLight.shadow.camera.right = boardPixelSize;
    keyLight.shadow.camera.top = boardPixelSize;
    keyLight.shadow.camera.bottom = -boardPixelSize;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xcfe0ff, 0.35);
    fillLight.position.set(-boardPixelSize * 0.5, boardPixelSize * 0.8, -boardPixelSize * 0.3);
    scene.add(fillLight);

    return { scene, camera, renderer, boardPixelSize };
  }

  // options.borderColor lets each game pick its own padded-border color
  // (chess defaults to red like a real board; checkers can pass black).
  function buildBoardMesh(scene, boardSize, options) {
    const opts = options || {};
    const borderColor = opts.borderColor !== undefined ? opts.borderColor : 0x8b1a1a;

    const boardGroup = new THREE.Group();
    const boardPixelSize = boardSize * SQUARE_SIZE;
    const half = boardPixelSize / 2;

    const frameThickness = boardPixelSize * 0.12;
    const trimThickness = boardPixelSize * 0.012;
    const borderThickness = boardPixelSize * 0.06;

    const outerHalf = half + frameThickness + trimThickness + borderThickness;

    const frameGeo = new THREE.BoxGeometry(outerHalf * 2, 0.12, outerHalf * 2);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.6, metalness: 0.1 });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.position.y = -0.08;
    frameMesh.receiveShadow = true;
    boardGroup.add(frameMesh);

    const trimOuter = half + borderThickness + trimThickness;
    const trimGeo = new THREE.BoxGeometry(trimOuter * 2, 0.13, trimOuter * 2);
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.4, metalness: 0.5 });
    const trimMesh = new THREE.Mesh(trimGeo, trimMat);
    trimMesh.position.y = -0.065;
    boardGroup.add(trimMesh);

    const borderOuter = half + borderThickness;
    const borderGeo = new THREE.BoxGeometry(borderOuter * 2, 0.1, borderOuter * 2);
    const borderMat = new THREE.MeshStandardMaterial({ color: borderColor, roughness: 0.85, metalness: 0.05 });
    const borderMesh = new THREE.Mesh(borderGeo, borderMat);
    borderMesh.position.y = -0.05;
    boardGroup.add(borderMesh);

    const baseGeo = new THREE.BoxGeometry(boardPixelSize, 0.08, boardPixelSize);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.04;
    boardGroup.add(baseMesh);

    const lightMat = new THREE.MeshStandardMaterial({ color: 0xb03030, roughness: 0.55, metalness: 0.05 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.55, metalness: 0.05 });
    const squareGeo = new THREE.BoxGeometry(SQUARE_SIZE * 0.985, 0.05, SQUARE_SIZE * 0.985);

    const squareMeshes = [];
    for (let row = 0; row < boardSize; row++) {
      for (let col = 0; col < boardSize; col++) {
        const isLight = (row + col) % 2 === 0;
        const mesh = new THREE.Mesh(squareGeo, isLight ? lightMat : darkMat);
        mesh.position.set(col * SQUARE_SIZE - half + SQUARE_SIZE / 2, 0, row * SQUARE_SIZE - half + SQUARE_SIZE / 2);
        mesh.receiveShadow = true;
        mesh.userData = { row, col, isSquare: true };
        boardGroup.add(mesh);
        squareMeshes.push(mesh);
      }
    }

    scene.add(boardGroup);
    return { boardGroup, squareMeshes, half };
  }

  function createHighlightMesh(color, opacity) {
    const geo = new THREE.PlaneGeometry(SQUARE_SIZE * 0.9, SQUARE_SIZE * 0.9);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: opacity, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    return mesh;
  }

  function squareToWorldPos(row, col, boardSize) {
    const half = (boardSize * SQUARE_SIZE) / 2;
    return {
      x: col * SQUARE_SIZE - half + SQUARE_SIZE / 2,
      z: row * SQUARE_SIZE - half + SQUARE_SIZE / 2
    };
  }

  function setupRaycastClicks(renderer, camera, scene, onSquareClick) {
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();

    function handleClick(event) {
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObjects(scene.children, true);

      for (const hit of intersects) {
        let obj = hit.object;
        while (obj && (!obj.userData || (obj.userData.row === undefined && !obj.userData.pieceRef))) {
          obj = obj.parent;
        }
        if (obj && obj.userData) {
          if (obj.userData.pieceRef && obj.userData.pieceRef.row !== undefined) {
            onSquareClick(obj.userData.pieceRef.row, obj.userData.pieceRef.col);
            return;
          }
          if (obj.userData.row !== undefined && obj.userData.col !== undefined) {
            onSquareClick(obj.userData.row, obj.userData.col);
            return;
          }
        }
      }
    }

    renderer.domElement.addEventListener('click', handleClick);
    return () => renderer.domElement.removeEventListener('click', handleClick);
  }

  function handleResize(containerEl, camera, renderer) {
    function applySize() {
      const width = containerEl.clientWidth;
      const height = containerEl.clientHeight;
      if (width === 0 || height === 0) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    }

    applySize();
    requestAnimationFrame(applySize);

    if (window.ResizeObserver) {
      const observer = new ResizeObserver(() => applySize());
      observer.observe(containerEl);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', applySize);
    return () => window.removeEventListener('resize', applySize);
  }

  return {
    SQUARE_SIZE,
    createScene,
    buildBoardMesh,
    createHighlightMesh,
    squareToWorldPos,
    setupRaycastClicks,
    handleResize
  };
})();