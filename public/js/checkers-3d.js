// public/js/checkers-3d.js
// Builds 3D checkers pieces (flat discs with a beveled rim, kings get a
// gold crown on top) and renders/updates the 3D checkers scene on top of
// the shared Board3D board (see board3d-scene.js). Board is 10x10
// (international draughts). Uses a black outer border (vs. chess's red)
// and a white/black piece palette.

window.Checkers3D = (function () {
  const BOARD_SIZE = 10;

  function pieceMaterial(color) {
    return new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.32,
      metalness: 0.08,
      clearcoat: 0.5,
      clearcoatRoughness: 0.25
    });
  }

  function buildDisc(color, isKing) {
    const g = new THREE.Group();
    const mat = pieceMaterial(color);

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.14, 32), mat);
    body.position.y = 0.07;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 32), mat);
    rim.position.y = 0.02;
    rim.castShadow = true;
    g.add(rim);

    const ringGeo = new THREE.TorusGeometry(0.24, 0.015, 8, 32);
    const ring = new THREE.Mesh(ringGeo, mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.141;
    g.add(ring);

    if (isKing) {
      const crownMat = new THREE.MeshPhysicalMaterial({
        color: 0xd4af37,
        roughness: 0.25,
        metalness: 0.6,
        clearcoat: 0.6
      });

      const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.05, 20), crownMat);
      crownBase.position.y = 0.17;
      crownBase.castShadow = true;
      g.add(crownBase);

      const spikeGeo = new THREE.ConeGeometry(0.035, 0.11, 8);
      const spikeCount = 5;
      for (let i = 0; i < spikeCount; i++) {
        const angle = (i / spikeCount) * Math.PI * 2;
        const spike = new THREE.Mesh(spikeGeo, crownMat);
        spike.position.set(Math.cos(angle) * 0.11, 0.24, Math.sin(angle) * 0.11);
        spike.castShadow = true;
        g.add(spike);
      }

      const centerBall = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 10), crownMat);
      centerBall.position.y = 0.30;
      g.add(centerBall);
    }

    return g;
  }

  // "red" team renders as an ivory/white piece, "black" team stays dark —
  // a classic white-vs-black checkers look instead of red-vs-black.
  function buildPieceMesh(piece) {
    const color = piece.color === 'red' ? 0xf5ecd8 : 0x1c1c1c;
    return buildDisc(color, !!piece.king);
  }

  function mount(containerEl) {
    const { scene, camera, renderer } = Board3D.createScene(containerEl, BOARD_SIZE);
    const board = Board3D.buildBoardMesh(scene, BOARD_SIZE, { borderColor: 0x0a0a0a });
    const piecesGroup = new THREE.Group();
    const highlightsGroup = new THREE.Group();
    board.boardGroup.add(piecesGroup);
    board.boardGroup.add(highlightsGroup);

    const accentLight = new THREE.PointLight(0xffe9c4, 0.5, 20);
    accentLight.position.set(0, 5, 3);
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
    const flipped = myRole === 'red'; // matches the 2D board's flip convention
    handle.board.boardGroup.rotation.y = flipped ? Math.PI : 0;

    clearGroup(handle.piecesGroup);
    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++) {
        const piece = game.board[row][col];
        if (!piece) continue;
        const mesh = buildPieceMesh(piece);
        const pos = Board3D.squareToWorldPos(row, col, BOARD_SIZE);
        mesh.position.set(pos.x, 0.03, pos.z);
        mesh.traverse((child) => {
          child.userData.pieceRef = { row, col };
        });
        handle.piecesGroup.add(mesh);
      }
    }

    clearGroup(handle.highlightsGroup);
    const isMyTurn = myRole === game.turn;
    const isPlayer = myRole === 'red' || myRole === 'black';
    const canInteract = isPlayer && isMyTurn && !game.winner;
    const legalMoves = Array.isArray(game.legalNextMoves) ? game.legalNextMoves : [];
    const validFromSquares = new Set(legalMoves.map((m) => `${m.from.row},${m.from.col}`));

    if (game.mustContinueFrom) {
      handle.selected = [game.mustContinueFrom.row, game.mustContinueFrom.col];
    } else if (handle.selected && !validFromSquares.has(`${handle.selected[0]},${handle.selected[1]}`)) {
      handle.selected = null;
    }

    if (handle.selected) {
      const [selRow, selCol] = handle.selected;
      const selPos = Board3D.squareToWorldPos(selRow, selCol, BOARD_SIZE);
      const selMesh = Board3D.createHighlightMesh(0xfacc15, 0.55);
      selMesh.position.set(selPos.x, 0.06, selPos.z);
      selMesh.visible = true;
      handle.highlightsGroup.add(selMesh);

      const destinations = legalMoves
        .filter((m) => m.from.row === selRow && m.from.col === selCol)
        .map((m) => m.to);

      destinations.forEach((dest) => {
        const pos = Board3D.squareToWorldPos(dest.row, dest.col, BOARD_SIZE);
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
    handle.latestValidFromSquares = validFromSquares;
    handle.latestLegalMoves = legalMoves;
    handle.latestRoomId = roomId;
    handle.latestSocket = socket;
  }

  function handleClick3D(handle, row, col) {
    const game = handle.latestGame;
    const canInteract = handle.latestCanInteract;
    const socket = handle.latestSocket;
    const roomId = handle.latestRoomId;
    const validFromSquares = handle.latestValidFromSquares;
    const legalMoves = handle.latestLegalMoves;
    if (!canInteract || !game || !socket) return;

    const isSelectableFrom = validFromSquares.has(`${row},${col}`);

    if (!handle.selected) {
      if (isSelectableFrom) {
        handle.selected = [row, col];
        socket.emit('room:getState', { roomId });
      }
      return;
    }

    const [selRow, selCol] = handle.selected;

    if (selRow === row && selCol === col) {
      if (!game.mustContinueFrom) {
        handle.selected = null;
        socket.emit('room:getState', { roomId });
      }
      return;
    }

    const isValidDest = legalMoves.some(
      (m) => m.from.row === selRow && m.from.col === selCol && m.to.row === row && m.to.col === col
    );

    if (isValidDest) {
      const from = { row: selRow, col: selCol };
      const to = { row, col };
      handle.selected = null;
      socket.emit('checkers:move', { roomId, from, to });
      return;
    }

    if (isSelectableFrom && !game.mustContinueFrom) {
      handle.selected = [row, col];
      socket.emit('room:getState', { roomId });
    }
  }

  return { mount, update };
})();