// Client-side validation for demo login form
const form = document.forms['form'];
const email = form['email'];
const password = form['password'];
const emailError = document.getElementById('email_error');
const passError = document.getElementById('pass_error');

let submitted = false;

function isValidEmailOrPhone(value) {
	const trimmed = value.trim();
	const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
	const phonePattern = /^\+?\d[\d\s-]{8,14}\d$/;
	return emailPattern.test(trimmed) || phonePattern.test(trimmed);
}

function isValidPassword(value) {
	return value.trim().length >= 6;
}

function setFieldState(input, errorEl, valid) {
	input.style.border = valid ? '1px solid silver' : '1px solid #C62828';
	input.setAttribute('aria-invalid', String(!valid));
	errorEl.style.display = valid ? 'none' : 'block';
	return valid;
}

function validateAll() {
	const emailOk = setFieldState(email, emailError, isValidEmailOrPhone(email.value));
	const passOk = setFieldState(password, passError, isValidPassword(password.value));
	if (!emailOk) {
		email.focus();
	} else if (!passOk) {
		password.focus();
	}
	return emailOk && passOk;
}

email.addEventListener('input', () => {
	if (submitted || isValidEmailOrPhone(email.value)) {
		setFieldState(email, emailError, isValidEmailOrPhone(email.value));
	}
});

password.addEventListener('input', () => {
	if (submitted || isValidPassword(password.value)) {
		setFieldState(password, passError, isValidPassword(password.value));
	}
});

form.addEventListener('submit', (event) => {
	event.preventDefault();
	submitted = true;
	if (!validateAll()) return;

	// Navigate directly without placing the password in the URL query string
	window.location.href = form.getAttribute('action');
});
