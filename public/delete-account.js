const form = document.querySelector('form');
const button = form.querySelector('button');
const statusText = document.querySelector('#status');
const headers = { 'Content-Type': 'application/json' };
button.disabled = false;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  statusText.textContent = 'Checking credentials…';
  const email = form.querySelector('#email').value;
  const password = form.querySelector('#password').value;
  form.reset();
  let sessionHeaders;
  try {
    const login = await fetch('../v1/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password, deviceName: 'Account deletion' }),
      redirect: 'error',
    });
    if (!login.ok) {
      statusText.textContent =
        login.status === 409
          ? 'Device limit reached. Delete the account from a linked device or use password recovery in Cardea.'
          : login.status === 401
            ? 'Check the email and password.'
            : 'Sign-in failed. Try again later.';
      return;
    }
    sessionHeaders = {
      ...headers,
      Authorization: 'Bearer ' + (await login.json()).token,
    };
    const response = await fetch('../v1/account', {
      method: 'DELETE',
      headers: sessionHeaders,
      body: JSON.stringify({ password }),
      redirect: 'error',
    });
    if (response.status !== 204) throw new Error();
    sessionHeaders = undefined;
    form.hidden = true;
    statusText.textContent = 'Your household account has been deleted.';
  } catch {
    statusText.textContent =
      'Deletion could not be confirmed. Check your account before trying again.';
  } finally {
    if (sessionHeaders)
      await fetch('../v1/sessions/current', {
        method: 'DELETE',
        headers: sessionHeaders,
        redirect: 'error',
      }).catch(() => {});
    button.disabled = false;
  }
});
