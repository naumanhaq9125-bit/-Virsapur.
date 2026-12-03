(() => {
  const form = document.querySelector('[data-login]');
  const message = document.querySelector('[data-login-message]');
  if (!form || !message) return;
  const submit = form.querySelector('[type="submit"]');

  function showMessage(text, kind = 'error') {
    message.textContent = text;
    if (message.classList.contains('auth-status')) {
      message.classList.toggle('is-visible', Boolean(text));
      message.classList.toggle('is-error', Boolean(text) && kind === 'error');
      message.classList.toggle('is-success', Boolean(text) && kind === 'success');
    }
  }

  if (new URLSearchParams(location.search).has('expired')) {
    showMessage('Your session expired. Please sign in again.');
  } else if (new URLSearchParams(location.search).has('denied')) {
    showMessage('This account does not have Virsapur Admin access. Sign in with an approved Admin account.');
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    showMessage('');
    submit.disabled = true;
    submit.classList.add('is-loading');
    try {
      const response = await fetch('/api/auth-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ email: form.elements.email.value.trim().toLowerCase(), password: form.elements.password.value })
      });
      const result = await response.json();
      if (!response.ok) {
        showMessage(result.error || 'This account does not have Virsapur Admin access.');
        return;
      }
      showMessage('Signed in. Opening Admin Studio…', 'success');
      location.replace('/admin/');
    } catch {
      showMessage('Could not sign in. Please check your connection and try again.');
    } finally {
      submit.disabled = false;
      submit.classList.remove('is-loading');
    }
  });
})();
