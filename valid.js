import {
  getFirebase,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
} from './site/js/firebase-client.js';

const errorBox = document.getElementById('auth-error');
const signedOutView = document.getElementById('signed-out-view');
const signedInView = document.getElementById('signed-in-view');
const signedInSummary = document.getElementById('signed-in-summary');
const signInBtn = document.getElementById('google-signin-btn');
const signOutBtn = document.getElementById('signout-btn');

function showError(message, openInBrowserUrl = null) {
  errorBox.replaceChildren();
  if (!message) {
    errorBox.hidden = true;
    return;
  }
  errorBox.append(document.createTextNode(message + ' '));
  if (openInBrowserUrl) {
    const a = document.createElement('a');
    a.href = openInBrowserUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'Open in Browser to Sign In';
    errorBox.append(a);
  }
  errorBox.hidden = false;
}

signInBtn.addEventListener('click', async () => {
  showError('');
  signInBtn.disabled = true;
  try {
    const res = await signInWithGoogle();
    if (!res.redirected && res.user) {
      window.location.href = 'site/index.html';
    }
  } catch (err) {
    showError(err.message || 'Sign-in failed. Please try again.', err.openInBrowserUrl || null);
  } finally {
    signInBtn.disabled = false;
  }
});

signOutBtn.addEventListener('click', async () => {
  showError('');
  signOutBtn.disabled = true;
  try {
    await signOutUser();
  } catch (err) {
    showError(err.message || 'Could not sign out.');
  } finally {
    signOutBtn.disabled = false;
  }
});

getFirebase()
  .then(({ auth }) => {
    onAuthStateChanged(auth, (user) => {
      if (user) {
        signedOutView.hidden = true;
        signedInView.hidden = false;
        signedInSummary.textContent = `Signed in as ${user.displayName || user.email} (${user.email || ''})`;
      } else {
        signedOutView.hidden = false;
        signedInView.hidden = true;
        signedInSummary.textContent = '';
      }
    });
  })
  .catch((err) => {
    showError(err.message || 'Unable to initialize sign-in.');
  });
