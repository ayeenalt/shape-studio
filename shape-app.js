(() => {
  const $ = (selector) => document.querySelector(selector);
  const firebaseConfig = window.FIREBASE_CONFIG || {};
  const teacherUid = 'aJsMBdPE5oNrk7m3EwM9FwiIzhR2';
  const stageId = 'colors-shapes';
  const stage = $('#stage');
  const tray = $('#card-tray');
  const palette = $('#color-palette');
  const status = $('#connection-status');
  const toast = $('.toast');
  let app;
  let guestAuth;
  let teacherApp;
  let teacherAuth;
  let db;
  let teacherDb;
  let items = new Map();
  let selectedId = '';
  let selectedFill = window.SHAPE_COLORS[0].value;
  let locked = false;
  let teacherMode = false;
  let dragging = null;
  let toastTimer;
  let itemUnsubscribe;

  function notify(message) {
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 3600);
  }

  function setStatus(message, state = 'ready') {
    status.textContent = message;
    status.dataset.state = state;
  }

  function drawTray() {
    tray.replaceChildren();
    window.CARD_CATALOG.forEach((shape) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'picture-choice shape-choice';
      const image = document.createElement('img');
      image.src = window.shapeSvg(shape.shape, selectedFill);
      image.alt = '';
      const label = document.createElement('span');
      label.textContent = shape.name;
      button.append(image, label);
      button.addEventListener('click', () => addShape(shape));
      tray.append(button);
    });
  }

  function drawPalette() {
    palette.replaceChildren();
    window.SHAPE_COLORS.forEach((color) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'color-choice';
      button.style.backgroundColor = color.value;
      button.title = color.name;
      button.setAttribute('aria-label', color.name);
      button.setAttribute('aria-pressed', String(selectedFill === color.value));
      button.addEventListener('click', () => {
        selectedFill = color.value;
        const selected = items.get(selectedId);
        if (selected) saveItem(selected.id, { fill: color.value, src: window.shapeSvg(selected.shape, color.value) });
        drawPalette();
        drawTray();
      });
      palette.append(button);
    });
  }

  function drawStage() {
    stage.querySelectorAll('.stage-piece').forEach((piece) => piece.remove());
    const ordered = Array.from(items.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
    $('#stage-empty').hidden = ordered.length > 0;
    ordered.forEach((item) => {
      const piece = document.createElement('button');
      piece.type = 'button';
      piece.className = `stage-piece shape-piece${item.id === selectedId ? ' is-selected' : ''}`;
      piece.style.left = `${item.x}%`;
      piece.style.top = `${item.y}%`;
      piece.style.width = `${item.width}%`;
      piece.setAttribute('aria-label', `${item.name}${item.id === selectedId ? ', selected' : ''}`);
      const image = document.createElement('img');
      image.src = window.shapeSvg(item.shape, item.fill || '#3786e8');
      image.alt = item.name;
      image.draggable = false;
      image.style.transform = `rotate(${item.rotation || 0}deg)`;
      piece.append(image);
      piece.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        selectedId = item.id;
        if (!locked && (teacherMode || item.authorId === guestAuth.currentUser?.uid)) {
          dragging = { id: item.id, pointerId: event.pointerId };
        }
        drawStage();
        updateTools();
      });
      stage.append(piece);
    });
    updateTools();
  }

  function updateTools() {
    const selected = items.get(selectedId);
    const editable = Boolean(selected && (!locked && (teacherMode || selected.authorId === guestAuth?.currentUser?.uid) || teacherMode));
    ['shape-smaller', 'shape-bigger', 'shape-left', 'shape-right', 'shape-duplicate', 'shape-delete']
      .forEach((id) => { $(`#${id}`).disabled = !editable; });
  }

  async function addShape(shape) {
    const user = guestAuth?.currentUser;
    if (!db || !user) return notify('Still connecting. Try again in a moment.');
    const side = items.size % 2 === 0 ? 0 : 1;
    const sideCount = Math.floor(items.size / 2);
    const item = {
      name: shape.name, shape: shape.shape, fill: selectedFill,
      src: window.shapeSvg(shape.shape, selectedFill),
      x: side === 0 ? 22 + (sideCount % 4) * 5 : 60 + (sideCount % 4) * 5,
      y: 24 + (Math.floor(sideCount / 4) % 4) * 10,
      width: 18, rotation: 0, authorId: user.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    try {
      const reference = await db.collection('stages').doc(stageId).collection('items').add(item);
      selectedId = reference.id;
    } catch (error) {
      notify(`Could not add shape: ${error.message}`);
      console.error('Could not add shape.', error);
    }
  }

  function itemCollection() {
    return teacherMode && teacherDb ? teacherDb.collection('stages').doc(stageId).collection('items')
      : db.collection('stages').doc(stageId).collection('items');
  }

  async function saveItem(id, changes) {
    try {
      await itemCollection().doc(id).update(changes);
      const item = items.get(id);
      if (item) Object.assign(item, changes);
      drawStage();
    } catch (error) {
      notify(`Could not save shape: ${error.message}`);
    }
  }

  async function withTeacherAuth(action) {
    if (!teacherAuth?.currentUser || teacherAuth.currentUser.uid !== teacherUid) {
      const email = prompt('Teacher email');
      if (!email) return;
      const password = prompt('Teacher password');
      if (!password) return;
      try {
        await teacherAuth.signInWithEmailAndPassword(email.trim(), password);
      } catch (error) {
        notify(error.code === 'auth/invalid-credential' || error.code === 'auth/wrong-password'
          ? 'Teacher sign-in failed. Check the email and password.' : `Teacher sign-in failed: ${error.message}`);
        return;
      }
      if (teacherAuth.currentUser.uid !== teacherUid) {
        await teacherAuth.signOut();
        notify('That account does not have teacher access.');
        return;
      }
    }
    await action();
  }

  $('#shape-smaller').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { width: Math.max(8, item.width - 2) }); });
  $('#shape-bigger').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { width: Math.min(36, item.width + 2) }); });
  $('#shape-left').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { rotation: ((item.rotation - 15 + 360) % 360) }); });
  $('#shape-right').addEventListener('click', () => { const item = items.get(selectedId); if (item) saveItem(item.id, { rotation: ((item.rotation + 15) % 360) }); });
  $('#shape-delete').addEventListener('click', async () => {
    const item = items.get(selectedId); if (!item) return;
    try { await itemCollection().doc(item.id).delete(); selectedId = ''; }
    catch (error) { notify(`Could not delete shape: ${error.message}`); }
  });
  $('#shape-duplicate').addEventListener('click', async () => {
    const item = items.get(selectedId); if (!item) return;
    try {
      const ref = await itemCollection().add({ name: item.name, shape: item.shape, fill: item.fill,
        src: window.shapeSvg(item.shape, item.fill), x: Math.min(82, item.x + 5), y: Math.min(82, item.y + 5),
        width: item.width, rotation: item.rotation || 0, authorId: teacherMode ? teacherUid : guestAuth.currentUser.uid,
        createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      selectedId = ref.id;
    } catch (error) { notify(`Could not duplicate shape: ${error.message}`); }
  });

  document.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const item = items.get(dragging.id);
    if (!item) return;
    const rect = stage.getBoundingClientRect();
    item.x = Math.max(0, Math.min(100 - item.width, ((event.clientX - rect.left) / rect.width) * 100 - item.width / 2));
    item.y = Math.max(0, Math.min(92, ((event.clientY - rect.top) / rect.height) * 100 - 4));
    const piece = stage.querySelector('.stage-piece.is-selected');
    if (piece) { piece.style.left = `${item.x}%`; piece.style.top = `${item.y}%`; }
  });
  document.addEventListener('pointerup', async () => {
    if (!dragging) return;
    const item = items.get(dragging.id);
    dragging = null;
    if (item) {
      try { await itemCollection().doc(item.id).update({ x: item.x, y: item.y }); }
      catch (error) { notify(`Could not move shape: ${error.message}`); }
    }
  });

  $('#teacher-mode').addEventListener('click', async () => {
    if (teacherMode) {
      await teacherAuth.signOut(); teacherMode = false;
      $('#teacher-mode').textContent = 'Teacher mode';
      $('#teacher-mode').setAttribute('aria-pressed', 'false');
      drawStage(); return;
    }
    await withTeacherAuth(async () => {
      teacherMode = true;
      $('#teacher-mode').textContent = 'Exit teacher mode';
      $('#teacher-mode').setAttribute('aria-pressed', 'true');
      drawStage();
      notify('Teacher mode is on. You can edit every shape.');
    });
  });
  $('#teacher-lock').addEventListener('click', () => withTeacherAuth(async () => {
    try {
      locked = !locked;
      await teacherDb.collection('settings').doc(stageId).set({ locked }, { merge: true });
      $('#teacher-lock').textContent = locked ? 'Unlock stage' : 'Lock stage';
      notify(locked ? 'Shapes are locked for students.' : 'Shapes are unlocked.');
      drawStage();
    } catch (error) { locked = !locked; notify(`Could not change the lock: ${error.message}`); }
  }));
  $('#teacher-clear').addEventListener('click', () => withTeacherAuth(async () => {
    if (!confirm('Clear all shapes from Shape Studio? This will not affect your 35-stage Picture Stage.')) return;
    try {
      const collection = teacherDb.collection('stages').doc(stageId).collection('items');
      let snapshot = await collection.limit(450).get();
      while (!snapshot.empty) {
        const batch = teacherDb.batch();
        snapshot.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
        snapshot = await collection.limit(450).get();
      }
      notify('Shape Studio cleared.');
    } catch (error) { notify(`Could not clear Shape Studio: ${error.message}`); }
  }));

  async function start() {
    if (!['apiKey', 'authDomain', 'projectId', 'appId'].every((key) => firebaseConfig[key])) {
      setStatus('Firebase configuration missing', 'error'); return;
    }
    try {
      app = firebase.initializeApp(firebaseConfig, 'shape-studio');
      guestAuth = app.auth();
      db = app.firestore();
      teacherApp = firebase.apps.find((candidate) => candidate.name === 'shape-studio-teacher')
        || firebase.initializeApp(firebaseConfig, 'shape-studio-teacher');
      teacherAuth = teacherApp.auth();
      teacherDb = teacherApp.firestore();
      setStatus('Connecting…', 'preview');
      guestAuth.onAuthStateChanged(async (user) => {
        if (!user) {
          try { await guestAuth.signInAnonymously(); }
          catch (error) { setStatus('Could not connect', 'error'); notify(`Student sign-in failed: ${error.message}`); }
          return;
        }
        if (itemUnsubscribe) itemUnsubscribe();
        itemUnsubscribe = db.collection('stages').doc(stageId).collection('items').onSnapshot((snapshot) => {
          items = new Map(snapshot.docs.map((doc) => {
            const data = doc.data();
            return [doc.id, { id: doc.id, name: data.name, shape: data.shape || 'circle', fill: data.fill || '#3786e8',
              x: data.x, y: data.y, width: data.width, rotation: data.rotation || 0, authorId: data.authorId,
              createdAtMs: data.createdAt?.toMillis?.() || 0 }];
          }));
          if (selectedId && !items.has(selectedId)) selectedId = '';
          drawStage();
          setStatus('Connected · shapes save automatically', 'ready');
        }, (error) => {
          setStatus('Could not load shapes', 'error');
          notify(`Firestore error: ${error.message}`);
          console.error('Shape stage could not load.', error);
        });
      });
      db.collection('settings').doc(stageId).onSnapshot((doc) => {
        locked = doc.exists && doc.data().locked === true;
        $('#teacher-lock').textContent = locked ? 'Unlock stage' : 'Lock stage';
        drawStage();
      }, (error) => console.error('Could not read Shape Studio lock.', error));
    } catch (error) {
      setStatus('Could not start Shape Studio', 'error');
      notify(error.message || 'Reload the page and try again.');
      console.error('Shape Studio initialization failed.', error);
    }
  }

  drawTray();
  drawPalette();
  start();
})();
