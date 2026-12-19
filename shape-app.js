(() => {
  const $ = (selector) => document.querySelector(selector);
  const teacherUid = 'aJsMBdPE5oNrk7m3EwM9FwiIzhR2';
  const maxGuestsPerStage = 2;
  const firebaseConfig = window.FIREBASE_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const guestToken = params.get('guest') || '';
  const guestExpiresAt = Number(params.get('expires') || 0);
  const guestStage = Number(params.get('stage') || 0);
  const isGuestLink = Boolean(guestToken || guestExpiresAt);
  const stage = $('#stage');
  const tray = $('#card-tray');
  const palette = $('#color-palette');
  const status = $('#connection-status');
  const toast = $('.toast');
  let activeStageNumber = validStage(guestStage) ? guestStage : validStage(Number(params.get('stage'))) ? Number(params.get('stage')) : 1;
  let activeStageId = stageIdFor(activeStageNumber);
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
  let expiryTimer;
  let seatExpiryTimer;
  let currentGuestLink = '';
  let guestSeat = '';
  let activeSeatExpiries = [];

  function validStage(number) { return Number.isInteger(number) && number >= 1 && number <= 35; }
  function stageIdFor(number) { return number === 1 ? 'colors-shapes' : `shape-stage-${String(number).padStart(2, '0')}`; }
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
    for (let number = 1; number <= 35; number += 1) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'shape-stage-card';
      button.setAttribute('aria-current', String(number === activeStageNumber));
      const numberLabel = document.createElement('span'); numberLabel.className = 'shape-stage-number'; numberLabel.textContent = String(number);
      const title = document.createElement('span'); title.className = 'shape-stage-name'; title.textContent = `Stage ${number}`;
      button.append(numberLabel, title); button.addEventListener('click', () => selectStage(number)); grid.append(button);
    }
  }
  function drawStage() {
    stage.querySelectorAll('.stage-piece').forEach((piece) => piece.remove());
    const ordered = Array.from(items.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
    $('#stage-empty').hidden = ordered.length > 0;
    ordered.forEach((item) => {
      const piece = document.createElement('button'); piece.type = 'button';
      piece.className = `stage-piece shape-piece${item.id === selectedId ? ' is-selected' : ''}`;
      piece.style.left = `${item.x}%`; piece.style.top = `${item.y}%`; piece.style.width = `${item.width}%`;
      piece.setAttribute('aria-label', `${item.name}${item.id === selectedId ? ', selected' : ''}`);
      const image = document.createElement('img'); image.src = window.shapeSvg(item.shape, item.fill || '#3786e8');
      image.alt = item.name; image.draggable = false; image.style.transform = `rotate(${item.rotation || 0}deg)`;
      piece.append(image);
      piece.addEventListener('pointerdown', (event) => {
        event.preventDefault(); selectedId = item.id;
        if (teacherMode || (!locked && guestSeat)) dragging = { id: item.id };
        drawStage(); updateTools();
      });
      stage.append(piece);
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
    $('#qr-label').textContent = `Stage ${activeStageNumber} · 2 guest spots`;
    $('#teacher-lock').textContent = locked ? 'Unlock stage' : 'Lock stage';
    renderStageGrid();
  }
  function selectStage(number) {
    if (!teacherMode || !validStage(number)) return;
    if (itemUnsubscribe) itemUnsubscribe();
    if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe();
    activeStageNumber = number; activeStageId = stageIdFor(number); selectedId = ''; locked = false; items.clear();
    activeSeatExpiries = []; guestSeat = '';
    $('#stage-picker').hidden = true; currentGuestLink = ''; $('#guest-link-banner').hidden = true;
    $('#qr-code').replaceChildren(document.createTextNode('No link')); $('#qr-panel').hidden = true;
    const url = new URL(location.href); url.searchParams.set('stage', String(number)); url.searchParams.delete('guest'); url.searchParams.delete('expires');
    history.replaceState({}, '', url); renderActiveStage(); drawStage(); subscribeToActiveStage();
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
    if (!activeDb || !user) return notify('Open this stage with a teacher sign-in or active stage link.');
    const side = items.size % 2 === 0 ? 0 : 1; const sideCount = Math.floor(items.size / 2);
    const item = { name: shape.name, shape: shape.shape, fill: selectedFill, src: window.shapeSvg(shape.shape, selectedFill),
      x: side === 0 ? 22 + (sideCount % 4) * 5 : 60 + (sideCount % 4) * 5,
      y: 24 + (Math.floor(sideCount / 4) % 4) * 10, width: 18, rotation: 0, authorId: user.uid,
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
  function drawQr(url) {
    const target = $('#qr-code'); target.replaceChildren();
    $('#qr-panel').hidden = false;
    if (typeof window.QRCode !== 'function') { target.textContent = 'QR is unavailable'; return; }
    new window.QRCode(target, { text: url, width: 104, height: 104, colorDark: '#21352c', colorLight: '#fff', correctLevel: window.QRCode.CorrectLevel.M });
  }
  async function claimGuestSeat(uid) {
    const seats = guestDb.collection('shapeStageSeats').doc(activeStageId).collection('seats');
    const seatRefs = { a: seats.doc('a'), b: seats.doc('b') };
    return guestDb.runTransaction(async (transaction) => {
      const [seatA, seatB] = await Promise.all([transaction.get(seatRefs.a), transaction.get(seatRefs.b)]);
      const side = chooseGuestSeat({
        a: seatA.exists ? seatA.data() : null,
        b: seatB.exists ? seatB.data() : null
      }, uid);
      if (!side) {
        const error = new Error('Both guest spots are occupied.');
        error.code = 'shape-stage/full';
        throw error;
      }
      transaction.set(seatRefs[side], {
        uid,
        linkId: guestToken,
        expiresAt: firebase.firestore.Timestamp.fromMillis(guestExpiresAt)
      });
      return side;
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
        stageId: activeStageId, expiresAt: firebase.firestore.Timestamp.fromMillis(expiresAt),
        createdAt: firebase.firestore.FieldValue.serverTimestamp(), createdBy: teacherAuth.currentUser.uid
      });
      const url = new URL(location.href); url.search = '';
      url.searchParams.set('guest', token); url.searchParams.set('expires', String(expiresAt)); url.searchParams.set('stage', String(activeStageNumber));
      currentGuestLink = url.toString(); $('#guest-link-url').value = currentGuestLink; $('#guest-link-banner').hidden = false; drawQr(currentGuestLink);
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => { currentGuestLink = ''; $('#guest-link-banner').hidden = true; $('#qr-code').textContent = 'Link expired'; }, Math.max(0, expiresAt - Date.now()));
      notify(`Stage ${activeStageNumber} link created. Up to 2 guests can join until it expires in one hour.`);
    } catch (error) { notify(`Could not create guest link: ${error.message}`); console.error('Guest link creation failed.', error); }
  }
  async function startGuestSession() {
    if (!/^[a-f0-9]{64}$/.test(guestToken) || !validStage(guestStage) || guestStage !== Number(params.get('stage')) || guestExpiresAt <= Date.now()) {
      showStageMessage('Stage link expired', 'Ask the teacher for a new one-hour link to this stage.');
      setStatus('Stage link expired', 'error'); return;
    }
    activeStageNumber = guestStage; activeStageId = stageIdFor(guestStage); renderActiveStage();
    setStatus('Joining stage…', 'preview');
    try {
      if (!guestAuth.currentUser) await guestAuth.signInAnonymously();
      const user = guestAuth.currentUser;
      await guestDb.collection('guestSessions').doc(user.uid).set({
        linkId: guestToken, expiresAt: firebase.firestore.Timestamp.fromMillis(guestExpiresAt)
      });
      guestSeat = await claimGuestSeat(user.uid);
      activeDb = guestDb; teacherMode = false; hideAccess();
      $('#expired-screen').hidden = true;
      $('#choose-stage').hidden = true; $('#create-guest-link').hidden = true; $('#leave-stage').hidden = false;
      $('#teacher-lock').hidden = true; $('#teacher-clear').hidden = true;
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => {
        if (itemUnsubscribe) itemUnsubscribe();
        if (lockUnsubscribe) lockUnsubscribe();
        if (seatUnsubscribe) seatUnsubscribe();
        if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
        guestAuth.signOut().catch((error) => console.error('Could not sign out after Shape Studio link expiry.', error));
        activeDb = null; guestSeat = ''; activeSeatExpiries = []; items.clear(); drawStage();
        showStageMessage('Stage link expired', 'Ask the teacher for a new one-hour link to this stage.');
        setStatus('Stage link expired', 'error');
      }, guestExpiresAt - Date.now());
      subscribeToActiveStage();
    } catch (error) {
      if (error.code === 'shape-stage/full') {
        showStageMessage('Stage is full', 'Both guest spots are occupied. Reload this link after a guest leaves, or ask the teacher for a fresh link.');
        setStatus('Stage full · 2/2 guests', 'error');
      } else if (error.code === 'permission-denied') {
        showStageMessage('Unable to verify stage link', 'This link may be invalid or expired. Ask the teacher for a fresh one.');
        setStatus('Could not verify stage link', 'error');
      } else {
        showAccess(error.message || 'Could not join the stage. Ask the teacher for a fresh link.');
        setStatus('Could not join stage', 'error');
      }
      console.error('Could not establish the shape-stage guest session.', error);
    }
  }
  function activateTeacher() {
    if (!teacherAuth?.currentUser || teacherAuth.currentUser.uid !== teacherUid) return;
    teacherMode = true; activeDb = teacherDb; hideAccess(); $('#expired-screen').hidden = true;
    $('#teacher-mode').textContent = 'Teacher mode on'; $('#teacher-mode').classList.add('is-active');
    $('#teacher-mode').setAttribute('aria-pressed', 'true');
    $('#choose-stage').hidden = false; $('#create-guest-link').hidden = false; $('#leave-stage').hidden = true;
    $('#teacher-lock').hidden = false; $('#teacher-clear').hidden = false;
    renderActiveStage(); subscribeToActiveStage(); setStatus('Teacher connected', 'ready');
  }
  async function leaveStage() {
    if (!guestSeat || !guestAuth?.currentUser) return;
    const side = guestSeat;
    try {
      await guestDb.collection('shapeStageSeats').doc(activeStageId).collection('seats').doc(side).delete();
    } catch (error) {
      notify(`Could not release Guest ${side.toUpperCase()}'s spot: ${error.message}`);
      return;
    }
    if (itemUnsubscribe) itemUnsubscribe();
    if (lockUnsubscribe) lockUnsubscribe();
    if (seatUnsubscribe) seatUnsubscribe();
    if (expiryTimer) clearTimeout(expiryTimer);
    if (seatExpiryTimer) clearTimeout(seatExpiryTimer);
    activeDb = null; guestSeat = ''; activeSeatExpiries = []; selectedId = ''; items.clear();
    $('#leave-stage').hidden = true;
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
      src: window.shapeSvg(item.shape, item.fill), x: Math.min(82, item.x + 5), y: Math.min(82, item.y + 5),
      width: item.width, rotation: item.rotation || 0, authorId: user.uid, createdAt: firebase.firestore.FieldValue.serverTimestamp() }); selectedId = ref.id; }
    catch (error) { notify(`Could not duplicate shape: ${error.message}`); }
  });
  document.addEventListener('pointermove', (event) => {
    if (!dragging) return; const item = items.get(dragging.id); if (!item) return;
    const rect = stage.getBoundingClientRect();
    item.x = Math.max(0, Math.min(100 - item.width, ((event.clientX - rect.left) / rect.width) * 100 - item.width / 2));
    item.y = Math.max(0, Math.min(92, ((event.clientY - rect.top) / rect.height) * 100 - 4));
    const piece = stage.querySelector('.stage-piece.is-selected'); if (piece) { piece.style.left = `${item.x}%`; piece.style.top = `${item.y}%`; }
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
    $('#choose-stage').hidden = true; $('#create-guest-link').hidden = true; $('#leave-stage').hidden = true;
    $('#teacher-lock').hidden = true; $('#teacher-clear').hidden = true;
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
  $('#choose-stage').addEventListener('click', () => { $('#stage-picker').hidden = !$('#stage-picker').hidden; renderStageGrid(); });
  $('#teacher-lock').addEventListener('click', async () => {
    if (!teacherMode) return;
    const nextLocked = !locked;
    try { await teacherDb.collection('settings').doc(activeStageId).set({ locked: nextLocked }, { merge: true }); locked = nextLocked; renderActiveStage(); drawStage(); notify(nextLocked ? 'This shape stage is locked.' : 'This shape stage is open.'); }
    catch (error) { notify(`Could not change the stage lock: ${error.message}`); }
  });
  $('#teacher-clear').addEventListener('click', clearCurrentStage);
  $('#leave-stage').addEventListener('click', leaveStage);
  $('#create-guest-link').addEventListener('click', createGuestLink);
  $('#copy-guest-link').addEventListener('click', async () => {
    if (!currentGuestLink) return notify('Create a stage link first.');
    try { await navigator.clipboard.writeText(currentGuestLink); notify('Stage link copied.'); }
    catch { $('#guest-link-url').focus(); $('#guest-link-url').select(); document.execCommand('copy'); notify('Stage link copied.'); }
  });

  async function start() {
    renderStageGrid(); renderActiveStage(); drawTray(); drawPalette();
    if (!['apiKey', 'authDomain', 'projectId', 'appId'].every((key) => firebaseConfig[key])) { setStatus('Firebase configuration missing', 'error'); showAccess('Firebase configuration is missing.'); return; }
    try {
      guestApp = firebase.initializeApp(firebaseConfig, 'shape-studio-guest'); guestAuth = guestApp.auth(); guestDb = guestApp.firestore();
      teacherApp = firebase.initializeApp(firebaseConfig, 'shape-studio-teacher'); teacherAuth = teacherApp.auth(); teacherDb = teacherApp.firestore();
      setStatus('Checking stage access…', 'preview');
      if (isGuestLink) {
        if (!/^[a-f0-9]{64}$/.test(guestToken) || !validStage(guestStage) || guestExpiresAt <= Date.now()) {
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
