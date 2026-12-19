(() => {
  const $ = (selector) => document.querySelector(selector);
  const teacherUid = 'aJsMBdPE5oNrk7m3EwM9FwiIzhR2';
  const maxGuestsPerStage = 2;
  const seatLeaseDurationMs = 2 * 60 * 1000;
  const seatHeartbeatIntervalMs = 30 * 1000;
  const firebaseConfig = window.FIREBASE_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const guestToken = params.get('guest') || '';
  const guestExpiresAt = Number(params.get('expires') || 0);
  const guestStage = Number(params.get('stage') || 0);
  const genericGuestLink = params.get('all') === '1';
  const isGuestLink = Boolean(guestToken || guestExpiresAt);
  const stage = $('#stage');
  const stageViewport = $('#stage-scroll');
  const stageSizer = $('#stage-sizer');
  const stageCanvas = $('#stage-canvas');
  const tray = $('#card-tray');
  const palette = $('#color-palette');
  const status = $('#connection-status');
  const toast = $('.toast');
  let activeStageNumber = validStage(guestStage) ? guestStage : validStage(Number(params.get('stage'))) ? Number(params.get('stage')) : 1;
  let activeStageId = stageIdFor(activeStageNumber);
  const canvasWorldWidth = 6000;
  const canvasWorldHeight = 4000;
  const defaultCanvasZoom = 0.4;
  let guestApp;
  let guestAuth;
  let teacherApp;
  let teacherAuth;
  let guestDb;
  let teacherDb;
  let activeDb;
  let items = new Map();
  let selectedId = '';
  let selectedFill = window.SHAPE_COLORS[0].value;
  let locked = false;
  let teacherMode = false;
  let dragging = null;
  let toastTimer;
  let itemUnsubscribe;
  let lockUnsubscribe;
  let seatUnsubscribe;
  let seatHeartbeatTimer;
  let seatRenewalInProgress = false;
  let activeSeatLeaseExpiresAt = 0;
  let expiryTimer;
  let seatExpiryTimer;
  let currentGuestLink = '';
  let guestSeat = '';
  let activeSeatExpiries = [];
  let stageOccupancy = new Map();
  let stageOccupancyLoaded = false;
  let stageOccupancyRequest = 0;
  let canvasZoom = defaultCanvasZoom;
  let viewportPointers = new Map();
  let viewportGesture = null;
  let guestSessionReady = false;

  function validStage(number) { return Number.isInteger(number) && number >= 1 && number <= 35; }
  function stageIdFor(number) { return number === 1 ? 'colors-shapes' : `shape-stage-${String(number).padStart(2, '0')}`; }
  function configureCanvasSize() {
    stageSizer.style.width = `${canvasWorldWidth * canvasZoom}px`;
    stageSizer.style.height = `${canvasWorldHeight * canvasZoom}px`;
    stageCanvas.style.transform = `scale(${canvasZoom})`;
    $('#zoom-level').textContent = `${Math.round(canvasZoom * 100)}%`;
  }
  function centerCanvasOnStage() {
    stageViewport.scrollLeft = Math.max(0, (canvasWorldWidth * canvasZoom - stageViewport.clientWidth) / 2);
    stageViewport.scrollTop = Math.max(0, (canvasWorldHeight * canvasZoom - stageViewport.clientHeight) / 2);
  }
  function zoomCanvas(nextZoom, anchorX, anchorY, anchorWorld) {
    const rect = stageViewport.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(stageViewport.clientWidth, anchorX - rect.left));
    const offsetY = Math.max(0, Math.min(stageViewport.clientHeight, anchorY - rect.top));
    const worldX = anchorWorld ? anchorWorld.x : (stageViewport.scrollLeft + offsetX) / canvasZoom;
    const worldY = anchorWorld ? anchorWorld.y : (stageViewport.scrollTop + offsetY) / canvasZoom;
    canvasZoom = Math.max(0.2, Math.min(1.5, nextZoom));
    configureCanvasSize();
    stageViewport.scrollLeft = Math.max(0, worldX * canvasZoom - offsetX);
    stageViewport.scrollTop = Math.max(0, worldY * canvasZoom - offsetY);
  }
  function shapeWidthPixels(width) { return Math.max(32, width * 4); }
  function itemMaxX(item) { return 100 - (shapeWidthPixels(item.width) / canvasWorldWidth) * 100; }
  function itemMaxY(item) { return 100 - (shapeWidthPixels(item.width) / canvasWorldHeight) * 100; }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function chooseGuestSeat(seats, uid, now = Date.now()) {
    const sides = ['a', 'b'];
    const existingSeat = sides.find((side) => seats[side]?.uid === uid);
    if (existingSeat) return existingSeat;
    return sides.find((side) => {
      const expiresAt = seats[side]?.expiresAt?.toMillis?.() || 0;
      return !seats[side] || expiresAt <= now;
    }) || '';
  }
  function notify(message) {
    toast.textContent = message; toast.classList.add('visible'); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 3600);
  }
  function setStatus(message, state = 'ready') { status.textContent = message; status.dataset.state = state; }
  function updateConnectionStatus() {
    if (!activeDb) return;
    const now = Date.now();
    const activeExpiries = activeSeatExpiries.filter((expiresAt) => expiresAt > now);
    const nextExpiry = activeExpiries.length ? Math.min(...activeExpiries) : 0;
    if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
    if (nextExpiry) {
      seatExpiryTimer = setTimeout(updateConnectionStatus, Math.min(nextExpiry - now + 100, 2147483647));
    }
    const identity = guestSeat ? ` · Guest ${guestSeat.toUpperCase()}` : '';
    setStatus(`Connected · Stage ${activeStageNumber} · ${activeExpiries.length}/${maxGuestsPerStage} guests${identity}`, 'ready');
  }
  function stopGuestSeatHeartbeat() {
    if (seatHeartbeatTimer) clearInterval(seatHeartbeatTimer);
    seatHeartbeatTimer = null;
  }
  function startGuestSeatHeartbeat() {
    stopGuestSeatHeartbeat();
    if (!guestSeat || !guestAuth?.currentUser || activeDb !== guestDb) return;
    seatHeartbeatTimer = setInterval(renewGuestSeat, seatHeartbeatIntervalMs);
  }
  function handleLostGuestSeat() {
    stopGuestSeatHeartbeat();
    guestSeat = '';
    activeSeatLeaseExpiresAt = 0;
    activeSeatExpiries = [];
    selectedId = '';
    items.clear();
    if (itemUnsubscribe) itemUnsubscribe();
    if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe();
    if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
    $('#leave-stage').hidden = true;
    drawStage();
    if (genericGuestLink && guestSessionReady) {
      $('#stage-picker').hidden = false;
      $('#guest-choose-stage').hidden = false;
      renderStageGrid();
      refreshStageOccupancy();
      setStatus('Guest spot expired · choose a stage', 'error');
      notify('This guest spot is no longer active. Choose a stage to rejoin.');
    } else {
      showStageMessage('Guest spot expired', 'Reload the original link to try joining this stage again.');
      setStatus('Guest spot expired', 'error');
    }
  }
  async function renewGuestSeat() {
    if (seatRenewalInProgress || !guestSeat || !guestAuth?.currentUser || activeDb !== guestDb
      || Date.now() >= guestExpiresAt) return;
    const side = guestSeat;
    const stageId = activeStageId;
    const leaseExpiresAt = Math.min(guestExpiresAt, Date.now() + seatLeaseDurationMs);
    const wasExpired = activeSeatLeaseExpiresAt <= Date.now();
    seatRenewalInProgress = true;
    try {
      await guestDb.collection('shapeStageSeats').doc(stageId).collection('seats').doc(side).update({
        expiresAt: firebase.firestore.Timestamp.fromMillis(leaseExpiresAt)
      });
      activeSeatLeaseExpiresAt = leaseExpiresAt;
      if (wasExpired) subscribeToActiveStage();
    } catch (error) {
      if (seatHeartbeatTimer && guestSeat === side && activeStageId === stageId
        && (error.code === 'permission-denied' || error.code === 'not-found')) {
        handleLostGuestSeat();
        return;
      }
      if (seatHeartbeatTimer && guestSeat === side && activeStageId === stageId) {
        setStatus(`Guest spot renewal failed · Stage ${activeStageNumber}`, 'error');
        notify(`Could not renew this guest spot: ${error.message}`);
        console.error('Could not renew the Shape Studio guest seat.', error);
      }
    } finally {
      seatRenewalInProgress = false;
    }
  }
  function showStageMessage(title, message) {
    hideAccess();
    $('#expired-screen h2').textContent = title;
    $('#expired-screen p').textContent = message;
    $('#expired-screen').hidden = false;
  }
  function showAccess(message) {
    $('#access-copy').textContent = message || 'Sign in as the teacher to open the 35 shape stages. Students need an active stage link.';
    $('#access-screen').hidden = false;
  }
  function hideAccess() { $('#access-screen').hidden = true; }

  function drawTray() {
    tray.replaceChildren();
    window.CARD_CATALOG.forEach((shape) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'picture-choice shape-choice';
      const image = document.createElement('img'); image.src = window.shapeSvg(shape.shape, selectedFill); image.alt = '';
      const label = document.createElement('span'); label.textContent = shape.name;
      button.append(image, label); button.addEventListener('click', () => addShape(shape)); tray.append(button);
    });
  }
  function drawPalette() {
    palette.replaceChildren();
    window.SHAPE_COLORS.forEach((color) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'color-choice';
      button.style.backgroundColor = color.value; button.title = color.name; button.setAttribute('aria-label', color.name);
      button.setAttribute('aria-pressed', String(selectedFill === color.value));
      button.addEventListener('click', () => {
        selectedFill = color.value; const selected = items.get(selectedId);
        if (selected) saveItem(selected.id, { fill: color.value, src: window.shapeSvg(selected.shape, color.value) });
        drawPalette(); drawTray();
      });
      palette.append(button);
    });
  }
  function renderStageGrid() {
    const grid = $('#shape-stage-grid'); grid.replaceChildren();
    const heading = $('.shape-stage-picker-heading h2');
    const description = $('.shape-stage-picker-heading p');
    heading.textContent = teacherMode ? 'Manage all 35 stages' : 'Choose a stage to join';
    description.textContent = teacherMode
      ? 'Select a stage to manage its shapes, guest spots, lock, and settings. Guest links open all stages.'
      : 'Each card shows current guest spots. Full stages show 2/2; choose an available stage. Reopen this link to return.';
    for (let number = 1; number <= 35; number += 1) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'shape-stage-card';
      button.setAttribute('aria-current', String(number === activeStageNumber && Boolean(guestSeat || teacherMode)));
      const numberLabel = document.createElement('span'); numberLabel.className = 'shape-stage-number'; numberLabel.textContent = String(number);
      const meta = document.createElement('span'); meta.className = 'shape-stage-card-meta';
      const title = document.createElement('span'); title.className = 'shape-stage-name'; title.textContent = `Stage ${number}`;
      const occupancy = stageOccupancy.get(number);
      const spots = document.createElement('span'); spots.className = 'shape-stage-occupancy';
      if (occupancy) {
        const full = occupancy.count >= maxGuestsPerStage && !occupancy.mine;
        button.dataset.full = String(full);
        button.disabled = full && !teacherMode;
        spots.textContent = occupancy.mine && !teacherMode
          ? `Your spot · ${occupancy.count}/2`
          : full ? 'Full · 2/2' : `${occupancy.count}/2 guests · ${teacherMode ? 'Manage' : 'Join'}`;
      } else {
        spots.textContent = stageOccupancyLoaded ? 'Count unavailable' : 'Checking spots…';
      }
      meta.append(title, spots);
      button.append(numberLabel, meta); button.addEventListener('click', () => selectStage(number)); grid.append(button);
    }
  }
  async function refreshStageOccupancy() {
    if (!activeDb || (!teacherMode && (!genericGuestLink || !guestSessionReady))) return;
    const requestId = ++stageOccupancyRequest;
    const database = activeDb;
    const user = teacherMode ? teacherAuth.currentUser : guestAuth?.currentUser;
    $('#refresh-stage-counts').disabled = true;
    try {
      const entries = await Promise.all(Array.from({ length: 35 }, async (_, index) => {
        const number = index + 1;
        const snapshot = await database.collection('shapeStageSeats').doc(stageIdFor(number)).collection('seats').get();
        const occupants = snapshot.docs
          .map((doc) => doc.data())
          .filter((seat) => (seat.expiresAt?.toMillis?.() || 0) > Date.now());
        return [number, {
          count: occupants.length,
          mine: Boolean(user && occupants.some((seat) => seat.uid === user.uid))
        }];
      }));
      if (requestId !== stageOccupancyRequest || database !== activeDb) return;
      stageOccupancy = new Map(entries);
      stageOccupancyLoaded = true;
      renderStageGrid();
    } catch (error) {
      if (requestId !== stageOccupancyRequest) return;
      stageOccupancyLoaded = true;
      renderStageGrid();
      notify(`Could not load guest counts: ${error.message}`);
      console.error('Could not load Shape Studio stage occupancy.', error);
    } finally {
      if (requestId === stageOccupancyRequest) {
        $('#refresh-stage-counts').disabled = false;
      }
    }
  }
  function drawStage() {
    stageCanvas.querySelectorAll('.stage-piece').forEach((piece) => piece.remove());
    const ordered = Array.from(items.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
    $('#stage-empty').hidden = ordered.length > 0;
    ordered.forEach((item) => {
      const piece = document.createElement('button'); piece.type = 'button';
      piece.className = `stage-piece shape-piece${item.id === selectedId ? ' is-selected' : ''}`;
      piece.style.left = `${item.x}%`; piece.style.top = `${item.y}%`; piece.style.width = `${shapeWidthPixels(item.width)}px`;
      piece.setAttribute('aria-label', `${item.name}${item.id === selectedId ? ', selected' : ''}`);
      const image = document.createElement('img'); image.src = window.shapeSvg(item.shape, item.fill || '#3786e8');
      image.alt = item.name; image.draggable = false; image.style.transform = `rotate(${item.rotation || 0}deg)`;
      piece.append(image);
      piece.addEventListener('pointerdown', (event) => {
        event.preventDefault(); event.stopPropagation(); selectedId = item.id;
        if (teacherMode || (!locked && guestSeat)) dragging = { id: item.id };
        drawStage(); updateTools();
      });
      stageCanvas.append(piece);
    });
    updateTools();
  }
  function updateTools() {
    const selected = items.get(selectedId);
    const editable = Boolean(selected && (teacherMode || (!locked && guestSeat)));
    ['shape-smaller', 'shape-bigger', 'shape-left', 'shape-right', 'shape-duplicate', 'shape-delete']
      .forEach((id) => { $(`#${id}`).disabled = !editable; });
  }
  function renderActiveStage() {
    $('#stage-heading').textContent = `STAGE ${activeStageNumber} · SHARED SHAPE STUDIO`;
    $('#qr-label').textContent = 'All 35 stages · 2 guests per stage';
    $('#teacher-lock').textContent = locked ? 'Unlock stage' : 'Lock stage';
    renderStageGrid();
  }
  function selectStage(number) {
    if (!validStage(number)) return;
    if (!teacherMode) {
      if (guestSessionReady) joinGuestStage(number);
      return;
    }
    if (itemUnsubscribe) itemUnsubscribe();
    if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe();
    activeStageNumber = number; activeStageId = stageIdFor(number); selectedId = ''; locked = false; items.clear();
    activeSeatExpiries = []; guestSeat = '';
    $('#stage-picker').hidden = true; currentGuestLink = ''; $('#guest-link-banner').hidden = true;
    $('#qr-code').replaceChildren(document.createTextNode('No link')); $('#qr-panel').hidden = true;
    const url = new URL(location.href); url.searchParams.set('stage', String(number)); url.searchParams.delete('guest'); url.searchParams.delete('expires'); url.searchParams.delete('all');
    history.replaceState({}, '', url); renderActiveStage(); drawStage(); centerCanvasOnStage(); subscribeToActiveStage();
  }
  function subscribeToActiveStage() {
    if (!activeDb) return;
    if (itemUnsubscribe) itemUnsubscribe();
    if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe();
    items.clear(); selectedId = ''; drawStage();
    itemUnsubscribe = activeDb.collection('stages').doc(activeStageId).collection('items').onSnapshot((snapshot) => {
      items = new Map(snapshot.docs.map((doc) => {
        const data = doc.data();
        return [doc.id, { id: doc.id, name: data.name, shape: data.shape || 'circle', fill: data.fill || '#3786e8',
          x: data.x, y: data.y, width: data.width, rotation: data.rotation || 0, authorId: data.authorId,
          createdAtMs: data.createdAt?.toMillis?.() || 0 }];
      }));
      if (selectedId && !items.has(selectedId)) selectedId = '';
      drawStage(); updateConnectionStatus();
    }, (error) => { setStatus('Could not load this stage', 'error'); notify(`Stage error: ${error.message}`); });
    lockUnsubscribe = activeDb.collection('settings').doc(activeStageId).onSnapshot((doc) => {
      locked = doc.exists && doc.data().locked === true; renderActiveStage(); drawStage();
    }, (error) => console.error('Could not load stage lock.', error));
    seatUnsubscribe = activeDb.collection('shapeStageSeats').doc(activeStageId).collection('seats').onSnapshot((snapshot) => {
      activeSeatExpiries = snapshot.docs
        .map((doc) => doc.data().expiresAt?.toMillis?.() || 0)
        .filter((expiresAt) => expiresAt > Date.now());
      updateConnectionStatus();
    }, (error) => console.error('Could not load Shape Studio guest seats.', error));
  }
  async function addShape(shape) {
    const user = teacherMode ? teacherAuth.currentUser : guestAuth?.currentUser;
    if (!activeDb || !user || (!teacherMode && !guestSeat)) return notify('Choose a stage before adding shapes.');
    const view = stageViewport.getBoundingClientRect();
    const centerX = (stageViewport.scrollLeft + view.width / 2) / canvasZoom;
    const centerY = (stageViewport.scrollTop + view.height / 2) / canvasZoom;
    const width = 18;
    const size = shapeWidthPixels(width);
    const sideOffset = guestSeat === 'a' ? -180 : guestSeat === 'b' ? 180 : (items.size % 2 ? 180 : -180);
    const stagger = (items.size % 6) * 24;
    const item = { name: shape.name, shape: shape.shape, fill: selectedFill, src: window.shapeSvg(shape.shape, selectedFill),
      x: clamp(((centerX + sideOffset + stagger - size / 2) / canvasWorldWidth) * 100, 0, 100 - (size / canvasWorldWidth) * 100),
      y: clamp(((centerY + stagger - size / 2) / canvasWorldHeight) * 100, 0, 100 - (size / canvasWorldHeight) * 100),
      width, rotation: 0, authorId: user.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp() };
    try { const reference = await activeDb.collection('stages').doc(activeStageId).collection('items').add(item); selectedId = reference.id; }
    catch (error) { notify(`Could not add shape: ${error.message}`); console.error('Could not add shape.', error); }
  }
  function itemCollection() { return activeDb.collection('stages').doc(activeStageId).collection('items'); }
  async function saveItem(id, changes) {
    try { await itemCollection().doc(id).update(changes); const item = items.get(id); if (item) Object.assign(item, changes); drawStage(); }
    catch (error) { notify(`Could not save shape: ${error.message}`); }
  }
  async function clearCurrentStage() {
    if (!confirm(`Clear every shape from Stage ${activeStageNumber}? Other shape stages will stay unchanged.`)) return;
    try {
      let snapshot = await itemCollection().limit(450).get();
      while (!snapshot.empty) { const batch = activeDb.batch(); snapshot.docs.forEach((doc) => batch.delete(doc.ref)); await batch.commit(); snapshot = await itemCollection().limit(450).get(); }
      notify(`Stage ${activeStageNumber} cleared.`);
    } catch (error) { notify(`Could not clear this stage: ${error.message}`); }
  }
  async function resetGuestSpots() {
    if (!teacherMode) return;
    if (!confirm(`Release both guest spots for Stage ${activeStageNumber}? Guests currently in this stage will be disconnected.`)) return;
    const seats = teacherDb.collection('shapeStageSeats').doc(activeStageId).collection('seats');
    try {
      await teacherDb.runTransaction(async (transaction) => {
        const [seatA, seatB] = await Promise.all([transaction.get(seats.doc('a')), transaction.get(seats.doc('b'))]);
        if (seatA.exists) transaction.delete(seatA.ref);
        if (seatB.exists) transaction.delete(seatB.ref);
      });
      notify(`Guest spots released for Stage ${activeStageNumber}.`);
      refreshStageOccupancy();
    } catch (error) {
      notify(`Could not release guest spots: ${error.message}`);
      console.error(`Could not release guest spots for Stage ${activeStageNumber}.`, error);
    }
  }
  function drawQr(url) {
    const target = $('#qr-code'); target.replaceChildren();
    $('#qr-panel').hidden = false;
    if (typeof window.QRCode !== 'function') { target.textContent = 'QR is unavailable'; return; }
    new window.QRCode(target, { text: url, width: 104, height: 104, colorDark: '#21352c', colorLight: '#fff', correctLevel: window.QRCode.CorrectLevel.M });
  }
  async function claimGuestSeat(uid, stageId) {
    const seats = guestDb.collection('shapeStageSeats').doc(stageId).collection('seats');
    const seatRefs = { a: seats.doc('a'), b: seats.doc('b') };
    const previousSeatRef = guestSeat && activeStageId !== stageId
      ? guestDb.collection('shapeStageSeats').doc(activeStageId).collection('seats').doc(guestSeat)
      : null;
    return guestDb.runTransaction(async (transaction) => {
      const [seatA, seatB, previousSeat] = await Promise.all([
        transaction.get(seatRefs.a),
        transaction.get(seatRefs.b),
        previousSeatRef ? transaction.get(previousSeatRef) : Promise.resolve(null)
      ]);
      const side = chooseGuestSeat({
        a: seatA.exists ? seatA.data() : null,
        b: seatB.exists ? seatB.data() : null
      }, uid);
      if (!side) {
        const error = new Error('Both guest spots are occupied.');
        error.code = 'shape-stage/full';
        throw error;
      }
      const leaseExpiresAt = Math.min(guestExpiresAt, Date.now() + seatLeaseDurationMs);
      transaction.set(seatRefs[side], {
        uid,
        linkId: guestToken,
        expiresAt: firebase.firestore.Timestamp.fromMillis(leaseExpiresAt)
      });
      if (previousSeatRef && previousSeat?.exists && previousSeat.data().uid === uid) {
        transaction.delete(previousSeatRef);
      }
      return { side, leaseExpiresAt };
    });
  }
  async function createGuestLink() {
    if (!teacherMode || !teacherAuth.currentUser) return notify('Sign in as the teacher first.');
    if (!window.crypto?.getRandomValues) return notify('A secure browser is needed to create a guest link.');
    try {
      const bytes = new Uint8Array(32); window.crypto.getRandomValues(bytes);
      const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      const expiresAt = Date.now() + 60 * 60 * 1000;
      await teacherDb.collection('guestLinks').doc(token).set({
        stageId: 'shape-studio-all-stages', expiresAt: firebase.firestore.Timestamp.fromMillis(expiresAt),
        createdAt: firebase.firestore.FieldValue.serverTimestamp(), createdBy: teacherAuth.currentUser.uid
      });
      const url = new URL(location.href); url.search = '';
      url.searchParams.set('guest', token); url.searchParams.set('expires', String(expiresAt)); url.searchParams.set('all', '1');
      currentGuestLink = url.toString(); $('#guest-link-url').value = currentGuestLink; $('#guest-link-banner').hidden = false; drawQr(currentGuestLink);
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => { currentGuestLink = ''; $('#guest-link-banner').hidden = true; $('#qr-code').textContent = 'Link expired'; }, Math.max(0, expiresAt - Date.now()));
      notify('Guest link created for all 35 stages. Each stage can hold up to 2 guests for one hour.');
    } catch (error) { notify(`Could not create guest link: ${error.message}`); console.error('Guest link creation failed.', error); }
  }
  async function startGuestSession() {
    if (!/^[a-f0-9]{64}$/.test(guestToken) || guestExpiresAt <= Date.now() || (!genericGuestLink && !validStage(guestStage))) {
      showStageMessage('Guest link expired or invalid', 'Ask the teacher for a new one-hour link.');
      setStatus('Stage link expired', 'error'); return;
    }
    setStatus('Verifying guest link…', 'preview');
    try {
      if (!guestAuth.currentUser) await guestAuth.signInAnonymously();
      const user = guestAuth.currentUser;
      await guestDb.collection('guestSessions').doc(user.uid).set({
        linkId: guestToken, expiresAt: firebase.firestore.Timestamp.fromMillis(guestExpiresAt)
      });
      guestSessionReady = true;
      activeDb = guestDb;
      teacherMode = false;
      hideAccess();
      $('#expired-screen').hidden = true;
      $('#teacher-mode').hidden = true;
      $('#choose-stage').hidden = true;
      $('#create-guest-link').hidden = true;
      $('#guest-choose-stage').hidden = true;
      $('#leave-stage').hidden = true;
      $('#teacher-lock').hidden = true;
      $('#teacher-clear').hidden = true;
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => {
        if (itemUnsubscribe) itemUnsubscribe();
        if (lockUnsubscribe) lockUnsubscribe();
        if (seatUnsubscribe) seatUnsubscribe();
        stopGuestSeatHeartbeat();
        if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
        guestAuth.signOut().catch((error) => console.error('Could not sign out after Shape Studio link expiry.', error));
        activeDb = null; guestSeat = ''; guestSessionReady = false; activeSeatExpiries = []; items.clear(); drawStage();
        $('#stage-picker').hidden = true;
        $('#guest-choose-stage').hidden = true;
        $('#leave-stage').hidden = true;
        showStageMessage('Guest link expired', 'Ask the teacher for a new one-hour link.');
        setStatus('Stage link expired', 'error');
      }, guestExpiresAt - Date.now());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') renewGuestSeat();
      });
      renderStageGrid();
      if (genericGuestLink && !validStage(guestStage)) {
        $('#stage-picker').hidden = false;
        setStatus('Choose a stage to join', 'preview');
        refreshStageOccupancy();
      } else {
        $('#stage-picker').hidden = true;
        await joinGuestStage(guestStage);
      }
    } catch (error) {
      showStageMessage('Unable to verify guest link', error.code === 'permission-denied'
        ? 'This link may be invalid or expired. Ask the teacher for a fresh one.'
        : (error.message || 'Ask the teacher for a fresh one-hour link.'));
      setStatus('Could not verify guest link', 'error');
      console.error('Could not establish the shape-stage guest session.', error);
    }
  }
  async function joinGuestStage(number) {
    if (!guestSessionReady || !validStage(number) || (!genericGuestLink && number !== guestStage)) return;
    setStatus(`Joining Stage ${number}…`, 'preview');
    try {
      const { side, leaseExpiresAt } = await claimGuestSeat(guestAuth.currentUser.uid, stageIdFor(number));
      if (itemUnsubscribe) itemUnsubscribe();
      if (lockUnsubscribe) lockUnsubscribe();
      if (seatUnsubscribe) seatUnsubscribe();
      if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
      activeStageNumber = number;
      activeStageId = stageIdFor(number);
      guestSeat = side;
      activeSeatLeaseExpiresAt = leaseExpiresAt;
      activeDb = guestDb;
      locked = false;
      selectedId = '';
      activeSeatExpiries = [];
      items.clear();
      $('#stage-picker').hidden = true;
      $('#guest-choose-stage').hidden = !genericGuestLink;
      $('#leave-stage').hidden = false;
      $('#expired-screen').hidden = true;
      const url = new URL(location.href);
      if (genericGuestLink) url.searchParams.set('stage', String(number));
      history.replaceState({}, '', url);
      renderActiveStage();
      drawStage();
      centerCanvasOnStage();
      subscribeToActiveStage();
      startGuestSeatHeartbeat();
      setStatus(`Joined Stage ${number} · Guest ${side.toUpperCase()}`, 'ready');
    } catch (error) {
      if (genericGuestLink) {
        $('#stage-picker').hidden = false;
        $('#guest-choose-stage').hidden = false;
        renderStageGrid();
        refreshStageOccupancy();
      }
      if (error.code === 'shape-stage/full') {
        notify(`Stage ${number} is full (2/2 guests). Choose another stage or try again later.`);
        setStatus(`Stage ${number} is full · choose another`, 'error');
      } else {
        notify(`Could not join Stage ${number}: ${error.message}`);
        setStatus(`Could not join Stage ${number}`, 'error');
      }
      console.error(`Could not join Shape Studio Stage ${number}.`, error);
    }
  }
  function activateTeacher() {
    if (!teacherAuth?.currentUser || teacherAuth.currentUser.uid !== teacherUid) return;
    teacherMode = true; activeDb = teacherDb; hideAccess(); $('#expired-screen').hidden = true;
    $('#teacher-mode').textContent = 'Teacher mode on'; $('#teacher-mode').classList.add('is-active');
    $('#teacher-mode').setAttribute('aria-pressed', 'true');
    $('#teacher-mode').hidden = false;
    $('#choose-stage').hidden = false; $('#create-guest-link').hidden = false; $('#guest-choose-stage').hidden = true;
    $('#leave-stage').hidden = true;
    $('#stage-picker').hidden = false;
    $('#teacher-lock').hidden = false; $('#teacher-clear').hidden = false;
    $('#reset-guest-spots').hidden = false;
    renderActiveStage(); centerCanvasOnStage(); subscribeToActiveStage(); refreshStageOccupancy(); setStatus('Teacher connected', 'ready');
  }
  async function leaveStage() {
    if (!guestSeat || !guestAuth?.currentUser) return;
    const side = guestSeat;
    stopGuestSeatHeartbeat();
    try {
      await guestDb.collection('shapeStageSeats').doc(activeStageId).collection('seats').doc(side).delete();
    } catch (error) {
      startGuestSeatHeartbeat();
      notify(`Could not release Guest ${side.toUpperCase()}'s spot: ${error.message}`);
      return;
    }
    if (itemUnsubscribe) itemUnsubscribe();
    if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe();
    if (expiryTimer) clearTimeout(expiryTimer);
    if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
    stopGuestSeatHeartbeat();
    activeDb = null; guestSeat = ''; guestSessionReady = false; activeSeatExpiries = []; selectedId = ''; items.clear();
    activeSeatLeaseExpiresAt = 0;
    $('#leave-stage').hidden = true;
    $('#guest-choose-stage').hidden = true;
    drawStage();
    try {
      await guestAuth.signOut();
    } catch (error) {
      notify(`Your spot was released, but sign-out failed: ${error.message}`);
      console.error('Could not sign out after leaving the Shape Studio stage.', error);
    }
    showStageMessage('You left the stage', 'Your guest spot is free. Close this page, or reload the active link to rejoin.');
    setStatus('Guest spot released', 'ready');
  }
  function openLogin() { $('#teacher-error').hidden = true; $('#teacher-login').showModal(); $('#teacher-email').focus(); }
  function pointerDistance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function resetViewportGesture() {
    const points = Array.from(viewportPointers.entries()).slice(0, 2);
    if (!points.length) {
      viewportGesture = null;
      stageViewport.classList.remove('is-panning');
      return;
    }
    if (points.length === 1) {
      viewportGesture = {
        type: 'pan', pointerId: points[0][0], x: points[0][1].x, y: points[0][1].y,
        scrollLeft: stageViewport.scrollLeft, scrollTop: stageViewport.scrollTop
      };
      return;
    }
    const [a, b] = points.map((entry) => entry[1]);
    const rect = stageViewport.getBoundingClientRect();
    const centerX = (a.x + b.x) / 2;
    const centerY = (a.y + b.y) / 2;
    viewportGesture = {
      type: 'pinch',
      distance: Math.max(1, pointerDistance(a, b)),
      zoom: canvasZoom,
      worldX: (stageViewport.scrollLeft + centerX - rect.left) / canvasZoom,
      worldY: (stageViewport.scrollTop + centerY - rect.top) / canvasZoom
    };
  }
  stageViewport.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.stage-piece, .canvas-controls')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    stageViewport.setPointerCapture(event.pointerId);
    viewportPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (viewportPointers.size === 1) {
      viewportGesture = {
        type: 'pan', pointerId: event.pointerId, x: event.clientX, y: event.clientY,
        scrollLeft: stageViewport.scrollLeft, scrollTop: stageViewport.scrollTop
      };
    } else if (viewportPointers.size === 2) {
      resetViewportGesture();
    }
    stageViewport.classList.add('is-panning');
  });
  stageViewport.addEventListener('pointermove', (event) => {
    if (!viewportPointers.has(event.pointerId)) return;
    viewportPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (viewportPointers.size > 1 && viewportGesture?.type === 'pinch') {
      const points = Array.from(viewportPointers.values()).slice(0, 2);
      const centerX = (points[0].x + points[1].x) / 2;
      const centerY = (points[0].y + points[1].y) / 2;
      zoomCanvas(viewportGesture.zoom * pointerDistance(points[0], points[1]) / viewportGesture.distance,
        centerX, centerY, { x: viewportGesture.worldX, y: viewportGesture.worldY });
    } else if (viewportGesture?.type === 'pan' && viewportGesture.pointerId === event.pointerId) {
      stageViewport.scrollLeft = viewportGesture.scrollLeft - (event.clientX - viewportGesture.x);
      stageViewport.scrollTop = viewportGesture.scrollTop - (event.clientY - viewportGesture.y);
    }
  });
  const endViewportPointer = (event) => {
    viewportPointers.delete(event.pointerId);
    resetViewportGesture();
  };
  stageViewport.addEventListener('pointerup', endViewportPointer);
  stageViewport.addEventListener('pointercancel', endViewportPointer);
  stageViewport.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomCanvas(canvasZoom * (event.deltaY < 0 ? 1.1 : 0.9), event.clientX, event.clientY);
  }, { passive: false });

  $('#shape-smaller').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { width: Math.max(8, item.width - 2) }); });
  $('#shape-bigger').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { width: Math.min(36, item.width + 2) }); });
  $('#shape-left').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { rotation: (item.rotation - 15 + 360) % 360 }); });
  $('#shape-right').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { rotation: (item.rotation + 15) % 360 }); });
  $('#shape-delete').addEventListener('click', async () => {
    const item = items.get(selectedId); if (!item) return;
    try { await itemCollection().doc(item.id).delete(); selectedId = ''; } catch (error) { notify(`Could not delete shape: ${error.message}`); }
  });
  $('#shape-duplicate').addEventListener('click', async () => {
    const item = items.get(selectedId); if (!item) return;
    const user = teacherMode ? teacherAuth.currentUser : guestAuth.currentUser;
    try { const ref = await itemCollection().add({ name: item.name, shape: item.shape, fill: item.fill,
      src: window.shapeSvg(item.shape, item.fill), x: Math.min(itemMaxX(item), item.x + 1.5), y: Math.min(itemMaxY(item), item.y + 1.5),
      width: item.width, rotation: item.rotation || 0, authorId: user.uid, createdAt: firebase.firestore.FieldValue.serverTimestamp() }); selectedId = ref.id; }
    catch (error) { notify(`Could not duplicate shape: ${error.message}`); }
  });
  document.addEventListener('pointermove', (event) => {
    if (!dragging) return; const item = items.get(dragging.id); if (!item) return;
    const rect = stageViewport.getBoundingClientRect();
    const worldX = (event.clientX - rect.left + stageViewport.scrollLeft) / canvasZoom;
    const worldY = (event.clientY - rect.top + stageViewport.scrollTop) / canvasZoom;
    const width = shapeWidthPixels(item.width);
    item.x = clamp(((worldX - width / 2) / canvasWorldWidth) * 100, 0, itemMaxX(item));
    item.y = clamp(((worldY - width / 2) / canvasWorldHeight) * 100, 0, itemMaxY(item));
    const piece = stageCanvas.querySelector('.stage-piece.is-selected');
    if (piece) { piece.style.left = `${item.x}%`; piece.style.top = `${item.y}%`; }
  });
  document.addEventListener('pointerup', async () => {
    if (!dragging) return; const item = items.get(dragging.id); dragging = null;
    if (item) { try { await itemCollection().doc(item.id).update({ x: item.x, y: item.y }); } catch (error) { notify(`Could not move shape: ${error.message}`); } }
  });
  $('#teacher-mode').addEventListener('click', async () => {
    if (!teacherMode) return openLogin();
    await teacherAuth.signOut(); teacherMode = false; activeDb = null;
    if (itemUnsubscribe) itemUnsubscribe(); if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe(); if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
    guestSeat = ''; activeSeatExpiries = [];
    $('#teacher-mode').textContent = 'Teacher sign in'; $('#teacher-mode').classList.remove('is-active'); $('#teacher-mode').setAttribute('aria-pressed', 'false');
    guestSessionReady = false;
    $('#stage-picker').hidden = true;
    $('#choose-stage').hidden = true; $('#create-guest-link').hidden = true; $('#leave-stage').hidden = true;
    $('#guest-choose-stage').hidden = true;
    $('#teacher-lock').hidden = true; $('#teacher-clear').hidden = true;
    $('#reset-guest-spots').hidden = true;
    items.clear(); drawStage(); showAccess(); setStatus('Teacher signed out', 'preview');
  });
  $('#access-sign-in').addEventListener('click', openLogin);
  $('#cancel-login').addEventListener('click', () => $('#teacher-login').close());
  $('#toggle-email').addEventListener('click', () => {
    const input = $('#teacher-email'); const visible = input.type === 'password'; input.type = visible ? 'text' : 'password';
    $('#toggle-email').textContent = visible ? 'Hide' : 'Show'; $('#toggle-email').setAttribute('aria-pressed', String(visible));
  });
  $('#teacher-login-form').addEventListener('submit', async (event) => {
    event.preventDefault(); const submit = $('#submit-login'); const error = $('#teacher-error');
    submit.disabled = true; error.hidden = true;
    try {
      const credential = await teacherAuth.signInWithEmailAndPassword($('#teacher-email').value.trim(), $('#teacher-password').value);
      if (credential.user.uid !== teacherUid) { await teacherAuth.signOut(); throw new Error('That account does not have teacher access.'); }
      $('#teacher-password').value = ''; $('#teacher-login').close(); activateTeacher();
    } catch (err) {
      error.textContent = err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password'
        ? 'Email or password is incorrect.' : err.message;
      error.hidden = false;
    } finally { submit.disabled = false; }
  });
  $('#choose-stage').addEventListener('click', () => {
    $('#stage-picker').hidden = !$('#stage-picker').hidden;
    renderStageGrid();
    if (!$('#stage-picker').hidden) refreshStageOccupancy();
  });
  $('#guest-choose-stage').addEventListener('click', () => {
    $('#stage-picker').hidden = !$('#stage-picker').hidden;
    renderStageGrid();
    if (!$('#stage-picker').hidden) refreshStageOccupancy();
  });
  $('#refresh-stage-counts').addEventListener('click', refreshStageOccupancy);
  $('#zoom-in').addEventListener('click', () => {
    const rect = stageViewport.getBoundingClientRect();
    zoomCanvas(canvasZoom * 1.2, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  $('#zoom-out').addEventListener('click', () => {
    const rect = stageViewport.getBoundingClientRect();
    zoomCanvas(canvasZoom / 1.2, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  $('#zoom-reset').addEventListener('click', () => {
    canvasZoom = defaultCanvasZoom;
    configureCanvasSize();
    centerCanvasOnStage();
  });
  $('#teacher-lock').addEventListener('click', async () => {
    if (!teacherMode) return;
    const nextLocked = !locked;
    try { await teacherDb.collection('settings').doc(activeStageId).set({ locked: nextLocked }, { merge: true }); locked = nextLocked; renderActiveStage(); drawStage(); notify(nextLocked ? 'This shape stage is locked.' : 'This shape stage is open.'); }
    catch (error) { notify(`Could not change the stage lock: ${error.message}`); }
  });
  $('#teacher-clear').addEventListener('click', clearCurrentStage);
  $('#reset-guest-spots').addEventListener('click', resetGuestSpots);
  $('#leave-stage').addEventListener('click', leaveStage);
  $('#create-guest-link').addEventListener('click', createGuestLink);
  $('#copy-guest-link').addEventListener('click', async () => {
    if (!currentGuestLink) return notify('Create a stage link first.');
    try { await navigator.clipboard.writeText(currentGuestLink); notify('Stage link copied.'); }
    catch { $('#guest-link-url').focus(); $('#guest-link-url').select(); document.execCommand('copy'); notify('Stage link copied.'); }
  });

  async function start() {
    configureCanvasSize(); renderStageGrid(); renderActiveStage(); drawTray(); drawPalette();
    if (!['apiKey', 'authDomain', 'projectId', 'appId'].every((key) => firebaseConfig[key])) { setStatus('Firebase configuration missing', 'error'); showAccess('Firebase configuration is missing.'); return; }
    try {
      guestApp = firebase.initializeApp(firebaseConfig, 'shape-studio-guest'); guestAuth = guestApp.auth(); guestDb = guestApp.firestore();
      teacherApp = firebase.initializeApp(firebaseConfig, 'shape-studio-teacher'); teacherAuth = teacherApp.auth(); teacherDb = teacherApp.firestore();
      setStatus('Checking stage access…', 'preview');
      if (isGuestLink) {
        if (!/^[a-f0-9]{64}$/.test(guestToken) || (!genericGuestLink && !validStage(guestStage)) || guestExpiresAt <= Date.now()) {
          showStageMessage('Stage link expired', 'Ask the teacher for a new one-hour link to this stage.');
          setStatus('Stage link expired', 'error'); return;
        }
        await startGuestSession(); return;
      }
      teacherAuth.onAuthStateChanged((user) => {
        if (user && user.uid === teacherUid) activateTeacher();
        else {
          showAccess();
          setStatus('Teacher sign-in required', 'preview');
        }
      });
    } catch (error) {
      setStatus('Could not start Shape Studio', 'error'); showAccess(error.message || 'Reload the page and try again.');
      console.error('Shape Studio initialization failed.', error);
    }
  }
  start();
})();
