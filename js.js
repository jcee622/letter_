const DRAFT_KEY = 'open-when-letter-draft-v1';
const isRecipientPage = document.body.dataset.page === 'recipient';
let firebaseSdk = null;
let currentUser = null;
let unsubscribeLetters = null;
let unsubscribeLegacyLetters = null;
let legacyLetters = [];
let userLetters = [];
let archiveLetters = [];
let pendingPhotoFile = null;
let pendingAudioFile = null;
let mediaRecorder = null;
let recordingChunks = [];
const FIREBASE_PROJECT_ID = 'open-when-letters-a64ec';
const FIREBASE_API_KEY = 'AIzaSyC7vpHLps98cKuhHs6HCxX1QW9UalZhWAE';

function generateLetterId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }

  return `letter-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const letterForm = document.getElementById('letterForm');
const recipientInput = document.getElementById('recipientInput');
const letterInput = document.getElementById('letterInput');
const fromInput = document.getElementById('fromInput');
const occasionInput = document.getElementById('occasionInput');
const categoryInput = document.getElementById('categoryInput');
const themeInput = document.getElementById('themeInput');
const unlockAtInput = document.getElementById('unlockAtInput');
const photoInput = document.getElementById('photoInput');
const audioInput = document.getElementById('audioInput');
const recordButton = document.getElementById('recordButton');
const recordStatus = document.getElementById('recordStatus');
const draftStatus = document.getElementById('draftStatus');
const clearDraftButton = document.getElementById('clearDraftButton');
const letterSearch = document.getElementById('letterSearch');
const categoryFilter = document.getElementById('categoryFilter');
const lettersGrid = document.getElementById('lettersGrid');
const storageStatus = document.getElementById('storageStatus');
const recipientPageLink = document.getElementById('recipientPageLink');
const authStatus = document.getElementById('authStatus');
const authError = document.getElementById('authError');
const accountEmail = document.getElementById('accountEmail');
const signInButton = document.getElementById('signInButton');
const signOutButton = document.getElementById('signOutButton');
const recipientTitle = document.getElementById('recipientTitle');
const recipientSubtitle = document.getElementById('recipientSubtitle');

function resizeMessageBox() {
  if (!letterInput) return;

  letterInput.style.height = 'auto';
  letterInput.style.height = `${letterInput.scrollHeight}px`;
}

function normalizeLetters(list) {
  return list.map((letter) => ({
    ...letter,
    id: letter.id || generateLetterId(),
    recipient: letter.recipient || 'My Boss',
    sender: letter.sender || 'Your person',
    occasion: letter.occasion || 'Open when',
    message: letter.message || 'I love you more than words could ever say.',
    category: letter.category || 'General',
    theme: letter.theme || 'romantic',
    unlockAt: letter.unlockAt || '',
    photoUrl: letter.photoUrl || '',
    audioUrl: letter.audioUrl || ''
  }));
}

async function getSharedLetter() {
  const encodedLetter = new URLSearchParams(window.location.search).get('letter');

  if (!encodedLetter) return null;

  try {
    const decodedLetter = /^[{\[]/.test(encodedLetter.trim())
      ? encodedLetter
      : await decompressText(encodedLetter);
    const parsedLetter = JSON.parse(decodedLetter);
    const letter = Array.isArray(parsedLetter)
      ? {
          recipient: parsedLetter[0],
          sender: parsedLetter[1],
          occasion: parsedLetter[2],
          message: parsedLetter[3],
          category: parsedLetter[4],
          theme: parsedLetter[5],
          unlockAt: parsedLetter[6],
          photoUrl: parsedLetter[7],
          audioUrl: parsedLetter[8],
          id: parsedLetter[9]
        }
      : parsedLetter;

    return normalizeLetters([letter])[0];
  } catch (error) {
    console.warn('Could not read shared letter:', error);
    return null;
  }
}

async function compressText(text) {
  if (!('CompressionStream' in window)) return text;

  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getShareUrl(letter) {
  const sharePath = window.location.pathname.replace(/[^/]*$/, 'recipient.html');
  const compactLetter = [
    letter.recipient,
    letter.sender,
    letter.occasion,
    letter.message,
    letter.category,
    letter.theme,
    letter.unlockAt,
    letter.photoUrl,
    letter.audioUrl,
    letter.id
  ];
  const compressedLetter = await compressText(JSON.stringify(compactLetter));
  return `${window.location.origin}${sharePath}?letter=${encodeURIComponent(compressedLetter)}`;
}

async function decompressText(encodedText) {
  if (!('DecompressionStream' in window)) return encodedText;

  const binary = atob(encodedText.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).text();
}

async function getSharedLetters() {
  const encodedLetters = new URLSearchParams(window.location.search).get('letters');

  if (!encodedLetters) return null;

  try {
    const decodedLetters = encodedLetters.trim().startsWith('[')
      ? encodedLetters
      : await decompressText(encodedLetters);
    const parsed = JSON.parse(decodedLetters);
    if (!Array.isArray(parsed)) return null;

    return normalizeLetters(parsed.map((letter) => {
      if (Array.isArray(letter)) {
        return {
          recipient: letter[0],
          sender: letter[1],
          occasion: letter[2],
          message: letter[3],
          category: letter[4],
          theme: letter[5],
          unlockAt: letter[6],
          photoUrl: letter[7],
          audioUrl: letter[8],
          id: letter[9]
        };
      }

      return letter;
    }));
  } catch (error) {
    console.warn('Could not read shared letters:', error);
    return null;
  }
}

function saveDraft() {
  if (!letterForm) return;

  localStorage.setItem(DRAFT_KEY, JSON.stringify({
    recipient: recipientInput.value,
    message: letterInput.value,
    sender: fromInput.value,
    occasion: occasionInput.value,
    category: categoryInput.value,
    theme: themeInput.value,
    unlockAt: unlockAtInput.value
  }));

  if (draftStatus) draftStatus.textContent = 'Draft saved automatically.';
}

function restoreDraft() {
  if (!letterForm) return;

  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (!draft) return;

    recipientInput.value = draft.recipient && draft.recipient !== 'My Love'
      ? draft.recipient
      : 'Boss';
    letterInput.value = draft.message || '';
    fromInput.value = draft.sender || '';
    occasionInput.value = draft.occasion || '';
    categoryInput.value = draft.category || 'General';
    themeInput.value = draft.theme || 'romantic';
    unlockAtInput.value = draft.unlockAt || '';
    if (draftStatus) draftStatus.textContent = 'Draft restored.';
  } catch (error) {
    console.warn('Could not restore draft:', error);
  }

}

function clearDraft() {
  localStorage.removeItem(DRAFT_KEY);
  if (letterForm) letterForm.reset();
  if (recipientInput) recipientInput.value = 'Boss';
  if (categoryInput) categoryInput.value = 'General';
  if (themeInput) themeInput.value = 'romantic';
  if (draftStatus) draftStatus.textContent = 'Draft cleared.';
  pendingPhotoFile = null;
  pendingAudioFile = null;
  if (photoInput) photoInput.value = '';
  if (audioInput) audioInput.value = '';
  if (recordStatus) recordStatus.textContent = '';
  resizeMessageBox();
}

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function createParagraphs(text) {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function formatCountdown(unlockAt) {
  const milliseconds = unlockAt - Date.now();
  if (milliseconds <= 0) return '';

  const totalMinutes = Math.ceil(milliseconds / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function applyRecipientPresentation(letter) {
  if (!recipientTitle || !recipientSubtitle) return;

  const recipient = (letter.recipient || 'My Boss').trim() || 'My Boss';
  recipientTitle.textContent = `For ${recipient}`;
  recipientSubtitle.textContent = `A special collection made just for ${recipient}.`;
  document.title = `For ${recipient}`;
}

function bindLetterCard(card, letter) {
  const envelope = card.querySelector('.envelope');
  const copyLinkButton = card.querySelector('.copy-link');
  const paper = card.querySelector('.env-paper');
  const scheduleCountdown = card.querySelector('.schedule-countdown');
  let busy = false;
  let scheduleTimer = null;

  const updateSchedule = () => {
    if (!isRecipientPage || !letter.unlockAt) return;

    const unlockAt = new Date(letter.unlockAt).getTime();
    if (!Number.isFinite(unlockAt)) return;

    if (unlockAt <= Date.now()) {
      card.classList.remove('is-scheduled');
      envelope.setAttribute('aria-disabled', 'false');
      if (scheduleCountdown) scheduleCountdown.hidden = true;
      if (scheduleTimer) window.clearInterval(scheduleTimer);
      return;
    }

    card.classList.add('is-scheduled');
    envelope.setAttribute('aria-disabled', 'true');
    if (scheduleCountdown) {
      scheduleCountdown.hidden = false;
      scheduleCountdown.textContent = `Unlocks in ${formatCountdown(unlockAt)}`;
    }
  };

  if (isRecipientPage && letter.unlockAt) {
    updateSchedule();
    scheduleTimer = window.setInterval(updateSchedule, 60000);
  }

  const toggleCard = () => {
    if (card.classList.contains('is-scheduled')) return;
    const isOpen = card.classList.contains('is-open');

    document.querySelectorAll('.letter-card').forEach((item) => {
      item.classList.remove('is-open', 'is-front', 'was-front', 'unfolded');
      const itemEnvelope = item.querySelector('.envelope');
      if (itemEnvelope) itemEnvelope.setAttribute('aria-expanded', 'false');
    });

    if (!isOpen) {
      card.classList.add('is-open');
      envelope.setAttribute('aria-expanded', 'true');
    }
  };

  if (envelope) {
    envelope.addEventListener('click', (event) => {
      if (busy) return;

      if (card.classList.contains('is-front')) {
        busy = true;
        card.classList.remove('unfolded');
        const sectionCount = card.querySelectorAll('.panel').length;
        setTimeout(() => {
          card.classList.replace('is-front', 'was-front');
          busy = false;
        }, sectionCount > 1 ? 350 : 0);
      } else if (card.classList.contains('is-open') && paper.contains(event.target)) {
        busy = true;
        card.classList.remove('was-front');
        card.classList.add('is-front');
        const sectionCount = card.querySelectorAll('.panel').length;
        const unfoldTime = sectionCount > 1 ? (sectionCount - 2) * 300 + 350 : 0;
        setTimeout(() => {
          card.classList.add('unfolded');
          setTimeout(() => {
            busy = false;
          }, unfoldTime);
        }, 900);
      } else {
        card.classList.remove('was-front');
        toggleCard();
      }
    });

    envelope.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        envelope.click();
      }
    });
  }

  card.querySelectorAll('.reaction-button').forEach((button) => {
    const savedReaction = localStorage.getItem(`open-when-reaction-${letter.id}`);
    button.classList.toggle('is-selected', savedReaction === button.dataset.reaction);
    button.addEventListener('click', () => {
      const reaction = button.dataset.reaction;
      localStorage.setItem(`open-when-reaction-${letter.id}`, reaction);
      card.querySelectorAll('.reaction-button').forEach((item) => {
        item.classList.toggle('is-selected', item === button);
      });
      const reactionStatus = card.querySelector('.reaction-status');
      if (reactionStatus) reactionStatus.textContent = 'Your reaction was saved.';
    });
  });

  if (copyLinkButton) {
    copyLinkButton.addEventListener('click', async (event) => {
      event.stopPropagation();
      const shareUrl = await getShareUrl(letter);

      try {
        await navigator.clipboard.writeText(shareUrl);
        copyLinkButton.textContent = 'Copied!';
        setTimeout(() => {
          copyLinkButton.textContent = 'Copy Link';
        }, 1200);
      } catch (error) {
        copyLinkButton.textContent = 'Copy failed';
        setTimeout(() => {
          copyLinkButton.textContent = 'Copy Link';
        }, 1200);
      }
    });
  }
}

function buildFoldedLetter(card, letterText, letter) {
  const paper = card.querySelector('.env-paper');
  const panelHeight = 176;

  function makePanel(index) {
    const panel = document.createElement('span');
    panel.className = 'panel';
    panel.style.top = `${index * panelHeight}px`;
    panel.style.setProperty('--i', index);

    const text = document.createElement('span');
    text.className = 'text';
    text.style.top = `${22 - index * panelHeight}px`;
    text.textContent = `❤\n${letterText}`;

    panel.appendChild(text);
    if (index === 0) panel.insertAdjacentHTML('beforeend', getMediaMarkup(letter));
    paper.appendChild(panel);
    return text;
  }

  function getMediaMarkup(letter) {
    const photo = letter.photoUrl
      ? `<img class="letter-photo" src="${escapeHtml(letter.photoUrl)}" alt="Photo attached to this letter" />`
      : '';
    const audio = letter.audioUrl
      ? `<audio class="letter-audio" controls preload="metadata" src="${escapeHtml(letter.audioUrl)}"></audio>`
      : '';

    return `${photo}${audio}`;
  }

  const letterLength = makePanel(0).offsetHeight + 44;
  const sectionCount = Math.ceil(letterLength / panelHeight);
  for (let index = 1; index < sectionCount; index++) makePanel(index);

  paper.lastElementChild.style.setProperty(
    '--fit',
    `${Math.max(letterLength - (sectionCount - 1) * panelHeight, 44)}px`
  );
  card.classList.toggle('folded-letter', sectionCount > 1);
}

function getLetterText(letter) {
  const recipient = (letter.recipient || 'Boss').trim() || 'Boss';
  const sender = (letter.sender || 'Your person').trim() || 'Your person';
  const message = (letter.message || 'I love you more than words could ever say.').trim()
    || 'I love you more than words could ever say.';

  return `My dearest ${recipient},\n\n${message}\n\nWith all my love,\n${sender}`;
}

function buildLetterCard(letter) {
  const card = document.createElement('article');
  card.className = 'letter-card';
  card.dataset.letterId = letter.id;

  const safeRecipient = (letter.recipient || 'Boss').trim() || 'Boss';
  const safeSender = (letter.sender || 'Your person').trim() || 'Your person';
  const safeOccasion = (letter.occasion || 'Open when').trim() || 'Open when';
  const safeMessage = (letter.message || 'I love you more than words could ever say.').trim() || 'I love you more than words could ever say.';

  card.classList.add(`theme-${letter.theme || 'romantic'}`);
  card.dataset.unlockAt = letter.unlockAt || '';

  const reactionMarkup = isRecipientPage
    ? `<div class="reaction-actions" aria-label="React to this letter">
        <button type="button" class="reaction-button" data-reaction="Loved this">Loved this</button>
        <button type="button" class="reaction-button" data-reaction="Made me smile">Made me smile</button>
        <button type="button" class="reaction-button" data-reaction="Thank you">Thank you</button>
        <span class="reaction-status" aria-live="polite"></span>
      </div>`
    : '';
  const actionMarkup = `<div class="card-actions">
    ${reactionMarkup}
    <button type="button" class="copy-link" data-letter-id="${escapeHtml(letter.id)}">Copy Link</button>
  </div>`;

  card.innerHTML = `
    <div class="envelope" role="button" tabindex="0" aria-label="Open or close the envelope" aria-expanded="false">
      <span class="env-back"></span>
      <span class="env-paper"></span>
      <span class="env-pocket"></span>
      <span class="env-flap"></span>
      <span class="seal">❤</span>
      <span class="open-label">
        <span>${escapeHtml(safeOccasion)} · ${escapeHtml(safeRecipient)}</span>
        <span class="schedule-countdown" hidden></span>
      </span>
    </div>

    ${actionMarkup}
  `;

  bindLetterCard(card, letter);
  return card;
}

function renderLetterCards(letters, updateArchive = true) {
  if (updateArchive) archiveLetters = normalizeLetters(letters);
  lettersGrid.innerHTML = '';

  letters.forEach((letter) => {
    const card = buildLetterCard(letter);
    lettersGrid.appendChild(card);
    buildFoldedLetter(card, getLetterText(letter), letter);
  });
}

function applyArchiveFilters() {
  if (!letterSearch || !categoryFilter) return;

  const query = letterSearch.value.trim().toLowerCase();
  const category = categoryFilter.value;
  const filtered = archiveLetters.filter((letter) => {
    const matchesCategory = !category || letter.category === category;
    const searchable = [
      letter.recipient,
      letter.sender,
      letter.occasion,
      letter.message,
      letter.category
    ].join(' ').toLowerCase();

    return matchesCategory && (!query || searchable.includes(query));
  });

  renderLetterCards(filtered, false);
}

function setAuthError(message) {
  if (!authError) return;
  authError.textContent = message;
  authError.hidden = !message;
}

function setAuthStatus(message) {
  if (authStatus) authStatus.textContent = message;
}

function showGridMessage(message) {
  lettersGrid.innerHTML = `<p class="storage-status">${escapeHtml(message)}</p>`;
}

function lettersCollection() {
  if (!currentUser) throw new Error('Sign in to load your letters.');
  return firebaseSdk.collection(firebaseSdk.db, 'users', currentUser.uid, 'letters');
}

function legacyLettersCollection() {
  return firebaseSdk.collection(firebaseSdk.db, 'letters');
}

function mergeSavedLetters() {
  const lettersById = new Map();
  [...legacyLetters, ...userLetters].forEach((letter) => {
    lettersById.set(letter.id, letter);
  });

  const letters = sortLetters([...lettersById.values()]);
  if (!letters.length) {
    showGridMessage('No letters yet.');
  } else {
    renderLetterCards(normalizeLetters(letters));
  }

  function parseFirestoreValue(value) {
    if (!value) return '';
    if ('stringValue' in value) return value.stringValue;
    if ('integerValue' in value) return Number(value.integerValue);
    if ('doubleValue' in value) return Number(value.doubleValue);
    if ('booleanValue' in value) return value.booleanValue;
    if ('timestampValue' in value) return value.timestampValue;
    if ('arrayValue' in value) {
      return (value.arrayValue.values || []).map(parseFirestoreValue);
    }
    if ('mapValue' in value) {
      return Object.fromEntries(
        Object.entries(value.mapValue.fields || {}).map(([key, item]) => [
          key,
          parseFirestoreValue(item)
        ])
      );
    }
    return '';
  }

  async function loadLegacyLettersViaRest() {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/letters?key=${FIREBASE_API_KEY}`;

    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Firestore returned ${response.status}.`);
      }

      const data = await response.json();
      legacyLetters = (data.documents || []).map((document) => {
        const letter = Object.fromEntries(
          Object.entries(document.fields || {}).map(([key, value]) => [
            key,
            parseFirestoreValue(value)
          ])
        );
        letter.id = document.name.split('/').pop();
        return letter;
      });
      mergeSavedLetters();
    } catch (error) {
      console.error('Could not load existing letters through the REST fallback:', error);
      setAuthError(`Firebase error: ${error.message}`);
    }
  }

  if (storageStatus) {
    storageStatus.textContent = 'Letters are saved online and shown on the recipient page.';
  }
}

function sortLetters(letters) {
  return letters.sort((a, b) => {
    const aTime = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const bTime = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return bTime - aTime;
  });
}

function startLettersListener() {
  if (!currentUser) {
    showGridMessage('Sign in to load your letters.');
    return;
  }
  if (unsubscribeLetters) unsubscribeLetters();

  unsubscribeLetters = firebaseSdk.onSnapshot(lettersCollection(), (snapshot) => {
    userLetters = snapshot.docs.map((item) => ({
      ...item.data(),
      id: item.id
    }));
    mergeSavedLetters();
  }, (error) => {
    console.error('Could not load letters:', error);
    showGridMessage('The letters could not be loaded right now.');
    setAuthError(`Firebase error: ${error.message}`);
  });
}

function startLegacyLettersListener() {
  if (unsubscribeLegacyLetters) unsubscribeLegacyLetters();

  unsubscribeLegacyLetters = firebaseSdk.onSnapshot(legacyLettersCollection(), (snapshot) => {
    legacyLetters = snapshot.docs.map((item) => ({
      ...item.data(),
      id: item.id
    }));
    mergeSavedLetters();
  }, (error) => {
    console.error('Could not load existing letters:', error);
    setAuthError(`Firebase error: ${error.message}`);
    loadLegacyLettersViaRest();
  });

  loadLegacyLettersViaRest();
}

function setupAuth() {
  if (signInButton) signInButton.disabled = false;

  firebaseSdk.onAuthStateChanged(firebaseSdk.auth, (user) => {
    currentUser = user;
    if (signInButton) signInButton.hidden = Boolean(user);
    if (signOutButton) signOutButton.hidden = !user;
    if (accountEmail) {
      accountEmail.hidden = !user;
      accountEmail.textContent = user ? user.email : '';
    }
    setAuthStatus(user
      ? `Signed in as ${user.email}. You can add new letters.`
      : 'Sign in with Google to add new letters.');
    if (user) {
      startLettersListener();
    } else {
      if (unsubscribeLetters) unsubscribeLetters();
      unsubscribeLetters = null;
      userLetters = [];
      mergeSavedLetters();
    }
  }, (error) => {
    setAuthStatus('Firebase authentication could not be initialized.');
    setAuthError(error.message);
  });
}

async function uploadMedia(file, letterId) {
  if (!file) return '';
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Media files must be smaller than 8 MB.');
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-');
  const path = `letters/${currentUser.uid}/${letterId}/${Date.now()}-${safeName}`;
  const fileRef = firebaseSdk.ref(firebaseSdk.storage, path);
  await firebaseSdk.uploadBytes(fileRef, file);
  return firebaseSdk.getDownloadURL(fileRef);
}

async function initializeFirebase() {
  try {
    firebaseSdk = await import('./firebase.js');
  } catch (error) {
    console.error('Firebase could not be initialized:', error);
    showGridMessage('Firebase could not be loaded.');
    setAuthStatus('Firebase could not be initialized.');
    setAuthError(error.message);
    return;
  }

  startLegacyLettersListener();
  if (!isRecipientPage) setupAuth();
}

async function renderLetters() {
  const sharedLetter = await getSharedLetter();
  const sharedLetters = await getSharedLetters();
  const linkLetters = sharedLetters?.length ? sharedLetters : (sharedLetter ? [sharedLetter] : null);

  lettersGrid.classList.toggle('single-letter', Boolean(sharedLetter));

  if (linkLetters) {
    renderLetterCards(linkLetters);
    applyRecipientPresentation(linkLetters[0]);
    return;
  }

  showGridMessage('No letter link found.');
}

function setPendingMedia(file, kind) {
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) {
    if (recordStatus) recordStatus.textContent = 'Media files must be smaller than 8 MB.';
    return;
  }

  if (kind === 'photo') {
    pendingPhotoFile = file;
  } else {
    pendingAudioFile = file;
  }
}

if (photoInput) {
  photoInput.addEventListener('change', () => {
    setPendingMedia(photoInput.files[0], 'photo');
  });
}

if (audioInput) {
  audioInput.addEventListener('change', () => {
    setPendingMedia(audioInput.files[0], 'audio');
    if (recordStatus) recordStatus.textContent = 'Audio file ready.';
  });
}

if (recordButton) {
  recordButton.addEventListener('click', async () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
      recordButton.textContent = 'Start recording';
      if (recordStatus) recordStatus.textContent = 'Voice note saved.';
      return;
    }

    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      if (recordStatus) recordStatus.textContent = 'Voice recording is not supported in this browser.';
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder = new MediaRecorder(stream);
      recordingChunks = [];
      mediaRecorder.addEventListener('dataavailable', (event) => {
        if (event.data.size) recordingChunks.push(event.data);
      });
      mediaRecorder.addEventListener('stop', () => {
        const blob = new Blob(recordingChunks, {
          type: mediaRecorder.mimeType || 'audio/webm'
        });
        pendingAudioFile = new File([blob], 'voice-note.webm', {
          type: blob.type
        });
        stream.getTracks().forEach((track) => track.stop());
      });
      mediaRecorder.start();
      recordButton.textContent = 'Stop recording';
      if (recordStatus) recordStatus.textContent = 'Recording...';
    } catch (error) {
      if (recordStatus) recordStatus.textContent = 'Microphone access was not available.';
    }
  });
}

if (clearDraftButton) {
  clearDraftButton.addEventListener('click', clearDraft);
}

if (letterSearch) {
  letterSearch.addEventListener('input', applyArchiveFilters);
}

if (categoryFilter) {
  categoryFilter.addEventListener('change', applyArchiveFilters);
}

if (signInButton) {
  signInButton.addEventListener('click', async () => {
    setAuthError('');
    signInButton.disabled = true;
    try {
      await firebaseSdk.signInWithPopup(
        firebaseSdk.auth,
        new firebaseSdk.GoogleAuthProvider()
      );
    } catch (error) {
      setAuthError(error.message);
    } finally {
      signInButton.disabled = false;
    }
  });
}

if (signOutButton) {
  signOutButton.addEventListener('click', async () => {
    setAuthError('');
    signOutButton.disabled = true;
    try {
      await firebaseSdk.signOut(firebaseSdk.auth);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      signOutButton.disabled = false;
    }
  });
}

if (letterForm) {
  letterForm.addEventListener('input', () => {
    resizeMessageBox();
    saveDraft();
  });

  letterForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!currentUser) {
      setAuthStatus('Sign in with Google before saving a letter.');
      return;
    }

    const newLetter = {
      recipient: recipientInput.value.trim() || 'Boss',
      sender: fromInput.value.trim() || 'Your person',
      occasion: occasionInput.value.trim() || 'Open when',
      message: letterInput.value.trim() || 'I love you more than words could ever say.',
      category: categoryInput.value || 'General',
      theme: themeInput.value || 'romantic',
      unlockAt: unlockAtInput.value || ''
    };
    const newId = generateLetterId();

    const submitButton = letterForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    setAuthError('');
    try {
      const [photoUrl, audioUrl] = await Promise.all([
        uploadMedia(pendingPhotoFile, newId),
        uploadMedia(pendingAudioFile, newId)
      ]);
      await firebaseSdk.setDoc(
        firebaseSdk.doc(firebaseSdk.db, 'users', currentUser.uid, 'letters', newId),
        {
          ...newLetter,
          photoUrl,
          audioUrl,
          createdAt: firebaseSdk.serverTimestamp()
        }
      );
      localStorage.removeItem(DRAFT_KEY);
      if (storageStatus) storageStatus.textContent = 'Saved online. It now shows on the recipient page.';
      letterForm.reset();
      recipientInput.value = 'Boss';
      letterInput.value = '';
      fromInput.value = '';
      occasionInput.value = '';
      categoryInput.value = 'General';
      themeInput.value = 'romantic';
      unlockAtInput.value = '';
      pendingPhotoFile = null;
      pendingAudioFile = null;
      photoInput.value = '';
      audioInput.value = '';
      if (recordStatus) recordStatus.textContent = '';
      resizeMessageBox();
    } catch (error) {
      setAuthError(`Could not save your letter: ${error.message}`);
    } finally {
      submitButton.disabled = false;
    }
  });
}

restoreDraft();
resizeMessageBox();

if (isRecipientPage) {
  renderLetters();
} else {
  showGridMessage('Loading letters...');
  initializeFirebase();
}
