// public/js/chess-3d.js
// Builds Staunton-style 3D chess pieces using smooth lathe-geometry bodies
// with polished, physically-based materials, and renders/updates the 3D
// chess scene on top of the shared Board3D board (see board3d-scene.js).

window.Chess3D = (function () {
  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  function parseFenBoard(fen) {
    const boardPart = fen.split(' ')[0];
    const rows = boardPart.split('/');
    return rows.map((row) => {
      const squares = [];
      for (const char of row) {
        if (/\d/.test(char)) {
          for (let i = 0; i < Number(char); i++) squares.push(null);
        } else {
          squares.push(char);
        }
      }
      return squares;
    });
  }

  function squareName(row, col) {
    return FILES[col] + (8 - row);
  }

  function pieceMaterial(color) {
    return new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.28,
      metalness: 0.06,
      clearcoat: 0.55,
      clearcoatRoughness: 0.2
    });
  }

  function latheMesh(points, material) {
    const shapePoints = points.map((p) => new THREE.Vector2(p[0], p[1]));
    const geo = new THREE.LatheGeometry(shapePoints, 40);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  // Profiles use more intermediate points than a minimal silhouette would
  // need, so the lathe reads as smoothly turned wood rather than blocky.
  function pawnProfile() {
    return [
      [0.00, 0.00], [0.22, 0.00], [0.22, 0.03], [0.19, 0.05], [0.15, 0.08],
      [0.13, 0.14], [0.13, 0.20], [0.16, 0.23], [0.19, 0.24], [0.16, 0.26],
      [0.11, 0.28], [0.11, 0.31], [0.13, 0.34], [0.17, 0.38], [0.18, 0.41],
      [0.15, 0.43], [0.13, 0.45], [0.10, 0.47], [0.05, 0.49], [0.00, 0.50]
    ];
  }

  function rookProfile() {
    return [
      [0.00, 0.00], [0.28, 0.00], [0.28, 0.03], [0.24, 0.05], [0.19, 0.08],
      [0.17, 0.14], [0.17, 0.32], [0.19, 0.36], [0.19, 0.38], [0.23, 0.40],
      [0.26, 0.42], [0.26, 0.46], [0.24, 0.49], [0.00, 0.50]
    ];
  }

  function bishopProfile() {
    return [
      [0.00, 0.00], [0.25, 0.00], [0.25, 0.03], [0.21, 0.05], [0.15, 0.08],
      [0.13, 0.16], [0.13, 0.26], [0.16, 0.29], [0.20, 0.32], [0.16, 0.34],
      [0.09, 0.38], [0.09, 0.48], [0.11, 0.51], [0.13, 0.53], [0.16, 0.56],
      [0.13, 0.58], [0.08, 0.60], [0.03, 0.62], [0.00, 0.62]
    ];
  }

  function queenProfile() {
    return [
      [0.00, 0.00], [0.29, 0.00], [0.29, 0.03], [0.24, 0.06], [0.17, 0.09],
      [0.15, 0.18], [0.15, 0.30], [0.18, 0.32], [0.24, 0.36], [0.18, 0.39],
      [0.11, 0.44], [0.11, 0.54], [0.13, 0.56], [0.16, 0.58], [0.20, 0.62],
      [0.15, 0.64], [0.09, 0.66], [0.04, 0.68], [0.00, 0.68]
    ];
  }

  function kingProfile() {
    return [
      [0.00, 0.00], [0.29, 0.00], [0.29, 0.03], [0.24, 0.06], [0.17, 0.09],
      [0.15, 0.20], [0.15, 0.32], [0.18, 0.34], [0.24, 0.38], [0.18, 0.42],
      [0.11, 0.48], [0.11, 0.60], [0.13, 0.62], [0.16, 0.64], [0.19, 0.68],
      [0.14, 0.70], [0.08, 0.72], [0.04, 0.74], [0.00, 0.74]
    ];
  }

  function buildPawn(color) {
    const g = new THREE.Group();
    g.add(latheMesh(pawnProfile(), pieceMaterial(color)));
    return g;
  }

  function buildRook(color) {
    const g = new THREE.Group();
    const mat = pieceMaterial(color);
    g.add(latheMesh(rookProfile(), mat));
    const merlonGeo = new THREE.BoxGeometry(0.09, 0.10, 0.09);
    const count = 8;
    for (let i = 0; i < count; i += 2) {
      const angle = (i / count) * Math.PI * 2;
      const merlon = new THREE.Mesh(merlonGeo, mat);
      merlon.position.set(Math.cos(angle) * 0.22, 0.55, Math.sin(angle) * 0.22);
      merlon.castShadow = true;
      g.add(merlon);
    }
    return g;
  }

  function buildBishop(color) {
    const g = new THREE.Group();
    const mat = pieceMaterial(color);
    g.add(latheMesh(bishopProfile(), mat));
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 20), mat);
    ball.position.y = 0.66;
    ball.castShadow = true;
    g.add(ball);
    return g;
  }

  function buildQueen(color) {
    const g = new THREE.Group();
    const mat = pieceMaterial(color);
    g.add(latheMesh(queenProfile(), mat));
    const coneGeo = new THREE.ConeGeometry(0.035, 0.14, 12);
    const count = 6;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const cone = new THREE.Mesh(coneGeo, mat);
      cone.position.set(Math.cos(angle) * 0.13, 0.72, Math.sin(angle) * 0.13);
      cone.castShadow = true;
      g.add(cone);
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 16), mat);
    ball.position.y = 0.78;
    ball.castShadow = true;
    g.add(ball);
    return g;
  }

  function buildKing(color) {
    const g = new THREE.Group();
    const mat = pieceMaterial(color);
    g.add(latheMesh(kingProfile(), mat));
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.05), mat);
    vBar.position.y = 0.83;
    vBar.castShadow = true;
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.05, 0.05), mat);
    hBar.position.y = 0.80;
    hBar.castShadow = true;
    g.add(vBar);
    g.add(hBar);
    return g;
  }

  function buildKnight(color) {
    const g = new THREE.Group();
    const mat = pieceMaterial(color);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.10, 32), mat);
    base.position.y = 0.05;
    base.castShadow = true;
    g.add(base);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.08, 32), mat);
    neck.position.y = 0.13;
    neck.castShadow = true;
    g.add(neck);

    const shape = new THREE.Shape();
    shape.moveTo(-0.10, 0.00);
    shape.lineTo(-0.10, 0.22);
    shape.quadraticCurveTo(-0.10, 0.34, 0.02, 0.36);
    shape.lineTo(0.16, 0.40);
    shape.quadraticCurveTo(0.20, 0.41, 0.17, 0.35);
    shape.lineTo(0.10, 0.32);
    shape.quadraticCurveTo(0.15, 0.28, 0.13, 0.20);
    shape.lineTo(0.13, 0.05);
    shape.quadraticCurveTo(0.13, 0.00, 0.05, 0.00);
    shape.lineTo(-0.10, 0.00);

    const extrudeSettings = { depth: 0.11, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 4 };
    const geo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    geo.translate(0, 0, -0.055);
    const head = new THREE.Mesh(geo, mat);
    head.position.y = 0.16;
    head.castShadow = true;
    head.receiveShadow = true;
    g.add(head);

    return g;
  }

  const BUILDERS = { p: buildPawn, r: buildRook, n: buildKnight, b: buildBishop, q: buildQueen, k: buildKing };

  function buildPieceMesh(fenChar) {
    const type = fenChar.toLowerCase();
    const isWhite = fenChar === fenChar.toUpperCase();
    const color = isWhite ? 0xf5ecd8 : 0x241b14;
    const builder = BUILDERS[type];
    if (!builder) return null;
    return builder(color);
  }

  function mount(containerEl) {
    const { scene, camera, renderer } = Board3D.createScene(containerEl, 8);
    const board = Board3D.buildBoardMesh(scene, 8);
    const piecesGroup = new THREE.Group();
    const highlightsGroup = new THREE.Group();
    board.boardGroup.add(piecesGroup);
    board.boardGroup.add(highlightsGroup);

    // Extra warm accent light so polished pieces catch a highlight, on top
    // of the base lighting rig set up by Board3D.createScene.
    const accentLight = new THREE.PointLight(0xffe9c4, 0.5, 20);
    accentLight.position.set(0, 4, 3);
    scene.add(accentLight);

    const stopResize = Board3D.handleResize(containerEl, camera, renderer);

    const handle = {
      scene, camera, renderer, board, piecesGroup, highlightsGroup,
      containerEl, stopResize, stopClicks: null,
      selected: null,
      rafId: null
    };

    function animate() {
      handle.rafId = requestAnimationFrame(animate);
      renderer.render(scene, camera);
    }
    animate();

    return handle;
  }

  function clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
    }
  }

  function update(handle, payload, socket, roomId) {
    const { game } = payload;
    const myRole = window.currentRoom ? window.currentRoom.role : null;
    const flipped = myRole === 'black';
    handle.board.boardGroup.rotation.y = flipped ? Math.PI : 0;

    clearGroup(handle.piecesGroup);
    const boardArr = parseFenBoard(game.fen);
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const fenChar = boardArr[row][col];
        if (!fenChar) continue;
        const mesh = buildPieceMesh(fenChar);
        if (!mesh) continue;
        const pos = Board3D.squareToWorldPos(row, col, 8);
        mesh.position.set(pos.x, 0.03, pos.z);
        mesh.traverse((child) => {
          child.userData.pieceRef = { row, col };
        });
        handle.piecesGroup.add(mesh);
      }
    }

    clearGroup(handle.highlightsGroup);
    const isMyTurn = (myRole === 'white' && game.turn === 'w') || (myRole === 'black' && game.turn === 'b');
    const isPlayer = myRole === 'white' || myRole === 'black';
    const canInteract = isPlayer && isMyTurn && !game.isGameOver;
    const legalMoves = Array.isArray(game.legalMoves) ? game.legalMoves : [];

    if (handle.selected) {
      const [selRow, selCol] = handle.selected;
      const selPos = Board3D.squareToWorldPos(selRow, selCol, 8);
      const selMesh = Board3D.createHighlightMesh(0xfacc15, 0.55);
      selMesh.position.set(selPos.x, 0.06, selPos.z);
      selMesh.visible = true;
      handle.highlightsGroup.add(selMesh);

      const selName = squareName(selRow, selCol);
      const destinations = legalMoves.filter((m) => m.from === selName).map((m) => m.to);
      destinations.forEach((destName) => {
        const destCol = FILES.indexOf(destName[0]);
        const destRow = 8 - parseInt(destName[1], 10);
        const pos = Board3D.squareToWorldPos(destRow, destCol, 8);
        const dot = Board3D.createHighlightMesh(0xfacc15, 0.4);
        dot.position.set(pos.x, 0.06, pos.z);
        dot.visible = true;
        handle.highlightsGroup.add(dot);
      });
    }

    if (!handle.stopClicks) {
      handle.stopClicks = Board3D.setupRaycastClicks(handle.renderer, handle.camera, handle.scene, (row, col) => {
        handleClick3D(handle, row, col);
      });
    }

    handle.latestGame = game;
    handle.latestMyRole = myRole;
    handle.latestCanInteract = canInteract;
    handle.latestRoomId = roomId;
    handle.latestSocket = socket;
  }

  function handleClick3D(handle, row, col) {
    const game = handle.latestGame;
    const myRole = handle.latestMyRole;
    const canInteract = handle.latestCanInteract;
    const socket = handle.latestSocket;
    const roomId = handle.latestRoomId;
    if (!canInteract || !game || !socket) return;

    const boardArr = parseFenBoard(game.fen);
    const fenChar = boardArr[row][col];
    const clickedColor = fenChar ? (fenChar === fenChar.toUpperCase() ? 'white' : 'black') : null;

    if (!handle.selected) {
      if (clickedColor === myRole) {
        handle.selected = [row, col];
        socket.emit('room:getState', { roomId });
      }
      return;
    }

    const [selRow, selCol] = handle.selected;
    if (selRow === row && selCol === col) {
      handle.selected = null;
      socket.emit('room:getState', { roomId });
      return;
    }

    if (clickedColor === myRole) {
      handle.selected = [row, col];
      socket.emit('room:getState', { roomId });
      return;
    }

    const from = squareName(selRow, selCol);
    const to = squareName(row, col);
    handle.selected = null;
    socket.emit('chess:move', { roomId, from, to, promotion: 'q' });
  }

  return { mount, update };
})();