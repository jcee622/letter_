const DRAFT_KEY = 'open-when-letter-draft-v1';
const isRecipientPage = document.body.dataset.page === 'recipient';
let firebaseSdk = null;
let currentUser = null;
let unsubscribeLetters = null;
let unsubscribeLegacyLetters = null;
let legacyLetters = [];
let userLetters = [];
let archiveLetters = [];
const FIREBASE_PROJECT_ID = 'open-when-letters-a64ec';
const FIREBASE_API_KEY = 'AIzaSyC7vpHLps98cKuhHs6HCxX1QW9UalZhWAE';

// Short random id (8 letters/digits) so share links stay short.
function generateLetterId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
  }
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

const letterForm = document.getElementById('letterForm');
const recipientInput = document.getElementById('recipientInput');
const letterInput = document.getElementById('letterInput');
const fromInput = document.getElementById('fromInput');
const occasionInput = document.getElementById('occasionInput');
const categoryInput = document.getElementById('categoryInput');
const themeInput = document.getElementById('themeInput');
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
    theme: letter.theme || 'romantic'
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
          id: parsedLetter[8]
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

// Make sure the letter is in the public "letters" collection, so a short
// ?id= link can load it on any device.
async function ensureLetterIsShared(letter) {
  if (letter.isPublic || legacyLetters.some((item) => item.id === letter.id)) return true;
  if (isRecipientPage || !firebaseSdk || !currentUser) return false;

  try {
    await firebaseSdk.setDoc(firebaseSdk.doc(firebaseSdk.db, 'letters', letter.id), {
      recipient: letter.recipient || '',
      sender: letter.sender || '',
      occasion: letter.occasion || '',
      message: letter.message || '',
      category: letter.category || 'General',
      theme: letter.theme || 'romantic',
      createdAt: letter.createdAt || firebaseSdk.serverTimestamp()
    });
    return true;
  } catch (error) {
    console.warn('Could not share letter, using a full-text link instead:', error);
    return false;
  }
}

async function getShareUrl(letter) {
  // GitHub Pages serves recipient.html at /recipient, so drop the extension.
  const sharePath = window.location.pathname.replace(/[^/]*$/, 'recipient');
  const baseUrl = `${window.location.origin}${sharePath}`;

  if (await ensureLetterIsShared(letter)) {
    return `${baseUrl}?id=${encodeURIComponent(letter.id)}`;
  }

  // Fallback: the whole letter travels inside the (longer) link, so it still
  // opens on any device even though it is not in the shared list.
  const compactLetter = [
    letter.recipient,
    letter.sender,
    letter.occasion,
    letter.message,
    letter.category,
    letter.theme,
    '',
    '',
    letter.id
  ];
  const compressedLetter = await compressText(JSON.stringify(compactLetter));
  return `${baseUrl}?letter=${encodeURIComponent(compressedLetter)}`;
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
          id: letter[8]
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

function applyRecipientPresentation(letter) {
  if (!recipientTitle || !recipientSubtitle) return;

  const recipient = (letter.recipient || 'My Boss').trim() || 'My Boss';
  recipientTitle.textContent = `For ${recipient}`;
  recipientSubtitle.textContent = `A special collection made just for ${recipient}.`;
  document.title = `For ${recipient}`;
}
const FIREWORK_SHAPES = ['❤', '💖', '💕', '✨', '🌸', '⭐', '💗', '🎀', '🦋', '💌'];

// A little firework of hearts, flowers and sparkles bursting from (x, y).
function celebrate(x, y) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!document.body.animate) return;

  const pieceCount = 28;
  for (let index = 0; index < pieceCount; index++) {
    const piece = document.createElement('span');
    piece.className = 'firework-piece';
    piece.textContent = FIREWORK_SHAPES[Math.floor(Math.random() * FIREWORK_SHAPES.length)];
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.fontSize = `${14 + Math.random() * 16}px`;
    document.body.appendChild(piece);

    const angle = (index / pieceCount) * Math.PI * 2 + Math.random() * 0.4;
    const distance = 80 + Math.random() * 110;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance;
    const spin = (Math.random() - 0.5) * 540;

    piece.animate([
      { transform: 'translate(-50%, -50%) scale(0.2) rotate(0deg)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1.1) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.55 },
      { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy * 1.15 + 90}px)) scale(0.7) rotate(${spin}deg)`, opacity: 0 }
    ], {
      duration: 1300 + Math.random() * 600,
      easing: 'cubic-bezier(.15,.7,.3,1)',
      delay: Math.random() * 120
    }).onfinish = () => piece.remove();
  }
}

function bindLetterCard(card, letter) {
  const envelope = card.querySelector('.envelope');
  const copyLinkButton = card.querySelector('.copy-link');
  const paper = card.querySelector('.env-paper');
  let busy = false;

  const toggleCard = () => {
    const isOpen = card.classList.contains('is-open');

    document.querySelectorAll('.letter-card').forEach((item) => {
      item.classList.remove('is-open', 'is-front', 'was-front', 'unfolded');
      const itemEnvelope = item.querySelector('.envelope');
      if (itemEnvelope) itemEnvelope.setAttribute('aria-expanded', 'false');
    });

    if (!isOpen) {
      card.classList.add('is-open');
      envelope.setAttribute('aria-expanded', 'true');
      const seal = card.querySelector('.seal');
      const box = (seal || envelope).getBoundingClientRect();
      celebrate(box.left + box.width / 2, box.top + box.height / 2);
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
          if (card.classList.contains('folded-letter')) {
            card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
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
      copyLinkButton.disabled = true;
      copyLinkButton.textContent = 'Getting link…';

      let shareUrl;
      try {
        shareUrl = await getShareUrl(letter);
      } catch (error) {
        console.error('Could not create the link:', error);
        copyLinkButton.textContent = 'Try again';
        copyLinkButton.disabled = false;
        return;
      }

      const copied = await copyText(shareUrl);
      showShareBox(card, shareUrl, copied);
      copyLinkButton.textContent = copied ? 'Copied!' : 'Copy Link';
      copyLinkButton.disabled = false;
      setTimeout(() => {
        copyLinkButton.textContent = 'Copy Link';
      }, 1500);
    });
  }
}

// Copy text to the clipboard, using the old selection trick when the
// Clipboard API is missing or blocked (e.g. Safari after an await).
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    // fall through to the legacy method
  }

  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.top = '-1000px';
  document.body.appendChild(field);
  field.select();
  field.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch (error) {
    copied = false;
  }
  field.remove();
  return copied;
}

// Show the link under the letter with its own Copy (and Share on phones)
// buttons. Tapping these is a fresh tap, so copying always works.
function showShareBox(card, shareUrl, alreadyCopied) {
  let box = card.querySelector('.share-box');
  if (!box) {
    box = document.createElement('div');
    box.className = 'share-box';
    box.innerHTML = `
      <input class="share-url" type="text" readonly aria-label="Letter link" />
      <div class="share-buttons">
        <button type="button" class="share-copy">Copy</button>
        <button type="button" class="share-native" hidden>Share</button>
        <button type="button" class="share-close" aria-label="Close">✕</button>
      </div>
      <p class="share-status" aria-live="polite"></p>`;
    card.appendChild(box);

    const input = box.querySelector('.share-url');
    const status = box.querySelector('.share-status');
    box.addEventListener('click', (event) => event.stopPropagation());
    input.addEventListener('focus', () => input.select());
    box.querySelector('.share-copy').addEventListener('click', async () => {
      input.focus();
      input.select();
      input.setSelectionRange(0, input.value.length);
      status.textContent = (await copyText(input.value))
        ? 'Link copied! Paste it in a message.'
        : 'Press and hold the link above, then choose Copy.';
    });
    const nativeShare = box.querySelector('.share-native');
    if (navigator.share) {
      nativeShare.hidden = false;
      nativeShare.addEventListener('click', async () => {
        try {
          await navigator.share({ title: 'A letter for you 💌', url: input.value });
        } catch (error) {
          // user closed the share sheet
        }
      });
    }
    box.querySelector('.share-close').addEventListener('click', () => box.remove());
  }

  box.querySelector('.share-url').value = shareUrl;
  box.querySelector('.share-status').textContent = alreadyCopied
    ? 'Link copied! Paste it in a message.'
    : 'Tap Copy or Share to send this link.';
}

function buildFoldedLetter(card, letterText) {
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
    paper.appendChild(panel);
    return text;
  }

  const letterLength = makePanel(0).offsetHeight + 44;
  const sectionCount = Math.ceil(letterLength / panelHeight);
  for (let index = 1; index < sectionCount; index++) makePanel(index);

  const lastPanelHeight = Math.max(letterLength - (sectionCount - 1) * panelHeight, 44);
  paper.lastElementChild.style.setProperty('--fit', `${lastPanelHeight}px`);
  card.classList.toggle('folded-letter', sectionCount > 1);

  // Once unfolded, the paper (moved up 30px and scaled 1.08 around its centre)
  // reaches below the envelope. Reserve that space so the card grows and the
  // page scrolls instead of the letter covering the content below it.
  const paperHeight = (sectionCount - 1) * panelHeight + lastPanelHeight;
  const paperBottom = 72 + 1.08 * (paperHeight - 88);
  card.style.setProperty('--unfold-extra', `${Math.max(0, Math.ceil(paperBottom - 200) + 24)}px`);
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
  const safeOccasion = (letter.occasion || 'Open when').trim() || 'Open when';

  card.classList.add(`theme-${letter.theme || 'romantic'}`);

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
    ${isRecipientPage ? '' : `<button type="button" class="copy-link" data-letter-id="${escapeHtml(letter.id)}">Copy Link</button>`}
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
    buildFoldedLetter(card, getLetterText(letter));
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

function sortLetters(letters) {
  return letters.sort((a, b) => {
    const aTime = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const bTime = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return bTime - aTime;
  });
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

  if (storageStatus) {
    storageStatus.textContent = 'Letters are saved online and shown on the recipient page.';
  }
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

const publishAttempted = new Set();

// Copy each of the signed-in user's letters into the public "letters"
// collection so short ?id= links sent earlier open on other devices.
async function publishMissingLetters() {
  const publicIds = new Set(legacyLetters.map((letter) => letter.id));
  const missing = userLetters.filter(
    (letter) => !publicIds.has(letter.id) && !publishAttempted.has(letter.id)
  );
  if (!missing.length) return;

  let failed = 0;
  let lastError = null;
  for (const letter of missing) {
    publishAttempted.add(letter.id);
    try {
      await firebaseSdk.setDoc(firebaseSdk.doc(firebaseSdk.db, 'letters', letter.id), {
        recipient: letter.recipient || '',
        sender: letter.sender || '',
        occasion: letter.occasion || '',
        message: letter.message || '',
        category: letter.category || 'General',
        theme: letter.theme || 'romantic',
        createdAt: letter.createdAt || firebaseSdk.serverTimestamp()
      });
    } catch (error) {
      failed += 1;
      lastError = error;
    }
  }

  if (failed) {
    console.error('Could not share letters:', lastError);
    setAuthError(
      `${failed} letter(s) could not be shared, so their old links won't open on other devices. `
      + `Firebase said: ${lastError.message}. Signed in as ${currentUser.email}; `
      + 'the Firestore rules only allow the email listed in firestore.rules to share letters.'
    );
  } else if (storageStatus) {
    storageStatus.textContent = `Shared ${missing.length} letter(s). Their links now open on any device.`;
  }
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
    publishMissingLetters();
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

async function initializeFirebase() {
  try {
    firebaseSdk = await import('./firebase.js?v=17  ');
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

async function loadLetterById(id) {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/letters/${encodeURIComponent(id)}?key=${FIREBASE_API_KEY}`;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const document = await response.json();
    const letter = Object.fromEntries(
      Object.entries(document.fields || {}).map(([key, value]) => [
        key,
        parseFirestoreValue(value)
      ])
    );
    letter.id = id;
    letter.isPublic = true;
    return normalizeLetters([letter])[0];
  } catch (error) {
    console.warn('Could not load letter by id:', error);
    return null;
  }
}

async function renderLetters() {
  const letterId = new URLSearchParams(window.location.search).get('id');
  const idLetter = letterId ? await loadLetterById(letterId) : null;
  const sharedLetter = idLetter || await getSharedLetter();
  const sharedLetters = await getSharedLetters();
  const linkLetters = sharedLetters?.length ? sharedLetters : (sharedLetter ? [sharedLetter] : null);

  lettersGrid.classList.toggle('single-letter', Boolean(sharedLetter));

  if (linkLetters) {
    renderLetterCards(linkLetters);
    applyRecipientPresentation(linkLetters[0]);
    return;
  }

  showGridMessage(letterId
    ? 'This letter could not be found. It may not have been shared yet.'
    : 'No letter link found.');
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
    };
    const newId = generateLetterId();

    const submitButton = letterForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    setAuthError('');
    try {
      const letterData = {
        ...newLetter,
        createdAt: firebaseSdk.serverTimestamp()
      };
      await firebaseSdk.setDoc(
        firebaseSdk.doc(firebaseSdk.db, 'users', currentUser.uid, 'letters', newId),
        letterData
      );
      await firebaseSdk.setDoc(
        firebaseSdk.doc(firebaseSdk.db, 'letters', newId),
        letterData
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
