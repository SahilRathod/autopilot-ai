import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {getFirestore, doc, onSnapshot, runTransaction, serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

const byId = id => document.getElementById(id);
const login = byId('login'), queue = byId('queue'), form = byId('form');
const filename = byId('filename'), rights = byId('rights');
const filenamePattern = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,119}[.]mp4$/;
let busy = false, active = false, allowed = false, offline = false, current = null, stop = null;
const canQueue = () => !current || ['ready', 'failed'].includes(current.state) ||
  (current.state === 'running' && current.claimedAt && Date.now() >= current.claimedAt.toMillis() + 10 * 60_000);
const sync = () => {queue.disabled = !active || !allowed || offline || busy || !canQueue();};
const inform = message => {byId('error').textContent = message; byId('error').hidden = !message;};
const issues = {
  missing: 'The recording wasn’t found in the Windows Spark inbox.',
  invalid: 'Use a finished, playable MP4: 2 seconds to 30 minutes, at most 512 MiB.',
  render: 'Windows couldn’t render this recording. Check FFmpeg and try again.',
};

function showJob() {
  const row = current;
  const out = byId('output');
  out.hidden = row?.state !== 'ready';
  out.textContent = row?.state === 'ready' ? 'media/output/spark/' + row.id + '.mp4' : '';
  const lines = row ? {
    queued: ['Waiting for Windows', row.filename + ' will start when the worker polls.'],
    running: canQueue() ? ['Worker may have stopped', 'You can queue a replacement.'] : ['Rendering', row.filename + ' is being edited on Windows.'],
    ready: ['Draft ready on Windows', 'Find the vertical MP4 at the local path below.'],
    failed: ['Couldn’t create the draft', issues[row.error] ?? 'Check the Windows worker before retrying.'],
  }[row.state] : ['Nothing queued yet', 'Send one recording to your Windows worker.'];
  byId('state').textContent = offline ? 'Connection unavailable' : (lines?.[0] ?? 'Checking the queue…');
  byId('detail').textContent = offline ? 'Reconnect before sending another job.' : (lines?.[1] ?? '');
  sync();
}

try {
  const response = await fetch('/__/firebase/init.json', {cache:'no-store'});
  if (!response.ok) throw Error('Firebase Hosting config is missing');
  const app = initializeApp(await response.json());
  const auth = getAuth(app);
  const currentRef = doc(getFirestore(app), 'spark', 'current');
  byId('session').textContent = 'Sign in with the Google account approved for this desk.';
  login.hidden = false;
  login.onclick = async () => {
    login.disabled = true;
    inform('');
    try {await signInWithPopup(auth, new GoogleAuthProvider());}
    catch {inform('Couldn’t sign in. Check your Google account and allow pop-ups for this site.');}
    finally {login.disabled = false;}
  };
  byId('logout').onclick = () => signOut(auth).catch(() => inform('Couldn’t sign out. Try again.'));
  onAuthStateChanged(auth, user => {
    stop?.();
    active = Boolean(user);
    allowed = false;
    offline = false;
    current = null;
    byId('signin').hidden = active;
    byId('desk').hidden = !active;
    byId('state').textContent = 'Checking the queue…';
    byId('detail').textContent = '';
    byId('output').hidden = true;
    inform('');
    sync();
    if (!user) return;
    stop = onSnapshot(currentRef, {includeMetadataChanges:true}, snapshot => {
      offline = snapshot.metadata.fromCache;
      allowed = !offline;
      current = snapshot.exists() ? snapshot.data() : null;
      showJob();
    }, error => {
      current = null;
      allowed = false;
      sync();
      byId('state').textContent = error.code === 'permission-denied' ? 'This account isn’t approved' : 'Couldn’t read the queue';
      byId('detail').textContent = 'Check the Spark project setup or sign in with the owner account.';
    });
  });
  setInterval(() => {if (allowed) showJob();}, 15000);
  form.onsubmit = async event => {
    event.preventDefault();
    if (queue.disabled || !rights.checked) return;
    const name = filename.value.trim();
    if (!filenamePattern.test(name)) {
      inform('Enter a filename ending in .mp4, using letters, numbers, spaces, dots, underscores or hyphens.');
      return;
    }
    busy = true;
    sync();
    inform('');
    try {
      const id = crypto.randomUUID().replaceAll('-', '');
      const after = await runTransaction(currentRef.firestore, async tx => {
        const old = await tx.get(currentRef);
        const data = old.data();
        if (data && !['ready', 'failed'].includes(data.state) &&
          !(data.state === 'running' && data.claimedAt && Date.now() >= data.claimedAt.toMillis() + 600_000)) return false;
        tx.set(currentRef, {id, filename:name, state:'queued', queuedAt:serverTimestamp()});
        return true;
      });
      if (after) {filename.value = ''; rights.checked = false;}
      else {inform('A render is already queued or running.');}
    } catch {inform('Couldn’t queue the recording. Check the connection and try again.');}
    finally {busy = false; sync();}
  };
} catch {
  byId('session').textContent = 'Spark setup is incomplete. Deploy this dashboard to Firebase Hosting first.';
}
